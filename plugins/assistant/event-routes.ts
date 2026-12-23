// HTTP webhook ingress (`POST /x/brettinternet.assistant/events` and `POST /x/brettinternet.assistant/ntfy/:topic`)
// and `EventIngest` digest flush service for brettinternet.assistant.

import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	Http,
	HttpFailure,
	type HttpRequest,
	type HttpResponse,
	ServerRuntime,
	uuidv7,
} from "@earendil-works/pi-roam/v1/server";
import { Assistant, EventIngest } from "./contract.server.ts";
import { EVENT_BODY_MAX_BYTES } from "./contract.ts";
import {
	extractBearerToken,
	formatDigestEvents,
	formatExternalEvent,
	type NormalizedEvent,
	parseNtfyRequest,
	validateEventPayload,
} from "./event-router.ts";
import { EventStore } from "./event-store.ts";
import { assistantPlugin } from "./plugin.ts";

function jsonResponse(status: number, value: Record<string, string | number | boolean>): HttpResponse {
	return { kind: "json", status, value };
}

/** Reads a UTF-8 request body up to `limit` bytes, throwing `HttpFailure` 413 if exceeded. */
async function readTextBody(request: HttpRequest, limit: number): Promise<string> {
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of request.body(limit)) {
		total += chunk.byteLength;
		if (total > limit) {
			throw new HttpFailure(413, "payload too large");
		}
		chunks.push(chunk);
	}
	const combined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

/** Serves `EventIngest` and registers the public event and ntfy webhook routes on `host`. */
export function serveEventIngest(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EventIngest, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(EventStore, {});

		return {
			flushDigest: async ({ requestId, prompt }, ctx) => {
				const { events } = await store.drainDigest({}, ctx);
				if (events.length === 0) {
					return { flushed: 0, sent: false };
				}
				const effectiveRequestId = requestId ?? `digest:${uuidv7()}`;
				const formatted = formatDigestEvents(events, prompt);
				await runtime.value.host.root(async (root) => {
					const assistant = await root.get(Assistant, {});
					await assistant.send(
						{
							text: formatted,
							requestId: effectiveRequestId,
							source: "Event digest",
							whenBusy: "followUp",
						},
						root,
					);
				}, ctx);
				return { flushed: events.length, sent: true, requestId: effectiveRequestId };
			},
		};
	});

	contribute(host, assistantPlugin.id("event-routes"), (self) => {
		const runtime = self.registry(ServerRuntime);

		async function authenticateRequest(
			request: HttpRequest,
			ctx: Ctx,
		): Promise<{ readonly source: string; readonly slug: string } | null> {
			const bearerToken = extractBearerToken(request.headers);
			if (bearerToken === null) return null;
			return runtime.value.host.root(async (root) => {
				const store = await root.get(EventStore, {});
				return store.authenticate({ bearerToken }, root);
			}, ctx);
		}

		async function dispatchEvent(sourceId: string, event: NormalizedEvent, ctx: Ctx): Promise<HttpResponse> {
			const decision = await runtime.value.host.root(async (root) => {
				const store = await root.get(EventStore, {});
				const result = await store.ingest(
					{
						sourceId: sourceId as Parameters<typeof store.ingest>[0]["sourceId"],
						event: { ...event, tags: [...event.tags] },
						nowMs: Date.now(),
					},
					root,
				);
				if (result.status === "send") {
					const assistant = await root.get(Assistant, {});
					await assistant.send(
						{
							text: formatExternalEvent(event),
							requestId: result.requestId,
							source: event.source,
							whenBusy: "followUp",
						},
						root,
					);
				}
				return result;
			}, ctx);

			if (decision.status === "duplicate") {
				return jsonResponse(200, {
					accepted: true,
					deduplicated: true,
					action: decision.action,
					requestId: decision.requestId,
				});
			}

			return jsonResponse(202, {
				accepted: true,
				action: decision.action,
				requestId: decision.requestId,
				...(decision.reason === undefined ? {} : { reason: decision.reason }),
			});
		}

		async function handleEvents(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
			const auth = await authenticateRequest(request, ctx);
			if (auth === null) {
				return jsonResponse(401, { error: "unauthorized" });
			}

			let rawBody: unknown;
			try {
				rawBody = await request.json(EVENT_BODY_MAX_BYTES);
			} catch (error) {
				if (error instanceof HttpFailure) {
					return jsonResponse(error.status, {
						error: error.status === 413 ? "payload too large" : "malformed JSON body",
					});
				}
				return jsonResponse(400, { error: "invalid request body" });
			}

			const validated = validateEventPayload(rawBody);
			if (!validated.ok) {
				return jsonResponse(400, { error: validated.error });
			}

			if (validated.event.source !== auth.slug) {
				return jsonResponse(403, { error: "event source does not match authenticated token" });
			}

			return dispatchEvent(auth.source, validated.event, ctx);
		}

		async function handleNtfy(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
			const auth = await authenticateRequest(request, ctx);
			if (auth === null) {
				return jsonResponse(401, { error: "unauthorized" });
			}

			let rawText: string;
			try {
				rawText = await readTextBody(request, EVENT_BODY_MAX_BYTES);
			} catch (error) {
				if (error instanceof HttpFailure) {
					return jsonResponse(error.status, {
						error: error.status === 413 ? "payload too large" : "invalid request body",
					});
				}
				return jsonResponse(400, { error: "invalid request body" });
			}

			const parsed = parseNtfyRequest({
				topic: request.params.topic ?? "",
				headers: request.headers,
				rawText,
				sourceSlug: auth.slug,
			});
			if (!parsed.ok) {
				return jsonResponse(400, { error: parsed.error });
			}

			return dispatchEvent(auth.source, parsed.event, ctx);
		}

		self.contribute(Http, {
			routes: {
				[`POST ${assistantPlugin.route("events")}`]: {
					public: true,
					crossSite: true,
					handler: handleEvents,
				},
				[`POST ${assistantPlugin.route("ntfy/:topic")}`]: {
					public: true,
					crossSite: true,
					handler: handleNtfy,
				},
			},
		});
	});
}
