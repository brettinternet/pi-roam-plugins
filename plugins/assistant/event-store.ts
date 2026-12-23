// Persistent Chord store for event sources, vault-backed bearer tokens, routing rules,
// idempotency keys, rate-cap counters, and the digest queue.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
	arr,
	bool,
	type Ctx,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing, uuidv7 } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	DEFAULT_MAX_PER_SOURCE_PER_HOUR,
	DEFAULT_MAX_TOTAL_PER_DAY,
	EventAction,
	EventRouterUpdateInput,
	EventRule,
	EventSourceId,
	EventSourceUpdateInput,
	EventUrgency,
	QuietHoursConfig,
} from "./contract.ts";
import {
	isWithinQuietHours,
	matchEventRule,
	type NormalizedEvent,
	type QueuedDigestEvent,
	utcHourKey,
	validateQuietHours,
} from "./event-router.ts";
import { assistantPlugin } from "./plugin.ts";
import { utcDayKey } from "./schedule-eval.ts";

/** Public projection of an event source row (never includes token hash or vault reference). */
export const EventSourceRow = obj({
	source: EventSourceId,
	slug: str(),
	enabled: bool(),
	cooldownSeconds: int({ min: 0 }),
	hasToken: bool(),
	tokenUpdatedAt: union([int({ min: 0 }), nul()]),
	lastEventAt: union([int({ min: 0 }), nul()]),
	sentThisHour: int({ min: 0 }),
});

export type EventSourceRow = Static<typeof EventSourceRow>;

/** Persisted event router configuration and live daily/queue counters. */
export const EventRouterState = obj({
	rules: arr(EventRule),
	defaultAction: EventAction,
	quietHours: QuietHoursConfig,
	maxPerSourcePerHour: int({ min: 0 }),
	maxTotalPerDay: int({ min: 0 }),
	failOpenHighUrgency: bool(),
	sentToday: int({ min: 0 }),
	dayKey: str(),
	queuedCount: int({ min: 0 }),
});

export type EventRouterState = Static<typeof EventRouterState>;

const NormalizedEventSchema = obj({
	source: str(),
	kind: str(),
	urgency: EventUrgency,
	title: str(),
	text: str(),
	idempotencyKey: str(),
	tags: arr(str()),
});

const QueuedDigestEventSchema = obj({
	id: str(),
	source: str(),
	kind: str(),
	urgency: EventUrgency,
	title: str(),
	text: str(),
	tags: arr(str()),
	receivedAt: int({ min: 0 }),
	reason: str(),
});

const IngestDecision = obj({
	status: oneOf("send", "queued", "held", "dropped", "duplicate"),
	action: oneOf("immediate", "digest", "drop", "held"),
	requestId: str(),
	reason: opt(str()),
});

export type IngestDecision = Static<typeof IngestDecision>;

/** Server-only local store backing `EventSourceKind`, `EventRouterKind`, and HTTP event routes. */
export const EventStore = assistantPlugin.local("event-store", {
	version: 1,
	params: {},
	members: {
		sources: queries(EventSourceRow, { one: obj({ source: EventSourceId }) }),
		router: EventRouterState,
		createSource: method(
			obj({
				source: EventSourceId,
				slug: str({ min: 1, max: 80 }),
				enabled: bool(),
				cooldownSeconds: int({ min: 0, max: 86_400 }),
			}),
		),
		updateSource: method(
			obj({
				source: EventSourceId,
				patch: EventSourceUpdateInput,
			}),
		),
		removeSource: method(obj({ source: EventSourceId })),
		rotateToken: method(obj({ source: EventSourceId }), obj({ token: str() })),
		revokeToken: method(obj({ source: EventSourceId })),
		authenticate: method(obj({ bearerToken: str() }), union([obj({ source: EventSourceId, slug: str() }), nul()])),
		updateRouter: method(obj({ patch: EventRouterUpdateInput })),
		ingest: method(
			obj({
				sourceId: EventSourceId,
				event: NormalizedEventSchema,
				nowMs: int({ min: 0 }),
			}),
			IngestDecision,
		),
		drainDigest: method(obj({}), obj({ events: arr(QueuedDigestEventSchema) })),
	},
});

