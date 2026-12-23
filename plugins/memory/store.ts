// Authoritative Chord storage (covered by pi.backup) plus derived rebuildable FTS5 index for recall search.

import { join } from "node:path";
import {
	arr,
	bool,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	json,
	keyed,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	CORE_NOTE_KEYS,
	CoreNoteKey,
	CoreNotes,
	DEFAULT_MEMORY_BUDGET,
	MemoryConfigureInput,
	MemoryId,
	MemoryInput,
	NoteId,
	type Provenance,
	RecallNote,
	RecallSearchHit,
	SaveNoteInput,
	SearchNotesInput,
} from "./contract.ts";
import { MemoryFtsDatabase } from "./fts.ts";
import { EMPTY_CORE_NOTES } from "./own.ts";
import { memoryPlugin } from "./plugin.ts";

/** Stored configuration and curated core notes for one Memory thing. */
export const MemoryConfig = obj({
	enabled: bool(),
	allowCoreEdits: bool(),
	budget: int(),
	core: CoreNotes,
});
export type MemoryConfig = Static<typeof MemoryConfig>;

function defaultConfig(): MemoryConfig {
	return {
		enabled: true,
		allowCoreEdits: false,
		budget: DEFAULT_MEMORY_BUDGET,
		core: { ...EMPTY_CORE_NOTES },
	};
}

/** Keyed Chord document storing each Memory thing's config and curated core notes. */
const Configs = memoryPlugin.document("configs", {
	schema: MemoryConfig,
	version: 1,
	keyed: true,
	persist: true,
	initial: defaultConfig,
	checkpointWhen: () => true,
});

/** Authoritative Chord table storing dated recall notes per Memory thing. */
const RecallNotes = memoryPlugin.table("recall-notes", {
	version: 1,
	columns: {
		memory: MemoryId,
		note: str<NoteId>(),
		title: str(),
		body: str(),
		tags: json(arr(str()), { version: 1 }),
		provenance: str(),
		dated: str(),
		createdAt: int(),
		supersedesId: str(),
		supersededBy: str(),
		forgottenAt: int(),
	},
	key: ["memory", "note"],
	indexes: {
		by_memory_created: ["memory", "createdAt", "note"],
	},
});

type StoredRecallRow = {
	readonly memory: MemoryId;
	readonly note: NoteId;
	readonly title: string;
	readonly body: string;
	readonly tags: string[];
	readonly provenance: string;
	readonly dated: string;
	readonly createdAt: number;
	readonly supersedesId: string;
	readonly supersededBy: string;
	readonly forgottenAt: number;
};

function toRecallNote(row: StoredRecallRow): RecallNote {
	return {
		note: row.note,
		title: row.title,
		body: row.body,
		tags: [...row.tags],
		provenance: row.provenance as Provenance,
		dated: row.dated,
		createdAt: row.createdAt,
		...(row.supersedesId !== "" ? { supersedesId: row.supersedesId as NoteId } : {}),
		...(row.supersededBy !== "" ? { supersededBy: row.supersededBy as NoteId } : {}),
		...(row.forgottenAt > 0 ? { forgottenAt: row.forgottenAt } : {}),
	};
}

function toSearchHit(row: StoredRecallRow, snippet?: string): RecallSearchHit {
	const fallbackSnippet = row.body.length > 200 ? `${row.body.slice(0, 200)}…` : row.body;
	return {
		note: row.note,
		title: row.title,
		snippet: snippet !== undefined && snippet.length > 0 ? snippet : fallbackSnippet,
		tags: [...row.tags],
		provenance: row.provenance as Provenance,
		dated: row.dated,
		createdAt: row.createdAt,
		...(row.supersedesId !== "" ? { supersedesId: row.supersedesId as NoteId } : {}),
		...(row.supersededBy !== "" ? { supersededBy: row.supersededBy as NoteId } : {}),
		...(row.forgottenAt > 0 ? { forgottenAt: row.forgottenAt } : {}),
	};
}

function isActive(row: StoredRecallRow): boolean {
	return row.supersededBy === "" && row.forgottenAt === 0;
}

function formatUtcDate(epochMs: number): string {
	return new Date(epochMs).toISOString().slice(0, 10);
}

