// Settings components for `EventSourceKind` and `EventRouterKind` in Pi Roam Settings.

import { Button, Input, SelectionControlAndLabel, Stack, Switch, Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type {
	EventAction,
	EventRouterKind,
	EventRule,
	EventSourceKind,
	EventUrgency,
	QuietHoursConfig,
} from "./contract.ts";
import { messages } from "./messages.ts";

/** Members read by `EventSourceSettings`. */
export const EVENT_SOURCE_SETTINGS_READ = [
	"slug",
	"enabled",
	"cooldownSeconds",
	"hasToken",
	"tokenUpdatedAt",
	"lastEventAt",
	"sentThisHour",
] as const;

/** Members read by `EventRouterSettings`. */
export const EVENT_ROUTER_SETTINGS_READ = [
	"rules",
	"defaultAction",
	"quietHours",
	"maxPerSourcePerHour",
	"maxTotalPerDay",
	"failOpenHighUrgency",
	"sentToday",
	"dayKey",
	"queuedCount",
] as const;

const ACTIONS: readonly EventAction[] = ["immediate", "digest", "drop"];
const URGENCIES: readonly (EventUrgency | "")[] = ["", "low", "normal", "high"];

/** Settings panel for a single `EventSourceKind` thing. */
export function EventSourceSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof EventSourceKind, typeof EVENT_SOURCE_SETTINGS_READ>) {
	const { slug, enabled, cooldownSeconds, hasToken, sentThisHour } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const [slugDraft, setSlugDraft] = useState<string>();
	const [cooldownDraft, setCooldownDraft] = useState<string>();
	const [revealedToken, setRevealedToken] = useState<string>();
	const [localError, setLocalError] = useState<string>();

	const activeSlug = slugDraft ?? slug;
	const activeCooldown = cooldownDraft ?? String(cooldownSeconds);
	const dirty = slugDraft !== undefined || cooldownDraft !== undefined;

	const save = async () => {
		if (edit === undefined || !dirty) return;
		setLocalError(undefined);
		const parsedCooldown = Number(activeCooldown.trim());
		if (!Number.isInteger(parsedCooldown) || parsedCooldown < 0) {
			setLocalError("Cooldown must be a non-negative integer.");
			return;
		}
		const result = await action.run((ctx) =>
			edit.update(
				{
					slug: activeSlug.trim(),
					cooldownSeconds: parsedCooldown,
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			setSlugDraft(undefined);
			setCooldownDraft(undefined);
		}
	};

	const rotate = async () => {
		if (edit === undefined) return;
		setLocalError(undefined);
		const result = await action.run((ctx) => edit.rotateToken({}, ctx));
		if (result.kind === "done") {
			setRevealedToken(result.value.token);
		}
	};

	const revoke = async () => {
		if (edit === undefined) return;
		setLocalError(undefined);
		const result = await action.run((ctx) => edit.revokeToken({}, ctx));
		if (result.kind === "done") {
			setRevealedToken(undefined);
		}
	};

	return (
		<Stack gap="small" data-event-source-settings="">
			{edit === undefined ? (
				<Stack gap="xSmall">
					<Text data-event-source-slug="">{slug}</Text>
					<Text data-event-source-enabled={String(enabled)}>{`${t("enabled")}: ${enabled ? "on" : "off"}`}</Text>
					<Text data-event-source-cooldown="">{`${t("cooldownSeconds")}: ${cooldownSeconds}`}</Text>
				</Stack>
			) : (
				<Stack gap="small">
					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-event-source-enabled=""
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

					<Input
						data-event-source-slug-input=""
						aria-label={t("sourceSlug")}
						placeholder={t("sourceSlug")}
						value={activeSlug}
						onChange={(event) => setSlugDraft(event.currentTarget.value)}
					/>

					<Input
						data-event-source-cooldown-input=""
						aria-label={t("cooldownSeconds")}
						placeholder={t("cooldownSeconds")}
						inputMode="numeric"
						value={activeCooldown}
						onChange={(event) => setCooldownDraft(event.currentTarget.value)}
					/>

					<Button data-event-source-save="" disabled={!dirty} pending={action.pending} onClick={save}>
						{t("save")}
					</Button>

					<Stack direction="row" gap="xSmall">
						<Button data-event-source-rotate="" pending={action.pending} onClick={rotate}>
							{hasToken ? t("rotateToken") : t("generateToken")}
						</Button>
						{hasToken ? (
							<Button
								data-event-source-revoke=""
								hierarchy="secondary"
								pending={action.pending}
								onClick={revoke}
							>
								{t("revokeToken")}
							</Button>
						) : null}
					</Stack>
				</Stack>
			)}

			<Text data-event-source-token-status={hasToken ? "present" : "missing"}>
				{hasToken ? t("tokenPresent") : t("tokenMissing")}
			</Text>
			{revealedToken === undefined ? null : (
				<Stack gap="xSmall" data-event-source-token-reveal="">
					<Text>{t("tokenOnceNotice")}</Text>
					<Input aria-label="Bearer token" readOnly value={revealedToken} />
				</Stack>
			)}
			<Text data-event-source-hourly="">{t("sourceHourlyUsage", sentThisHour)}</Text>
			<ErrorLine text={localError ?? action.error} />
		</Stack>
	);
}

/** Settings panel for the seeded `EventRouterKind` thing (rules, quiet hours, and rate caps). */
export function EventRouterSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof EventRouterKind, typeof EVENT_ROUTER_SETTINGS_READ>) {
	const {
		rules,
		defaultAction,
		quietHours,
		maxPerSourcePerHour,
		maxTotalPerDay,
		failOpenHighUrgency,
		sentToday,
		dayKey,
		queuedCount,
	} = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const [rulesDraft, setRulesDraft] = useState<{ readonly id: number; readonly rule: EventRule }[]>();
	const [nextRuleId, setNextRuleId] = useState(1);
	const [defaultActionDraft, setDefaultActionDraft] = useState<EventAction>();
	const [quietDraft, setQuietDraft] = useState<QuietHoursConfig>();
	const [hourlyDraft, setHourlyDraft] = useState<string>();
	const [dailyDraft, setDailyDraft] = useState<string>();
	const [failOpenDraft, setFailOpenDraft] = useState<boolean>();
	const [localError, setLocalError] = useState<string>();

	const activeRuleEntries = rulesDraft ?? rules.map((rule, i) => ({ id: -(i + 1), rule }));
	const activeRules = activeRuleEntries.map((entry) => entry.rule);
	const activeDefaultAction = defaultActionDraft ?? defaultAction;
	const activeQuiet = quietDraft ?? quietHours;
	const activeHourly = hourlyDraft ?? String(maxPerSourcePerHour);
	const activeDaily = dailyDraft ?? String(maxTotalPerDay);
	const activeFailOpen = failOpenDraft ?? failOpenHighUrgency;
	const dirty =
		rulesDraft !== undefined ||
		defaultActionDraft !== undefined ||
		quietDraft !== undefined ||
		hourlyDraft !== undefined ||
		dailyDraft !== undefined ||
		failOpenDraft !== undefined;

	const actionLabel = (value: EventAction): string =>
		value === "immediate" ? t("actionImmediate") : value === "digest" ? t("actionDigest") : t("actionDrop");

	const updateRuleAt = (index: number, patch: Partial<EventRule>) => {
		const next = [...activeRuleEntries];
		const entry = next[index]!;
		const current = entry.rule;
		const source = patch.source !== undefined ? patch.source : current.source;
		const kind = patch.kind !== undefined ? patch.kind : current.kind;
		const urgency = patch.urgency !== undefined ? patch.urgency : current.urgency;
		const tag = patch.tag !== undefined ? patch.tag : current.tag;
		const merged: EventRule = {
			action: patch.action ?? current.action,
			...(source ? { source } : {}),
			...(kind ? { kind } : {}),
			...(urgency ? { urgency } : {}),
			...(tag ? { tag } : {}),
		};
		next[index] = { id: entry.id, rule: merged };
		setRulesDraft(next);
	};

	const save = async () => {
		if (edit === undefined || !dirty) return;
		setLocalError(undefined);
		const hourly = Number(activeHourly.trim());
		const daily = Number(activeDaily.trim());
		if (!Number.isInteger(hourly) || hourly < 0 || !Number.isInteger(daily) || daily < 0) {
			setLocalError("Rate caps must be non-negative integers.");
			return;
		}
		const result = await action.run((ctx) =>
			edit.update(
				{
					rules: activeRules,
					defaultAction: activeDefaultAction,
					quietHours: {
						...activeQuiet,
						start: activeQuiet.start.trim(),
						end: activeQuiet.end.trim(),
						timezone: activeQuiet.timezone.trim(),
					},
					maxPerSourcePerHour: hourly,
					maxTotalPerDay: daily,
					failOpenHighUrgency: activeFailOpen,
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			setRulesDraft(undefined);
			setDefaultActionDraft(undefined);
			setQuietDraft(undefined);
			setHourlyDraft(undefined);
			setDailyDraft(undefined);
			setFailOpenDraft(undefined);
		}
	};

	return (
		<Stack gap="small" data-event-router-settings="">
			<Text data-event-router-usage="">{t("routerUsage", sentToday, maxTotalPerDay, queuedCount, dayKey)}</Text>

			{edit === undefined ? (
				<Stack gap="xSmall">
					<Text>{`${t("defaultAction")}: ${actionLabel(defaultAction)}`}</Text>
					<Text>{`${t("maxPerSourcePerHour")}: ${maxPerSourcePerHour}`}</Text>
					<Text>{`${t("maxTotalPerDay")}: ${maxTotalPerDay}`}</Text>
				</Stack>
			) : (
				<Stack gap="small">
					<Text>{t("defaultAction")}</Text>
					<Stack direction="row" gap="xSmall">
						{ACTIONS.map((value) => (
							<Button
								key={value}
								data-event-default-action={value}
								hierarchy={activeDefaultAction === value ? "primary" : "secondary"}
								onClick={() => setDefaultActionDraft(value)}
							>
								{actionLabel(value)}
							</Button>
						))}
					</Stack>

					<Text>{t("rulesHeading")}</Text>
					{activeRuleEntries.map(({ id, rule }, index) => (
						<Stack key={id} gap="xSmall" data-event-rule-row={String(index)}>
							<Stack direction="row" gap="xSmall">
								<Input
									aria-label={t("ruleSource")}
									placeholder={t("ruleSource")}
									value={rule.source ?? ""}
									onChange={(event) =>
										updateRuleAt(index, { source: event.currentTarget.value.trim() || undefined })
									}
								/>
								<Input
									aria-label={t("ruleKind")}
									placeholder={t("ruleKind")}
									value={rule.kind ?? ""}
									onChange={(event) =>
										updateRuleAt(index, { kind: event.currentTarget.value.trim() || undefined })
									}
								/>
								<Input
									aria-label={t("ruleTag")}
									placeholder={t("ruleTag")}
									value={rule.tag ?? ""}
									onChange={(event) =>
										updateRuleAt(index, { tag: event.currentTarget.value.trim() || undefined })
									}
								/>
							</Stack>
							<Stack direction="row" gap="xSmall">
								{URGENCIES.map((u) => (
									<Button
										key={u || "any"}
										hierarchy={(rule.urgency ?? "") === u ? "primary" : "secondary"}
										onClick={() => {
											const next = [...activeRuleEntries];
											const entry = next[index]!;
											const { urgency: _old, ...rest } = entry.rule;
											next[index] = { id: entry.id, rule: u === "" ? rest : { ...rest, urgency: u } };
											setRulesDraft(next);
										}}
									>
										{u === "" ? t("ruleUrgency") : u}
									</Button>
								))}
								{ACTIONS.map((value) => (
									<Button
										key={value}
										hierarchy={rule.action === value ? "primary" : "secondary"}
										onClick={() => updateRuleAt(index, { action: value })}
									>
										{actionLabel(value)}
									</Button>
								))}
								<Button
									hierarchy="secondary"
									onClick={() => setRulesDraft(activeRuleEntries.filter((_, i) => i !== index))}
								>
									{t("removeRule")}
								</Button>
							</Stack>
						</Stack>
					))}
					<Button
						data-event-rule-add=""
						hierarchy="secondary"
						onClick={() => {
							setRulesDraft([...activeRuleEntries, { id: nextRuleId, rule: { action: "digest" } }]);
							setNextRuleId((n) => n + 1);
						}}
					>
						{t("addRule")}
					</Button>

					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-event-quiet-enabled=""
								checked={activeQuiet.enabled}
								disabled={action.pending}
								onCheckedChange={(checked) => setQuietDraft({ ...activeQuiet, enabled: checked })}
							>
								<Switch.Thumb />
							</Switch.Root>
						}
					>
						{t("quietHours")}
					</SelectionControlAndLabel>

					<Stack direction="row" gap="xSmall">
						<Input
							data-event-quiet-start=""
							aria-label={t("quietStart")}
							placeholder={t("quietStart")}
							value={activeQuiet.start}
							onChange={(event) => setQuietDraft({ ...activeQuiet, start: event.currentTarget.value })}
						/>
						<Input
							data-event-quiet-end=""
							aria-label={t("quietEnd")}
							placeholder={t("quietEnd")}
							value={activeQuiet.end}
							onChange={(event) => setQuietDraft({ ...activeQuiet, end: event.currentTarget.value })}
						/>
						<Input
							data-event-quiet-timezone=""
							aria-label={t("timezone")}
							placeholder={t("timezone")}
							value={activeQuiet.timezone}
							onChange={(event) => setQuietDraft({ ...activeQuiet, timezone: event.currentTarget.value })}
						/>
					</Stack>

					<Input
						data-event-cap-hourly=""
						aria-label={t("maxPerSourcePerHour")}
						placeholder={t("maxPerSourcePerHour")}
						inputMode="numeric"
						value={activeHourly}
						onChange={(event) => setHourlyDraft(event.currentTarget.value)}
					/>

					<Input
						data-event-cap-daily=""
						aria-label={t("maxTotalPerDay")}
						placeholder={t("maxTotalPerDay")}
						inputMode="numeric"
						value={activeDaily}
						onChange={(event) => setDailyDraft(event.currentTarget.value)}
					/>

					<SelectionControlAndLabel
						control={
							<Switch.Root
								data-event-fail-open=""
								checked={activeFailOpen}
								disabled={action.pending}
								onCheckedChange={(checked) => setFailOpenDraft(checked)}
							>
								<Switch.Thumb />
							</Switch.Root>
						}
					>
						{t("failOpenHighUrgency")}
					</SelectionControlAndLabel>

					<Button data-event-router-save="" disabled={!dirty} pending={action.pending} onClick={save}>
						{t("save")}
					</Button>
				</Stack>
			)}

			<ErrorLine text={localError ?? action.error} />
		</Stack>
	);
}
