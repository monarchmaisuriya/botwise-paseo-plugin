import type { Schedule } from "../shared/items";
import { parseRecurrence, summarizeRecurrence } from "../shared/automation-recurrence";

// A five-field cron subset (minute hour day-of-month month day-of-week) with numbers, "*", lists, ranges and
// steps, in the daemon machine's local time. Enough for the presets and templates; nothing else is needed.
type Field = Set<number>;

const BOUNDS: Array<[number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  // Day of week: 0 or 7 is Sunday.
  [0, 7],
];

function parseField(text: string, [min, max]: [number, number]): Field {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    if (!/^(?:\*|\d+(?:-\d+)?)(?:\/\d+)?$/.test(part)) throw new Error(`Bad cron field "${text}"`);
    const [range, stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step in "${text}"`);
    let from: number;
    let to: number;
    if (range === "*") [from, to] = [min, max];
    else if (range.includes("-")) [from, to] = range.split("-").map(Number) as [number, number];
    else {
      from = Number(range);
      to = stepText === undefined ? from : max;
    }
    if (![from, to].every((value) => Number.isInteger(value) && value >= min && value <= max) || from > to) throw new Error(`"${text}" is outside ${min}-${max}`);
    for (let value = from; value <= to; value += step) values.add(value === 7 ? 0 : value);
  }
  return values;
}

export type Cron = { minute: Field; hour: Field; day: Field; month: Field; weekday: Field; anyDay: boolean; anyWeekday: boolean };

export function parseCron(expression: string): Cron {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("A cron schedule has five fields: minute hour day month weekday.");
  const [minute, hour, day, month, weekday] = fields.map((field, index) => parseField(field, BOUNDS[index]));
  return { minute, hour, day, month, weekday, anyDay: fields[2] === "*", anyWeekday: fields[4] === "*" };
}

type Calendar = { minute: number; hour: number; month: number; day: number; weekday: number; year?: number };
function calendar(date: Date): Calendar { return { minute: date.getMinutes(), hour: date.getHours(), month: date.getMonth() + 1, day: date.getDate(), weekday: date.getDay() }; }
function matches(cron: Cron, date: Calendar): boolean {
  if (!cron.minute.has(date.minute) || !cron.hour.has(date.hour) || !cron.month.has(date.month)) return false;
  const day = cron.day.has(date.day);
  const weekday = cron.weekday.has(date.weekday);
  // Standard cron: when both day fields are restricted, either may match.
  if (cron.anyDay && cron.anyWeekday) return true;
  if (cron.anyDay) return weekday;
  if (cron.anyWeekday) return day;
  return day || weekday;
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
export function inZone(date: Date, timezone: string): Calendar & { year: number } {
  let formatter = zoneFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    if (zoneFormatters.size >= 100) zoneFormatters.clear();
    zoneFormatters.set(timezone, formatter);
  }
  const fields = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(fields.year), minute: Number(fields.minute), hour: Number(fields.hour), month: Number(fields.month), day: Number(fields.day), weekday: new Date(Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day))).getUTCDay() };
}

export function scheduleToCron(schedule: Schedule): string {
  if (!/^\d{2}:\d{2}$/.test(schedule.time)) throw new Error("Schedule time must use HH:MM.");
  const [hour, minute] = schedule.time.split(":").map(Number);
  if (schedule.kind !== "cron" && (minute > 59 || (schedule.kind !== "hourly" && hour > 23))) throw new Error("Schedule time must be between00:00 and23:59.");
  switch (schedule.kind) {
    case "hourly":
      return `${minute} * * * *`;
    case "daily":
      return `${minute} ${hour} * * *`;
    case "weekdays":
      return `${minute} ${hour} * * 1-5`;
    case "weekly":
      return `${minute} ${hour} * * ${schedule.day}`;
    case "cron":
      return schedule.cron;
  }
}

// The first minute at or after `from` that the schedule fires, within eight years (including leap days). Skips days and hours that
// cannot match, so a schedule that never fires costs about 9,000 steps, not half a million.
export function nextRun(schedule: Schedule, from: Date): Date | null {
  const cron = parseCron(scheduleToCron(schedule));
  if (schedule.timezone) {
    const at = new Date(Math.ceil(from.getTime() / 60_000) * 60_000);
    const end = from.getTime() + 8 * 366 * 86_400_000;
    const advance = (minutes: number, local: Calendar & { year: number }) => {
      const next = new Date(at.getTime() + minutes * 60_000);
      const then = inZone(next, schedule.timezone!);
      const localElapsed = Date.UTC(then.year, then.month - 1, then.day, then.hour, then.minute) - Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
      at.setTime(at.getTime() + (localElapsed === minutes * 60_000 ? minutes : 1) * 60_000);
    };
    while (at.getTime() <= end) {
      const local = inZone(at, schedule.timezone);
      if (matches(cron, local)) return at;
      const dayOk = cron.month.has(local.month) && (cron.anyDay && cron.anyWeekday ? true : cron.anyDay ? cron.weekday.has(local.weekday) : cron.anyWeekday ? cron.day.has(local.day) : cron.day.has(local.day) || cron.weekday.has(local.weekday));
      if (!dayOk || !cron.hour.has(local.hour)) {
        advance(60 - local.minute, local);
        continue;
      }
      // Minute fields repeat every hour in every zone. Skip to the next eligible minute.
      let jump = 1;
      while (jump < 60 && !cron.minute.has((local.minute + jump) % 60)) jump++;
      advance(jump, local);
    }
    return null;
  }
  const at = new Date(from);
  at.setSeconds(0, 0);
  if (at.getTime() < from.getTime()) at.setMinutes(at.getMinutes() + 1);
  const end = from.getTime() + 8 * 366 * 86_400_000;
  while (at.getTime() <= end) {
    const dayOk = cron.month.has(at.getMonth() + 1) && (cron.anyDay && cron.anyWeekday ? true : cron.anyDay ? cron.weekday.has(at.getDay()) : cron.anyWeekday ? cron.day.has(at.getDate()) : cron.day.has(at.getDate()) || cron.weekday.has(at.getDay()));
    if (!dayOk) {
      at.setDate(at.getDate() + 1);
      at.setHours(0, 0, 0, 0);
      continue;
    }
    if (!cron.hour.has(at.getHours())) {
      at.setHours(at.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (cron.minute.has(at.getMinutes())) return at;
    at.setMinutes(at.getMinutes() + 1);
  }
  return null;
}

// The newest slot in (after, now], or null: the run a tick should start. A slot older than `graceMs` before
// now is skipped, so a daemon that slept for a day runs one recent slot, not a backlog.
export function dueSlot(schedule: Schedule, after: Date, now: Date, graceMs: number): Date | null {
  const cron = parseCron(scheduleToCron(schedule));
  const at = new Date(now);
  at.setSeconds(0, 0);
  const floor = Math.max(after.getTime(), now.getTime() - graceMs);
  while (at.getTime() > floor) {
    if (matches(cron, schedule.timezone ? inZone(at, schedule.timezone) : calendar(at))) return at;
    at.setTime(at.getTime() - 60_000);
  }
  return null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function clock(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

// Human-readable wording for when an automation runs.
export function describeSchedule(schedule: Schedule): string {
  if (schedule.everyMinutes) return schedule.everyMinutes % 60 === 0 ? `Every ${schedule.everyMinutes / 60 === 1 ? "hour" : `${schedule.everyMinutes / 60} hours`} after the last run` : `Every ${schedule.everyMinutes} minutes`;
  switch (schedule.kind) {
    case "hourly":
      return `Every hour at :${schedule.time.slice(3)}`;
    case "daily":
      return `Daily at ${clock(schedule.time)}`;
    case "weekdays":
      return `Weekdays at ${clock(schedule.time)}`;
    case "weekly":
      return `${DAYS[schedule.day]}s at ${clock(schedule.time)}`;
    case "cron":
      return parseRecurrence(schedule).kind === "cron" ? `Cron ${schedule.cron}` : summarizeRecurrence(parseRecurrence(schedule));
  }
}

// A template's cron as a preset when it matches one.
export function scheduleFromCron(cron: string): Schedule {
  const match = /^(\d+) (\d+) \* \* (\*|1-5|[0-6])$/.exec(cron.trim());
  if (match) {
    const time = `${match[2].padStart(2, "0")}:${match[1].padStart(2, "0")}`;
    if (match[3] === "*") return { kind: "daily", time, day: 1, cron: "" };
    if (match[3] === "1-5") return { kind: "weekdays", time, day: 1, cron: "" };
    return { kind: "weekly", time, day: Number(match[3]), cron: "" };
  }
  parseCron(cron);
  return { kind: "cron", time: "09:00", day: 1, cron: cron.trim() };
}
