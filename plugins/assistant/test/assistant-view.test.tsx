// Page stand-in tests for brettinternet.assistant verifying the proactive transcript entry renderer,
// ScheduleSettings, and SchedulerSettings (including daily cap state surfacing).

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry, useThing } from "@earendil-works/pi-roam/v1/web";
import { EntryRenderers } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import {
	AssistantInput,
	type AssistantInputData,
	type EventAction,
	EventRouterKind,
	type EventRule,
	EventSourceKind,
	type QuietHoursConfig,
	ScheduleKind,
	type ScheduleLastRun,
	SchedulerKind,
	type ScheduleSpec,
	type ScheduleUpdateInput,
} from "../contract.ts";
import {
	EVENT_ROUTER_SETTINGS_READ,
	EVENT_SOURCE_SETTINGS_READ,
	EventRouterSettings,
	EventSourceSettings,
} from "../event-settings.tsx";
import {
	SCHEDULE_SETTINGS_READ,
	SCHEDULER_SETTINGS_READ,
	SchedulerSettings,
	ScheduleSettings,
} from "../schedule-settings.tsx";
import webFacet from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.workspace("assistant-session") as SessionId;
const conversation = "1" as ConversationKey;
const scheduleId = ids.thing("sched-1", ScheduleKind);
const schedulerId = ids.thing("scheduler-1", SchedulerKind);
const eventSourceId = ids.thing("source-1", EventSourceKind);
const eventRouterId = ids.thing("router-1", EventRouterKind);
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

function RenderedEntry({ data }: { readonly data: AssistantInputData }) {
	const renderers = useRegistry(EntryRenderers);
	const renderer = renderers?.get(AssistantInput.kind)?.value;
	if (renderer === undefined) return <div data-missing-renderer="" />;
	const Component = renderer.component;
	return (
		<Component
			committed={undefined}
			conversation={conversation}
			entry={{ kind: AssistantInput.kind, data }}
			session={session}
		/>
	);
}

function RenderedScheduleSettings() {
	const hold = useThing(ScheduleKind, pi, scheduleId, SCHEDULE_SETTINGS_READ);
	return hold.kind === "ready" ? (
		<ScheduleSettings
			held={hold.held}
			kept={null}
			readOnly={false}
			route={NO_ROUTE}
			thing={scheduleId}
			workspace={pi}
		/>
	) : null;
}

function RenderedSchedulerSettings() {
	const hold = useThing(SchedulerKind, pi, schedulerId, SCHEDULER_SETTINGS_READ);
	return hold.kind === "ready" ? (
		<SchedulerSettings
			held={hold.held}
			kept={null}
			readOnly={false}
			route={NO_ROUTE}
			thing={schedulerId}
			workspace={pi}
		/>
	) : null;
}

function RenderedEventSourceSettings() {
	const hold = useThing(EventSourceKind, pi, eventSourceId, EVENT_SOURCE_SETTINGS_READ);
	return hold.kind === "ready" ? (
		<EventSourceSettings
			held={hold.held}
			kept={null}
			readOnly={false}
			route={NO_ROUTE}
			thing={eventSourceId}
			workspace={pi}
		/>
	) : null;
}

function RenderedEventRouterSettings() {
	const hold = useThing(EventRouterKind, pi, eventRouterId, EVENT_ROUTER_SETTINGS_READ);
	return hold.kind === "ready" ? (
		<EventRouterSettings
			held={hold.held}
			kept={null}
			readOnly={false}
			route={NO_ROUTE}
			thing={eventRouterId}
			workspace={pi}
		/>
	) : null;
}

let page: PageStandIns | undefined;

afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

