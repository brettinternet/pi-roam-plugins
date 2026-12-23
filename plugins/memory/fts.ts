// Rebuildable sidecar SQLite FTS5 index for recall note search (outside backups).

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { MemoryId, NoteId } from "./contract.ts";

export type IndexableRecallNote = {
	readonly note: NoteId;
	readonly title: string;
	readonly body: string;
	readonly tags: readonly string[];
};

export type FtsMatch = {
	readonly note: NoteId;
	readonly snippet: string;
};

/** Converts arbitrary user search text into a safe FTS5 MATCH expression. */
export function toFtsQuery(raw: string): string | undefined {
	const tokens = raw
		.trim()
		.split(/\s+/)
		.map((token) => token.replaceAll('"', "").trim())
		.filter((token) => token.length > 0);
	if (tokens.length === 0) return undefined;
	return tokens.map((token) => `"${token}"`).join(" AND ");
}

/** Sidecar node:sqlite FTS5 database opened and closed via Chord's self.open(start, stop). */
export class MemoryFtsDatabase {
	readonly #db: DatabaseSync;
	readonly #synced = new Set<string>();

	constructor(dbPath: string) {
		if (dbPath !== ":memory:") {
			mkdirSync(dirname(dbPath), { recursive: true });
		}
		this.#db = new DatabaseSync(dbPath);
		this.#db.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA busy_timeout = 5000;
			CREATE VIRTUAL TABLE IF NOT EXISTS recall_fts USING fts5(
				memory UNINDEXED,
				note UNINDEXED,
				title,
				body,
				tags,
				tokenize = 'porter unicode61'
			);
		`);
	}

	/** Whether `memory` has been synced from authoritative Chord tables during this process lifetime. */
	hasSynced(memory: MemoryId): boolean {
		return this.#synced.has(memory);
	}

	/** Rebuilds all active entries for `memory` from authoritative Chord rows. */
	syncMemory(memory: MemoryId, activeNotes: readonly IndexableRecallNote[]): void {
		const del = this.#db.prepare("DELETE FROM recall_fts WHERE memory = ?");
		const ins = this.#db.prepare("INSERT INTO recall_fts (memory, note, title, body, tags) VALUES (?, ?, ?, ?, ?)");
		this.#db.exec("BEGIN");
		try {
			del.run(memory);
			for (const entry of activeNotes) {
				ins.run(memory, entry.note, entry.title, entry.body, entry.tags.join(" "));
			}
			this.#db.exec("COMMIT");
			this.#synced.add(memory);
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}

	/** Inserts or replaces one active note in the FTS5 index. */
	upsert(memory: MemoryId, entry: IndexableRecallNote): void {
		const del = this.#db.prepare("DELETE FROM recall_fts WHERE memory = ? AND note = ?");
		const ins = this.#db.prepare("INSERT INTO recall_fts (memory, note, title, body, tags) VALUES (?, ?, ?, ?, ?)");
		this.#db.exec("BEGIN");
		try {
			del.run(memory, entry.note);
			ins.run(memory, entry.note, entry.title, entry.body, entry.tags.join(" "));
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}

	/** Removes one note (forgotten or superseded) from the FTS5 index. */
	removeNote(memory: MemoryId, note: NoteId): void {
		this.#db.prepare("DELETE FROM recall_fts WHERE memory = ? AND note = ?").run(memory, note);
	}

	/** Purges all indexed notes for a deleted Memory thing. */
	removeMemory(memory: MemoryId): void {
		this.#db.prepare("DELETE FROM recall_fts WHERE memory = ?").run(memory);
		this.#synced.delete(memory);
	}

	/** Queries active notes for `memory` using FTS5 BM25 ranking. */
	search(memory: MemoryId, query: string, limit: number): FtsMatch[] {
		const expression = toFtsQuery(query);
		if (expression === undefined) return [];
		const rows = this.#db
			.prepare(
				`SELECT note, snippet(recall_fts, 3, '', '', '…', 24) AS snippet
				 FROM recall_fts
				 WHERE memory = ? AND recall_fts MATCH ?
				 ORDER BY bm25(recall_fts)
				 LIMIT ?`,
			)
			.all(memory, expression, limit) as { readonly note: string; readonly snippet: string }[];
		return rows.map((row) => ({ note: row.note as NoteId, snippet: row.snippet }));
	}

	/** Closes the underlying SQLite connection cleanly. */
	close(): void {
		this.#db.close();
	}
}
