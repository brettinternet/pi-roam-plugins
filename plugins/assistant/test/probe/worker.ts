// Test-only worker facet capturing rendered prompt sections and tool lists on each model request.

import { allow, defineFacet, deny } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { type ProbeRender, probePlugin, SessionProbe } from "./contract.ts";

export default defineFacet((host, self) => {
	const renders: ProbeRender[] = [];

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: probePlugin.id("capture"),
			sections: [
				section("zz_assistant_probe", ({ agent, shown }) => {
					renders.push({
						directTools: agent.tools.map((tool) => tool.name),
						callableTools: agent.callable.map((tool) => tool.name),
						shown: { ...shown },
					});
					return undefined;
				}),
			],
		}),
	]);

	host.serve(
		SessionProbe,
		(_params, _principal, _admitted, object) => {
			const harness = object.registry(SessionHarness);
			const settings = object.registry(SessionSettings);
			return {
				inspect: async (_args, ctx) => {
					const open = harness.value;
					const known = settings.value;
					if (open === undefined || known === undefined || known === null || !known.known) {
						throw new Error("probe: session harness not ready");
					}
					await open.ready(ctx);
					const conv = await open.durable.conversation(conversationId(known.main), ctx);
					if (conv === undefined) throw new Error("probe: main conversation not found");
					const [agent, view] = await Promise.all([conv.agent(ctx), conv.context(ctx)]);
					const systemMessages: string[] = [];
					for (const contributions of view.contributions) {
						for (const message of contributions) {
							if (message.role === "system") {
								systemMessages.push(JSON.stringify(message));
							}
						}
					}
					return {
						directTools: agent.tools.map((tool) => tool.name),
						callableTools: agent.callable.map((tool) => tool.name),
						renders: [...renders],
						systemMessages,
					};
				},
			};
		},
		{
			admit: (_params, principal, self) =>
				self.derive([], () => (principal.kind === "server" ? allow({}) : deny("probe: server only"))),
		},
	);
});
