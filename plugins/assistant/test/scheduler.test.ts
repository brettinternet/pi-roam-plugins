// Server integration tests for ROAM-7 scheduled prompts and reminders:
// duplicate fire deduplication, downtime catch-up (latest missed only), disabled schedules & timer lifecycle
// (including hotSwapProbe), quietIfNothing NO_REPLY suppression, daily automated send cap, and agent tools.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	hotSwapProbe,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Assistant, type AssistantSeeded, type ScheduledRunEvent, Scheduler } from "../contract.server.ts";
import {
	AssistantInput,
	NO_REPLY_TOKEN,
	type ScheduleId,
	ScheduleKind,
	SchedulerKind,
	type ScheduleSpec,
} from "../contract.ts";

const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url));

let t: TestServer;
let owner: PagePerson;

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

async function waitSeeded(): Promise<AssistantSeeded> {
	return asServer(async (ctx) => {
		const assistant = await ctx.get(Assistant, {});
		return (await until(assistant.seeded, (value) => value !== null, within("assistant seeded", ctx)))!;
	});
}

async function setSessionModel(session: SessionId, model: ModelChoice): Promise<void> {
	await as(owner, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		await withTicks(agent, "configure")!.setModel({ model }, ctx);
	});
}

async function setupModel(session: SessionId, script: readonly string[]): Promise<void> {
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: [...script] }, context);
	await setSessionModel(session, { provider, model: ids.model("faux-1"), thinking: "off" });
}

async function makeSchedule(
	workspace: WorkspaceId,
	name: string,
	input: {
		readonly spec: ScheduleSpec;
		readonly timezone?: string;
		readonly prompt: string;
		readonly quietIfNothing?: boolean;
		readonly enabled?: boolean;
	},
): Promise<ScheduleId> {
	return as(owner, async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace });
		const make = withTicks(ws, "make")!;
		const { thing } = await make.makeThing({ kind: ScheduleKind.name, name, input }, ctx);
		return thing as ScheduleId;
	});
}

async function listProactiveEntries(session: SessionId): Promise<readonly { kind: string; data?: unknown }[]> {
	return as(owner, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("agent main", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const { items } = await withTicks(feed, "read")!.entries({ limit: 50, order: "descending" }, ctx);
		return (items as readonly { kind: string; data?: unknown }[]).filter(
			(entry) => entry.kind === AssistantInput.kind,
		);
	});
}

beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN_DIR, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});

afterEach(async () => {
	await t?.close(context);
});

