// Public contract for brettinternet.memory: curated core memory notes and dated recall notes.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { memoryPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Core memory note keys in fixed, deterministic prompt order. */
export const CORE_NOTE_KEYS = ["profile", "preferences", "projects", "people", "notifications"] as const;

/** One of the five curated core memory note keys. */
export const CoreNoteKey = oneOf(...CORE_NOTE_KEYS);
export type CoreNoteKey = (typeof CORE_NOTE_KEYS)[number];

/** Provenance categories preserved verbatim on recall notes. */
export const PROVENANCES = ["user_stated", "external_observed", "inferred"] as const;

/** Provenance of a saved recall note. */
export const Provenance = oneOf(...PROVENANCES);
export type Provenance = (typeof PROVENANCES)[number];

/** Default hard character budget for the rendered memory prompt section. */
export const DEFAULT_MEMORY_BUDGET = 8_000;
/** Minimum allowed character budget for the memory prompt section. */
export const MIN_MEMORY_BUDGET = 200;
/** Maximum allowed character budget for the memory prompt section. */
export const MAX_MEMORY_BUDGET = 50_000;

/** Prompt character budget schema. */
export const MemoryBudget = int({ min: MIN_MEMORY_BUDGET, max: MAX_MEMORY_BUDGET });

/** Branded identifier for a recall note. */
export type NoteId = string & { readonly __brand: "brettinternet.memory.note" };
export const NoteId = str<NoteId>({ min: 1, max: 128 });

/** All five curated core memory Markdown notes. */
export const CoreNotes = obj({
	profile: str(),
	preferences: str(),
	projects: str(),
	people: str(),
	notifications: str(),
});
export type CoreNotes = Static<typeof CoreNotes>;

/** Optional subset of core notes (used when seeding a Memory thing on creation). */
export const PartialCoreNotes = obj({
	profile: opt(str()),
	preferences: opt(str()),
	projects: opt(str()),
	people: opt(str()),
	notifications: opt(str()),
});
export type PartialCoreNotes = Static<typeof PartialCoreNotes>;

/** A full recall note returned by read/save. */
export const RecallNote = obj({
	note: NoteId,
	title: str(),
	body: str(),
	tags: arr(str()),
	provenance: Provenance,
	dated: str(),
	createdAt: int(),
	supersedesId: opt(NoteId),
	supersededBy: opt(NoteId),
	forgottenAt: opt(int()),
});
export type RecallNote = Static<typeof RecallNote>;

/** A search hit over recall notes. */
export const RecallSearchHit = obj({
	note: NoteId,
	title: str(),
	snippet: str(),
	tags: arr(str()),
	provenance: Provenance,
	dated: str(),
	createdAt: int(),
	supersedesId: opt(NoteId),
	supersededBy: opt(NoteId),
	forgottenAt: opt(int()),
});
export type RecallSearchHit = Static<typeof RecallSearchHit>;

/** Input for creating a Memory thing at a place. */
export const MemoryInput = obj({
	enabled: opt(bool()),
	allowCoreEdits: opt(bool()),
	budget: opt(MemoryBudget),
	core: opt(PartialCoreNotes),
});
export type MemoryInput = Static<typeof MemoryInput>;

/** Input for updating Memory thing settings (owner/editor). */
export const MemoryConfigureInput = obj({
	enabled: opt(bool()),
	allowCoreEdits: opt(bool()),
	budget: opt(MemoryBudget),
});
export type MemoryConfigureInput = Static<typeof MemoryConfigureInput>;

/** Input for saving a recall note. */
export const SaveNoteInput = obj({
	title: str({ min: 1, max: 300 }),
	body: str({ min: 1, max: 100_000 }),
	provenance: Provenance,
	tags: opt(arr(str({ min: 1, max: 64 }), { max: 32 })),
	dated: opt(str({ min: 4, max: 32 })),
	supersedesId: opt(NoteId),
});
export type SaveNoteInput = Static<typeof SaveNoteInput>;

/** Input for searching recall notes. */
export const SearchNotesInput = obj({
	query: str({ max: 1_000 }),
	limit: opt(int({ min: 1, max: 50 })),
	includeInactive: opt(bool()),
});
export type SearchNotesInput = Static<typeof SearchNotesInput>;

/** Main view id for the Memory kind. */
export const MemoryView = memoryPlugin.view("memory");

/**
 * Curated long-term memory for a place and everything below it (`override: true`).
 *
 * - `read` (Viewer+): reads core notes, searches/reads recall notes, and receives the memory prompt section.
 * - `write` (Participant+): saves/forgets recall notes and calls `updateCore` when `allowCoreEdits` is enabled.
 * - `edit` (people only, Editor+): edits core notes unconditionally and configures memory settings.
 */
export const MemoryKind = memoryPlugin.thing("memory", {
	version: 1,
	override: true,
	make: { atLeast: editor },
	state: {
		enabled: bool(),
		allowCoreEdits: bool(),
		budget: int(),
		core: CoreNotes,
	},
	methods: {
		/** Reads one core note by key, or all core notes when `key` is omitted. */
		readCore: method(
			obj({ key: opt(CoreNoteKey) }),
			obj({ key: opt(CoreNoteKey), content: opt(str()), core: opt(CoreNotes) }),
		),
		/** Updates a core note when `allowCoreEdits` is enabled (used by agents). */
		updateCore: method(
			obj({ key: CoreNoteKey, content: str({ max: 100_000 }) }),
			obj({ key: CoreNoteKey, content: str() }),
		),
		/** Updates a core note unconditionally (owner/editor UI). */
		setCoreNote: method(
			obj({ key: CoreNoteKey, content: str({ max: 100_000 }) }),
			obj({ key: CoreNoteKey, content: str() }),
		),
		/** Updates memory settings (enabled, allowCoreEdits, budget). */
		configure: method(MemoryConfigureInput, obj({ enabled: bool(), allowCoreEdits: bool(), budget: int() })),
		/** Saves a dated recall note with provenance and optional supersedesId. */
		saveNote: method(SaveNoteInput, RecallNote),
		/** Searches recall notes; excludes superseded and forgotten notes by default. */
		searchNotes: method(SearchNotesInput, obj({ hits: arr(RecallSearchHit) })),
		/** Reads a recall note whole by its id. */
		readNote: method(obj({ note: NoteId }), RecallNote),
		/** Marks a recall note forgotten so it no longer surfaces in default search. */
		forgetNote: method(obj({ note: NoteId }), obj({ note: NoteId, forgottenAt: int() })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["enabled", "allowCoreEdits", "budget", "core", "readCore", "searchNotes", "readNote"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "saveNote", "forgetNote", "updateCore"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["write", "setCoreNote", "configure"],
			atLeast: editor,
		},
	},
	input: MemoryInput,
});

/** A Memory thing's id. */
export type MemoryId = IdOf<typeof MemoryKind>;
export const MemoryId = str<MemoryId>();
