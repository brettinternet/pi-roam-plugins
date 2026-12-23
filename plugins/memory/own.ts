// Internal helpers shared across brettinternet.memory facets (not exported from package.json).

import { agentTool } from "@earendil-works/pi-roam/v1";
import { CORE_NOTE_KEYS, type CoreNotes, MemoryKind } from "./contract.ts";

/** Installed code-mode tool names for the Memory harness part. */
export const READ_CORE_TOOL = agentTool(MemoryKind.name, "read_core");
export const UPDATE_CORE_TOOL = agentTool(MemoryKind.name, "update_core");
export const SAVE_TOOL = agentTool(MemoryKind.name, "save");
export const SEARCH_TOOL = agentTool(MemoryKind.name, "search");
export const READ_TOOL = agentTool(MemoryKind.name, "read");
export const FORGET_TOOL = agentTool(MemoryKind.name, "forget");

/** Empty core notes baseline. */
export const EMPTY_CORE_NOTES: CoreNotes = {
	profile: "",
	preferences: "",
	projects: "",
	people: "",
	notifications: "",
};

const PROMPT_HEADER = "Curated long-term memory (core notes):";
const TRUNCATED_SUFFIX = "\n…[truncated]";

/**
 * Renders core notes into a single deterministic prompt section strictly bounded by `budget` characters.
 * Pure function of `(core, budget)`: produces byte-identical output across requests when no note changed.
 */
export function renderMemoryPrompt(core: CoreNotes, budget: number): string {
	if (budget <= 0) return "";
	const sections: string[] = [];
	for (const key of CORE_NOTE_KEYS) {
		const text = core[key].trim();
		if (text.length === 0) continue;
		sections.push(`## ${key}\n${text}`);
	}
	if (sections.length === 0) return "";
	const full = `${PROMPT_HEADER}\n\n${sections.join("\n\n")}`;
	if (full.length <= budget) return full;
	if (budget <= TRUNCATED_SUFFIX.length) return full.slice(0, budget);
	return `${full.slice(0, budget - TRUNCATED_SUFFIX.length)}${TRUNCATED_SUFFIX}`;
}
