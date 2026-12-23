// Server-side public contract for brettinternet.assistant: seeding state, proactive send wrapper, and scheduler.

import {
	bool,
	event,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { InstructionsId } from "@earendil-works/pi-roam/v1/prompt";
import { SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { EventRouterId, ScheduleId, ScheduleRunOutcome, SchedulerId } from "./contract.ts";
import { assistantPlugin } from "./plugin.ts";

/** Identifiers of the seeded private Assistant place, its session, its persona, scheduler, and event router things. */
export const AssistantSeeded = obj({
	place: WorkspaceId,
	session: SessionId,
	persona: InstructionsId,
	scheduler: SchedulerId,
	eventRouter: EventRouterId,
});

/** Identifiers of the seeded Assistant resources (see `AssistantSeeded`). */
export type AssistantSeeded = Static<typeof AssistantSeeded>;

/** Arguments for placing a proactive input into the Assistant session. */
export const AssistantSendInput = obj({
	text: str({ min: 1, max: SAID_MAX }),
	requestId: str({ min: 1, max: 200 }),
	source: opt(str({ min: 1, max: 80 })),
	whenBusy: opt(oneOf("steer", "followUp")),
});

/** Arguments for placing a proactive input into the Assistant session (see `AssistantSendInput`). */
export type AssistantSendInput = Static<typeof AssistantSendInput>;

/**
 * Server-only local object managing the seeded private Assistant session and proactive sends.
 * Later plugins (schedules, webhooks, delivery, memory) call `Assistant.send` and read `Assistant.seeded`.
 */
export const Assistant = assistantPlugin.local("assistant", {
	version: 1,
	params: {},
	members: {
		/** Seeded IDs once ready, or `null` while initial seeding is still in progress. */
		seeded: union([AssistantSeeded, nul()]),
		/** Ensures the private Assistant place and session exist (idempotent) and returns their IDs. */
		ensureSeeded: method(obj({}), AssistantSeeded),
		/** Places a proactive input into the Assistant session, deduplicated by `requestId`. */
		send: method(AssistantSendInput, obj({ session: SessionId })),
	},
});

/** Event emitted after a scheduled run completes or is blocked by the daily cap. */
export const ScheduledRunEvent = obj({
	schedule: ScheduleId,
	name: str(),
	dueAt: int({ min: 0 }),
	firedAt: int({ min: 0 }),
	requestId: str(),
	quietIfNothing: bool(),
	outcome: ScheduleRunOutcome,
	answerText: opt(str()),
	error: opt(str()),
});

/** Event emitted after a scheduled run completes or is blocked by the daily cap (see `ScheduledRunEvent`). */
export type ScheduledRunEvent = Static<typeof ScheduledRunEvent>;

/** Current scheduler timer and daily-cap status. */
export const SchedulerStatus = obj({
	dailyCap: int({ min: 0 }),
	sentToday: int({ min: 0 }),
	dayKey: str(),
	capReached: bool(),
	running: bool(),
	generation: int({ min: 0 }),
});

/** Current scheduler timer and daily-cap status (see `SchedulerStatus`). */
export type SchedulerStatus = Static<typeof SchedulerStatus>;

/**
 * Server-only local object running the schedule timer, enforcing the daily automated send cap,
 * and emitting `ran` events (consumed by delivery/doorbell plugins such as ROAM-9).
 */
export const Scheduler = assistantPlugin.local("scheduler-service", {
	version: 1,
	params: {},
	members: {
		/** Live scheduler and daily cap status. */
		status: SchedulerStatus,
		/** Emitted when a scheduled run finishes (`sent`, `suppressed`, `failed`, or `cap_reached`). */
		ran: event(ScheduledRunEvent),
		/** Evaluates due schedules at `nowMs` (default `Date.now()`) and awaits their completion. */
		tick: method(
			obj({ nowMs: opt(int({ min: 0 })) }),
			obj({ fired: int({ min: 0 }), skippedByCap: int({ min: 0 }) }),
		),
	},
});

/**
 * Server-only local object managing inbound event digest flushing.
 * Invoked by `Scheduler` when a `flushDigest` schedule fires, or directly by server callers.
 */
export const EventIngest = assistantPlugin.local("event-ingest", {
	version: 1,
	params: {},
	members: {
		/**
		 * Drains the queued digest events and places one delimited input into the Assistant session.
		 * Sends nothing when the queue is empty.
		 */
		flushDigest: method(
			obj({
				requestId: opt(str({ min: 1, max: 200 })),
				prompt: opt(str({ max: SAID_MAX })),
				nowMs: opt(int({ min: 0 })),
			}),
			obj({
				flushed: int({ min: 0 }),
				sent: bool(),
				requestId: opt(str()),
			}),
		),
	},
});
