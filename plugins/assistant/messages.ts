// User-facing texts for brettinternet.assistant.

import { assistantPlugin } from "./plugin.ts";

export const messages = assistantPlugin.messages({
	en: {
		placeTitle: "Assistant",
		proactiveTag: "Proactive",
		scheduleTitle: "Schedule",
		schedulerTitle: "Scheduler",
		tickScheduleRead: "Read schedule",
		tickScheduleEdit: "Edit schedule",
		tickSchedulerRead: "Read scheduler",
		tickSchedulerEdit: "Edit scheduler",
		enabled: "Enabled",
		scheduleKind: "Schedule type",
		kindCron: "Cron",
		kindInterval: "Interval",
		kindOnce: "One-shot",
		cronExpr: "Cron expression",
		intervalSeconds: "Interval (seconds)",
		onceAt: "Run at (ISO or local YYYY-MM-DDTHH:MM)",
		timezone: "Timezone",
		prompt: "Prompt",
		quietIfNothing: "Quiet if nothing (NO_REPLY)",
		save: "Save",
		nextRun: (value: string) => `Next run: ${value}`,
		noNextRun: "Next run: none",
		lastRun: (outcome: string, at: string) => `Last run: ${outcome} (${at})`,
		dailyCap: "Daily automated send cap",
		dailyUsage: (sent: number, cap: number, day: string) => `${sent} / ${cap} automated sends today (${day} UTC)`,
		capReachedNotice:
			"Daily automated send cap reached. Scheduled runs are paused until tomorrow UTC or until the cap is increased.",
	},
});
