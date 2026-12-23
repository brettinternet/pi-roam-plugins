// Public contract for brettinternet.assistant: workspace kind, default persona, proactive entry kind,
// schedule thing kind, and scheduler policy thing kind.

import {
	bool,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { assistantPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Default persona seeded into the Assistant place's `pi.prompt.instructions` thing. */
export const DEFAULT_PERSONA =
	"You are a concise, thoughtful personal assistant. Keep replies clear, direct, and actionable.";

/** Exact reply token signaling a `quietIfNothing` scheduled run has nothing to report. */
export const NO_REPLY_TOKEN = "NO_REPLY";

/** Instruction appended to a `quietIfNothing` schedule's prompt when firing. */
export const QUIET_IF_NOTHING_INSTRUCTION = `If nothing needs the owner's attention, reply with exactly: ${NO_REPLY_TOKEN}`;

/** Default maximum automated scheduled sends per UTC day before the runaway guard trips. */
export const DEFAULT_DAILY_CAP = 50;

/**
 * Private workspace kind holding the personal Assistant session and its locked-down settings.
 * Omitting `make` keeps creation server-only so the plugin seeds exactly one place per Pi.
 */
export const AssistantPlace = assistantPlugin.workspace("place", {
	leaf: false,
	input: obj({}),
	showsThings: true,
});

/** Data carried by a proactive input placed in the Assistant session transcript. */
export type AssistantInputData = {
	readonly text: string;
	readonly source?: string;
};

/** Transcript entry kind for proactive inputs authored by the assistant plugin. */
export const AssistantInput = assistantPlugin.entry<AssistantInputData>("input");

/** 5-field cron schedule specification evaluated in the schedule's IANA timezone. */
export const CronSpec = obj({
	kind: lit("cron"),
	expr: str({ min: 1, max: 120 }),
});

/** Fixed-interval schedule specification in elapsed milliseconds anchored at `anchorMs`. */
export const IntervalSpec = obj({
	kind: lit("interval"),
	everyMs: int({ min: 1_000, max: 31_536_000_000 }),
	anchorMs: int({ min: 0 }),
});

/** One-shot schedule specification firing once at UTC epoch `atMs`. */
export const OnceSpec = obj({
	kind: lit("once"),
	atMs: int({ min: 0 }),
});

/** Discriminated schedule timing specification. */
export const ScheduleSpec = union([CronSpec, IntervalSpec, OnceSpec]);

/** Discriminated schedule timing specification (see `ScheduleSpec`). */
export type ScheduleSpec = Static<typeof ScheduleSpec>;

/** Outcome recorded for a scheduled run. */
export const ScheduleRunOutcome = oneOf("sent", "suppressed", "failed", "cap_reached");

/** Outcome recorded for a scheduled run (see `ScheduleRunOutcome`). */
export type ScheduleRunOutcome = Static<typeof ScheduleRunOutcome>;

/** Summary of the most recent firing attempt for a schedule. */
export const ScheduleLastRun = obj({
	dueAt: int({ min: 0 }),
	firedAt: int({ min: 0 }),
	outcome: ScheduleRunOutcome,
	requestId: str(),
	error: opt(str()),
});

/** Summary of the most recent firing attempt for a schedule (see `ScheduleLastRun`). */
export type ScheduleLastRun = Static<typeof ScheduleLastRun>;

/** Partial update accepted by `ScheduleKind.update`. */
export const ScheduleUpdateInput = obj({
	spec: opt(ScheduleSpec),
	timezone: opt(str({ min: 1, max: 100 })),
	prompt: opt(str({ min: 1, max: SAID_MAX })),
	quietIfNothing: opt(bool()),
	enabled: opt(bool()),
});

/** Partial update accepted by `ScheduleKind.update` (see `ScheduleUpdateInput`). */
export type ScheduleUpdateInput = Static<typeof ScheduleUpdateInput>;

/**
 * A scheduled prompt or reminder thing living in the Assistant place or session.
 * Both the owner (in Settings) and the Assistant agent (via its tools) can create, edit, disable, or remove one.
 */
export const ScheduleKind = assistantPlugin.thing("schedule", {
	version: 1,
	make: { atLeast: editor },
	state: {
		spec: ScheduleSpec,
		timezone: str(),
		prompt: str(),
		quietIfNothing: bool(),
		enabled: bool(),
		nextRunAt: union([int({ min: 0 }), nul()]),
		lastRun: union([ScheduleLastRun, nul()]),
	},
	methods: {
		/** Updates any subset of the schedule's configuration and recomputes `nextRunAt`. */
		update: method(ScheduleUpdateInput),
	},
	ticks: {
		read: {
			label: messages.message("tickScheduleRead"),
			gives: ["spec", "timezone", "prompt", "quietIfNothing", "enabled", "nextRunAt", "lastRun"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickScheduleEdit"),
			gives: ["read", "update"],
			atLeast: editor,
		},
	},
	input: obj({
		spec: ScheduleSpec,
		timezone: opt(str({ min: 1, max: 100 })),
		prompt: str({ min: 1, max: SAID_MAX }),
		quietIfNothing: opt(bool()),
		enabled: opt(bool()),
	}),
});

/** A schedule thing's branded identifier. */
export type ScheduleId = IdOf<typeof ScheduleKind>;
export const ScheduleId = str<ScheduleId>();

/**
 * Singleton scheduler settings thing seeded into the Assistant place so the owner can configure the daily
 * automated send cap and see live cap state in Settings. Omitting `make` keeps creation server-only.
 */
export const SchedulerKind = assistantPlugin.thing("scheduler", {
	version: 1,
	state: {
		dailyCap: int({ min: 0 }),
		sentToday: int({ min: 0 }),
		dayKey: str(),
		capReached: bool(),
	},
	methods: {
		/** Sets the maximum automated scheduled sends allowed per UTC day. */
		setDailyCap: method(obj({ dailyCap: int({ min: 0, max: 10_000 }) })),
	},
	ticks: {
		read: {
			label: messages.message("tickSchedulerRead"),
			gives: ["dailyCap", "sentToday", "dayKey", "capReached"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickSchedulerEdit"),
			for: "people",
			gives: ["read", "setDailyCap"],
			atLeast: editor,
		},
	},
	input: obj({
		dailyCap: opt(int({ min: 0, max: 10_000 })),
	}),
});

/** The scheduler settings thing's branded identifier. */
export type SchedulerId = IdOf<typeof SchedulerKind>;
export const SchedulerId = str<SchedulerId>();