describe("AssistantInputBody", () => {
	it("registers and renders AssistantInput with an explicit source label", async () => {
		page = await pageStandIns(
			{
				tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root" },
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
			},
			context,
		);
		page.render(<RenderedEntry data={{ text: "Morning briefing ready.", source: "Schedule" }} />);
		await waitFor(() => assert.ok(document.querySelector("[data-assistant-input]") !== null));
		assert.equal(document.querySelector("[data-assistant-source]")?.textContent, "Schedule");
		assert.equal(document.querySelector("[data-assistant-text]")?.textContent, "Morning briefing ready.");
		assert.deepEqual(page.errors, []);
	});

	it("falls back to the localized proactive tag when source is omitted", async () => {
		page = await pageStandIns(
			{
				tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root" },
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
			},
			context,
		);
		page.render(<RenderedEntry data={{ text: "Check your calendar." }} />);
		await waitFor(() => assert.ok(document.querySelector("[data-assistant-input]") !== null));
		assert.equal(document.querySelector("[data-assistant-source]")?.textContent, "Proactive");
		assert.equal(document.querySelector("[data-assistant-text]")?.textContent, "Check your calendar.");
		assert.deepEqual(page.errors, []);
	});
});

describe("ScheduleSettings", () => {
	it("lets the owner edit a schedule, disable it, and see suppressed last-run status", async () => {
		const spec = standInValue<ScheduleSpec>({ kind: "cron", expr: "0 8 * * *" });
		const timezone = standInValue<string>("America/Los_Angeles");
		const prompt = standInValue<string>("Morning briefing.");
		const quiet = standInValue<boolean>(true);
		const flushDigest = standInValue<boolean>(false);
		const enabled = standInValue<boolean>(true);
		const nextRunAt = standInValue<number | null>(Date.parse("2026-03-08T15:00:00Z"));
		const lastRun = standInValue<ScheduleLastRun | null>({
			dueAt: Date.parse("2026-03-07T16:00:00Z"),
			firedAt: Date.parse("2026-03-07T16:00:01Z"),
			outcome: "suppressed",
			requestId: "schedule:sched-1:1",
		});

		const updates: ScheduleUpdateInput[] = [];
		page = await pageStandIns(
			{
				tree: {
					workspace: pi,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [{ thing: scheduleId, kind: ScheduleKind.name, name: "Briefing", ticks: ["read", "edit"] }],
				},
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
				serve: [
					standIn(ScheduleKind, ({ self }) => ({
						spec: () => spec.watch(self),
						timezone: () => timezone.watch(self),
						prompt: () => prompt.watch(self),
						quietIfNothing: () => quiet.watch(self),
						flushDigest: () => flushDigest.watch(self),
						enabled: () => enabled.watch(self),
						nextRunAt: () => nextRunAt.watch(self),
						lastRun: () => lastRun.watch(self),
						update: async (patch) => {
							updates.push(patch);
							if (patch.spec !== undefined) spec.set(patch.spec);
							if (patch.timezone !== undefined) timezone.set(patch.timezone);
							if (patch.prompt !== undefined) prompt.set(patch.prompt);
							if (patch.quietIfNothing !== undefined) quiet.set(patch.quietIfNothing);
							if (patch.enabled !== undefined) enabled.set(patch.enabled);
							return null;
						},
					})),
				],
			},
			context,
		);

		page.render(<RenderedScheduleSettings />);
		await waitFor(() => assert.ok(document.querySelector("[data-schedule-settings]") !== null));
		assert.equal(
			document.querySelector("[data-schedule-last-run]")?.getAttribute("data-schedule-last-run"),
			"suppressed",
		);

		// Disable the schedule via the Enabled switch.
		const toggle = document.querySelector<HTMLElement>("[data-schedule-enabled]")!;
		await page.user.click(toggle);
		await waitFor(() => assert.equal(enabled.value, false));

		// Edit prompt and save.
		const promptInput = document.querySelector<HTMLTextAreaElement>("[data-schedule-prompt-input]")!;
		await page.user.clear(promptInput);
		await page.user.type(promptInput, "Updated briefing.");
		await page.user.click(document.querySelector<HTMLButtonElement>("[data-schedule-save]")!);
		await waitFor(() => assert.equal(prompt.value, "Updated briefing."));

		assert.equal(updates.length, 2);
		assert.deepEqual(page.errors, []);
	});
});