/** Local store contract serving authoritative Chord tables/documents and derived FTS5 recall search. */
export const MemoryStore = memoryPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		configs: keyed(MemoryConfig),
		init: method(obj({ memory: MemoryId, input: MemoryInput })),
		configure: method(
			obj({ memory: MemoryId, patch: MemoryConfigureInput }),
			obj({ enabled: bool(), allowCoreEdits: bool(), budget: int() }),
		),
		setCoreNote: method(
			obj({ memory: MemoryId, key: CoreNoteKey, content: str(), requireAllowed: bool() }),
			obj({ key: CoreNoteKey, content: str() }),
		),
		saveNote: method(obj({ memory: MemoryId, input: SaveNoteInput }), RecallNote),
		searchNotes: method(obj({ memory: MemoryId, input: SearchNotesInput }), obj({ hits: arr(RecallSearchHit) })),
		readNote: method(obj({ memory: MemoryId, note: NoteId }), RecallNote),
		forgetNote: method(obj({ memory: MemoryId, note: NoteId }), obj({ note: NoteId, forgottenAt: int() })),
		deleteMemory: method(obj({ memory: MemoryId })),
	},
});

/** Serves `MemoryStore` on `host`, managing both Chord persistence and the sidecar FTS5 index lifecycle. */
export function serveMemoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MemoryStore, (_params, self) => {
		const configs = self.document(Configs);
		const recallNotes = self.table(RecallNotes);
		const runtime = self.registry(ServerRuntime);

		const fts = self.open(
			async () => {
				let dataDir: string | undefined;
				try {
					dataDir = runtime.value?.dataDir;
				} catch {
					dataDir = undefined;
				}
				const dbPath = dataDir !== undefined ? join(dataDir, "server", "memory-fts.sqlite") : ":memory:";
				return new MemoryFtsDatabase(dbPath);
			},
			(db) => db.close(),
		);

		const ensureSynced = async (memory: MemoryId, ctx: Parameters<typeof configs.get>[1]): Promise<void> => {
			if (fts.value.hasSynced(memory)) return;
			const active: StoredRecallRow[] = [];
			for await (const row of recallNotes.rows(
				query(RecallNotes).where((r) => eq(r.memory, memory)),
				ctx,
			)) {
				if (isActive(row)) active.push(row);
			}
			fts.value.syncMemory(memory, active);
		};

		return {
			configs,

			init: async ({ memory, input }, ctx) => {
				await configs.change(
					memory,
					(draft) => {
						if (input.enabled !== undefined) draft.enabled = input.enabled;
						if (input.allowCoreEdits !== undefined) draft.allowCoreEdits = input.allowCoreEdits;
						if (input.budget !== undefined) draft.budget = input.budget;
						if (input.core !== undefined) {
							for (const key of CORE_NOTE_KEYS) {
								const next = input.core[key];
								if (next !== undefined) draft.core[key] = next;
							}
						}
					},
					ctx,
				);
				return null;
			},

			configure: async ({ memory, patch }, ctx) => {
				let result = { enabled: true, allowCoreEdits: false, budget: DEFAULT_MEMORY_BUDGET };
				await configs.change(
					memory,
					(draft) => {
						if (patch.enabled !== undefined) draft.enabled = patch.enabled;
						if (patch.allowCoreEdits !== undefined) draft.allowCoreEdits = patch.allowCoreEdits;
						if (patch.budget !== undefined) draft.budget = patch.budget;
						result = { enabled: draft.enabled, allowCoreEdits: draft.allowCoreEdits, budget: draft.budget };
					},
					ctx,
				);
				return result;
			},

			setCoreNote: async ({ memory, key, content, requireAllowed }, ctx) => {
				if (requireAllowed) {
					const current = (await configs.get(memory, ctx)) ?? defaultConfig();
					if (!current.allowCoreEdits) {
						throw forbidden("memory: agent core edits are disabled here");
					}
				}
				await configs.change(
					memory,
					(draft) => {
						if (requireAllowed && !draft.allowCoreEdits) {
							throw forbidden("memory: agent core edits are disabled here");
						}
						draft.core[key] = content;
					},
					ctx,
				);
				return { key, content };
			},

			saveNote: async ({ memory, input }, ctx) => {
				await ensureSynced(memory, ctx);
				const now = Date.now();
				const noteId = uuidv7() as NoteId;
				const dated = input.dated ?? formatUtcDate(now);
				const tags = input.tags ?? [];
				const supersedesId = input.supersedesId ?? "";

				const row = await self.tx(async (tx) => {
					if (supersedesId !== "") {
						const previous = await tx.get(recallNotes, { memory, note: supersedesId as NoteId });
						if (previous === undefined) {
							throw invalid("args", `memory: superseded note "${supersedesId}" not found`);
						}
						tx.update(recallNotes, { memory, note: supersedesId as NoteId }, { supersededBy: noteId });
					}
					const created: StoredRecallRow = {
						memory,
						note: noteId,
						title: input.title,
						body: input.body,
						tags: [...tags],
						provenance: input.provenance,
						dated,
						createdAt: now,
						supersedesId,
						supersededBy: "",
						forgottenAt: 0,
					};
					tx.put(recallNotes, created);
					return created;
				}, ctx);

				if (supersedesId !== "") {
					fts.value.removeNote(memory, supersedesId as NoteId);
				}
				fts.value.upsert(memory, row);
				return toRecallNote(row);
			},

			searchNotes: async ({ memory, input }, ctx) => {
				const limit = input.limit ?? 10;
				const includeInactive = input.includeInactive ?? false;
				const trimmedQuery = input.query.trim();

				if (!includeInactive && trimmedQuery.length > 0) {
					await ensureSynced(memory, ctx);
					const matches = fts.value.search(memory, trimmedQuery, limit * 2);
					if (matches.length === 0) return { hits: [] };
					const hits: RecallSearchHit[] = [];
					await self.tx(async (tx) => {
						for (const match of matches) {
							if (hits.length >= limit) break;
							const row = await tx.get(recallNotes, { memory, note: match.note });
							if (row === undefined || !isActive(row)) continue;
							hits.push(toSearchHit(row, match.snippet));
						}
					}, ctx);
					return { hits };
				}

				// Empty query or includeInactive scan directly over authoritative Chord rows (newest first).
				const needle = trimmedQuery.toLowerCase();
				const matched: StoredRecallRow[] = [];
				for await (const row of recallNotes.rows(
					query(RecallNotes)
						.where((r) => eq(r.memory, memory))
						.orderBy((r) => r.createdAt, "desc"),
					ctx,
				)) {
					if (!includeInactive && !isActive(row)) continue;
					if (needle.length > 0) {
						const haystack = `${row.title}\n${row.body}\n${row.tags.join(" ")}`.toLowerCase();
						if (!haystack.includes(needle)) continue;
					}
					matched.push(row);
					if (matched.length >= limit) break;
				}
				return { hits: matched.map((row) => toSearchHit(row)) };
			},

			readNote: async ({ memory, note }, ctx) => {
				const row = await self.tx((tx) => tx.get(recallNotes, { memory, note }), ctx);
				if (row === undefined) throw invalid("args", `memory: note "${note}" not found`);
				return toRecallNote(row);
			},

			forgetNote: async ({ memory, note }, ctx) => {
				const now = Date.now();
				const forgottenAt = await self.tx(async (tx) => {
					const row = await tx.get(recallNotes, { memory, note });
					if (row === undefined) throw invalid("args", `memory: note "${note}" not found`);
					if (row.forgottenAt > 0) return row.forgottenAt;
					tx.update(recallNotes, { memory, note }, { forgottenAt: now });
					return now;
				}, ctx);
				fts.value.removeNote(memory, note);
				return { note, forgottenAt };
			},

			deleteMemory: async ({ memory }, ctx) => {
				const keys: NoteId[] = [];
				for await (const row of recallNotes.rows(
					query(RecallNotes).where((r) => eq(r.memory, memory)),
					ctx,
				)) {
					keys.push(row.note);
				}
				if (keys.length > 0) {
					await self.tx(async (tx) => {
						for (const note of keys) {
							tx.delete(recallNotes, { memory, note });
						}
					}, ctx);
				}
				await configs.retire(memory, ctx);
				fts.value.removeMemory(memory);
				return null;
			},
		};
	});
}
