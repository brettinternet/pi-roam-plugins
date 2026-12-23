// Server facet for brettinternet.assistant: seeds one private Assistant place and session, locks down tools,
// serves `ScheduleKind` and `SchedulerKind`, runs the scheduler timer, and exposes `Assistant.send`.

import {
	bool,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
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
import {
	makeWorkspace,
	OneThing,
	ServerRuntime,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { Assistant, type AssistantSeeded, Scheduler } from "./contract.server.ts";
import {
	AssistantInput,
	AssistantPlace,
	DEFAULT_PERSONA,
	EventRouterId,
	EventRouterKind,
	EventSourceKind,
	ScheduleKind,
	SchedulerId,
	SchedulerKind,
	type ScheduleSpec,
} from "./contract.ts";
import { serveEventIngest } from "./event-routes.ts";
import { EventStore, serveEventStore } from "./event-store.ts";
import { assistantPlugin } from "./plugin.ts";
import { ScheduleStore, serveScheduleStore } from "./schedule-store.ts";
import { serveScheduler } from "./scheduler.ts";

/** Persisted seeding progress so restarts, Apply reloads, and partial crashes never duplicate the place or session. */
const SeedRecord = obj({
	place: opt(WorkspaceId),
	persona: opt(InstructionsId),
	scheduler: opt(SchedulerId),
	eventRouter: opt(EventRouterId),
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

const FALLBACK_SPEC: ScheduleSpec = { kind: "once", atMs: 0 };

/** Extracts a complete `AssistantSeeded` value once every step has committed. */
function seededOf(record: SeedRecord): AssistantSeeded | null {
	if (
		record.place === undefined ||
		record.persona === undefined ||
		record.scheduler === undefined ||
		record.eventRouter === undefined ||
		record.session === undefined
	) {
		return null;
	}
	if (record.deviceHidden !== true) return null;
	return {
		place: record.place,
		persona: record.persona,
		scheduler: record.scheduler,
		eventRouter: record.eventRouter,
		session: record.session,
	};
}

export default defineFacet((host) => {
	serveScheduleStore(host);
	serveEventStore(host);
	serveEventIngest(host);
	serveScheduler(host);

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
					kind: SchedulerKind,
					name: "Scheduler",
					input: {},
					fixed: true,
				},
				{
					kind: EventRouterKind,
					name: "Events",
					input: {},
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

	thingServer(host, ScheduleKind, {
		implement: ({ thing, self }) => {
			const store = self.get(ScheduleStore, {});
			const read = () => self.liveQuery(store.rows.one, { schedule: thing }, { first: 1 });
			let row: ReturnType<typeof read> | undefined;
			const theRow = () => {
				row ??= read();
				return row;
			};
			return {
				spec: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.spec ?? FALLBACK_SPEC),
				timezone: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.timezone ?? "UTC"),
				prompt: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.prompt ?? ""),
				quietIfNothing: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.quietIfNothing ?? false),
				flushDigest: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.flushDigest ?? false),
				enabled: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.enabled ?? false),
				nextRunAt: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.nextRunAt ?? null),
				lastRun: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.lastRun ?? null),
				update: (patch, ctx) => store.update({ schedule: thing, patch }, ctx),
			};
		},
		making: async ({ workspace, thing, input }, ctx) => {
			const assistant = await ctx.get(Assistant, {});
			const seeded = await assistant.ensureSeeded({}, ctx);
			if (workspace !== seeded.place && workspace !== seeded.session) {
				throw forbidden("assistant: schedules may only be created in the Assistant place or session");
			}
			const store = await ctx.get(ScheduleStore, {});
			await store.create(
				{
					schedule: thing,
					name: "Schedule",
					spec: input.spec,
					timezone: input.timezone ?? "UTC",
					prompt: input.prompt,
					quietIfNothing: input.quietIfNothing ?? false,
					flushDigest: input.flushDigest ?? false,
					enabled: input.enabled ?? true,
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(ScheduleStore, {})).remove({ schedule: thing }, ctx);
		},
	});

	thingServer(host, SchedulerKind, {
		implement: ({ self }) => {
			const store = self.get(ScheduleStore, {});
			return {
				dailyCap: () => self.derive([store.policy], ([policy]) => policy.dailyCap),
				sentToday: () => self.derive([store.policy], ([policy]) => policy.sentToday),
				dayKey: () => self.derive([store.policy], ([policy]) => policy.dayKey),
				capReached: () => self.derive([store.policy], ([policy]) => policy.sentToday >= policy.dailyCap),
				setDailyCap: ({ dailyCap }, ctx) => store.setDailyCap({ dailyCap }, ctx),
			};
		},
		making: async ({ input }, ctx) => {
			if (input.dailyCap !== undefined) {
				await (await ctx.get(ScheduleStore, {})).setDailyCap({ dailyCap: input.dailyCap }, ctx);
			}
		},
	});

	thingServer(host, EventSourceKind, {
		implement: ({ thing, self }) => {
			const store = self.get(EventStore, {});
			const read = () => self.liveQuery(store.sources.one, { source: thing }, { first: 1 });
			let row: ReturnType<typeof read> | undefined;
			const theRow = () => {
				row ??= read();
				return row;
			};
			return {
				slug: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.slug ?? ""),
				enabled: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.enabled ?? false),
				cooldownSeconds: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.cooldownSeconds ?? 0),
				hasToken: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.hasToken ?? false),
				tokenUpdatedAt: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.tokenUpdatedAt ?? null),
				lastEventAt: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.lastEventAt ?? null),
				sentThisHour: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.sentThisHour ?? 0),
				update: (patch, ctx) => store.updateSource({ source: thing, patch }, ctx),
				rotateToken: (_args, ctx) => store.rotateToken({ source: thing }, ctx),
				revokeToken: (_args, ctx) => store.revokeToken({ source: thing }, ctx),
			};
		},
		making: async ({ workspace, thing, input }, ctx) => {
			const assistant = await ctx.get(Assistant, {});
			const seeded = await assistant.ensureSeeded({}, ctx);
			if (workspace !== seeded.place && workspace !== seeded.session) {
				throw forbidden("assistant: event sources may only be created in the Assistant place or session");
			}
			const derivedSlug = input.slug?.trim() || "source";
			const store = await ctx.get(EventStore, {});
			await store.createSource(
				{
					source: thing,
					slug: derivedSlug,
					enabled: input.enabled ?? true,
					cooldownSeconds: input.cooldownSeconds ?? 0,
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(EventStore, {})).removeSource({ source: thing }, ctx);
		},
	});

	thingServer(host, EventRouterKind, {
		implement: ({ self }) => {
			const store = self.get(EventStore, {});
			return {
				rules: () => self.derive([store.router], ([state]) => state.rules),
				defaultAction: () => self.derive([store.router], ([state]) => state.defaultAction),
				quietHours: () => self.derive([store.router], ([state]) => state.quietHours),
				maxPerSourcePerHour: () => self.derive([store.router], ([state]) => state.maxPerSourcePerHour),
				maxTotalPerDay: () => self.derive([store.router], ([state]) => state.maxTotalPerDay),
				failOpenHighUrgency: () => self.derive([store.router], ([state]) => state.failOpenHighUrgency),
				sentToday: () => self.derive([store.router], ([state]) => state.sentToday),
				dayKey: () => self.derive([store.router], ([state]) => state.dayKey),
				queuedCount: () => self.derive([store.router], ([state]) => state.queuedCount),
				update: (patch, ctx) => store.updateRouter({ patch }, ctx),
			};
		},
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

			let scheduler = seed.value.scheduler;
			if (scheduler === undefined) {
				const list = await ctx.get(ThingsList, { workspace: place, kind: SchedulerKind.name, from: "" });
				const rows = await until(list.list, (value) => value.rows.length > 0, ctx);
				const found = idOf(SchedulerKind, rows.rows[0]!);
				if (found === undefined) throw new Error("assistant: seeded Scheduler thing not found");
				scheduler = found;
				await seed.change((draft) => {
					draft.scheduler = scheduler;
				}, ctx);
			}

			let eventRouter = seed.value.eventRouter;
			if (eventRouter === undefined) {
				const list = await ctx.get(ThingsList, { workspace: place, kind: EventRouterKind.name, from: "" });
				const rows = await until(list.list, (value) => value.rows.length > 0, ctx);
				const found = idOf(EventRouterKind, rows.rows[0]!);
				if (found === undefined) throw new Error("assistant: seeded Events router thing not found");
				eventRouter = found;
				await seed.change((draft) => {
					draft.eventRouter = eventRouter;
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

			return { place, persona, scheduler, eventRouter, session };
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

	// Hold `Assistant` and `Scheduler` for the facet's lifetime so seeding and the scheduler timer run on Apply and startup.
	contribute(host, assistantPlugin.id("seeder"), (object) => {
		object.get(Assistant, {});
		object.get(Scheduler, {});
	});
});