describe("SchedulerSettings", () => {
	it("surfaces daily cap state and lets the owner update the cap", async () => {
		const dailyCap = standInValue<number>(2);
		const sentToday = standInValue<number>(2);
		const dayKey = standInValue<string>("2026-12-23");
		const capReached = standInValue<boolean>(true);

		page = await pageStandIns(
			{
				tree: {
					workspace: pi,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [{ thing: schedulerId, kind: SchedulerKind.name, name: "Scheduler", ticks: ["read", "edit"] }],
				},
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
				serve: [
					standIn(SchedulerKind, ({ self }) => ({
						dailyCap: () => dailyCap.watch(self),
						sentToday: () => sentToday.watch(self),
						dayKey: () => dayKey.watch(self),
						capReached: () => capReached.watch(self),
						setDailyCap: async ({ dailyCap: next }) => {
							dailyCap.set(next);
							capReached.set(sentToday.value >= next);
							return null;
						},
					})),
				],
			},
			context,
		);

		page.render(<RenderedSchedulerSettings />);
		await waitFor(() => assert.ok(document.querySelector("[data-scheduler-cap-reached]") !== null));
		assert.ok(document.querySelector("[data-scheduler-usage]")?.textContent?.includes("2 / 2"));

		// Raising the cap clears the cap-reached notice.
		const capInput = document.querySelector<HTMLInputElement>("[data-scheduler-daily-cap]")!;
		await page.user.clear(capInput);
		await page.user.type(capInput, "10");
		await page.user.tab();
		await waitFor(() => assert.equal(dailyCap.value, 10));
		await waitFor(() => assert.equal(document.querySelector("[data-scheduler-cap-reached]"), null));
		assert.deepEqual(page.errors, []);
	});
});

describe("EventSourceSettings", () => {
	it("generates a bearer token once and updates cooldown", async () => {
		const slug = standInValue<string>("monitor");
		const enabled = standInValue<boolean>(true);
		const cooldownSeconds = standInValue<number>(0);
		const hasToken = standInValue<boolean>(false);
		const tokenUpdatedAt = standInValue<number | null>(null);
		const lastEventAt = standInValue<number | null>(null);
		const sentThisHour = standInValue<number>(0);

		page = await pageStandIns(
			{
				tree: {
					workspace: pi,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [{ thing: eventSourceId, kind: EventSourceKind.name, name: "Monitor", ticks: ["read", "edit"] }],
				},
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
				serve: [
					standIn(EventSourceKind, ({ self }) => ({
						slug: () => slug.watch(self),
						enabled: () => enabled.watch(self),
						cooldownSeconds: () => cooldownSeconds.watch(self),
						hasToken: () => hasToken.watch(self),
						tokenUpdatedAt: () => tokenUpdatedAt.watch(self),
						lastEventAt: () => lastEventAt.watch(self),
						sentThisHour: () => sentThisHour.watch(self),
						update: async (patch) => {
							if (patch.slug !== undefined) slug.set(patch.slug);
							if (patch.enabled !== undefined) enabled.set(patch.enabled);
							if (patch.cooldownSeconds !== undefined) cooldownSeconds.set(patch.cooldownSeconds);
							return null;
						},
						rotateToken: async () => {
							hasToken.set(true);
							tokenUpdatedAt.set(Date.now());
							return { token: "example-placeholder-token" };
						},
						revokeToken: async () => {
							hasToken.set(false);
							return null;
						},
					})),
				],
			},
			context,
		);

		page.render(<RenderedEventSourceSettings />);
		await waitFor(() => assert.ok(document.querySelector("[data-event-source-settings]") !== null));
		assert.equal(
			document.querySelector("[data-event-source-token-status]")?.getAttribute("data-event-source-token-status"),
			"missing",
		);

		await page.user.click(document.querySelector<HTMLButtonElement>("[data-event-source-rotate]")!);
		await waitFor(() => assert.ok(document.querySelector("[data-event-source-token-reveal]") !== null));
		assert.equal(
			document.querySelector("[data-event-source-token-status]")?.getAttribute("data-event-source-token-status"),
			"present",
		);

		const cooldownInput = document.querySelector<HTMLInputElement>("[data-event-source-cooldown-input]")!;
		await page.user.clear(cooldownInput);
		await page.user.type(cooldownInput, "120");
		await page.user.click(document.querySelector<HTMLButtonElement>("[data-event-source-save]")!);
		await waitFor(() => assert.equal(cooldownSeconds.value, 120));
		assert.deepEqual(page.errors, []);
	});
});

