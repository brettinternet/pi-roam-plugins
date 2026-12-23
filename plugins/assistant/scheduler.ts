// Server-facet scheduler for brettinternet.assistant: runs the host-lifetime timer via `self.open`,
// fires due schedules through `Assistant.send`, observes run completion for `NO_REPLY` quiet suppression,
// and enforces the daily automated send cap.

import { type Ctx, type FacetHost, type PiRoamPrincipal, until, Workspace } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Assistant, EventIngest, type ScheduledRunEvent, Scheduler } from "./contract.server.ts";
import {
	NO_REPLY_TOKEN,
	QUIET_IF_NOTHING_INSTRUCTION,
	type ScheduleLastRun,
	type ScheduleRunOutcome,
} from "./contract.ts";
import { type ClaimedRun, ScheduleStore } from "./schedule-store.ts";

/** How often the background timer polls the schedule store for due runs. */
const TICK_INTERVAL_MS = 15_000;

type ActivitySummary = {
	readonly busy?: number;
	readonly answeredAt?: number;
	readonly run?: string;
	readonly reason?: string;
};

type TimerHandle = {
	readonly timer: ReturnType<typeof setInterval>;
	stopped: boolean;
};

/** Formats the prompt sent to the Assistant session, appending the `NO_REPLY` instruction when `quietIfNothing` is set. */
export function formatScheduledPrompt(prompt: string, quietIfNothing: boolean): string {
	return quietIfNothing ? `${prompt}\n\n${QUIET_IF_NOTHING_INSTRUCTION}` : prompt;
}

/** Serves `Scheduler` on `host`. */
export function serveScheduler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Scheduler, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(ScheduleStore, {});
		const ran = self.events<ScheduledRunEvent>();
		const timerState = self.writable({ running: false, generation: 0 });
		let intervalTickInFlight = false;

		function safeEmit(event: ScheduledRunEvent): void {
			try {
				ran.emit(event);
			} catch {
				// Attempt is already closing/released during reload or shutdown.
			}
		}

		async function executeRun(run: ClaimedRun, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			const promptText = formatScheduledPrompt(run.prompt, run.quietIfNothing);
			let outcome: ScheduleRunOutcome = "sent";
			let answerText: string | undefined;
			let errorText: string | undefined;

			try {
				await runtime.value.host.root(async (root) => {
					const assistant = await root.get(Assistant, {});
					const { session } = await assistant.ensureSeeded({}, root);
					const ws = await root.get(Workspace, { workspace: session });
					const activity = ws.activity;

					const sendInput = async (): Promise<boolean> => {
						if (run.flushDigest) {
							const ingest = await root.get(EventIngest, {});
							const flushed = await ingest.flushDigest({ requestId: run.requestId, prompt: promptText }, root);
							if (!flushed.sent) {
								outcome = "suppressed";
								return false;
							}
							return true;
						}
						await assistant.send(
							{
								text: promptText,
								requestId: run.requestId,
								source: run.name || "Schedule",
								whenBusy: "followUp",
							},
							root,
						);
						return true;
					};

					if (activity === undefined) {
						await sendInput();
						return;
					}

					const watch = await activity.watch(root);
					try {
						const before = (watch.value.summary as ActivitySummary | null)?.answeredAt ?? 0;
						const sent = await sendInput();
						if (!sent) return;
						await until(
							activity,
							(current) => {
								const summary = current.summary as ActivitySummary | null;
								return (
									summary !== null &&
									summary.busy === 0 &&
									((summary.answeredAt ?? 0) > before || summary.run === "failed" || summary.run === "stopped")
								);
							},
							root,
						);
						const finalSummary = watch.value.summary as ActivitySummary | null;
						if (finalSummary?.run === "failed" || finalSummary?.run === "stopped") {
							outcome = "failed";
							errorText = finalSummary.reason ?? finalSummary.run;
							return;
						}
						const control = await root.get(SessionControl, { session });
						const answer = await control.answer({ entries: 10 }, root);
						const latest = answer.answers.at(-1);
						answerText = latest?.text;
						if (run.quietIfNothing && latest?.text.trim() === NO_REPLY_TOKEN) {
							outcome = "suppressed";
						}
					} finally {
						watch.stop();
					}
				}, ctx);
			} catch (error) {
				outcome = "failed";
				errorText = error instanceof Error ? error.message : String(error);
			}

			const lastRun: ScheduleLastRun = {
				dueAt: run.dueAt,
				firedAt: run.firedAt,
				outcome,
				requestId: run.requestId,
				...(errorText === undefined ? {} : { error: errorText }),
			};
			await store.recordRun({ schedule: run.schedule, lastRun }, ctx).catch(() => {
				// Schedule may have been deleted while running, or host is shutting down.
			});
			safeEmit({
				schedule: run.schedule,
				name: run.name,
				dueAt: run.dueAt,
				firedAt: run.firedAt,
				requestId: run.requestId,
				quietIfNothing: run.quietIfNothing,
				outcome,
				...(answerText === undefined ? {} : { answerText }),
				...(errorText === undefined ? {} : { error: errorText }),
			});
		}

		async function runTick(
			nowMs: number,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<{ readonly fired: number; readonly skippedByCap: number }> {
			const { claimed, capped } = await store.claimDue({ nowMs }, ctx);

			for (const run of capped) {
				safeEmit({
					schedule: run.schedule,
					name: run.name,
					dueAt: run.dueAt,
					firedAt: run.firedAt,
					requestId: run.requestId,
					quietIfNothing: run.quietIfNothing,
					outcome: "cap_reached",
				});
			}

			// Fire claimed runs sequentially so each run's `Workspace.activity` completion is observed cleanly.
			for (const run of claimed) {
				await executeRun(run, ctx);
			}

			return { fired: claimed.length, skippedByCap: capped.length };
		}

		self.open<TimerHandle>(
			async (openCtx) => {
				const generation = timerState.value.generation + 1;
				timerState.set({ running: true, generation });

				const handle: TimerHandle = {
					timer: setInterval(() => {
						if (handle.stopped || intervalTickInFlight) return;
						intervalTickInFlight = true;
						void runtime.value.host
							.root((root) => runTick(Date.now(), root), openCtx)
							.catch(() => {
								// Ignore abort during Apply/shutdown; next tick or explicit caller surfaces real errors.
							})
							.finally(() => {
								intervalTickInFlight = false;
							});
					}, TICK_INTERVAL_MS),
					stopped: false,
				};
				handle.timer.unref?.();

				// Startup catch-up: fire the latest missed occurrence once on server start/Apply.
				void runtime.value.host
					.root(async (root) => {
						const assistant = await root.get(Assistant, {});
						await assistant.ensureSeeded({}, root);
						if (handle.stopped) return;
						await runTick(Date.now(), root);
					}, openCtx)
					.catch(() => {
						// Ignore abort during Apply/shutdown.
					});

				return handle;
			},
			async (handle) => {
				handle.stopped = true;
				clearInterval(handle.timer);
				try {
					timerState.set({ running: false, generation: timerState.value.generation });
				} catch {
					// Attempt already released during shutdown/reload.
				}
			},
		);

		return {
			status: self.derive([store.policy, timerState], ([policy, timer]) => ({
				dailyCap: policy.dailyCap,
				sentToday: policy.sentToday,
				dayKey: policy.dayKey,
				capReached: policy.sentToday >= policy.dailyCap,
				running: timer.running,
				generation: timer.generation,
			})),
			ran,
			tick: ({ nowMs }, ctx) => runTick(nowMs ?? Date.now(), ctx),
		};
	});
}
