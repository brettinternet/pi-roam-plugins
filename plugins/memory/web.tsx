// Page facet for brettinternet.memory: owner-visible, owner-editable core memory notes and settings.

import { Button, Field, Heading, Input, Stack, Switch, Text, TextArea } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	DescriptionIcon,
	ErrorLine,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	CORE_NOTE_KEYS,
	type CoreNoteKey,
	MAX_MEMORY_BUDGET,
	MemoryKind,
	MemoryView,
	MIN_MEMORY_BUDGET,
} from "./contract.ts";
import { messages } from "./messages.ts";

const NOTE_LABELS: Readonly<
	Record<CoreNoteKey, "noteProfile" | "notePreferences" | "noteProjects" | "notePeople" | "noteNotifications">
> = {
	profile: "noteProfile",
	preferences: "notePreferences",
	projects: "noteProjects",
	people: "notePeople",
	notifications: "noteNotifications",
};

export default defineFacet((_host, self) => {
	thingPage(self, MemoryKind, {
		title: messages.message("kindTitle"),
		icon: DescriptionIcon,
		views: [
			{
				id: MemoryView,
				title: messages.message("view"),
				area: "main",
				component: MemoryScreen,
				read: ["enabled", "allowCoreEdits", "budget", "core"],
			},
		],
	});
	self.contribute(Translations, messages.translations);
});

/** Main view for a Memory thing: read and edit the five curated core notes and toggle settings. */
function MemoryScreen({ held }: ThingViewProps<typeof MemoryKind, ["enabled", "allowCoreEdits", "budget", "core"]>) {
	const { enabled, allowCoreEdits, budget, core } = held.data;
	const edit = held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const [drafts, setDrafts] = useState<Partial<Record<CoreNoteKey, string>>>({});
	const [budgetDraft, setBudgetDraft] = useState<string | undefined>(undefined);

	const budgetValue = budgetDraft ?? String(budget);
	const parsedBudget = Number.parseInt(budgetValue, 10);
	const budgetValid =
		!Number.isNaN(parsedBudget) && parsedBudget >= MIN_MEMORY_BUDGET && parsedBudget <= MAX_MEMORY_BUDGET;

	return (
		<Stack gap="large" data-memory-screen>
			<Stack gap="medium">
				<Heading level={2}>{t("coreHeading")}</Heading>
				{CORE_NOTE_KEYS.map((key) => {
					const label = t(NOTE_LABELS[key]);
					const stored = core[key];
					const value = drafts[key] ?? stored;
					const dirty = drafts[key] !== undefined && drafts[key] !== stored;
					return (
						<Stack key={key} gap="small" data-memory-note={key}>
							{edit !== undefined ? (
								<>
									<Field.Root>
										<Field.Label>{label}</Field.Label>
										<TextArea
											aria-label={label}
											data-memory-input={key}
											rows={4}
											value={value}
											onChange={(event) =>
												setDrafts((current) => ({ ...current, [key]: event.target.value }))
											}
										/>
									</Field.Root>
									<Button
										data-memory-save={key}
										disabled={!dirty || action.pending}
										pending={action.pending}
										onClick={async () => {
											const saved = await action.run((ctx) =>
												edit.setCoreNote({ key, content: value }, ctx),
											);
											if (saved !== undefined) {
												setDrafts((current) => {
													const next = { ...current };
													delete next[key];
													return next;
												});
											}
										}}
									>
										{`${t("save")} ${label}`}
									</Button>
								</>
							) : (
								<>
									<Heading level={3}>{label}</Heading>
									<Text data-memory-readonly={key}>{stored.length > 0 ? stored : t("empty")}</Text>
								</>
							)}
						</Stack>
					);
				})}
			</Stack>

			<Stack gap="medium" data-memory-settings>
				<Heading level={2}>{t("settingsHeading")}</Heading>
				{edit !== undefined ? (
					<>
						<Stack direction="row" align="center" gap="small">
							<Switch.Root
								aria-label={t("enabledLabel")}
								checked={enabled}
								disabled={action.pending}
								onCheckedChange={(checked) => action.run((ctx) => edit.configure({ enabled: checked }, ctx))}
							>
								<Switch.Thumb />
							</Switch.Root>
							<Text>{t("enabledLabel")}</Text>
						</Stack>

						<Stack direction="row" align="center" gap="small">
							<Switch.Root
								aria-label={t("allowCoreEditsLabel")}
								checked={allowCoreEdits}
								disabled={action.pending}
								onCheckedChange={(checked) =>
									action.run((ctx) => edit.configure({ allowCoreEdits: checked }, ctx))
								}
							>
								<Switch.Thumb />
							</Switch.Root>
							<Text>{t("allowCoreEditsLabel")}</Text>
						</Stack>

						<Stack direction="row" align="end" gap="small">
							<Field.Root>
								<Field.Label>{t("budgetLabel")}</Field.Label>
								<Input
									aria-label={t("budgetLabel")}
									data-memory-budget-input
									type="text"
									inputMode="numeric"
									value={budgetValue}
									onChange={(event) => setBudgetDraft(event.target.value)}
								/>
							</Field.Root>
							<Button
								data-memory-budget-save
								disabled={!budgetValid || parsedBudget === budget || action.pending}
								pending={action.pending}
								onClick={async () => {
									const updated = await action.run((ctx) => edit.configure({ budget: parsedBudget }, ctx));
									if (updated !== undefined) setBudgetDraft(undefined);
								}}
							>
								{t("saveBudget")}
							</Button>
						</Stack>
					</>
				) : (
					<Stack gap="small">
						<Text>{enabled ? t("statusEnabled") : t("statusDisabled")}</Text>
						<Text>{allowCoreEdits ? t("agentCoreEditsAllowed") : t("agentCoreEditsDisabled")}</Text>
						<Text>{`${t("budgetLabel")}: ${budget}`}</Text>
					</Stack>
				)}
			</Stack>

			<ErrorLine text={action.error} />
		</Stack>
	);
}
