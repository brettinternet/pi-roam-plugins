// Page facet for brettinternet.assistant: registers the Assistant workspace kind, schedule and scheduler
// settings panels, proactive entry renderer, and texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AutoAwesomeIcon,
	BoltIcon,
	CalendarMonthIcon,
	CallSplitIcon,
	thingPage,
	useMessages,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	AssistantInput,
	type AssistantInputData,
	AssistantPlace,
	EventRouterKind,
	EventSourceKind,
	ScheduleKind,
	SchedulerKind,
} from "./contract.ts";
import {
	EVENT_ROUTER_SETTINGS_READ,
	EVENT_SOURCE_SETTINGS_READ,
	EventRouterSettings,
	EventSourceSettings,
} from "./event-settings.tsx";
import { messages } from "./messages.ts";
import {
	SCHEDULE_SETTINGS_READ,
	SCHEDULER_SETTINGS_READ,
	ScheduleMake,
	SchedulerSettings,
	ScheduleSettings,
} from "./schedule-settings.tsx";

export default defineFacet((_host, self) => {
	workspacePage(self, AssistantPlace, {
		title: messages.message("placeTitle"),
		icon: AutoAwesomeIcon,
		views: [],
	});
	thingPage(self, ScheduleKind, {
		title: messages.message("scheduleTitle"),
		icon: CalendarMonthIcon,
		views: [],
		settings: { component: ScheduleSettings, read: SCHEDULE_SETTINGS_READ },
		make: { component: ScheduleMake },
	});
	thingPage(self, SchedulerKind, {
		title: messages.message("schedulerTitle"),
		icon: CalendarMonthIcon,
		views: [],
		settings: { component: SchedulerSettings, read: SCHEDULER_SETTINGS_READ },
	});
	thingPage(self, EventSourceKind, {
		title: messages.message("eventSourceTitle"),
		icon: BoltIcon,
		views: [],
		settings: { component: EventSourceSettings, read: EVENT_SOURCE_SETTINGS_READ },
	});
	thingPage(self, EventRouterKind, {
		title: messages.message("eventRouterTitle"),
		icon: CallSplitIcon,
		views: [],
		settings: { component: EventRouterSettings, read: EVENT_ROUTER_SETTINGS_READ },
	});
	entryRenderer(self, AssistantInput, AssistantInputBody);
	self.contribute(Translations, messages.translations);
});

/** Draws a proactive input placed by the assistant plugin inside a session transcript. */
export function AssistantInputBody({ entry }: EntryRendererProps<AssistantInputData>) {
	const { t } = useMessages(messages);
	const { text, source } = entry.data;
	return (
		<div data-assistant-input="">
			<span data-assistant-source={source ?? "proactive"}>{source ?? t("proactiveTag")}</span>
			<p data-assistant-text="">{text}</p>
		</div>
	);
}
