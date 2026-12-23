// Page facet for brettinternet.assistant: registers the Assistant workspace kind, proactive entry renderer, and texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, useMessages, workspacePage } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { AssistantInput, type AssistantInputData, AssistantPlace } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	workspacePage(self, AssistantPlace, {
		title: messages.message("placeTitle"),
		icon: AutoAwesomeIcon,
		views: [],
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
