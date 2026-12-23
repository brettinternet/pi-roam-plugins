// Worker facet for brettinternet.memory: renders core memory into the agent's prompt and exposes memory tools
// only while a Memory thing is held with Read and enabled at the session's place.

import {
	arr,
	bool,
	type Context,
	defineFacet,
	described,
	forbidden,
	int,
	obj,
	opt,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { PromptSection } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	type HarnessTool,
	type HeldThing,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CoreNoteKey,
	CoreNotes,
	type MemoryId,
	MemoryKind,
	NoteId,
	Provenance,
	RecallNote,
	RecallSearchHit,
} from "./contract.ts";
import {
	FORGET_TOOL,
	READ_CORE_TOOL,
	READ_TOOL,
	renderMemoryPrompt,
	SAVE_TOOL,
	SEARCH_TOOL,
	UPDATE_CORE_TOOL,
} from "./own.ts";

type Held = HeldThing<typeof MemoryKind>;

const MEMORY_DESCRIPTION =
	"Long-term memory across sessions: read/update curated core notes (profile, preferences, projects, people, " +
	"notifications) and save/search/read/forget dated recall notes.";

const MEMORY_INSTRUCTIONS = [
	"Use curated core notes for durable facts about the user (profile, preferences, projects, people, notifications).",
	"Core notes are automatically included in your system prompt at the start of every session.",
	"When the user asks you to remember a durable preference or rule, call update_core (if permitted here) or save a recall note.",
	"Use recall notes (save, search, read, forget) for dated facts, decisions, and observations.",
	"Always set provenance accurately on save: user_stated (user told you directly), external_observed (from external sources), or inferred.",
	"When a newer fact replaces an older recall note, pass supersedesId so the outdated note stops surfacing in default search.",
].join("\n");

export default defineFacet((_host, self) => {
	let nearestNow: MemoryId | undefined;
	const inEffect = (thing: MemoryId) => thing === nearestNow;

	thingHarness(self, MemoryKind, (things) => {
		const nearest = things.at(-1);
		nearestNow = nearest?.thing;
		const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
		if (nearest === undefined || read === undefined || !read.enabled.value) {
			return {};
		}

		const write = withTicks(nearest.ref, "write");
		const tools: HarnessTool[] = [
			readCoreTool(nearest, inEffect),
			searchTool(nearest, inEffect),
			readTool(nearest, inEffect),
		];
		if (write !== undefined) {
			tools.push(updateCoreTool(nearest, inEffect), saveTool(nearest, inEffect), forgetTool(nearest, inEffect));
		}

		const SECTION_WRAPPER_CHARS = "<memory>\n\n</memory>".length;
		const prompt: PromptSection = {
			key: "memory",
			render: () => {
				const liveRead = nearest.ref.state.value.kind === "live" ? withTicks(nearest.ref, "read") : undefined;
				if (liveRead === undefined || !liveRead.enabled.value) return undefined;
				const contentBudget = Math.max(0, liveRead.budget.value - SECTION_WRAPPER_CHARS);
				const rendered = renderMemoryPrompt(liveRead.core.value, contentBudget);
				return rendered.length > 0 ? rendered : undefined;
			},
		};

		return {
			description: MEMORY_DESCRIPTION,
			instructions: MEMORY_INSTRUCTIONS,
			prompt: [prompt],
			tools,
			again: againAll(
				againWhen([read.enabled], (enabled) => enabled),
				againWhen([read.allowCoreEdits], (allow) => allow),
			),
		};
	});
});

async function requireRead(held: Held, inEffect: (thing: MemoryId) => boolean, context: Context) {
	if (held.ref.state.value.kind === "loading") await settled(held.ref.state, context);
	if (!inEffect(held.thing)) throw forbidden("memory: this memory thing is no longer in effect here");
	const read = held.ref.state.value.kind === "live" ? withTicks(held.ref, "read") : undefined;
	if (read === undefined || !read.enabled.value) throw forbidden("memory: memory is disabled or unavailable here");
	return read;
}

async function requireWrite(held: Held, inEffect: (thing: MemoryId) => boolean, context: Context) {
	await requireRead(held, inEffect, context);
	const write = held.ref.state.value.kind === "live" ? withTicks(held.ref, "write") : undefined;
	if (write === undefined) throw forbidden("memory: you may read memory here but not modify it");
	return write;
}

async function settled(state: Held["ref"]["state"], context: Context): Promise<void> {
	try {
		await until(state, (now) => now.kind !== "loading", context);
	} catch {
		context.abortSignal?.throwIfAborted();
	}
}

function readCoreTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: READ_CORE_TOOL,
		description:
			"Reads one curated core memory note by key (profile, preferences, projects, people, notifications), " +
			"or all five core notes when key is omitted.",
		parameters: obj({
			key: opt(described(CoreNoteKey, "Which core note to read; omit to read all five.")),
		}),
		structuredOutputSchema: obj({
			key: opt(CoreNoteKey),
			content: opt(str()),
			core: opt(CoreNotes),
		}),
		replay: "safe",
		execute: async ({ key }, _api, context) => {
			const read = await requireRead(held, inEffect, context);
			return answered(await read.readCore(key !== undefined ? { key } : {}, context));
		},
	});
}

function updateCoreTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: UPDATE_CORE_TOOL,
		description:
			"Replaces the Markdown content of one curated core memory note (profile, preferences, projects, people, " +
			"notifications). Succeeds only at places where agent core edits are permitted.",
		parameters: obj({
			key: described(CoreNoteKey, "Which core note to update."),
			content: described(str({ max: 100_000 }), "Full replacement Markdown content for the core note."),
		}),
		structuredOutputSchema: obj({
			key: CoreNoteKey,
			content: str(),
		}),
		execute: async ({ key, content }, _api, context) => {
			const write = await requireWrite(held, inEffect, context);
			if (!write.allowCoreEdits.value) {
				throw forbidden("memory: agent core edits are disabled here");
			}
			return answered(await write.updateCore({ key, content }, context));
		},
	});
}

function saveTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: SAVE_TOOL,
		description:
			"Saves a dated recall note with explicit provenance (user_stated, external_observed, inferred) and " +
			"optional supersedesId when replacing an outdated note.",
		parameters: obj({
			title: described(str({ min: 1, max: 300 }), "Short descriptive title for the recall note."),
			body: described(str({ min: 1, max: 100_000 }), "Full Markdown content of the recall note."),
			provenance: described(Provenance, "Source of the fact: user_stated, external_observed, or inferred."),
			tags: opt(described(arr(str({ min: 1, max: 64 }), { max: 32 }), "Optional topic tags.")),
			dated: opt(described(str({ min: 4, max: 32 }), "Optional YYYY-MM-DD date; defaults to today (UTC).")),
			supersedesId: opt(
				described(
					NoteId,
					"Optional NoteId of an earlier recall note that this note replaces so the old note stops surfacing in default search.",
				),
			),
		}),
		structuredOutputSchema: RecallNote,
		execute: async (input, _api, context) => {
			const write = await requireWrite(held, inEffect, context);
			return answered(await write.saveNote(input, context));
		},
	});
}

function searchTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: SEARCH_TOOL,
		description:
			"Searches recall notes using full-text search. Excludes superseded and forgotten notes by default and " +
			"preserves each hit's provenance verbatim.",
		parameters: obj({
			query: described(str({ max: 1_000 }), "Search query text (empty string lists recent notes)."),
			limit: opt(described(int({ min: 1, max: 50 }), "Maximum number of hits to return (default 10).")),
			includeInactive: opt(described(bool(), "Set true to include superseded and forgotten notes (default false).")),
		}),
		structuredOutputSchema: obj({ hits: arr(RecallSearchHit) }),
		replay: "safe",
		execute: async (input, _api, context) => {
			const read = await requireRead(held, inEffect, context);
			return answered(await read.searchNotes(input, context));
		},
	});
}

function readTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: READ_TOOL,
		description: "Reads a saved recall note whole by its note id (from search or save).",
		parameters: obj({
			note: described(NoteId, "The recall note id from search or save."),
		}),
		structuredOutputSchema: RecallNote,
		replay: "safe",
		execute: async ({ note }, _api, context) => {
			const read = await requireRead(held, inEffect, context);
			return answered(await read.readNote({ note }, context));
		},
	});
}

function forgetTool(held: Held, inEffect: (thing: MemoryId) => boolean) {
	return defineTool({
		name: FORGET_TOOL,
		description: "Marks a recall note as forgotten so it no longer surfaces in default search results.",
		parameters: obj({
			note: described(NoteId, "The recall note id to forget (from search or save)."),
		}),
		structuredOutputSchema: obj({ note: NoteId, forgottenAt: int() }),
		execute: async ({ note }, _api, context) => {
			const write = await requireWrite(held, inEffect, context);
			return answered(await write.forgetNote({ note }, context));
		},
	});
}
