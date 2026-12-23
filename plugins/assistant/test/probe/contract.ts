// Test-only probe contract for asserting installed tools and rendered prompt sections in server tests.

import { arr, map, method, obj, plugin, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";

export const probePlugin = plugin("test.assistant-probe");

export const ProbeRender = obj({
	directTools: arr(str()),
	callableTools: arr(str()),
	shown: map(str()),
});

export type ProbeRender = Static<typeof ProbeRender>;

export const ProbeSnapshot = obj({
	directTools: arr(str()),
	callableTools: arr(str()),
	renders: arr(ProbeRender),
	systemMessages: arr(str()),
});

export type ProbeSnapshot = Static<typeof ProbeSnapshot>;

export const SessionProbe = probePlugin.remote("probe", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		inspect: method(obj({}), ProbeSnapshot),
	},
});
