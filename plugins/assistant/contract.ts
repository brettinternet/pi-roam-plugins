// Public contract for brettinternet.assistant: workspace kind, default persona, and proactive transcript entry kind.

import { obj } from "@earendil-works/pi-roam/v1";
import { assistantPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Default persona seeded into the Assistant place's `pi.prompt.instructions` thing. */
export const DEFAULT_PERSONA =
	"You are a concise, thoughtful personal assistant. Keep replies clear, direct, and actionable.";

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
