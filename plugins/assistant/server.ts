// Server facet for brettinternet.assistant: seeds one private Assistant place and session, locks down tools,
// and exposes `Assistant.send` for proactive plugin-authored inputs.

import {
	bool,
	type Ctx,
	contribute,
	defineFacet,
	idOf,
	obj,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { DOCS_SWITCHES, DocsToolsKind } from "@earendil-works/pi-roam/v1/docs";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MANAGE } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsId, InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeWorkspace, OneThing, ServerRuntime, Things, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { Assistant, type AssistantSeeded } from "./contract.server.ts";
import { AssistantInput, AssistantPlace, DEFAULT_PERSONA } from "./contract.ts";
import { assistantPlugin } from "./plugin.ts";

/** Persisted seeding progress so restarts, Apply reloads, and partial crashes never duplicate the place or session. */
const SeedRecord = obj({
	place: opt(WorkspaceId),
	persona: opt(InstructionsId),
	deviceHidden: opt(bool()),
	session: opt(SessionId),
});

type SeedRecord = Static<typeof SeedRecord>;

const SeedDocument = assistantPlugin.document("seed", {
	schema: SeedRecord,
	version: 1,
	initial: () => ({}),
	persist: true,
	checkpointWhen: () => true,
});

/** Extracts a complete `AssistantSeeded` value once every step has committed. */
function seededOf(record: SeedRecord): AssistantSeeded | null {
	if (record.place === undefined || record.persona === undefined || record.session === undefined) return null;
	if (record.deviceHidden !== true) return null;
	return { place: record.place, persona: record.persona, session: record.session };
}

export default defineFacet((host) => {
	workspaceServer(host, AssistantPlace, {
		making: async () => ({
			private: true,
			showsThings: true,
			things: [
				{
					kind: InstructionsKind,
					name: "Persona",
					input: { text: DEFAULT_PERSONA },
					fixed: true,
				},
				{
					kind: CodingToolsKind,
					name: "Coding tools",
					input: { disabled: [...CODING_SWITCHES] },
					fixed: false,
				},
				{
					kind: TerminalToolsKind,
					name: "Terminal tools",
					input: { disabled: [...TERMINAL_SWITCHES, MANAGE] },
					fixed: false,
				},
				{
					kind: DocsToolsKind,
					name: "Docs",
					input: { disabled: [...DOCS_SWITCHES, MANAGE] },
					fixed: false,
				},
			],
		}),
	});

	host.serve(Assistant, (_params, object) => {
		const runtime = object.registry(ServerRuntime);
		const seed = object.document(SeedDocument);
		let inFlight: Promise<AssistantSeeded> | undefined;

		async function runSeeding(ctx: Ctx<PiRoamPrincipal>): Promise<AssistantSeeded> {
			const existing = seededOf(seed.value);
			if (existing !== null) return existing;

			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const owner = await things.owner({}, ctx);
			const by = { kind: "person", person: owner } as const;

			let place = seed.value.place;
			if (place === undefined) {
				({ workspace: place } = await makeWorkspace(
					things,
					AssistantPlace,
					{ workspace: pi, name: "Assistant", input: {}, by },
					ctx,
				));
				await seed.change((draft) => {
					draft.place = place;
				}, ctx);
			}

			let persona = seed.value.persona;
			if (persona === undefined) {
				const list = await ctx.get(ThingsList, { workspace: place, kind: InstructionsKind.name, from: "" });
				const rows = await until(list.list, (value) => value.rows.length > 0, ctx);
				const found = idOf(InstructionsKind, rows.rows[0]!);
				if (found === undefined) throw new Error("assistant: seeded Persona instructions thing not found");
				persona = found;
				await seed.change((draft) => {
					draft.persona = persona;
				}, ctx);
			}

			if (seed.value.deviceHidden !== true) {
				const deviceRef = await ctx.get(OneThing, { kind: ThisDevice.name });
				const device = await until(deviceRef.thing, (id) => id !== "", ctx);
				const ws = await ctx.get(Workspace, { workspace: place });
				const hide = withTicks(ws, "hide");
				if (hide === undefined) throw new Error("assistant: server lacks Hide tick on Assistant place");
				await hide.hideThing({ thing: device, shown: false }, ctx);
				await seed.change((draft) => {
					draft.deviceHidden = true;
				}, ctx);
			}

			let session = seed.value.session;
			if (session === undefined) {
				const { workspace: sessionWs } = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: place, name: "Assistant", input: { shared: false }, by },
					ctx,
				);
				session = sessionOf(sessionWs);
				await seed.change((draft) => {
					draft.session = session;
				}, ctx);
			}

			return { place, persona, session };
		}

		function ensureSeeded(ctx: Ctx<PiRoamPrincipal>): Promise<AssistantSeeded> {
			const existing = seededOf(seed.value);
			if (existing !== null) return Promise.resolve(existing);
			if (inFlight !== undefined) return inFlight;
			const run = runSeeding(ctx).finally(() => {
				if (inFlight === run) inFlight = undefined;
			});
			inFlight = run;
			return run;
		}

		// Kick off idempotent seeding automatically when the facet activates (startup and Apply).
		object.open(
			async (openCtx) => {
				void runtime.value.host
					.root((root) => ensureSeeded(root), openCtx)
					.catch(() => {
						// Ignore abort during reload/shutdown; explicit callers still surface any real failure.
					});
				return null;
			},
			async () => {},
		);

		return {
			seeded: object.derive([seed], ([record]) => seededOf(record)),
			ensureSeeded: (_args, ctx) => ensureSeeded(ctx),
			send: async ({ text, requestId, source, whenBusy }, ctx) => {
				const { session } = await ensureSeeded(ctx);
				const data = source === undefined ? { text } : { text, source };
				await runtime.value.host.root(async (root) => {
					const control = await root.get(SessionControl, { session });
					await control.send(
						{
							text,
							author: { kind: "plugin", plugin: assistantPlugin.name, name: source ?? "Assistant" },
							entry: { kind: AssistantInput.kind, data },
							requestId,
							whenBusy: whenBusy ?? "followUp",
						},
						root,
					);
				}, ctx);
				return { session };
			},
		};
	});

	// Hold `Assistant` for the facet's lifetime so seeding runs on Apply and server startup.
	contribute(host, assistantPlugin.id("seeder"), (object) => {
		object.get(Assistant, {});
	});
});
