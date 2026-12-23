// Server and harness tests for brettinternet.memory covering prompt budget & determinism, access control &
// disabled places, recall save/search/read, provenance, superseding, forgetting, and update_core gating.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	type KindServer,
	kindServer,
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type MemoryId, type MemoryInput, MemoryKind, type NoteId } from "../contract.ts";
import {
	EMPTY_CORE_NOTES,
	FORGET_TOOL,
	READ_CORE_TOOL,
	READ_TOOL,
	renderMemoryPrompt,
	SAVE_TOOL,
	SEARCH_TOOL,
	UPDATE_CORE_TOOL,
} from "../own.ts";
import { memoryPlugin } from "../plugin.ts";
import memoryServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

function parseCodeModeJson(text: string): unknown {
	const start = text.indexOf("{");
	assert.notEqual(start, -1, `Expected JSON object in tool output: ${text}`);
	return JSON.parse(text.slice(start));
}

describe("MemoryKind server contract", () => {
	let k: KindServer<typeof MemoryKind>;

	afterEach(async () => {
		if (k !== undefined) await k.close();
	});

	it("preserves provenance, excludes superseded and forgotten notes from default search, and returns whole notes on read", async () => {
		k = await kindServer({ name: memoryPlugin.name, root: ROOT, server: memoryServer }, MemoryKind, context);
		const owner = await k.person("Owner");
		const memory = await k.thingIn(k.pi);

		await k.holding(owner, k.pi, memory, async (ref, ctx) => {
			const n1 = await ref.saveNote!(
				{
					title: "Coffee preference",
					body: "User drinks oat milk flat whites in the morning.",
					provenance: "user_stated",
					tags: ["coffee", "morning"],
					dated: "2026-12-20",
				},
				ctx,
			);
			const n2 = await ref.saveNote!(
				{
					title: "Calendar observation",
					body: "Weekly coffee sync with Alex on Tuesdays at 10am.",
					provenance: "external_observed",
					tags: ["coffee", "calendar"],
				},
				ctx,
			);
			const n3 = await ref.saveNote!(
				{
					title: "Roast inference",
					body: "Likely prefers light roast coffee beans.",
					provenance: "inferred",
					tags: ["coffee"],
				},
				ctx,
			);

			// Search finds all three active notes and preserves provenance verbatim.
			const initialSearch = await ref.searchNotes!({ query: "coffee" }, ctx);
			const byId = new Map(initialSearch.hits.map((hit) => [hit.note, hit]));
			assert.equal(byId.get(n1.note)?.provenance, "user_stated");
			assert.equal(byId.get(n2.note)?.provenance, "external_observed");
			assert.equal(byId.get(n3.note)?.provenance, "inferred");

			// Read returns the full note verbatim.
			const readWhole = await ref.readNote!({ note: n1.note }, ctx);
			assert.equal(readWhole.title, "Coffee preference");
			assert.equal(readWhole.body, "User drinks oat milk flat whites in the morning.");
			assert.equal(readWhole.provenance, "user_stated");
			assert.equal(readWhole.dated, "2026-12-20");
			assert.deepEqual(readWhole.tags, ["coffee", "morning"]);

			// Supersede n1 with n4: n1 disappears from default search, n4 surfaces with supersedesId.
			const n4 = await ref.saveNote!(
				{
					title: "Updated coffee preference",
					body: "Switched to black pour-over coffee.",
					provenance: "user_stated",
					supersedesId: n1.note,
				},
				ctx,
			);
			assert.equal(n4.supersedesId, n1.note);

			// Forget n3: n3 disappears from default search.
			const forgotten = await ref.forgetNote!({ note: n3.note }, ctx);
			assert.ok(forgotten.forgottenAt > 0);

			const afterSearch = await ref.searchNotes!({ query: "coffee" }, ctx);
			const activeIds = new Set(afterSearch.hits.map((hit) => hit.note));
			assert.equal(activeIds.has(n1.note), false, "superseded note must be excluded from default search");
			assert.equal(activeIds.has(n3.note), false, "forgotten note must be excluded from default search");
			assert.equal(activeIds.has(n2.note), true);
			assert.equal(activeIds.has(n4.note), true);

			// Superseded and forgotten notes are still readable whole with status metadata.
			const readSuperseded = await ref.readNote!({ note: n1.note }, ctx);
			assert.equal(readSuperseded.supersededBy, n4.note);
			const readForgotten = await ref.readNote!({ note: n3.note }, ctx);
			assert.ok((readForgotten.forgottenAt ?? 0) > 0);

			// includeInactive surfaces superseded and forgotten notes when explicitly requested.
			const allSearch = await ref.searchNotes!({ query: "coffee", includeInactive: true }, ctx);
			const allIds = new Set(allSearch.hits.map((hit) => hit.note));
			assert.equal(allIds.has(n1.note), true);
			assert.equal(allIds.has(n3.note), true);
		});
	});

	it("gates updateCore on allowCoreEdits while allowing owner setCoreNote, and blocks callers without Read", async () => {
		k = await kindServer({ name: memoryPlugin.name, root: ROOT, server: memoryServer }, MemoryKind, context);
		const owner = await k.person("Owner");
		const participantUser = await k.person("Participant");
		const guest = await k.person("Guest");
		const memory = await k.thingIn(k.pi);

		await k.role(k.pi, memory, { kind: "person", person: participantUser.person }, "participant");
		await k.role(k.pi, memory, { kind: "person", person: guest.person }, "none");

		// Default allowCoreEdits is false: updateCore is refused, while owner's setCoreNote succeeds.
		await k.holding(participantUser, k.pi, memory, async (ref, ctx) => {
			await refused(ref.updateCore!({ key: "preferences", content: "Dark mode" }, ctx), "forbidden");
		});
		await k.holding(owner, k.pi, memory, async (ref, ctx) => {
			await ref.setCoreNote!({ key: "profile", content: "Lives in Portland." }, ctx);
			await until(ref.core!, (c) => c.profile === "Lives in Portland.", within("core update", ctx));

			// Enable agent core edits.
			await ref.configure!({ allowCoreEdits: true }, ctx);
			await until(ref.allowCoreEdits!, (v) => v === true, within("allowCoreEdits", ctx));
		});

		// Now updateCore succeeds for Participant.
		await k.holding(participantUser, k.pi, memory, async (ref, ctx) => {
			const updated = await ref.updateCore!({ key: "preferences", content: "Prefer concise answers." }, ctx);
			assert.equal(updated.content, "Prefer concise answers.");
			await until(ref.core!, (c) => c.preferences === "Prefer concise answers.", within("preferences", ctx));
		});

		// Guest without Read cannot hold the Memory thing.
		await refused(
			k.holding(guest, k.pi, memory, async () => {}),
			"forbidden",
		);
	});
});

