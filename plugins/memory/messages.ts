// User-facing texts for brettinternet.memory.

import { memoryPlugin } from "./plugin.ts";

export const messages = memoryPlugin.messages({
	en: {
		kindTitle: "Memory",
		view: "Memory",
		tickRead: "Read",
		tickWrite: "Remember",
		tickEdit: "Manage",
		coreHeading: "Core memory",
		settingsHeading: "Settings",
		noteProfile: "Profile",
		notePreferences: "Preferences",
		noteProjects: "Projects",
		notePeople: "People",
		noteNotifications: "Notifications",
		save: "Save",
		empty: "Empty",
		enabledLabel: "Memory enabled",
		allowCoreEditsLabel: "Allow agent core edits",
		budgetLabel: "Prompt character budget",
		saveBudget: "Update budget",
		statusEnabled: "Enabled",
		statusDisabled: "Disabled",
		agentCoreEditsAllowed: "Agent core edits allowed",
		agentCoreEditsDisabled: "Agent core edits disabled",
	},
});
