// Server-side public contract for brettinternet.assistant: seeding state and proactive send wrapper.

import {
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
import { assistantPlugin } from "./plugin.ts";

/** Identifiers of the seeded private Assistant place, its session, and its persona instructions thing. */
export const AssistantSeeded = obj({
	place: WorkspaceId,
	session: SessionId,
	persona: InstructionsId,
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