describe("brettinternet.assistant scheduler", () => {
	it("sends exactly one input when the timer ticks twice for the same due time", async () => {
		const seeded = await waitSeeded();
		await setupModel(seeded.session, ["Reminder acknowledged.", "Should never be reached."]);

		const dueAt = Date.now() + 300_000;
		const schedule = await makeSchedule(seeded.place, "Dentist", {
			spec: { kind: "once", atMs: dueAt },
			timezone: "UTC",
			prompt: "Call the dentist.",
		});

		// Fire two concurrent ticks for the exact same due time, followed by a third sequential tick.
		const [first, second] = await asServer(async (ctx) => {
			const scheduler = await ctx.get(Scheduler, {});
			return Promise.all([scheduler.tick({ nowMs: dueAt }, ctx), scheduler.tick({ nowMs: dueAt }, ctx)]);
		});
		const third = await asServer(async (ctx) => {
			const scheduler = await ctx.get(Scheduler, {});
			return scheduler.tick({ nowMs: dueAt }, ctx);
		});

		assert.equal(first.fired + second.fired + third.fired, 1);

		const entries = await listProactiveEntries(seeded.session);
		assert.equal(entries.length, 1);

		// One-shot schedule disables itself after firing.
		const state = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: schedule }),
				"read",
			)!;
			return { enabled: ref.enabled.value, nextRunAt: ref.nextRunAt.value, lastRun: ref.lastRun.value };
		});
		assert.equal(state.enabled, false);
		assert.equal(state.nextRunAt, null);
		assert.equal(state.lastRun?.outcome, "sent");
		assert.equal(state.lastRun?.dueAt, dueAt);
		assert.deepEqual(t.errors, []);
	});

	it("fires only the latest missed occurrence once after downtime spanning several occurrences", async () => {
		const seeded = await waitSeeded();
		await setupModel(seeded.session, ["Caught up once."]);

		const everyMs = 60_000;
		const anchorMs = Date.now() + 600_000;
		const schedule = await makeSchedule(seeded.place, "Hourly check", {
			spec: { kind: "interval", everyMs, anchorMs },
			timezone: "UTC",
			prompt: "Check inbox.",
		});

		const initialNext = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: schedule }),
				"read",
			)!;
			return ref.nextRunAt.value;
		});
		assert.equal(initialNext, anchorMs);

		// Restart server and simulate downtime spanning 5 occurrences (anchorMs + 0, 1, 2, 3, 4 minutes).
		t = await t.restart(context);
		const afterRestart = await waitSeeded();
		assert.equal(afterRestart.session, seeded.session);

		const downtimeNow = anchorMs + 4 * everyMs + 15_000;
		const tickResult = await asServer(async (ctx) => {
			const scheduler = await ctx.get(Scheduler, {});
			return scheduler.tick({ nowMs: downtimeNow }, ctx);
		});

		assert.equal(tickResult.fired, 1);
		assert.equal(tickResult.skippedByCap, 0);

		const entries = await listProactiveEntries(seeded.session);
		assert.equal(entries.length, 1);

		const state = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: schedule }),
				"read",
			)!;
			return { nextRunAt: ref.nextRunAt.value, lastRun: ref.lastRun.value };
		});
		assert.equal(state.lastRun?.dueAt, anchorMs + 4 * everyMs);
		assert.equal(state.lastRun?.outcome, "sent");
		assert.equal(state.nextRunAt, anchorMs + 5 * everyMs);
		assert.deepEqual(t.errors, []);
	});

	it("never fires a disabled schedule and restarts cleanly across Apply", async () => {
		const seeded = await waitSeeded();
		await setupModel(seeded.session, ["Should not run."]);

		const dueAt = Date.now() + 120_000;
		const schedule = await makeSchedule(seeded.place, "Paused reminder", {
			spec: { kind: "once", atMs: dueAt },
			timezone: "UTC",
			prompt: "Do not fire.",
			enabled: false,
		});

		const statusBefore = await asServer(async (ctx) => (await ctx.get(Scheduler, {})).status.value);
		assert.equal(statusBefore.running, true);

		const result = await asServer(async (ctx) => (await ctx.get(Scheduler, {})).tick({ nowMs: dueAt + 10_000 }, ctx));
		assert.equal(result.fired, 0);
		assert.equal((await listProactiveEntries(seeded.session)).length, 0);

		// Enable then disable again via update: still never fires.
		await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: schedule }),
				"edit",
			)!;
			await ref.update({ enabled: true }, ctx);
			await ref.update({ enabled: false }, ctx);
		});
		const resultAfterToggle = await asServer(async (ctx) =>
			(await ctx.get(Scheduler, {})).tick({ nowMs: dueAt + 20_000 }, ctx),
		);
		assert.equal(resultAfterToggle.fired, 0);
		assert.equal((await listProactiveEntries(seeded.session)).length, 0);

		// Apply keeps the scheduler running cleanly without errors.
		await t.apply(context);
		const statusAfterApply = await asServer(async (ctx) => (await ctx.get(Scheduler, {})).status.value);
		assert.equal(statusAfterApply.running, true);
		assert.deepEqual(t.errors, []);
	});

	it("records quietIfNothing NO_REPLY answers as suppressed and enforces the daily automated send cap", async () => {
		const seeded = await waitSeeded();
		await setupModel(seeded.session, [NO_REPLY_TOKEN, "Something important happened!", "Third should be capped."]);

		// Configure daily cap = 2 via SchedulerKind (the same thing shown in Settings).
		await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(SchedulerKind.contract, { workspace: seeded.place, thing: seeded.scheduler }),
				"edit",
			)!;
			await ref.setDailyCap({ dailyCap: 2 }, ctx);
		});

		const base = Date.now() + 600_000;
		const quietSchedule = await makeSchedule(seeded.place, "Quiet check", {
			spec: { kind: "once", atMs: base },
			timezone: "UTC",
			prompt: "Check for urgent alerts.",
			quietIfNothing: true,
		});
		const loudSchedule = await makeSchedule(seeded.place, "Briefing", {
			spec: { kind: "once", atMs: base + 10_000 },
			timezone: "UTC",
			prompt: "Morning briefing.",
			quietIfNothing: true,
		});
		const thirdSchedule = await makeSchedule(seeded.place, "Capped run", {
			spec: { kind: "once", atMs: base + 20_000 },
			timezone: "UTC",
			prompt: "Should be blocked by daily cap.",
		});

		const events: ScheduledRunEvent[] = [];
		await asServer(async (ctx) => {
			const scheduler = await ctx.get(Scheduler, {});
			const sub = await scheduler.ran.on(({ value }) => {
				events.push(value);
			}, ctx);
			try {
				const r1 = await scheduler.tick({ nowMs: base }, ctx);
				assert.equal(r1.fired, 1);
				assert.equal(r1.skippedByCap, 0);

				const r2 = await scheduler.tick({ nowMs: base + 10_000 }, ctx);
				assert.equal(r2.fired, 1);
				assert.equal(r2.skippedByCap, 0);

				// Daily cap (2) is now reached; 3rd schedule must not fire.
				const r3 = await scheduler.tick({ nowMs: base + 20_000 }, ctx);
				assert.equal(r3.fired, 0);
				assert.equal(r3.skippedByCap, 1);
			} finally {
				sub.stop();
			}
		});

		// Verify quietIfNothing NO_REPLY was recorded as suppressed.
		const quietState = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: quietSchedule }),
				"read",
			)!;
			return ref.lastRun.value;
		});
		assert.equal(quietState?.outcome, "suppressed");

		// Verify non-NO_REPLY quietIfNothing was recorded as sent.
		const loudState = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: loudSchedule }),
				"read",
			)!;
			return ref.lastRun.value;
		});
		assert.equal(loudState?.outcome, "sent");

		// Verify 3rd schedule was blocked with cap_reached and only 2 proactive inputs were sent.
		const cappedState = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(ScheduleKind.contract, { workspace: seeded.place, thing: thirdSchedule }),
				"read",
			)!;
			return ref.lastRun.value;
		});
		assert.equal(cappedState?.outcome, "cap_reached");
		assert.equal((await listProactiveEntries(seeded.session)).length, 2);

		// Verify SchedulerKind (Settings) surfaces capReached = true.
		const policyInSettings = await as(owner, async (ctx) => {
			const ref = withTicks(
				await ctx.get(SchedulerKind.contract, { workspace: seeded.place, thing: seeded.scheduler }),
				"read",
			)!;
			return {
				dailyCap: ref.dailyCap.value,
				sentToday: ref.sentToday.value,
				capReached: ref.capReached.value,
			};
		});
		assert.deepEqual(policyInSettings, { dailyCap: 2, sentToday: 2, capReached: true });

		// Verify Scheduler.ran emitted suppressed, sent, and cap_reached events for ROAM-9.
		assert.deepEqual(
			events.map((e) => e.outcome),
			["suppressed", "sent", "cap_reached"],
		);
		assert.deepEqual(t.errors, []);
	});

	it("lets the Assistant agent create, list, read, update, and remove reminders via its tools and blocks other workspaces", async () => {
		const seeded = await waitSeeded();
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

		// Security boundary: creating a schedule outside AssistantPlace / Assistant session is refused.
		await assert.rejects(() =>
			makeSchedule(pi, "Injected", {
				spec: { kind: "once", atMs: Date.now() + 60_000 },
				prompt: "Should not be allowed in Pi root.",
			}),
		);

		const script = [
			callAnswer("codemode", {
				code: [
					"const made = await tools.brettinternet__assistant__schedule__make({",
					'  name: "Dentist reminder",',
					'  spec: { kind: "once", inSeconds: 120 },',
					'  timezone: "America/Los_Angeles",',
					'  prompt: "Remind the owner to call the dentist.",',
					"});",
					'const listed = await tools.pi__things__workspace__things({ kind: "brettinternet__assistant__schedule" });',
					"const read = await tools.brettinternet__assistant__schedule__read({ schedule: made.schedule });",
					"await tools.brettinternet__assistant__schedule__update({ schedule: made.schedule, enabled: false });",
					"const afterUpdate = await tools.brettinternet__assistant__schedule__read({ schedule: made.schedule });",
					"const removed = await tools.pi__things__workspace__remove({ thing: made.schedule });",
					'const afterRemove = await tools.pi__things__workspace__things({ kind: "brettinternet__assistant__schedule" });',
					"return { schedule: made.schedule, listedCount: listed.rows.length, readEnabled: read.enabled, updatedEnabled: afterUpdate.enabled, removed: removed.removed, remainingCount: afterRemove.rows.length };",
				].join("\n"),
			}),
			"Created, inspected, disabled, and removed the dentist reminder.",
		];
		await setupModel(seeded.session, script);

		const answer = await asServer(async (root) => {
			const ws = await root.get(Workspace, { workspace: seeded.session });
			const activity = ws.activity!;
			const watch = await activity.watch(root);
			try {
				const before = (watch.value.summary as { answeredAt?: number } | null)?.answeredAt ?? 0;
				await (await root.get(Assistant, {})).send(
					{ text: "Test reminder tools", requestId: "req-tools-1", source: "Test" },
					root,
				);
				await until(
					activity,
					(current) => {
						const summary = current.summary as { busy?: number; answeredAt?: number; run?: string } | null;
						return (
							summary !== null &&
							summary.busy === 0 &&
							((summary.answeredAt ?? 0) > before || summary.run === "failed" || summary.run === "stopped")
						);
					},
					within("tool round-trip", root),
				);
				return (await root.get(SessionControl, { session: seeded.session })).answer({ entries: 10 }, root);
			} finally {
				watch.stop();
			}
		});

		assert.equal(answer.answers.at(-1)?.text, "Created, inspected, disabled, and removed the dentist reminder.");

		// Verify the schedule was removed from the session's things list.
		const remaining = await as(owner, async (ctx) => {
			const list = await ctx.get(ThingsList, {
				workspace: seeded.session,
				kind: ScheduleKind.name,
				from: "",
			});
			const rows = await until(list.list, () => true, within("schedule list", ctx));
			return rows.rows;
		});
		assert.equal(remaining.length, 0);
		assert.deepEqual(t.errors, []);
	});
});

describe("brettinternet.assistant hot-swap probe", () => {
	it(
		"retires every replaced generation cleanly across Apply without leaking timers",
		{ skip: BROWSER_SKIP },
		async () => {
			const report = await hotSwapProbe({ lane: "idle", plugins: [PLUGIN_DIR] }, context);
			assert.deepEqual([...report.retained, ...report.applyFailures], [], report.text);
		},
	);
});
