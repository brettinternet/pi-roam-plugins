// Server facet for brettinternet.memory: registers MemoryKind over MemoryStore and its derived FTS5 index.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { MemoryKind } from "./contract.ts";
import { MemoryStore, serveMemoryStore } from "./store.ts";

export default defineFacet((host) => {
	serveMemoryStore(host);
	thingServer(host, MemoryKind, {
		implement: ({ thing, self }) => {
			const store = self.get(MemoryStore, {});
			const config = store.configs.at(thing);
			return {
				enabled: () => self.derive([config], ([c]) => c.enabled),
				allowCoreEdits: () => self.derive([config], ([c]) => c.allowCoreEdits),
				budget: () => self.derive([config], ([c]) => c.budget),
				core: () => self.derive([config], ([c]) => c.core),
				readCore: async ({ key }) => {
					const core = config.value.core;
					if (key !== undefined) return { key, content: core[key] };
					return { core };
				},
				updateCore: ({ key, content }, ctx) =>
					store.setCoreNote({ memory: thing, key, content, requireAllowed: true }, ctx),
				setCoreNote: ({ key, content }, ctx) =>
					store.setCoreNote({ memory: thing, key, content, requireAllowed: false }, ctx),
				configure: (patch, ctx) => store.configure({ memory: thing, patch }, ctx),
				saveNote: (input, ctx) => store.saveNote({ memory: thing, input }, ctx),
				searchNotes: (input, ctx) => store.searchNotes({ memory: thing, input }, ctx),
				readNote: ({ note }, ctx) => store.readNote({ memory: thing, note }, ctx),
				forgetNote: ({ note }, ctx) => store.forgetNote({ memory: thing, note }, ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(MemoryStore, {})).init({ memory: thing, input }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(MemoryStore, {})).deleteMemory({ memory: thing }, ctx);
		},
	});
});