describe("EventRouterSettings", () => {
	it("lets the owner add a routing rule and update rate caps", async () => {
		const rules = standInValue<EventRule[]>([]);
		const defaultAction = standInValue<EventAction>("immediate");
		const quietHours = standInValue<QuietHoursConfig>({
			enabled: false,
			start: "22:00",
			end: "07:00",
			timezone: "UTC",
		});
		const maxPerSourcePerHour = standInValue<number>(20);
		const maxTotalPerDay = standInValue<number>(100);
		const failOpenHighUrgency = standInValue<boolean>(true);
		const sentToday = standInValue<number>(3);
		const dayKey = standInValue<string>("2026-12-23");
		const queuedCount = standInValue<number>(2);

		page = await pageStandIns(
			{
				tree: {
					workspace: pi,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [{ thing: eventRouterId, kind: EventRouterKind.name, name: "Events", ticks: ["read", "edit"] }],
				},
				builtIns: ["things", "transcript", "mentions", "preferences"],
				facets: [{ name: "brettinternet.assistant", facet: webFacet }],
				serve: [
					standIn(EventRouterKind, ({ self }) => ({
						rules: () => rules.watch(self),
						defaultAction: () => defaultAction.watch(self),
						quietHours: () => quietHours.watch(self),
						maxPerSourcePerHour: () => maxPerSourcePerHour.watch(self),
						maxTotalPerDay: () => maxTotalPerDay.watch(self),
						failOpenHighUrgency: () => failOpenHighUrgency.watch(self),
						sentToday: () => sentToday.watch(self),
						dayKey: () => dayKey.watch(self),
						queuedCount: () => queuedCount.watch(self),
						update: async (patch) => {
							if (patch.rules !== undefined) rules.set(patch.rules);
							if (patch.defaultAction !== undefined) defaultAction.set(patch.defaultAction);
							if (patch.quietHours !== undefined) quietHours.set(patch.quietHours);
							if (patch.maxPerSourcePerHour !== undefined) maxPerSourcePerHour.set(patch.maxPerSourcePerHour);
							if (patch.maxTotalPerDay !== undefined) maxTotalPerDay.set(patch.maxTotalPerDay);
							if (patch.failOpenHighUrgency !== undefined) failOpenHighUrgency.set(patch.failOpenHighUrgency);
							return null;
						},
					})),
				],
			},
			context,
		);

		page.render(<RenderedEventRouterSettings />);
		await waitFor(() => assert.ok(document.querySelector("[data-event-router-settings]") !== null));
		assert.ok(document.querySelector("[data-event-router-usage]")?.textContent?.includes("2 queued in digest"));

		await page.user.click(document.querySelector<HTMLButtonElement>("[data-event-rule-add]")!);
		const hourlyInput = document.querySelector<HTMLInputElement>("[data-event-cap-hourly]")!;
		await page.user.clear(hourlyInput);
		await page.user.type(hourlyInput, "5");
		await page.user.click(document.querySelector<HTMLButtonElement>("[data-event-router-save]")!);
		await waitFor(() => assert.equal(rules.value.length, 1));
		assert.equal(maxPerSourcePerHour.value, 5);
		assert.deepEqual(page.errors, []);
	});
});
