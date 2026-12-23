// Worker facet for brettinternet.assistant: registers agent tools for creating, reading, and editing
// scheduled prompts and reminders (`ScheduleKind`). Listing and removal use Pi Roam's built-in
// `pi__things__workspace__things` and `pi__things__workspace__remove` tools.

import {
	agentTool,
	bool,
	defineFacet,
	int,
	invalid,
	lit,
	nul,
	obj,
	opt,
	type Static,
	str,
	union,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ScheduleId, ScheduleKind, ScheduleLastRun, ScheduleSpec, type ScheduleUpdateInput } from "./contract.ts";
import { parseOnceTimestamp } from "./schedule-eval.ts";

const SCHEDULE_FROM = `\`schedule\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

const ToolOnceSpec = obj({
	kind: lit("once"),
	atMs: opt(int({ min: 0 })),
	inSeconds: opt(int({ min: 1, max: 31_536_000 })),
	at: opt(str({ min: 1, max: 64 })),
});

const ToolIntervalSpec = obj({
	kind: lit("interval"),
	everyMs: int({ min: 1_000, max: 31_536_000_000 }),
	anchorMs: opt(int({ min: 0 })),
});

const ToolCronSpec = obj({
	kind: lit("cron"),
	expr: str({ min: 1, max: 120 }),
});

const ToolScheduleSpec = union([ToolCronSpec, ToolIntervalSpec, ToolOnceSpec]);
type ToolScheduleSpec = Static<typeof ToolScheduleSpec>;

const INSTRUCTIONS =
	"Schedules and reminders fire prompts into the Assistant session on a cron expression, fixed interval, or one-shot time.\n" +
	`- List existing schedules with ${agentTool(Workspace.name, "things")} (filter \`kind: "brettinternet__assistant__schedule"\`).\n` +
	`- Remove a schedule with ${agentTool(Workspace.name, "remove")} (\`{ thing: scheduleId }\`).\n` +
	'- For a one-shot reminder, pass `spec: { kind: "once", inSeconds: 120 }` (relative), `{ kind: "once", at: "2026-03-08T08:00" }` (in `timezone`), or `{ kind: "once", atMs }`.\n' +
	'- For a recurring cron schedule, pass `spec: { kind: "cron", expr: "0 8 * * *" }` and an IANA `timezone` (e.g. `"America/Los_Angeles"`).\n' +
	"- Set `quietIfNothing: true` for briefings or checks that should stay silent when nothing needs attention.";

function normalizeSpec(spec: ToolScheduleSpec, timezone: string): ScheduleSpec {
	switch (spec.kind) {
		case "cron":
			return { kind: "cron", expr: spec.expr };
		case "interval":
			return { kind: "interval", everyMs: spec.everyMs, anchorMs: spec.anchorMs ?? Date.now() };
		case "once": {
			if (spec.atMs !== undefined) return { kind: "once", atMs: spec.atMs };
			if (spec.inSeconds !== undefined) return { kind: "once", atMs: Date.now() + spec.inSeconds * 1_000 };
			if (spec.at !== undefined) {
				try {
					return { kind: "once", atMs: parseOnceTimestamp(spec.at, timezone) };
				} catch (error) {
					throw invalid("args", error instanceof Error ? error.message : String(error));
				}
			}
			throw invalid("args", "once schedule requires `atMs`, `inSeconds`, or `at`");
		}
	}
}

export default defineFacet((_host, self) => {
	thingTools(self, ScheduleKind, {
		description: "Schedules and reminders: cron, fixed-interval, or one-shot prompts sent to the Assistant session.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [make(here), read(), update()],
	});
});

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Creates a schedule or reminder in this session (or in \`workspace\`, ${WORKSPACE_FROM}). ` +
			'`spec` is `{ kind: "cron", expr }`, `{ kind: "interval", everyMs, anchorMs? }`, or `{ kind: "once", inSeconds | at | atMs }`. ' +
			`Answers \`{ schedule }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			spec: ToolScheduleSpec,
			timezone: opt(str({ min: 1, max: 100 })),
			prompt: str({ min: 1, max: SAID_MAX }),
			quietIfNothing: opt(bool()),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({ schedule: ScheduleId }),
		execute: async ({ workspace, name, spec, timezone, prompt, quietIfNothing, enabled }, _api, context) => {
			const tz = timezone ?? "UTC";
			const normalized = normalizeSpec(spec, tz);
			return answered({
				schedule: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace,
							ScheduleKind,
							{
								name,
								input: {
									spec: normalized,
									timezone: tz,
									prompt,
									...(quietIfNothing === undefined ? {} : { quietIfNothing }),
									...(enabled === undefined ? {} : { enabled }),
								},
							},
							ctx,
						),
					context,
				),
			});
		},
	});
}

function read() {
	return defineTool({
		name: "read",
		description: `Reads a schedule's configuration, next run time, and last run outcome (${SCHEDULE_FROM}).`,
		parameters: obj({ schedule: ScheduleId }),
		structuredOutputSchema: obj({
			spec: ScheduleSpec,
			timezone: str(),
			prompt: str(),
			quietIfNothing: bool(),
			enabled: bool(),
			nextRunAt: union([int({ min: 0 }), nul()]),
			lastRun: union([ScheduleLastRun, nul()]),
		}),
		replay: "safe",
		execute: async ({ schedule }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const reading = await getThingWith(ScheduleKind, schedule, "read", ctx);
					return {
						spec: reading.spec.value,
						timezone: reading.timezone.value,
						prompt: reading.prompt.value,
						quietIfNothing: reading.quietIfNothing.value,
						enabled: reading.enabled.value,
						nextRunAt: reading.nextRunAt.value,
						lastRun: reading.lastRun.value,
					};
				}, context),
			),
	});
}

function update() {
	return defineTool({
		name: "update",
		description: `Updates a schedule's timing, timezone, prompt, quietIfNothing, or enabled state (${SCHEDULE_FROM}).`,
		parameters: obj({
			schedule: ScheduleId,
			spec: opt(ToolScheduleSpec),
			timezone: opt(str({ min: 1, max: 100 })),
			prompt: opt(str({ min: 1, max: SAID_MAX })),
			quietIfNothing: opt(bool()),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ schedule, spec, timezone, prompt, quietIfNothing, enabled }, _api, context) => {
			await chord(async (ctx) => {
				const editing = await getThingWith(ScheduleKind, schedule, "edit", ctx);
				const tz = timezone ?? editing.timezone.value;
				const patch: ScheduleUpdateInput = {
					...(spec === undefined ? {} : { spec: normalizeSpec(spec, tz) }),
					...(timezone === undefined ? {} : { timezone }),
					...(prompt === undefined ? {} : { prompt }),
					...(quietIfNothing === undefined ? {} : { quietIfNothing }),
					...(enabled === undefined ? {} : { enabled }),
				};
				await editing.update(patch, ctx);
			}, context);
			return answered({});
		},
	});
}
