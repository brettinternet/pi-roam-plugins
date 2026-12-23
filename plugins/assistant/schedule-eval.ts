// Pure, DST-safe evaluation of cron, fixed-interval, and one-shot schedules in IANA timezones.

export type CronScheduleSpec = {
	readonly kind: "cron";
	readonly expr: string;
};

export type IntervalScheduleSpec = {
	readonly kind: "interval";
	readonly everyMs: number;
	readonly anchorMs: number;
};

export type OnceScheduleSpec = {
	readonly kind: "once";
	readonly atMs: number;
};

export type EvalScheduleSpec = CronScheduleSpec | IntervalScheduleSpec | OnceScheduleSpec;

export type ParsedCron = {
	readonly minutes: ReadonlySet<number>;
	readonly hours: ReadonlySet<number>;
	readonly daysOfMonth: ReadonlySet<number>;
	readonly months: ReadonlySet<number>;
	readonly daysOfWeek: ReadonlySet<number>;
	readonly domWildcard: boolean;
	readonly dowWildcard: boolean;
};

type LocalParts = {
	readonly year: number;
	readonly month: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
	readonly second: number;
};

const MONTH_NAMES: Readonly<Record<string, number>> = {
	JAN: 1,
	FEB: 2,
	MAR: 3,
	APR: 4,
	MAY: 5,
	JUN: 6,
	JUL: 7,
	AUG: 8,
	SEP: 9,
	OCT: 10,
	NOV: 11,
	DEC: 12,
};

const DOW_NAMES: Readonly<Record<string, number>> = {
	SUN: 0,
	MON: 1,
	TUE: 2,
	WED: 3,
	THU: 4,
	FRI: 5,
	SAT: 6,
};

const MAX_SEARCH_YEARS = 5;
const OFFSET_PROBES_MS = [0, -3_600_000, 3_600_000, -1_800_000, 1_800_000] as const;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
	const cached = formatterCache.get(timezone);
	if (cached !== undefined) return cached;
	const formatter = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	if (formatterCache.size >= 64) formatterCache.clear();
	formatterCache.set(timezone, formatter);
	return formatter;
}

/** Validates an IANA timezone name, throwing an Error if unsupported. */
export function assertValidTimezone(timezone: string): void {
	if (timezone.trim() === "") throw new Error("schedule: timezone must not be empty");
	try {
		getFormatter(timezone);
	} catch {
		throw new Error(`schedule: invalid IANA timezone "${timezone}"`);
	}
}

function partsAt(ms: number, timezone: string): LocalParts {
	const parts = getFormatter(timezone).formatToParts(new Date(ms));
	let year = 0;
	let month = 0;
	let day = 0;
	let hour = 0;
	let minute = 0;
	let second = 0;
	for (const part of parts) {
		switch (part.type) {
			case "year":
				year = Number(part.value);
				break;
			case "month":
				month = Number(part.value);
				break;
			case "day":
				day = Number(part.value);
				break;
			case "hour":
				hour = Number(part.value);
				break;
			case "minute":
				minute = Number(part.value);
				break;
			case "second":
				second = Number(part.value);
				break;
		}
	}
	if (hour === 24) hour = 0;
	return { year, month, day, hour, minute, second };
}

function localAsUtcMs(parts: LocalParts): number {
	return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
}

/**
 * Resolves a local wall-clock `(year, month, day, hour, minute)` in `timezone` to its earliest UTC epoch ms.
 * Returns `null` when that local wall time does not exist (spring-forward DST gap).
 * On fall-back DST folds (ambiguous local time), returns the first occurrence so cron never fires twice.
 */
