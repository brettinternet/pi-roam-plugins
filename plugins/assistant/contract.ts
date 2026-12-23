// Public contract for brettinternet.assistant: workspace kind, default persona, proactive entry kind,
// schedule thing kind, and scheduler policy thing kind.

import {
	arr,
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

/** Maximum allowed request body size in bytes for inbound event and ntfy webhooks. */
export const EVENT_BODY_MAX_BYTES = 16 * 1024;

/** Default maximum immediate events per source per UTC hour before excess events are held. */
export const DEFAULT_MAX_PER_SOURCE_PER_HOUR = 20;

/** Default maximum immediate events across all sources per UTC day before excess events are held. */
export const DEFAULT_MAX_TOTAL_PER_DAY = 100;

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
	flushDigest: opt(bool()),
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
		flushDigest: bool(),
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
			gives: ["spec", "timezone", "prompt", "quietIfNothing", "flushDigest", "enabled", "nextRunAt", "lastRun"],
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
		flushDigest: opt(bool()),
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

/** Urgency level attached to an inbound external event. */
export const EventUrgency = oneOf("low", "normal", "high");

/** Urgency level attached to an inbound external event (see `EventUrgency`). */
export type EventUrgency = Static<typeof EventUrgency>;

/** Routing action selected by the first matching rule or the default action. */
export const EventAction = oneOf("immediate", "digest", "drop");

/** Routing action selected by the first matching rule or the default action (see `EventAction`). */
export type EventAction = Static<typeof EventAction>;

/** One ordered event routing rule (first match wins). Omitted match fields act as wildcards. */
export const EventRule = obj({
	source: opt(str({ min: 1, max: 80 })),
	kind: opt(str({ min: 1, max: 80 })),
	urgency: opt(EventUrgency),
	tag: opt(str({ min: 1, max: 80 })),
	action: EventAction,
});

/** One ordered event routing rule (see `EventRule`). */
export type EventRule = Static<typeof EventRule>;

/** Quiet-hours window evaluated in an IANA timezone (`start` and `end` as `HH:MM`). */
export const QuietHoursConfig = obj({
	enabled: bool(),
	start: str({ min: 5, max: 5 }),
	end: str({ min: 5, max: 5 }),
	timezone: str({ min: 1, max: 100 }),
});

/** Quiet-hours window configuration (see `QuietHoursConfig`). */
export type QuietHoursConfig = Static<typeof QuietHoursConfig>;

/** Partial update accepted by `EventSourceKind.update`. */
export const EventSourceUpdateInput = obj({
	slug: opt(str({ min: 1, max: 80 })),
	enabled: opt(bool()),
	cooldownSeconds: opt(int({ min: 0, max: 86_400 })),
});

/** Partial update accepted by `EventSourceKind.update` (see `EventSourceUpdateInput`). */
export type EventSourceUpdateInput = Static<typeof EventSourceUpdateInput>;

/**
 * An authenticated external event source living in the Assistant place.
 * Bearer tokens are generated on the server, kept encrypted in Roam's Secrets vault, and never stored in state.
 */
export const EventSourceKind = assistantPlugin.thing("event-source", {
	version: 1,
	make: { atLeast: editor },
	state: {
		slug: str(),
		enabled: bool(),
		cooldownSeconds: int({ min: 0 }),
		hasToken: bool(),
		tokenUpdatedAt: union([int({ min: 0 }), nul()]),
		lastEventAt: union([int({ min: 0 }), nul()]),
		sentThisHour: int({ min: 0 }),
	},
	methods: {
		/** Updates source metadata, enabled flag, or per-source cooldown. */
		update: method(EventSourceUpdateInput),
		/** Generates a fresh 256-bit bearer token, stores it in Roam's Secrets vault, and returns it once. */
		rotateToken: method(obj({}), obj({ token: str() })),
		/** Removes the source's bearer token from Roam's Secrets vault. */
		revokeToken: method(obj({})),
	},
	ticks: {
		read: {
			label: messages.message("tickEventSourceRead"),
			gives: ["slug", "enabled", "cooldownSeconds", "hasToken", "tokenUpdatedAt", "lastEventAt", "sentThisHour"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEventSourceEdit"),
			for: "people",
			gives: ["read", "update", "rotateToken", "revokeToken"],
			atLeast: editor,
		},
	},
	input: obj({
		slug: opt(str({ min: 1, max: 80 })),
		enabled: opt(bool()),
		cooldownSeconds: opt(int({ min: 0, max: 86_400 })),
	}),
});

/** An event source thing's branded identifier. */
export type EventSourceId = IdOf<typeof EventSourceKind>;
export const EventSourceId = str<EventSourceId>();

/** Partial update accepted by `EventRouterKind.update`. */
export const EventRouterUpdateInput = obj({
	rules: opt(arr(EventRule, { max: 200 })),
	defaultAction: opt(EventAction),
	quietHours: opt(QuietHoursConfig),
	maxPerSourcePerHour: opt(int({ min: 0, max: 10_000 })),
	maxTotalPerDay: opt(int({ min: 0, max: 100_000 })),
	failOpenHighUrgency: opt(bool()),
});

/** Partial update accepted by `EventRouterKind.update` (see `EventRouterUpdateInput`). */
export type EventRouterUpdateInput = Static<typeof EventRouterUpdateInput>;

/**
 * Singleton event routing, quiet hours, and rate-cap settings thing seeded into the Assistant place.
 * Omitting `make` keeps creation server-only.
 */
export const EventRouterKind = assistantPlugin.thing("event-router", {
	version: 1,
	state: {
		rules: arr(EventRule),
		defaultAction: EventAction,
		quietHours: QuietHoursConfig,
		maxPerSourcePerHour: int({ min: 0 }),
		maxTotalPerDay: int({ min: 0 }),
		failOpenHighUrgency: bool(),
		sentToday: int({ min: 0 }),
		dayKey: str(),
		queuedCount: int({ min: 0 }),
	},
	methods: {
		/** Updates routing rules, default action, quiet hours, or runaway rate caps. */
		update: method(EventRouterUpdateInput),
	},
	ticks: {
		read: {
			label: messages.message("tickEventRouterRead"),
			gives: [
				"rules",
				"defaultAction",
				"quietHours",
				"maxPerSourcePerHour",
				"maxTotalPerDay",
				"failOpenHighUrgency",
				"sentToday",
				"dayKey",
				"queuedCount",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEventRouterEdit"),
			for: "people",
			gives: ["read", "update"],
			atLeast: editor,
		},
	},
	input: obj({}),
});

/** The event router settings thing's branded identifier. */
export type EventRouterId = IdOf<typeof EventRouterKind>;
export const EventRouterId = str<EventRouterId>();
