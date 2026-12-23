// Page stand-in tests for brettinternet.assistant verifying the proactive transcript entry renderer.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { EntryRenderers } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { AssistantInput, type AssistantInputData } from "../contract.ts";
import webFacet from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.workspace("assistant-session") as SessionId;
const conversation = "1" as ConversationKey;

function RenderedEntry({ data }: { readonly data: AssistantInputData }) {
	const renderers = useRegistry(EntryRenderers);
	const renderer = renderers?.get(AssistantInput.kind)?.value;
	if (renderer === undefined) return <div data-missing-renderer="" />;
	const Component = renderer.component;
	return (
		<Component
			committed={undefined}
			conversation={conversation}
			entry={{ kind: AssistantInput.kind, data }}
			session={session}
		/>
	);
}

let page: PageStandIns;

beforeEach(async () => {
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "brettinternet.assistant", facet: webFacet }],
		},
		context,
	);
});

afterEach(() => page.close(context));

it("registers and renders AssistantInput with an explicit source label", async () => {
	page.render(<RenderedEntry data={{ text: "Morning briefing ready.", source: "Schedule" }} />);
	await waitFor(() => assert.ok(document.querySelector("[data-assistant-input]") !== null));
	assert.equal(document.querySelector("[data-assistant-source]")?.textContent, "Schedule");
	assert.equal(document.querySelector("[data-assistant-text]")?.textContent, "Morning briefing ready.");
	assert.deepEqual(page.errors, []);
});

it("falls back to the localized proactive tag when source is omitted", async () => {
	page.render(<RenderedEntry data={{ text: "Check your calendar." }} />);
	await waitFor(() => assert.ok(document.querySelector("[data-assistant-input]") !== null));
	assert.equal(document.querySelector("[data-assistant-source]")?.textContent, "Proactive");
	assert.equal(document.querySelector("[data-assistant-text]")?.textContent, "Check your calendar.");
	assert.deepEqual(page.errors, []);
});
