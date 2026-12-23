// Page stand-in tests for brettinternet.memory: owner reads and edits core notes and settings, Viewer is read-only.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { type CoreNotes, DEFAULT_MEMORY_BUDGET, MemoryKind, MemoryView } from "../contract.ts";
import { EMPTY_CORE_NOTES } from "../own.ts";
import memoryWeb from "../web.tsx";

const pi = ids.workspace("pi");
const memory = ids.thing("m1", MemoryKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let coreState: ReturnType<typeof standInValue<CoreNotes>>;
let enabledState: ReturnType<typeof standInValue<boolean>>;
let allowCoreEditsState: ReturnType<typeof standInValue<boolean>>;
let budgetState: ReturnType<typeof standInValue<number>>;

beforeEach(async () => {
	coreState = standInValue<CoreNotes>({
		...EMPTY_CORE_NOTES,
		profile: "Owner profile note.",
		preferences: "Prefer concise replies.",
	});
	enabledState = standInValue<boolean>(true);
	allowCoreEditsState = standInValue<boolean>(false);
	budgetState = standInValue<number>(DEFAULT_MEMORY_BUDGET);

	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: memory, kind: MemoryKind.name, name: "Memory", ticks: ["read", "write", "edit"] }],
			},
			serve: [
				standIn(MemoryKind, ({ self }) => ({
					enabled: () => enabledState.watch(self),
					allowCoreEdits: () => allowCoreEditsState.watch(self),
					budget: () => budgetState.watch(self),
					core: () => coreState.watch(self),
					readCore: async ({ key }) =>
						key !== undefined ? { key, content: coreState.value[key] } : { core: coreState.value },
					setCoreNote: async ({ key, content }) => {
						coreState.set({ ...coreState.value, [key]: content });
						return { key, content };
					},
					updateCore: async ({ key, content }) => {
						coreState.set({ ...coreState.value, [key]: content });
						return { key, content };
					},
					configure: async (patch) => {
						if (patch.enabled !== undefined) enabledState.set(patch.enabled);
						if (patch.allowCoreEdits !== undefined) allowCoreEditsState.set(patch.allowCoreEdits);
						if (patch.budget !== undefined) budgetState.set(patch.budget);
						return {
							enabled: enabledState.value,
							allowCoreEdits: allowCoreEditsState.value,
							budget: budgetState.value,
						};
					},
					saveNote: async () => {
						throw new Error("not used in page test");
					},
					searchNotes: async () => ({ hits: [] }),
					readNote: async () => {
						throw new Error("not used in page test");
					},
					forgetNote: async () => {
						throw new Error("not used in page test");
					},
				})),
			],
			builtIns: ["things"],
			facets: [{ name: "brettinternet.memory", facet: memoryWeb }],
			address: `/w/${pi}/t/${memory}?view=${MemoryView}`,
		},
		context,
	);
	page.render(<Page />);
});

afterEach(() => page.close(context));

it("lets the owner read and edit core notes and settings, shows read-only to Viewer, and hides without Read", async () => {
	const preferencesInput = (await page.screen.findByLabelText("Preferences")) as HTMLTextAreaElement;
	assert.equal(preferencesInput.value, "Prefer concise replies.");

	await page.user.clear(preferencesInput);
	await page.user.type(preferencesInput, "Prefer metric units and short summaries.");
	await page.user.click(page.screen.getByRole("button", { name: "Save Preferences" }));

	await waitFor(() => assert.equal(coreState.value.preferences, "Prefer metric units and short summaries."));

	// Toggle allow agent core edits.
	await page.user.click(page.screen.getByRole("switch", { name: "Allow agent core edits" }));
	await waitFor(() => assert.equal(allowCoreEditsState.value, true));

	// Drop to Read-only: no Save button, read-only text still visible.
	page.behavior.setTicks(memory, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Save Preferences" }) === null));
	await page.screen.findByText("Prefer metric units and short summaries.");

	// Drop Read: view disappears cleanly.
	page.behavior.setTicks(memory, []);
	await waitFor(() => assert.ok(page.screen.queryByText("Prefer metric units and short summaries.") === null));
	assert.deepEqual(page.errors, []);
});
