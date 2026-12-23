// Server integration tests for brettinternet.assistant covering seeding idempotency,
// tool lockdown, persona prompt stability, privacy isolation, and proactive send deduplication.

import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Assistant, type AssistantSeeded } from "../contract.server.ts";
import { AssistantInput, AssistantPlace, DEFAULT_PERSONA } from "../contract.ts";
import { probePlugin, SessionProbe } from "./probe/contract.ts";

const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url));
const PROBE_SRC = fileURLToPath(new URL("./probe", import.meta.url));

let probeRoot: string;
let probeDir: string;
let t: TestServer;
let owner: PagePerson;

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

async function waitSeeded(): Promise<AssistantSeeded> {
	return asServer(async (ctx) => {
		const assistant = await ctx.get(Assistant, {});
		return (await until(assistant.seeded, (value) => value !== null, within("assistant seeded", ctx)))!;
	});
}

async function setSessionModel(session: SessionId, model: ModelChoice): Promise<void> {
	await as(owner, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		await withTicks(agent, "configure")!.setModel({ model }, ctx);
	});
}

async function waitAnswer(session: SessionId, sendFn: (root: Ctx<PiRoamPrincipal>) => Promise<void>) {
	return asServer(async (root) => {
		const ws = await root.get(Workspace, { workspace: session });
		const activity = ws.activity;
		if (activity === undefined) throw new Error("assistant test: Workspace.activity unavailable");
		const watch = await activity.watch(root);
		try {
			const before = (watch.value.summary as { answeredAt?: number } | null)?.answeredAt ?? 0;
			await sendFn(root);
			await until(
				activity,
				(current) => {
					const summary = current.summary as {
						busy?: number;
						answeredAt?: number;
						run?: string;
					} | null;
					return (
						summary !== null &&
						summary.busy === 0 &&
						((summary.answeredAt ?? 0) > before || summary.run === "failed" || summary.run === "stopped")
					);
				},
				within("session answer", root),
			);
			const control = await root.get(SessionControl, { session });
			return await control.answer({ entries: 10 }, root);
		} finally {
			watch.stop();
		}
	});
}

async function listChildWorkspaces(
	workspace: WorkspaceId,
): Promise<readonly { workspace: WorkspaceId; kind: string; name: string }[]> {
	return as(owner, async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace });
		const rows = await until(ws.children, () => true, within("children", ctx));
		return rows.rows.map((row) => ({ workspace: row.workspace, kind: row.kind, name: row.name }));
	});
}

before(async () => {
	// Pi Roam refuses plugins nested inside another plugin directory, so copy the test-only probe to a temp root.
	probeRoot = await mkdtemp(join(tmpdir(), "pi-roam-assistant-probe-"));
	probeDir = join(probeRoot, "probe");
	await cp(PROBE_SRC, probeDir, { recursive: true });
});

after(async () => {
	if (probeRoot !== undefined) await rm(probeRoot, { recursive: true, force: true });
});

beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN_DIR, probeDir, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});

afterEach(async () => {
	await t?.close(context);
});