describe("renderMemoryPrompt", () => {
	it("strictly enforces character budget and is byte-identical across calls", () => {
		const core = {
			...EMPTY_CORE_NOTES,
			profile: "A".repeat(500),
			preferences: "B".repeat(500),
			projects: "C".repeat(500),
		};
		const first = renderMemoryPrompt(core, 250);
		const second = renderMemoryPrompt(core, 250);
		assert.equal(first, second);
		assert.ok(first.length <= 250, `Expected length <= 250, got ${first.length}`);
	});
});

describe("MemoryKind agent harness integration", () => {
	let t: TestServer;
	let h: TestHarness;

	afterEach(async () => {
		try {
			await h?.close(context);
		} finally {
			await t?.close(context);
		}
	});

	it("keeps the memory prompt section within budget and byte-identical across two requests when no note changed", async () => {
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(t, { plugins: [ROOT] }, context);
		const pi = await piWorkspace(t);

		const budget = 300;
		const memory = await makeMemory(t, pi, "Personal Memory", {
			enabled: true,
			budget,
			core: {
				profile: `Software engineer in Seattle. ${"x".repeat(400)}`,
				preferences: "Prefer plain, direct answers with concrete diffs.",
			},
		});
		await h.held(memory, (held) => held.granted.has("read"), context);

		h.respond([fauxAssistantMessage([fauxText("First reply.")])]);
		assert.equal((await h.ask("Hello 1", context)).status, "done");
		const section1 = h.sections().get("memory");
		assert.ok(section1 !== undefined && section1.length > 0, "Expected memory prompt section");
		assert.ok(section1.length <= budget, `Expected section length <= ${budget}, got ${section1.length}`);

		h.respond([fauxAssistantMessage([fauxText("Second reply.")])]);
		assert.equal((await h.ask("Hello 2", context)).status, "done");
		const section2 = h.sections().get("memory");
		assert.equal(section2, section1, "Memory prompt section must be byte-identical when no note changed");
	});

	it("gives neither the memory prompt section nor tools when memory is disabled or unreadable", async () => {
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(t, { plugins: [ROOT] }, context);
		const pi = await piWorkspace(t);

		// 1. Place with an enabled memory above (Pi), overridden by a disabled memory at the session place.
		const ownerMemory = await makeMemory(t, pi, "Owner Memory", {
			enabled: true,
			core: { profile: "Secret owner profile." },
		});
		const disabledOverride = await makeMemory(t, h.workspace, "Disabled Memory", {
			enabled: false,
			core: { profile: "Should not appear." },
		});
		await h.held(disabledOverride, (held) => held.granted.has("read"), context);

		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `return {
							hasReadCore: "${READ_CORE_TOOL}" in tools,
							hasUpdateCore: "${UPDATE_CORE_TOOL}" in tools,
							hasSave: "${SAVE_TOOL}" in tools,
							hasSearch: "${SEARCH_TOOL}" in tools,
							hasRead: "${READ_TOOL}" in tools,
							hasForget: "${FORGET_TOOL}" in tools,
						};`,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Checked.")]),
		]);
		assert.equal((await h.ask("Check tools when disabled", context)).status, "done");
		assert.equal(h.sections().get("memory"), undefined, "Disabled place must not get memory prompt section");
		const toolPresence = parseCodeModeJson(h.results()[0]!.text) as Record<string, boolean>;
		for (const [key, present] of Object.entries(toolPresence)) {
			assert.equal(present, false, `Expected ${key} to be absent when memory is disabled`);
		}

		// 2. Session whose agent party has no Read on an enabled Memory thing gets neither section nor tools.
		const h2 = await testHarness(t, { plugins: [ROOT] }, context);
		try {
			await t.host.root(async (root) => {
				const ws = await root.get(Workspace, { workspace: pi });
				await ws.setRole!(
					{ thing: ownerMemory, party: { kind: "agent", session: h2.session }, role: "none" },
					root,
				);
			}, context);
			await h2.restart(context);

			h2.respond([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `return {
								hasSearch: "${SEARCH_TOOL}" in tools,
								hasReadCore: "${READ_CORE_TOOL}" in tools,
							};`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("No access.")]),
			]);
			assert.equal((await h2.ask("Check tools without Read", context)).status, "done");
			assert.equal(h2.sections().get("memory"), undefined, "Session without Read must not get memory section");
			const guestPresence = parseCodeModeJson(h2.results()[0]!.text) as Record<string, boolean>;
			assert.equal(guestPresence.hasSearch, false);
			assert.equal(guestPresence.hasReadCore, false);
		} finally {
			await h2.close(context);
		}
	});

	it("runs save/search/read/forget and gates update_core through agent code-mode tools", async () => {
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(t, { plugins: [ROOT] }, context);
		const pi = await piWorkspace(t);

		const memory = await makeMemory(t, pi, "Assistant Memory", {
			enabled: true,
			allowCoreEdits: false,
			core: { preferences: "Initial preference." },
		});
		await h.held(memory, (held) => held.granted.has("write"), context);

		// Verify save, search, read, provenance, superseding, forgetting, and update_core refusal when disabled.
		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `
							const saved = await tools.${SAVE_TOOL}({
								title: "Timezone",
								body: "User is based in America/Los_Angeles.",
								provenance: "user_stated",
								tags: ["timezone"],
							});
							const found = await tools.${SEARCH_TOOL}({ query: "Los_Angeles" });
							const whole = await tools.${READ_TOOL}({ note: saved.note });
							let updateError = "";
							try {
								await tools.${UPDATE_CORE_TOOL}({ key: "preferences", content: "Should fail" });
							} catch (err) {
								updateError = String(err?.message ?? err);
							}
							return { saved, found, whole, updateError };
						`,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await h.ask("Test recall and core edit gate", context)).status, "done");
		const out1 = parseCodeModeJson(h.results()[0]!.text) as {
			saved: { note: NoteId; provenance: string };
			found: { hits: { note: NoteId; provenance: string }[] };
			whole: { note: NoteId; body: string; provenance: string };
			updateError: string;
		};
		assert.equal(
			out1.found.hits.some((hit) => hit.note === out1.saved.note),
			true,
		);
		assert.equal(out1.found.hits[0]?.provenance, "user_stated");
		assert.equal(out1.whole.body, "User is based in America/Los_Angeles.");
		assert.match(out1.updateError, /disabled/i);

		// Enable allowCoreEdits on the Memory thing; now update_core succeeds and next request carries the edit!
		await t.host.root(async (root) => {
			const ref = await root.get(MemoryKind.contract, { workspace: pi, thing: memory });
			await ref.configure!({ allowCoreEdits: true }, root);
		}, context);

		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `return await tools.${UPDATE_CORE_TOOL}({ key: "preferences", content: "Always use metric units." });`,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Updated core preferences.")]),
		]);
		assert.equal((await h.ask("Remember metric units", context)).status, "done");

		h.respond([fauxAssistantMessage([fauxText("Acknowledged.")])]);
		assert.equal((await h.ask("What are my preferences?", context)).status, "done");
		const updatedPrompt = h.sections().get("memory") ?? "";
		assert.match(updatedPrompt, /Always use metric units\./);
	});
});

async function piWorkspace(t: TestServer): Promise<WorkspaceId> {
	return t.host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
}

async function makeMemory(t: TestServer, workspace: WorkspaceId, name: string, input: MemoryInput): Promise<MemoryId> {
	return t.host.root(async (root) => {
		const things = await root.get(Things, {});
		const { thing } = await makeThing(
			things,
			MemoryKind,
			{ workspace, name, input, by: { kind: "plugin", plugin: memoryPlugin.name } },
			root,
		);
		return thing;
	}, context);
}