export function resolveLocalToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	timezone: string,
): number | null {
	const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
	const initialOffset = localAsUtcMs(partsAt(guess, timezone)) - guess;
	const approxUtc = guess - initialOffset;
	let earliest: number | null = null;
	for (const delta of OFFSET_PROBES_MS) {
		const probe = approxUtc + delta;
		const offset = localAsUtcMs(partsAt(probe, timezone)) - probe;
		const candidate = guess - offset;
		const check = partsAt(candidate, timezone);
		if (
			check.year === year &&
			check.month === month &&
			check.day === day &&
			check.hour === hour &&
			check.minute === minute &&
			check.second === 0
		) {
			if (earliest === null || candidate < earliest) earliest = candidate;
		}
	}
	return earliest;
}

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayOfWeekOf(year: number, month: number, day: number): number {
	return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function parseAtom(raw: string, min: number, max: number, names?: Readonly<Record<string, number>>): number {
	const upper = raw.toUpperCase();
	if (names !== undefined && upper in names) return names[upper]!;
	if (!/^\d+$/.test(raw)) throw new Error(`schedule: invalid cron token "${raw}"`);
	const value = Number(raw);
	if (!Number.isInteger(value) || value < min || value > max) {
		throw new Error(`schedule: cron value ${raw} out of range [${min}, ${max}]`);
	}
	return value;
}

function parseField(
	field: string,
	min: number,
	max: number,
	names?: Readonly<Record<string, number>>,
	normalize?: (value: number) => number,
): Set<number> {
	const result = new Set<number>();
	const norm = normalize ?? ((v: number) => v);
	for (const item of field.split(",")) {
		if (item === "") throw new Error(`schedule: empty cron list entry in "${field}"`);
		const slashParts = item.split("/");
		if (slashParts.length > 2) throw new Error(`schedule: invalid cron step "${item}"`);
		const base = slashParts[0]!;
		const step = slashParts.length === 2 ? parseAtom(slashParts[1]!, 1, max - min + 1) : 1;

		let start: number;
		let end: number;
		if (base === "*") {
			start = min;
			end = max;
		} else if (base.includes("-")) {
			const dashParts = base.split("-");
			if (dashParts.length !== 2) throw new Error(`schedule: invalid cron range "${item}"`);
			start = parseAtom(dashParts[0]!, min, max, names);
			end = parseAtom(dashParts[1]!, min, max, names);
			if (start > end) throw new Error(`schedule: inverted cron range "${item}"`);
		} else {
			start = parseAtom(base, min, max, names);
			end = slashParts.length === 2 ? max : start;
		}

		for (let v = start; v <= end; v += step) {
			result.add(norm(v));
		}
	}
	if (result.size === 0) throw new Error(`schedule: cron field "${field}" matched no values`);
	return result;
}

/** Parses a standard 5-field cron expression (`minute hour dayOfMonth month dayOfWeek`). */
export function parseCron(expr: string): ParsedCron {
	const trimmed = expr.trim();
	const fields = trimmed.split(/\s+/);
	if (fields.length !== 5) {
		throw new Error(`schedule: cron expression must have 5 fields, got ${fields.length}: "${expr}"`);
	}
	const [minField, hourField, domField, monthField, dowField] = fields as [string, string, string, string, string];
	return {
		minutes: parseField(minField, 0, 59),
		hours: parseField(hourField, 0, 23),
		daysOfMonth: parseField(domField, 1, 31),
		months: parseField(monthField, 1, 12, MONTH_NAMES),
		daysOfWeek: parseField(dowField, 0, 7, DOW_NAMES, (v) => (v === 7 ? 0 : v)),
		domWildcard: domField === "*",
		dowWildcard: dowField === "*",
	};
}

function matchesDate(parsed: ParsedCron, year: number, month: number, day: number): boolean {
	const domMatch = parsed.daysOfMonth.has(day);
	const dowMatch = parsed.daysOfWeek.has(dayOfWeekOf(year, month, day));
	if (!parsed.domWildcard && !parsed.dowWildcard) return domMatch || dowMatch;
	return domMatch && dowMatch;
}

/** Validates a schedule specification and timezone, throwing on invalid input. */
export function validateScheduleSpec(spec: EvalScheduleSpec, timezone: string): void {
	assertValidTimezone(timezone);
	switch (spec.kind) {
		case "cron":
			parseCron(spec.expr);
			return;
		case "interval":
			if (!Number.isInteger(spec.everyMs) || spec.everyMs < 1_000) {
				throw new Error("schedule: interval everyMs must be an integer >= 1000");
			}
			if (!Number.isInteger(spec.anchorMs) || spec.anchorMs < 0) {
				throw new Error("schedule: interval anchorMs must be a non-negative integer");
			}
			return;
		case "once":
			if (!Number.isInteger(spec.atMs) || spec.atMs < 0) {
				throw new Error("schedule: once atMs must be a non-negative integer");
			}
			return;
	}
}

function nextCronAfter(parsed: ParsedCron, timezone: string, afterMs: number): number | null {
	const start = partsAt(afterMs, timezone);
	const maxYear = start.year + MAX_SEARCH_YEARS;

	let year = start.year;
	let month = start.month;
	let day = start.day;
	let hour = start.hour;
	let minute = start.minute + 1;

	const normalize = (): void => {
		if (minute >= 60) {
			minute = 0;
			hour += 1;
		}
		if (hour >= 24) {
			hour = 0;
			day += 1;
		}
		while (day > daysInMonth(year, month)) {
			day = 1;
			month += 1;
			if (month > 12) {
				month = 1;
				year += 1;
			}
		}
	};

	normalize();

	while (year <= maxYear) {
		if (!parsed.months.has(month)) {
			month += 1;
			day = 1;
			hour = 0;
			minute = 0;
			if (month > 12) {
				month = 1;
				year += 1;
			}
			continue;
		}
		if (!matchesDate(parsed, year, month, day)) {
			day += 1;
			hour = 0;
			minute = 0;
			normalize();
			continue;
		}
		if (!parsed.hours.has(hour)) {
			hour += 1;
			minute = 0;
			normalize();
			continue;
		}
		if (!parsed.minutes.has(minute)) {
			minute += 1;
			normalize();
			continue;
		}

		const utc = resolveLocalToUtc(year, month, day, hour, minute, timezone);
		if (utc !== null && utc > afterMs) return utc;

		minute += 1;
		normalize();
	}

	return null;
}

function prevCronAtOrBefore(parsed: ParsedCron, timezone: string, nowMs: number): number | null {
	const start = partsAt(nowMs, timezone);
	const minYear = start.year - MAX_SEARCH_YEARS;

	let year = start.year;
	let month = start.month;
	let day = start.day;
	let hour = start.hour;
	let minute = start.minute;

	const stepBackDay = (): void => {
		day -= 1;
		hour = 23;
		minute = 59;
		while (day < 1) {
			month -= 1;
			if (month < 1) {
				month = 12;
				year -= 1;
			}
			day = daysInMonth(year, month);
		}
	};

	const stepBackMinute = (): void => {
		minute -= 1;
		if (minute < 0) {
			minute = 59;
			hour -= 1;
			if (hour < 0) stepBackDay();
		}
	};

	while (year >= minYear) {
		if (!parsed.months.has(month)) {
			month -= 1;
			if (month < 1) {
				month = 12;
				year -= 1;
			}
			day = daysInMonth(year, month);
			hour = 23;
			minute = 59;
			continue;
		}
		if (!matchesDate(parsed, year, month, day)) {
			stepBackDay();
			continue;
		}
		if (!parsed.hours.has(hour)) {
			hour -= 1;
			minute = 59;
			if (hour < 0) stepBackDay();
			continue;
		}
		if (!parsed.minutes.has(minute)) {
			stepBackMinute();
			continue;
		}

		const utc = resolveLocalToUtc(year, month, day, hour, minute, timezone);
		if (utc !== null && utc <= nowMs) return utc;

		stepBackMinute();
	}

	return null;
}

/**
 * Returns the next occurrence strictly after `afterMs`, or `null` if no future occurrence exists.
 */
export function nextRunAfter(spec: EvalScheduleSpec, timezone: string, afterMs: number): number | null {
	validateScheduleSpec(spec, timezone);
	switch (spec.kind) {
		case "once":
			return spec.atMs > afterMs ? spec.atMs : null;
		case "interval": {
			if (afterMs < spec.anchorMs) return spec.anchorMs;
			const steps = Math.floor((afterMs - spec.anchorMs) / spec.everyMs) + 1;
			return spec.anchorMs + steps * spec.everyMs;
		}
		case "cron":
			return nextCronAfter(parseCron(spec.expr), timezone, afterMs);
	}
}

/**
 * Returns the latest occurrence `dueAt` satisfying `nextRunAt <= dueAt <= nowMs`, or `null` if none is due.
 * Used for restart/downtime catch-up so spanning several missed occurrences fires only the latest one once.
 */
export function latestDueOccurrence(
	spec: EvalScheduleSpec,
	timezone: string,
	nextRunAt: number,
	nowMs: number,
): number | null {
	validateScheduleSpec(spec, timezone);
	if (nowMs < nextRunAt) return null;
	switch (spec.kind) {
		case "once":
			return nextRunAt;
		case "interval": {
			const steps = Math.floor((nowMs - spec.anchorMs) / spec.everyMs);
			const candidate = spec.anchorMs + steps * spec.everyMs;
			return candidate >= nextRunAt ? candidate : nextRunAt;
		}
		case "cron": {
			const prev = prevCronAtOrBefore(parseCron(spec.expr), timezone, nowMs);
			if (prev !== null && prev >= nextRunAt) return prev;
			return nextRunAt;
		}
	}
}

/**
 * Parses a one-shot timestamp string into UTC epoch milliseconds.
 * Accepts ISO 8601 with explicit offset (`Z` or `±HH:MM`) or wall-clock `YYYY-MM-DD[T ]HH:MM` in `timezone`.
 */
export function parseOnceTimestamp(input: string, timezone: string): number {
	assertValidTimezone(timezone);
	const trimmed = input.trim();
	if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
		const parsed = Date.parse(trimmed);
		if (Number.isNaN(parsed)) throw new Error(`schedule: invalid ISO timestamp "${input}"`);
		return parsed;
	}
	const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
	if (match === null) {
		throw new Error(`schedule: expected ISO timestamp or YYYY-MM-DDTHH:MM, got "${input}"`);
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = match[6] === undefined ? 0 : Number(match[6]);
	const utc = resolveLocalToUtc(year, month, day, hour, minute, timezone);
	if (utc === null) {
		throw new Error(
			`schedule: local time "${input}" does not exist in timezone "${timezone}" (DST spring-forward gap)`,
		);
	}
	return utc + second * 1_000;
}

/** Returns the UTC calendar day key (`YYYY-MM-DD`) for `ms`, used for the daily automated send cap. */
export function utcDayKey(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}
