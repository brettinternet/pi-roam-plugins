// Pure unit tests for DST-safe cron, interval, and one-shot schedule evaluation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	latestDueOccurrence,
	nextRunAfter,
	parseCron,
	parseOnceTimestamp,
	resolveLocalToUtc,
} from "../schedule-eval.ts";

const LA = "America/Los_Angeles";

describe("schedule-eval (DST-safe)", () => {
	it("computes cron next-run across spring-forward DST transition", () => {
		// 2026-03-08: America/Los_Angeles springs forward 02:00 PST -> 03:00 PDT.
		// Daily 08:00 briefing: 2026-03-07 08:00 PST = 16:00Z -> 2026-03-08 08:00 PDT = 15:00Z (23h elapsed).
		const beforeSpring = Date.parse("2026-03-07T16:00:00Z");
		const next8am = nextRunAfter({ kind: "cron", expr: "0 8 * * *" }, LA, beforeSpring);
		assert.equal(next8am, Date.parse("2026-03-08T15:00:00Z"));
		assert.equal(next8am! - beforeSpring, 23 * 3_600_000);

		// Non-existent local wall time 02:30 on 2026-03-08 skips cleanly to 2026-03-09 02:30 PDT (09:30Z).
		assert.equal(resolveLocalToUtc(2026, 3, 8, 2, 30, LA), null);
		const beforeGap = Date.parse("2026-03-07T10:30:00Z"); // 2026-03-07 02:30 PST
		const next230 = nextRunAfter({ kind: "cron", expr: "30 2 * * *" }, LA, beforeGap);
		assert.equal(next230, Date.parse("2026-03-09T09:30:00Z"));
	});

	it("computes cron next-run across fall-back DST transition without double-firing", () => {
		// 2026-11-01: America/Los_Angeles falls back 02:00 PDT -> 01:00 PST.
		// Daily 08:00 briefing: 2026-10-31 08:00 PDT = 15:00Z -> 2026-11-01 08:00 PST = 16:00Z (25h elapsed).
		const beforeFall = Date.parse("2026-10-31T15:00:00Z");
		const next8am = nextRunAfter({ kind: "cron", expr: "0 8 * * *" }, LA, beforeFall);
		assert.equal(next8am, Date.parse("2026-11-01T16:00:00Z"));
		assert.equal(next8am! - beforeFall, 25 * 3_600_000);

		// Ambiguous local wall time 01:30 on 2026-11-01 fires once at the first occurrence (08:30Z PDT).
		const beforeFold = Date.parse("2026-10-31T08:30:00Z"); // 2026-10-31 01:30 PDT
		const first130 = nextRunAfter({ kind: "cron", expr: "30 1 * * *" }, LA, beforeFold);
		assert.equal(first130, Date.parse("2026-11-01T08:30:00Z"));

		// Advancing from 08:30Z must NOT fire again at 09:30Z (the repeated 01:30 PST); next is 2026-11-02 01:30 PST.
		const afterFirst = nextRunAfter({ kind: "cron", expr: "30 1 * * *" }, LA, first130!);
		assert.equal(afterFirst, Date.parse("2026-11-02T09:30:00Z"));

		// Even if evaluated from 09:00Z (inside the second 01:00 hour), 01:30 already happened at 08:30Z.
		const duringSecondHour = Date.parse("2026-11-01T09:00:00Z");
		const fromSecondHour = nextRunAfter({ kind: "cron", expr: "30 1 * * *" }, LA, duringSecondHour);
		assert.equal(fromSecondHour, Date.parse("2026-11-02T09:30:00Z"));
	});

	it("computes fixed-interval schedules accurately across both DST transitions", () => {
		const hour = 3_600_000;
		const springAnchor = Date.parse("2026-03-08T08:30:00Z"); // 00:30 PST
		const springNext1 = nextRunAfter({ kind: "interval", everyMs: hour, anchorMs: springAnchor }, LA, springAnchor);
		const springNext2 = nextRunAfter({ kind: "interval", everyMs: hour, anchorMs: springAnchor }, LA, springNext1!);
		assert.equal(springNext1, Date.parse("2026-03-08T09:30:00Z")); // 01:30 PST
		assert.equal(springNext2, Date.parse("2026-03-08T10:30:00Z")); // 03:30 PDT (exact +1h elapsed)

		const fallAnchor = Date.parse("2026-11-01T07:30:00Z"); // 00:30 PDT
		const fallNext1 = nextRunAfter({ kind: "interval", everyMs: hour, anchorMs: fallAnchor }, LA, fallAnchor);
		const fallNext2 = nextRunAfter({ kind: "interval", everyMs: hour, anchorMs: fallAnchor }, LA, fallNext1!);
		assert.equal(fallNext1, Date.parse("2026-11-01T08:30:00Z")); // 01:30 PDT
		assert.equal(fallNext2, Date.parse("2026-11-01T09:30:00Z")); // 01:30 PST (exact +1h elapsed)
	});

	it("computes one-shot schedules across both DST transitions and rejects spring-forward gaps", () => {
		const springAt = parseOnceTimestamp("2026-03-08T08:00", LA);
		assert.equal(springAt, Date.parse("2026-03-08T15:00:00Z"));
		assert.equal(nextRunAfter({ kind: "once", atMs: springAt }, LA, springAt - 1), springAt);
		assert.equal(nextRunAfter({ kind: "once", atMs: springAt }, LA, springAt), null);

		const fallAt = parseOnceTimestamp("2026-11-01T08:00", LA);
		assert.equal(fallAt, Date.parse("2026-11-01T16:00:00Z"));
		assert.equal(parseOnceTimestamp("2026-11-01T01:30", LA), Date.parse("2026-11-01T08:30:00Z"));

		assert.throws(() => parseOnceTimestamp("2026-03-08T02:30", LA), /spring-forward gap/);
	});

	it("selects only the latest missed occurrence after downtime for cron, interval, and one-shot", () => {
		const cronSpec = { kind: "cron" as const, expr: "0 8 * * *" };
		const firstMissed = Date.parse("2026-03-06T16:00:00Z"); // Fri 08:00 PST
		const nowAfterSpring = Date.parse("2026-03-09T18:00:00Z"); // Mon 11:00 PDT (4 missed: Fri, Sat, Sun, Mon)
		assert.equal(latestDueOccurrence(cronSpec, LA, firstMissed, nowAfterSpring), Date.parse("2026-03-09T15:00:00Z"));

		const intervalSpec = { kind: "interval" as const, everyMs: 60_000, anchorMs: 1_000_000 };
		assert.equal(latestDueOccurrence(intervalSpec, "UTC", 1_060_000, 1_390_000), 1_360_000);

		const onceSpec = { kind: "once" as const, atMs: 1_060_000 };
		assert.equal(latestDueOccurrence(onceSpec, "UTC", 1_060_000, 1_390_000), 1_060_000);
		assert.equal(latestDueOccurrence(onceSpec, "UTC", 1_060_000, 1_059_999), null);
	});

	it("validates cron expressions and named months/weekdays", () => {
		const parsed = parseCron("15 9 * JAN,JUN MON-FRI");
		assert.deepEqual([...parsed.minutes], [15]);
		assert.deepEqual([...parsed.hours], [9]);
		assert.deepEqual([...parsed.months], [1, 6]);
		assert.deepEqual([...parsed.daysOfWeek], [1, 2, 3, 4, 5]);

		assert.throws(() => parseCron("* * * *"), /5 fields/);
		assert.throws(() => parseCron("60 * * * *"), /out of range/);
		assert.throws(() => parseCron("5-2 * * * *"), /inverted/);
	});
});
