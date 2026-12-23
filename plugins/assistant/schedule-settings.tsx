// Settings components for `ScheduleKind` and `SchedulerKind` in Pi Roam Settings.

import { Button, Input, SelectionControlAndLabel, Stack, Switch, Text, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { ScheduleKind, SchedulerKind, ScheduleSpec } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseOnceTimestamp } from "./schedule-eval.ts";

/** Members read by `ScheduleSettings`. */
export const SCHEDULE_SETTINGS_READ = [
	"spec",
	"timezone",
	"prompt",
	"quietIfNothing",
	"flushDigest",
	"enabled",
	"nextRunAt",
	"lastRun",
] as const;

/** Members read by `SchedulerSettings`. */
export const SCHEDULER_SETTINGS_READ = ["dailyCap", "sentToday", "dayKey", "capReached"] as const;

type SpecKind = ScheduleSpec["kind"];

function specValueText(spec: ScheduleSpec): string {
	switch (spec.kind) {
		case "cron":
			return spec.expr;
		case "interval":
			return String(Math.round(spec.everyMs / 1_000));
		case "once":
			return new Date(spec.atMs).toISOString();
	}
}

function formatTimestamp(ms: number, timezone: string): string {
	try {
		return new Intl.DateTimeFormat("en-US", {
			timeZone: timezone,
			dateStyle: "medium",
			timeStyle: "short",
		}).format(new Date(ms));
	} catch {
		return new Date(ms).toISOString();
	}
}