describe("brettinternet.assistant", () => {
	it("seeds exactly one private Assistant place with one session and stays idempotent across Apply and restart", async () => {
		const seeded = await waitSeeded();
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

		// Verify place and session are private and unique.
		const piChildren = await listChildWorkspaces(pi);
		const assistantPlaces = piChildren.filter((row) => row.kind === AssistantPlace.name);
		assert.equal(assistantPlaces.length, 1);
		assert.equal(assistantPlaces[0]!.workspace, seeded.place);
		assert.equal(assistantPlaces[0]!.name, "Assistant");

		const placeChildren = await listChildWorkspaces(seeded.place);
		const assistantSessions = placeChildren.filter((row) => row.kind === SessionWorkspace.name);
		assert.equal(assistantSessions.length, 1);
		assert.equal(assistantSessions[0]!.workspace, seeded.session);

		const placeInfo = await as(
			owner,
			async (ctx) => (await ctx.get(Workspace, { workspace: seeded.place })).info.value,
		);
		assert.equal(placeInfo.present, true);
		if (placeInfo.present) assert.equal(placeInfo.private, true);

		const sessionInfo = await as(
			owner,
			async (ctx) => (await ctx.get(Workspace, { workspace: seeded.session })).info.value,
		);
		assert.equal(sessionInfo.present, true);
		if (sessionInfo.present) assert.equal(sessionInfo.private, true);

		// Second Apply creates no more places or sessions.
		await t.apply(context);
		const afterApply = await asServer(async (ctx) => (await ctx.get(Assistant, {})).ensureSeeded({}, ctx));
		assert.deepEqual(afterApply, seeded);
		assert.equal((await listChildWorkspaces(pi)).filter((row) => row.kind === AssistantPlace.name).length, 1);
		assert.equal(
			(await listChildWorkspaces(seeded.place)).filter((row) => row.kind === SessionWorkspace.name).length,
			1,
		);

		// Full server restart creates no more places or sessions.
		t = await t.restart(context);
		const afterRestart = await waitSeeded();
		assert.deepEqual(afterRestart, seeded);
		assert.equal((await listChildWorkspaces(pi)).filter((row) => row.kind === AssistantPlace.name).length, 1);
		assert.equal(
			(await listChildWorkspaces(seeded.place)).filter((row) => row.kind === SessionWorkspace.name).length,
			1,
		);
		assert.deepEqual(t.errors, []);
	});

	it("removes coding and terminal tools in Assistant only, and keeps persona in Assistant prompt byte-identical across requests", async () => {
		const seeded = await waitSeeded();
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

		const provider = await testModelProvider(
			t,
			{
				workspace: pi,
				by: owner,
				script: ["First assistant reply.", "Second assistant reply.", "Third assistant reply."],
			},
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" as const };
		await setSessionModel(seeded.session, model);

		// Run three requests in the Assistant session (`shown` on request N reflects request N-1's rendered sections).
		await waitAnswer(seeded.session, async (root) => {
			await (await root.get(Assistant, {})).send({ text: "First prompt", requestId: "req-prompt-1" }, root);
		});
		await waitAnswer(seeded.session, async (root) => {
			await (await root.get(Assistant, {})).send({ text: "Second prompt", requestId: "req-prompt-2" }, root);
		});
		await waitAnswer(seeded.session, async (root) => {
			await (await root.get(Assistant, {})).send({ text: "Third prompt", requestId: "req-prompt-3" }, root);
		});

		const assistantProbe = await asServer(async (ctx) =>
			(await ctx.get(SessionProbe, { session: seeded.session })).inspect({}, ctx),
		);

		// AC #2: No read, write, edit, bash, or terminal tools in Assistant.
		for (const forbidden of ["read", "write", "edit", "bash"]) {
			assert.equal(
				assistantProbe.directTools.includes(forbidden),
				false,
				`Assistant should not have direct tool ${forbidden}: ${assistantProbe.directTools.join(", ")}`,
			);
		}
		const codingCallables = assistantProbe.callableTools.filter((name) => name.startsWith("pi__tools__coding__"));
		const terminalCallables = assistantProbe.callableTools.filter((name) =>
			name.startsWith("pi__terminals__tools__"),
		);
		assert.deepEqual(codingCallables, []);
		assert.deepEqual(terminalCallables, []);

		// AC #3: Persona is in Assistant prompt and byte-identical across requests when unchanged.
		assert.ok(
			assistantProbe.renders.length >= 3,
			`expected at least 3 renders, got ${assistantProbe.renders.length}`,
		);
		const firstPersona = assistantProbe.renders[1]!.shown.workspace_instructions;
		const secondPersona = assistantProbe.renders[2]!.shown.workspace_instructions;
		assert.ok(firstPersona?.includes(DEFAULT_PERSONA), "persona missing from first request");
		assert.equal(
			secondPersona,
			firstPersona,
			"persona prompt section must be byte-identical across unchanged requests",
		);
		// Durable emits only one system message when no prompt section changes between requests.
		assert.equal(assistantProbe.systemMessages.length, 1);
		assert.ok(assistantProbe.systemMessages[0]!.includes(DEFAULT_PERSONA));
		// Because This device and pi.docs.tools are disabled at Assistant, <identity> omits plugin-dev paths.
		assert.equal(assistantProbe.renders[1]!.shown.identity?.includes("Pi Roam's code on this machine"), false);

		// Create a sibling Normal session in Pi and confirm persona is absent and coding tools remain present.
		const normalSession = await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { workspace } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: pi, name: "Normal", input: { model }, by: { kind: "person", person: owner.person } },
				ctx,
			);
			return sessionOf(workspace);
		});

		await waitAnswer(normalSession, async (root) => {
			await (await root.get(SessionControl, { session: normalSession })).send(
				{
					text: "Hello normal session",
					author: { kind: "plugin", plugin: probePlugin.name, name: "Probe" },
					requestId: "req-normal-1",
				},
				root,
			);
		});

		const normalProbe = await asServer(async (ctx) =>
			(await ctx.get(SessionProbe, { session: normalSession })).inspect({}, ctx),
		);
		assert.equal(normalProbe.systemMessages.join("\n").includes(DEFAULT_PERSONA), false);
		assert.ok(normalProbe.directTools.includes("read"));
		assert.ok(normalProbe.directTools.includes("bash"));
		assert.deepEqual(t.errors, []);
	});

	it("refuses a second principal with no role on the Assistant place from reading transcript or persona", async () => {
		const seeded = await waitSeeded();
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

		// Even with Viewer on Pi, Private on Assistant place blocks Bob.
		const bob = await person(t, { name: "Bob", in: [pi], role: "viewer" }, context);

		// Discover main conversation key as owner first.
		const main = await as(owner, async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: seeded.session, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: seeded.session, thing: idOf(AgentKind, row!)! });
			return (await until(agent.main, (key) => key !== null, within("agent main", ctx)))!;
		});

		// Bob does not see Assistant in Pi's children.
		const bobPiChildren = await as(bob, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			const rows = await until(ws.children, () => true, within("bob children", ctx));
			return rows.rows.map((row) => row.workspace);
		});
		assert.equal(bobPiChildren.includes(seeded.place), false);

		// Bob is refused opening the Assistant place, persona thing, and session transcript.
		await assert.rejects(() => as(bob, (ctx) => ctx.get(Workspace, { workspace: seeded.place })));
		await assert.rejects(() =>
			as(bob, (ctx) => ctx.get(InstructionsKind.contract, { workspace: seeded.place, thing: seeded.persona })),
		);
		await assert.rejects(() =>
			as(bob, (ctx) => ctx.get(AgentConversation, { session: seeded.session, conversation: main })),
		);
		assert.deepEqual(t.errors, []);
	});

	it("sends plugin-authored inputs with AssistantInput entry kind and deduplicates repeated requestId", async () => {
		const seeded = await waitSeeded();
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
		const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Good morning!"] }, context);
		await setSessionModel(seeded.session, { provider, model: ids.model("faux-1"), thinking: "off" });

		const answer = await waitAnswer(seeded.session, async (root) => {
			const assistant = await root.get(Assistant, {});
			await assistant.send({ text: "Morning briefing", requestId: "dedupe-1", source: "Briefing" }, root);
		});

		assert.equal(answer.answers.length, 1);
		assert.equal(answer.answers[0]!.text, "Good morning!");
		assert.deepEqual(answer.answers[0]!.author, {
			kind: "plugin",
			plugin: "brettinternet.assistant",
			name: "Briefing",
		});

		// Repeat the exact same requestId: must be placed once.
		await asServer(async (root) => {
			const assistant = await root.get(Assistant, {});
			await assistant.send({ text: "Morning briefing", requestId: "dedupe-1", source: "Briefing" }, root);
		});

		const entries = await as(owner, async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: seeded.session, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: seeded.session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, within("agent main", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session: seeded.session, conversation: main });
			const { items } = await withTicks(feed, "read")!.entries({ limit: 20, order: "descending" }, ctx);
			return items as readonly { kind: string; data?: unknown }[];
		});

		const proactiveEntries = entries.filter((entry) => entry.kind === AssistantInput.kind);
		assert.equal(proactiveEntries.length, 1);
		assert.deepEqual(proactiveEntries[0]!.data, {
			harness: "drawn",
			author: { kind: "plugin", plugin: "brettinternet.assistant", name: "Briefing" },
			drawn: { text: "Morning briefing", source: "Briefing" },
		});
		assert.deepEqual(t.errors, []);
	});
});
