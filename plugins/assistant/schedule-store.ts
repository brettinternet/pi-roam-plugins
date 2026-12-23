// Persistent Chord store for schedules, deduplicated fired run keys, and the daily automated send cap.

import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { DEFAULT_DAILY_CAP, ScheduleId, ScheduleLastRun, ScheduleSpec, ScheduleUpdateInput } from "./contract.ts";
import { assistantPlugin } from "./plugin.ts";
import { latestDueOccurrence, nextRunAfter, utcDayKey, validateScheduleSpec } from "./schedule-eval.ts";

/** Public projection of a schedule row returned by `ScheduleStore.rows`. */
export const ScheduleRow = obj({
	schedule: ScheduleId,
	name: str(),
	spec: ScheduleSpec,
	timezone: str(),
	prompt: str(),
	quietIfNothing: bool(),
	flushDigest: bool(),
	enabled: bool(),
	nextRunAt: union([int({ min: 0 }), nul()]),
	lastRun: union([ScheduleLastRun, nul()]),
});

export type ScheduleRow = Static<typeof ScheduleRow>;

/** One claimed due occurrence ready to fire into the Assistant session. */
export const ClaimedRun = obj({
	schedule: ScheduleId,
	name: str(),
	prompt: str(),
	quietIfNothing: bool(),
	flushDigest: bool(),
	dueAt: int({ min: 0 }),
	firedAt: int({ min: 0 }),
	requestId: str(),
});

export type ClaimedRun = Static<typeof ClaimedRun>;

/** Persisted daily automated send cap policy and counter. */
export const PolicyState = obj({
	dailyCap: int({ min: 0 }),
	sentToday: int({ min: 0 }),
	dayKey: str(),
});

export type PolicyState = Static<typeof PolicyState>;

/** Server-only local store backing `ScheduleKind`, `SchedulerKind`, and `Scheduler`. */
export const ScheduleStore = assistantPlugin.local("schedule-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(ScheduleRow, { one: obj({ schedule: ScheduleId }) }),
		policy: PolicyState,
		create: method(
			obj({
				schedule: ScheduleId,
				name: str(),
				spec: ScheduleSpec,
				timezone: str({ min: 1, max: 100 }),
				prompt: str({ min: 1, max: SAID_MAX }),
				quietIfNothing: bool(),
				flushDigest: opt(bool()),
				enabled: bool(),
				nowMs: opt(int({ min: 0 })),
			}),
		),
		update: method(
			obj({
				schedule: ScheduleId,
				patch: ScheduleUpdateInput,
				nowMs: opt(int({ min: 0 })),
			}),
		),
		recordRun: method(
			obj({
				schedule: ScheduleId,
				lastRun: ScheduleLastRun,
			}),
		),
		remove: method(obj({ schedule: ScheduleId })),
		setDailyCap: method(obj({ dailyCap: int({ min: 0, max: 10_000 }) })),
		claimDue: method(obj({ nowMs: int({ min: 0 }) }), obj({ claimed: arr(ClaimedRun), capped: arr(ClaimedRun) })),
	},
});

const Schedules = assistantPlugin.table("schedules", {
	version: 1,
	columns: {
		schedule: ScheduleId,
		name: str(),
		spec: json(ScheduleSpec, { version: 1 }),
		timezone: str(),
		prompt: str(),
		quietIfNothing: bool(),
		flushDigest: bool(),
		enabled: bool(),
		nextRunAt: opt(int()),
		lastRun: opt(json(ScheduleLastRun, { version: 1 })),
	},
	key: ["schedule"],
});

const FiredRuns = assistantPlugin.table("fired-runs", {
	version: 1,
	columns: {
		requestId: str(),
		firedAt: int(),
	},
	key: ["requestId"],
});

const PolicyDocument = assistantPlugin.document("scheduler-policy", {
	schema: PolicyState,
	version: 1,
	initial: (): PolicyState => ({
		dailyCap: DEFAULT_DAILY_CAP,
		sentToday: 0,
		dayKey: utcDayKey(Date.now()),
	}),
	persist: true,
	checkpointWhen: () => true,
});