const EventSources = assistantPlugin.table("event-sources", {
	version: 1,
	columns: {
		source: EventSourceId,
		slug: str(),
		enabled: bool(),
		cooldownSeconds: int(),
		tokenHash: str(),
		secretToken: opt(str()),
		tokenUpdatedAt: opt(int()),
		lastEventAt: opt(int()),
		lastImmediateAt: opt(int()),
		hourKey: str(),
		sentThisHour: int(),
	},
	key: ["source"],
	indexes: {
		by_token_hash: ["tokenHash", "source"],
	},
});

const IngestedEvents = assistantPlugin.table("ingested-events", {
	version: 1,
	columns: {
		dedupeKey: str(),
		action: str(),
		reason: opt(str()),
		requestId: str(),
		receivedAt: int(),
	},
	key: ["dedupeKey"],
});

const DigestQueue = assistantPlugin.table("digest-queue", {
	version: 1,
	columns: {
		id: str(),
		source: str(),
		kind: str(),
		urgency: str(),
		title: str(),
		text: str(),
		tags: json(arr(str()), { version: 1 }),
		receivedAt: int(),
		reason: str(),
	},
	key: ["id"],
});

const EventRouterDocument = assistantPlugin.document("event-router", {
	schema: EventRouterState,
	version: 1,
	initial: (): EventRouterState => ({
		rules: [],
		defaultAction: "immediate",
		quietHours: {
			enabled: false,
			start: "22:00",
			end: "07:00",
			timezone: "UTC",
		},
		maxPerSourcePerHour: DEFAULT_MAX_PER_SOURCE_PER_HOUR,
		maxTotalPerDay: DEFAULT_MAX_TOTAL_PER_DAY,
		failOpenHighUrgency: true,
		sentToday: 0,
		dayKey: utcDayKey(Date.now()),
		queuedCount: 0,
	}),
	persist: true,
	checkpointWhen: () => true,
});

const DUMMY_BYTES = new Uint8Array(32);