/** Settings panel for a single `ScheduleKind` thing. */
export function ScheduleSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ScheduleKind, typeof SCHEDULE_SETTINGS_READ>) {
	const { spec, timezone, prompt, quietIfNothing, flushDigest, enabled, nextRunAt, lastRun } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const [kindDraft, setKindDraft] = useState<SpecKind>();
	const [specDraft, setSpecDraft] = useState<string>();
	const [tzDraft, setTzDraft] = useState<string>();
	const [promptDraft, setPromptDraft] = useState<string>();
	const [localError, setLocalError] = useState<string>();

	const activeKind = kindDraft ?? spec.kind;
	const activeSpecValue = specDraft ?? (kindDraft === undefined ? specValueText(spec) : "");
	const activeTz = tzDraft ?? timezone;
	const activePrompt = promptDraft ?? prompt;
	const dirty =
		kindDraft !== undefined || specDraft !== undefined || tzDraft !== undefined || promptDraft !== undefined;

	const save = async () => {
		if (edit === undefined || !dirty) return;
		setLocalError(undefined);
		let nextSpec: ScheduleSpec;
		try {
			switch (activeKind) {
				case "cron":
					nextSpec = { kind: "cron", expr: activeSpecValue.trim() };
					break;
				case "interval": {
					const seconds = Number(activeSpecValue.trim());
					if (!Number.isFinite(seconds) || seconds < 1) {
						setLocalError("Interval must be at least 1 second.");
						return;
					}
					nextSpec = {
						kind: "interval",
						everyMs: Math.round(seconds * 1_000),
						anchorMs: spec.kind === "interval" ? spec.anchorMs : Date.now(),
					};
					break;
				}
				case "once":
					nextSpec = { kind: "once", atMs: parseOnceTimestamp(activeSpecValue, activeTz) };
					break;
			}
		} catch (error) {
			setLocalError(error instanceof Error ? error.message : String(error));
			return;
		}

		const result = await action.run((ctx) =>
			edit.update(
				{
					spec: nextSpec,
					timezone: activeTz.trim(),
					prompt: activePrompt,
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			setKindDraft(undefined);
			setSpecDraft(undefined);
			setTzDraft(undefined);
			setPromptDraft(undefined);
		}
	};

	const specLabel =
		activeKind === "cron" ? t("cronExpr") : activeKind === "interval" ? t("intervalSeconds") : t("onceAt");

	return (
		<Stack gap="small" data-schedule-settings="">
			{edit === undefined ? (
				<Stack gap="xSmall">
					<Text data-schedule-enabled={String(enabled)}>{`${t("enabled")}: ${enabled ? "on" : "off"}`}</Text>
					<Text data-schedule-spec="">{`${activeKind}: ${specValueText(spec)} (${timezone})`}</Text>
					<Text data-schedule-prompt="">{prompt}</Text>
				</Stack>
			) : (
				<Stack gap="small">
					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-schedule-enabled=""
								checked={enabled}
								disabled={action.pending}
								onCheckedChange={(checked) => action.run((ctx) => edit.update({ enabled: checked }, ctx))}
							>
								<Switch.Thumb />
							</Switch.Root>
						}
					>
						{t("enabled")}
					</SelectionControlAndLabel>

					<Stack direction="row" gap="xSmall">
						{(["cron", "interval", "once"] as const).map((kind) => (
							<Button
								key={kind}
								data-schedule-kind={kind}
								hierarchy={activeKind === kind ? "primary" : "secondary"}
								onClick={() => {
									setKindDraft(kind === spec.kind ? undefined : kind);
									setSpecDraft(kind === spec.kind ? undefined : "");
									setLocalError(undefined);
								}}
							>
								{kind === "cron" ? t("kindCron") : kind === "interval" ? t("kindInterval") : t("kindOnce")}
							</Button>
						))}
					</Stack>

					<Input
						data-schedule-spec-input=""
						aria-label={specLabel}
						placeholder={specLabel}
						value={activeSpecValue}
						onChange={(event) => setSpecDraft(event.currentTarget.value)}
					/>

					<Input
						data-schedule-timezone=""
						aria-label={t("timezone")}
						placeholder={t("timezone")}
						value={activeTz}
						onChange={(event) => setTzDraft(event.currentTarget.value)}
					/>

					<TextArea
						data-schedule-prompt-input=""
						aria-label={t("prompt")}
						placeholder={t("prompt")}
						rows={4}
						value={activePrompt}
						onChange={(event) => setPromptDraft(event.currentTarget.value)}
					/>

					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-schedule-quiet=""
								checked={quietIfNothing}
								disabled={action.pending}
								onCheckedChange={(checked) =>
									action.run((ctx) => edit.update({ quietIfNothing: checked }, ctx))
								}
							>
								<Switch.Thumb />
							</Switch.Root>
						}
					>
						{t("quietIfNothing")}
					</SelectionControlAndLabel>

					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-schedule-flush-digest=""
								checked={flushDigest}
								disabled={action.pending}
								onCheckedChange={(checked) => action.run((ctx) => edit.update({ flushDigest: checked }, ctx))}
							>
								<Switch.Thumb />
							</Switch.Root>
						}
					>
						{t("flushDigest")}
					</SelectionControlAndLabel>

					<Button data-schedule-save="" disabled={!dirty} pending={action.pending} onClick={save}>
						{t("save")}
					</Button>
				</Stack>
			)}

			<Text data-schedule-next-run="">
				{nextRunAt === null ? t("noNextRun") : t("nextRun", formatTimestamp(nextRunAt, timezone))}
			</Text>
			{lastRun === null ? null : (
				<Text data-schedule-last-run={lastRun.outcome}>
					{t("lastRun", lastRun.outcome, formatTimestamp(lastRun.firedAt, timezone))}
				</Text>
			)}
			<ErrorLine text={localError ?? action.error} />
		</Stack>
	);
}

/** Settings panel for the seeded `SchedulerKind` thing (daily automated send cap & cap state). */
export function SchedulerSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof SchedulerKind, typeof SCHEDULER_SETTINGS_READ>) {
	const { dailyCap, sentToday, dayKey, capReached } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();

	const save = async () => {
		if (edit === undefined || draft === undefined) return;
		if (draft === String(dailyCap) && !action.pending) {
			setDraft(undefined);
			return;
		}
		const sent = draft;
		const parsed = Number(sent);
		if (!Number.isInteger(parsed) || parsed < 0) return;
		const result = await action.overlap((ctx) => edit.setDailyCap({ dailyCap: parsed }, ctx));
		if (result.kind === "done") setDraft((now) => (now === sent ? undefined : now));
	};

	return (
		<Stack gap="xSmall" data-scheduler-settings="">
			{edit === undefined ? (
				<Text data-scheduler-cap-value="">{`${t("dailyCap")}: ${dailyCap}`}</Text>
			) : (
				<Input
					data-scheduler-daily-cap=""
					aria-label={t("dailyCap")}
					inputMode="numeric"
					value={draft ?? String(dailyCap)}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onBlur={save}
				/>
			)}
			<Text data-scheduler-usage="">{t("dailyUsage", sentToday, dailyCap, dayKey)}</Text>
			{capReached ? <Text data-scheduler-cap-reached="true">{t("capReachedNotice")}</Text> : null}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