/** Builds the deterministic `requestId` for a `(schedule, dueAt)` occurrence. */
export function scheduleRequestId(schedule: ScheduleId, dueAt: number): string {
	return `schedule:${schedule}:${dueAt}`;
}

function validateOrThrow(spec: ScheduleSpec, timezone: string): void {
	try {
		validateScheduleSpec(spec, timezone);
	} catch (error) {
		throw invalid("args", error instanceof Error ? error.message : String(error));
	}
}

function initialNextRun(spec: ScheduleSpec, timezone: string, enabled: boolean, nowMs: number): number | undefined {
	if (!enabled) return undefined;
	if (spec.kind === "once") return spec.atMs;
	return nextRunAfter(spec, timezone, nowMs) ?? undefined;
}

/** Serves `ScheduleStore` on `host`. */
export function serveScheduleStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ScheduleStore, (_params, self) => {
		const schedules = self.table(Schedules);
		const firedRuns = self.table(FiredRuns);
		const policy = self.document(PolicyDocument);

		return {
			rows: self.queries(
				schedules,
				{
					map: (row) => ({
						schedule: row.schedule,
						name: row.name,
						spec: row.spec,
						timezone: row.timezone,
						prompt: row.prompt,
						quietIfNothing: row.quietIfNothing,
						flushDigest: row.flushDigest,
						enabled: row.enabled,
						nextRunAt: row.nextRunAt ?? null,
						lastRun: row.lastRun ?? null,
					}),
					reads: [
						"schedule",
						"name",
						"spec",
						"timezone",
						"prompt",
						"quietIfNothing",
						"flushDigest",
						"enabled",
						"nextRunAt",
						"lastRun",
					],
				},
				{
					one: ({ schedule }: { schedule: ScheduleId }) =>
						query(Schedules).where((row) => eq(row.schedule, schedule)),
				},
			),
			policy,
			create: ({ schedule, name, spec, timezone, prompt, quietIfNothing, flushDigest, enabled, nowMs }, ctx) => {
				validateOrThrow(spec, timezone);
				const now = nowMs ?? Date.now();
				const nextRunAt = initialNextRun(spec, timezone, enabled, now);
				return self.tx(async (tx) => {
					tx.put(schedules, {
						schedule,
						name,
						spec,
						timezone,
						prompt,
						quietIfNothing,
						flushDigest: flushDigest ?? false,
						enabled,
						...(nextRunAt === undefined ? {} : { nextRunAt }),
					});
					return null;
				}, ctx);
			},
			update: ({ schedule, patch, nowMs }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(schedules, { schedule });
					if (existing === undefined) throw invalid("args", `schedule: unknown schedule ${schedule}`);
					const spec = patch.spec ?? existing.spec;
					const timezone = patch.timezone ?? existing.timezone;
					const prompt = patch.prompt ?? existing.prompt;
					const quietIfNothing = patch.quietIfNothing ?? existing.quietIfNothing;
					const flushDigest = patch.flushDigest ?? existing.flushDigest;
					const enabled = patch.enabled ?? existing.enabled;
					validateOrThrow(spec, timezone);

					const timingChanged =
						patch.spec !== undefined || patch.timezone !== undefined || patch.enabled !== undefined;
					const now = nowMs ?? Date.now();
					const nextRunAt = timingChanged
						? initialNextRun(spec, timezone, enabled, now)
						: enabled
							? existing.nextRunAt
							: undefined;

					tx.put(schedules, {
						schedule,
						name: existing.name,
						spec,
						timezone,
						prompt,
						quietIfNothing,
						flushDigest,
						enabled,
						...(nextRunAt === undefined ? {} : { nextRunAt }),
						...(existing.lastRun === undefined ? {} : { lastRun: existing.lastRun }),
					});
					return null;
				}, ctx),
			recordRun: ({ schedule, lastRun }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(schedules, { schedule });
					if (existing === undefined) return null;
					tx.update(schedules, { schedule }, { lastRun });
					return null;
				}, ctx),
			remove: ({ schedule }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(schedules, { schedule });
					return null;
				}, ctx),
			setDailyCap: ({ dailyCap }, ctx) =>
				self.tx(async (tx) => {
					const draft = await tx.draft(policy);
					draft.dailyCap = dailyCap;
					return null;
				}, ctx),
			claimDue: async ({ nowMs }, ctx) => {
				const candidates: ScheduleId[] = [];
				for await (const row of schedules.rows(query(Schedules), ctx)) {
					if (row.enabled && row.nextRunAt !== undefined && row.nextRunAt <= nowMs) {
						candidates.push(row.schedule);
					}
				}
				const today = utcDayKey(nowMs);
				return self.tx(async (tx) => {
					const policyDraft = await tx.draft(policy);
					if (policyDraft.dayKey !== today) {
						policyDraft.dayKey = today;
						policyDraft.sentToday = 0;
					}

					const claimed: ClaimedRun[] = [];
					const capped: ClaimedRun[] = [];

					for (const schedule of candidates) {
						const row = await tx.get(schedules, { schedule });
						if (row === undefined || !row.enabled || row.nextRunAt === undefined || row.nextRunAt > nowMs) {
							continue;
						}
						const dueAt = latestDueOccurrence(row.spec, row.timezone, row.nextRunAt, nowMs);
						if (dueAt === null) continue;

						const requestId = scheduleRequestId(schedule, dueAt);
						const alreadyFired = await tx.get(firedRuns, { requestId });
						const nextAfter =
							row.spec.kind === "once" ? undefined : (nextRunAfter(row.spec, row.timezone, nowMs) ?? undefined);
						const nextEnabled = row.spec.kind === "once" ? false : row.enabled;

						if (alreadyFired !== undefined) {
							// Occurrence was already claimed/fired previously; advance past it without sending again.
							tx.put(schedules, {
								schedule: row.schedule,
								name: row.name,
								spec: row.spec,
								timezone: row.timezone,
								prompt: row.prompt,
								quietIfNothing: row.quietIfNothing,
								flushDigest: row.flushDigest,
								enabled: nextEnabled,
								...(nextAfter === undefined ? {} : { nextRunAt: nextAfter }),
								...(row.lastRun === undefined ? {} : { lastRun: row.lastRun }),
							});
							continue;
						}

						const run: ClaimedRun = {
							schedule: row.schedule,
							name: row.name,
							prompt: row.prompt,
							quietIfNothing: row.quietIfNothing,
							flushDigest: row.flushDigest,
							dueAt,
							firedAt: nowMs,
							requestId,
						};

						if (policyDraft.sentToday >= policyDraft.dailyCap) {
							const lastRun: ScheduleLastRun = {
								dueAt,
								firedAt: nowMs,
								outcome: "cap_reached",
								requestId,
							};
							tx.put(schedules, {
								schedule: row.schedule,
								name: row.name,
								spec: row.spec,
								timezone: row.timezone,
								prompt: row.prompt,
								quietIfNothing: row.quietIfNothing,
								flushDigest: row.flushDigest,
								enabled: nextEnabled,
								...(nextAfter === undefined ? {} : { nextRunAt: nextAfter }),
								lastRun,
							});
							capped.push(run);
							continue;
						}

						tx.put(firedRuns, { requestId, firedAt: nowMs });
						policyDraft.sentToday += 1;
						tx.put(schedules, {
							schedule: row.schedule,
							name: row.name,
							spec: row.spec,
							timezone: row.timezone,
							prompt: row.prompt,
							quietIfNothing: row.quietIfNothing,
							flushDigest: row.flushDigest,
							enabled: nextEnabled,
							...(nextAfter === undefined ? {} : { nextRunAt: nextAfter }),
							...(row.lastRun === undefined ? {} : { lastRun: row.lastRun }),
						});
						claimed.push(run);
					}

					return { claimed, capped };
				}, ctx);
			},
		};
	});
}