/** Computes a SHA-256 hex digest for constant-size lookup keys (never stores plaintext). */
function sha256Hex(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time byte comparison that handles mismatched lengths without early exit. */
function constantTimeBytesEqual(stored: Uint8Array, presented: Uint8Array): boolean {
	if (stored.length !== presented.length) {
		timingSafeEqual(DUMMY_BYTES, DUMMY_BYTES);
		return false;
	}
	return timingSafeEqual(stored, presented);
}

/** Ensures Pi's active vault is ready before writing a secret. */
async function ensureVaultReady(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
	await until(vault.thing, (id) => id !== "", ctx);
}

/** Normalizes and validates a source slug. */
function normalizeSlug(slug: string): string {
	const trimmed = slug.trim();
	if (trimmed.length === 0 || trimmed.length > 80) {
		throw invalid("args", "assistant: source slug must be between 1 and 80 characters");
	}
	return trimmed;
}

/** Serves `EventStore` on `host`. */
export function serveEventStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EventStore, (_params, self) => {
		const sources = self.table(EventSources);
		const ingested = self.table(IngestedEvents);
		const digestQueue = self.table(DigestQueue);
		const router = self.document(EventRouterDocument);

		return {
			sources: self.queries(
				sources,
				{
					map: (row) => ({
						source: row.source,
						slug: row.slug,
						enabled: row.enabled,
						cooldownSeconds: row.cooldownSeconds,
						hasToken: row.secretToken !== undefined && row.tokenHash !== "",
						tokenUpdatedAt: row.tokenUpdatedAt ?? null,
						lastEventAt: row.lastEventAt ?? null,
						sentThisHour: row.hourKey === utcHourKey(Date.now()) ? row.sentThisHour : 0,
					}),
					reads: [
						"source",
						"slug",
						"enabled",
						"cooldownSeconds",
						"tokenHash",
						"secretToken",
						"tokenUpdatedAt",
						"lastEventAt",
						"hourKey",
						"sentThisHour",
					],
				},
				{
					// Uses primary key `["source"]`.
					one: ({ source }: { source: EventSourceId }) =>
						query(EventSources).where((row) => eq(row.source, source)),
				},
			),
			router,
			createSource: ({ source, slug, enabled, cooldownSeconds }, ctx) => {
				const normalized = normalizeSlug(slug);
				const hourKey = utcHourKey(Date.now());
				return self.tx(async (tx) => {
					tx.put(sources, {
						source,
						slug: normalized,
						enabled,
						cooldownSeconds,
						tokenHash: "",
						hourKey,
						sentThisHour: 0,
					});
					return null;
				}, ctx);
			},
			updateSource: ({ source, patch }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(sources, { source });
					if (existing === undefined) throw invalid("args", `assistant: unknown event source ${source}`);
					const slug = patch.slug === undefined ? existing.slug : normalizeSlug(patch.slug);
					const enabled = patch.enabled ?? existing.enabled;
					const cooldownSeconds = patch.cooldownSeconds ?? existing.cooldownSeconds;
					tx.update(sources, { source }, { slug, enabled, cooldownSeconds });
					return null;
				}, ctx),
			removeSource: async ({ source }, ctx) => {
				let oldSecret: string | undefined;
				await self.tx(async (tx) => {
					const existing = await tx.get(sources, { source });
					oldSecret = existing?.secretToken;
					tx.delete(sources, { source });
					return null;
				}, ctx);
				if (oldSecret !== undefined) {
					const secrets = await ctx.get(Secrets, {});
					await secrets.remove({ thing: source, token: oldSecret }, ctx).catch(() => {
						// Secret may already be removed with the thing.
					});
				}
				return null;
			},
			rotateToken: async ({ source }, ctx) => {
				let oldSecret: string | undefined;
				await self.tx(async (tx) => {
					const existing = await tx.get(sources, { source });
					if (existing === undefined) throw invalid("args", `assistant: unknown event source ${source}`);
					oldSecret = existing.secretToken;
					return null;
				}, ctx);

				await ensureVaultReady(ctx);
				const plaintext = randomBytes(32).toString("base64url");
				const tokenHash = sha256Hex(plaintext);
				const valueBytes = new TextEncoder().encode(plaintext);

				const secrets = await ctx.get(Secrets, {});
				const secretToken = await secrets.put({ thing: source, value: valueBytes }, ctx);
				valueBytes.fill(0);

				const now = Date.now();
				try {
					await self.tx(async (tx) => {
						const existing = await tx.get(sources, { source });
						if (existing === undefined) throw invalid("args", `assistant: unknown event source ${source}`);
						tx.update(sources, { source }, { tokenHash, secretToken, tokenUpdatedAt: now });
						return null;
					}, ctx);
				} catch (error) {
					await secrets.remove({ thing: source, token: secretToken }, ctx).catch(() => {});
					throw error;
				}

				if (oldSecret !== undefined) {
					await secrets.remove({ thing: source, token: oldSecret }, ctx).catch(() => {});
				}

				return { token: plaintext };
			},
			revokeToken: async ({ source }, ctx) => {
				let oldSecret: string | undefined;
				await self.tx(async (tx) => {
					const existing = await tx.get(sources, { source });
					if (existing === undefined) throw invalid("args", `assistant: unknown event source ${source}`);
					oldSecret = existing.secretToken;
					tx.put(sources, {
						source: existing.source,
						slug: existing.slug,
						enabled: existing.enabled,
						cooldownSeconds: existing.cooldownSeconds,
						tokenHash: "",
						...(existing.lastEventAt === undefined ? {} : { lastEventAt: existing.lastEventAt }),
						...(existing.lastImmediateAt === undefined ? {} : { lastImmediateAt: existing.lastImmediateAt }),
						hourKey: existing.hourKey,
						sentThisHour: existing.sentThisHour,
					});
					return null;
				}, ctx);

				if (oldSecret !== undefined) {
					const secrets = await ctx.get(Secrets, {});
					await secrets.remove({ thing: source, token: oldSecret }, ctx).catch(() => {});
				}
				return null;
			},
			authenticate: async ({ bearerToken }, ctx) => {
				if (bearerToken.length === 0) {
					timingSafeEqual(DUMMY_BYTES, DUMMY_BYTES);
					return null;
				}
				const tokenHash = sha256Hex(bearerToken);
				const presentedBytes = new TextEncoder().encode(bearerToken);
				try {
					let matchedRow:
						| { readonly source: EventSourceId; readonly slug: string; readonly secretToken: string }
						| undefined;
					// Uses index `by_token_hash` (`["tokenHash", "source"]`).
					for await (const row of sources.rows(
						query(EventSources).where((r) => eq(r.tokenHash, tokenHash)),
						ctx,
					)) {
						if (row.enabled && row.secretToken !== undefined) {
							matchedRow = { source: row.source, slug: row.slug, secretToken: row.secretToken };
							break;
						}
					}
					if (matchedRow === undefined) {
						timingSafeEqual(DUMMY_BYTES, DUMMY_BYTES);
						return null;
					}
					const secrets = await ctx.get(Secrets, {});
					const ok = await withSecret(
						secrets,
						{ thing: matchedRow.source, token: matchedRow.secretToken },
						(storedBytes) => constantTimeBytesEqual(storedBytes, presentedBytes),
						ctx,
					).catch(() => false);
					if (!ok) return null;
					return { source: matchedRow.source, slug: matchedRow.slug };
				} finally {
					presentedBytes.fill(0);
				}
			},
			updateRouter: ({ patch }, ctx) => {
				if (patch.quietHours !== undefined) {
					try {
						validateQuietHours(patch.quietHours);
					} catch (error) {
						throw invalid("args", error instanceof Error ? error.message : String(error));
					}
				}
				return self.tx(async (tx) => {
					const draft = await tx.draft(router);
					if (patch.rules !== undefined) draft.rules = [...patch.rules];
					if (patch.defaultAction !== undefined) draft.defaultAction = patch.defaultAction;
					if (patch.quietHours !== undefined) draft.quietHours = { ...patch.quietHours };
					if (patch.maxPerSourcePerHour !== undefined) draft.maxPerSourcePerHour = patch.maxPerSourcePerHour;
					if (patch.maxTotalPerDay !== undefined) draft.maxTotalPerDay = patch.maxTotalPerDay;
					if (patch.failOpenHighUrgency !== undefined) draft.failOpenHighUrgency = patch.failOpenHighUrgency;
					return null;
				}, ctx);
			},
			ingest: ({ sourceId, event, nowMs }, ctx) => {
				const dedupeKey = `${sourceId}:${sha256Hex(event.idempotencyKey)}`;
				const requestId = `event:${dedupeKey}`;
				const currentHour = utcHourKey(nowMs);
				const currentDay = utcDayKey(nowMs);

				return self.tx(async (tx): Promise<IngestDecision> => {
					const existingEvent = await tx.get(ingested, { dedupeKey });
					if (existingEvent !== undefined) {
						return {
							status: "duplicate",
							action: existingEvent.action as IngestDecision["action"],
							requestId: existingEvent.requestId,
							...(existingEvent.reason === undefined ? {} : { reason: existingEvent.reason }),
						};
					}

					const sourceRow = await tx.get(sources, { source: sourceId });
					if (sourceRow === undefined || !sourceRow.enabled) {
						throw invalid("args", "assistant: event source is disabled or removed");
					}

					const routerDraft = await tx.draft(router);
					if (routerDraft.dayKey !== currentDay) {
						routerDraft.dayKey = currentDay;
						routerDraft.sentToday = 0;
					}

					const sentThisHour = sourceRow.hourKey === currentHour ? sourceRow.sentThisHour : 0;
					const normalizedEvent: NormalizedEvent = event;
					const matchedAction = matchEventRule(routerDraft.rules, routerDraft.defaultAction, normalizedEvent);

					if (matchedAction === "drop") {
						tx.put(ingested, {
							dedupeKey,
							action: "drop",
							requestId,
							receivedAt: nowMs,
						});
						tx.update(sources, { source: sourceId }, { lastEventAt: nowMs });
						return { status: "dropped", action: "drop", requestId };
					}

					const enqueue = (action: "digest" | "held", reason: string): IngestDecision => {
						tx.put(digestQueue, {
							id: uuidv7(),
							source: normalizedEvent.source,
							kind: normalizedEvent.kind,
							urgency: normalizedEvent.urgency,
							title: normalizedEvent.title,
							text: normalizedEvent.text,
							tags: [...normalizedEvent.tags],
							receivedAt: nowMs,
							reason,
						});
						routerDraft.queuedCount += 1;
						tx.put(ingested, {
							dedupeKey,
							action,
							reason,
							requestId,
							receivedAt: nowMs,
						});
						tx.update(sources, { source: sourceId }, { lastEventAt: nowMs, hourKey: currentHour, sentThisHour });
						return {
							status: action === "digest" ? "queued" : "held",
							action,
							reason,
							requestId,
						};
					};

					if (matchedAction === "digest") {
						return enqueue("digest", "digest");
					}

					// Matched action is "immediate": evaluate quiet hours, per-source cooldown, and rate caps.
					if (isWithinQuietHours(routerDraft.quietHours, nowMs)) {
						return enqueue("held", "quiet_hours");
					}

					if (
						sourceRow.cooldownSeconds > 0 &&
						sourceRow.lastImmediateAt !== undefined &&
						nowMs - sourceRow.lastImmediateAt < sourceRow.cooldownSeconds * 1_000
					) {
						return enqueue("held", "cooldown");
					}

					const bypassRateCaps = routerDraft.failOpenHighUrgency && normalizedEvent.urgency === "high";
					if (!bypassRateCaps) {
						if (sentThisHour >= routerDraft.maxPerSourcePerHour) {
							return enqueue("held", "source_hourly_cap");
						}
						if (routerDraft.sentToday >= routerDraft.maxTotalPerDay) {
							return enqueue("held", "daily_cap");
						}
					}

					// Allowed to deliver immediately.
					routerDraft.sentToday += 1;
					tx.update(
						sources,
						{ source: sourceId },
						{
							lastEventAt: nowMs,
							lastImmediateAt: nowMs,
							hourKey: currentHour,
							sentThisHour: sentThisHour + 1,
						},
					);
					tx.put(ingested, {
						dedupeKey,
						action: "immediate",
						requestId,
						receivedAt: nowMs,
					});
					return { status: "send", action: "immediate", requestId };
				}, ctx);
			},
			drainDigest: async (_args, ctx) => {
				const pending: QueuedDigestEvent[] = [];
				for await (const row of digestQueue.rows(query(DigestQueue), ctx)) {
					pending.push({
						id: row.id,
						source: row.source,
						kind: row.kind,
						urgency: row.urgency as EventUrgency,
						title: row.title,
						text: row.text,
						tags: row.tags,
						receivedAt: row.receivedAt,
						reason: row.reason,
					});
				}
				if (pending.length === 0) {
					await self.tx(async (tx) => {
						const draft = await tx.draft(router);
						draft.queuedCount = 0;
						return null;
					}, ctx);
					return { events: [] };
				}
				pending.sort((a, b) => a.receivedAt - b.receivedAt || a.id.localeCompare(b.id));
				const drained: QueuedDigestEvent[] = [];
				await self.tx(async (tx) => {
					for (const item of pending) {
						const existing = await tx.get(digestQueue, { id: item.id });
						if (existing === undefined) continue;
						tx.delete(digestQueue, { id: item.id });
						drained.push(item);
					}
					const draft = await tx.draft(router);
					draft.queuedCount = Math.max(0, draft.queuedCount - drained.length);
					return null;
				}, ctx);
				return {
					events: drained.map((item) => ({
						...item,
						tags: [...item.tags],
					})),
				};
			},
		};
	});
}
