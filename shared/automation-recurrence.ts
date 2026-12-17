import type { Schedule } from "./items";

export type RecurrenceKind = "interval" | "hourly" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "cron";
export type Recurrence = { kind: RecurrenceKind; time: string; everyHours: string; everyMinutes: string; minute: string; weekdays: number[]; monthDay: string; month: string; cron: string };

export function defaultRecurrence(kind: RecurrenceKind = "weekdays"): Recurrence {
  return { kind, time: "09:00", everyHours: "1", everyMinutes: "30", minute: "0", weekdays: [1], monthDay: "1", month: "1", cron: "0 9 * * 1-5" };
}

export function compileRecurrence(recurrence: Recurrence): Schedule {
  const error = recurrenceError(recurrence);
  if (error) throw new Error(error);
  const base = { time: recurrence.kind === "cron" ? "09:00" : recurrence.time, day: recurrence.weekdays[0] ?? 1, cron: "" };
  const [hour, minute] = recurrence.time.split(":").map(Number);
  switch (recurrence.kind) {
    case "interval": return { kind: "daily", time: "09:00", day: 1, cron: "", everyMinutes: Number(recurrence.everyMinutes) };
    case "cron": return { kind: "cron", time: "09:00", day: 1, cron: recurrence.cron };
    case "hourly": return { kind: "cron", time: `00:${String(Number(recurrence.minute)).padStart(2, "0")}`, day: 1, cron: `${Number(recurrence.minute)} ${Number(recurrence.everyHours) === 1 ? "*" : `*/${Number(recurrence.everyHours)}`} * * *` };
    case "daily": return { ...base, kind: "daily" };
    case "weekdays": return { ...base, kind: "weekdays" };
    case "weekly": return { ...base, kind: "cron", cron: `${minute} ${hour} * * ${[...new Set(recurrence.weekdays)].sort((a, b) => a - b).join(",")}` };
    case "monthly": return { ...base, kind: "cron", day: 1, cron: `${minute} ${hour} ${Number(recurrence.monthDay)} * *` };
    case "yearly": return { ...base, kind: "cron", day: 1, cron: `${minute} ${hour} ${Number(recurrence.monthDay)} ${Number(recurrence.month)} *` };
  }
}

const integerIn = (value: string, min: number, max: number): boolean => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
const timeValid = (time: string): boolean => /^\d{2}:\d{2}$/.test(time) && integerIn(time.slice(0, 2), 0, 23) && integerIn(time.slice(3), 0, 59);

export function recurrenceError(recurrence: Recurrence): string | null {
  if (recurrence.kind === "interval") return integerIn(recurrence.everyMinutes, 5, 1440) ? null : "Use a whole number of minutes from 5 to 1440.";
  if (recurrence.kind === "cron") {
    if (!recurrence.cron.trim()) return "Add a cron schedule.";
    if (recurrence.cron.length > 100) return "Use at most 100 characters for cron.";
    if (recurrence.cron.trim().split(/\s+/).length !== 5) return "Use five cron fields: minute hour day month weekday.";
    return null;
  }
  if (recurrence.kind === "hourly") {
    if (!integerIn(recurrence.everyHours, 1, 23)) return "Use a whole number of hours from 1 to 23.";
    if (!integerIn(recurrence.minute, 0, 59)) return "Use a minute from 0 to 59.";
    return null;
  }
  if (!timeValid(recurrence.time)) return "Use a 24-hour time like 09:00 (00:00 to 23:59).";
  if (recurrence.kind === "weekly" && (!recurrence.weekdays.length || recurrence.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) return "Select at least one weekday (Sunday to Saturday).";
  if (recurrence.kind === "monthly" || recurrence.kind === "yearly") {
    if (!integerIn(recurrence.monthDay, 1, 31)) return "Use a day of the month from 1 to 31.";
    if (recurrence.kind === "yearly") {
      if (!integerIn(recurrence.month, 1, 12)) return "Select a month from January to December.";
      const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(recurrence.month) - 1];
      if (Number(recurrence.monthDay) > maxDay) return "Choose a date that exists in the selected month. February 29 runs only in leap years.";
    }
  }
  return null;
}

export function parseRecurrence(schedule: Schedule): Recurrence {
  if (schedule.everyMinutes) return { ...defaultRecurrence("interval"), everyMinutes: String(schedule.everyMinutes) };
  const fallback = { ...defaultRecurrence("cron"), cron: schedule.cron };
  if (schedule.kind !== "cron") {
    const recurrence = { ...defaultRecurrence(schedule.kind), time: schedule.time, ...(schedule.kind === "hourly" ? { minute: schedule.time.slice(3) } : {}), weekdays: [schedule.day] };
    return recurrenceError(recurrence) ? fallback : recurrence;
  }
  const fields = schedule.cron.trim().split(/\s+/);
  if (fields.length !== 5) return fallback;
  const [minute, hour, day, month, weekday] = fields;
  if (!integerIn(minute, 0, 59)) return fallback;
  if (day === "*" && month === "*" && weekday === "*" && (hour === "*" || /^\*\/\d+$/.test(hour))) {
    const recurrence = { ...defaultRecurrence("hourly"), minute, everyHours: hour === "*" ? "1" : hour.slice(2) };
    return recurrenceError(recurrence) ? fallback : recurrence;
  }
  if (!integerIn(hour, 0, 23)) return fallback;
  const base = { ...defaultRecurrence(), time: `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}` };
  let recurrence: Recurrence;
  if (day === "*" && month === "*") {
    if (weekday === "*") recurrence = { ...base, kind: "daily" };
    else if (weekday === "1-5") recurrence = { ...base, kind: "weekdays" };
    else if (/^[0-6](,[0-6])*$/.test(weekday)) recurrence = { ...base, kind: "weekly", weekdays: [...new Set(weekday.split(",").map(Number))].sort((a, b) => a - b) };
    else return fallback;
  } else if (weekday === "*" && integerIn(day, 1, 31)) {
    if (month === "*") recurrence = { ...base, kind: "monthly", monthDay: day };
    else if (integerIn(month, 1, 12)) recurrence = { ...base, kind: "yearly", monthDay: day, month };
    else return fallback;
  } else return fallback;
  return recurrenceError(recurrence) ? fallback : recurrence;
}

export const RECURRENCE_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const RECURRENCE_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function summarizeRecurrence(recurrence: Recurrence): string {
  const error = recurrenceError(recurrence);
  if (error) return error;
  switch (recurrence.kind) {
    case "interval": return `Every ${Number(recurrence.everyMinutes)} minutes, counted from the last run. A run missed by more than 30 minutes is skipped.`;
    case "hourly": return Number(recurrence.everyHours) === 1 ? `Every hour at minute ${Number(recurrence.minute)}.` : `At ${Array.from({ length: Math.ceil(24 / Number(recurrence.everyHours)) }, (_, index) => `${String(index * Number(recurrence.everyHours)).padStart(2, "0")}:${String(Number(recurrence.minute)).padStart(2, "0")}`).join(", ")} each day. Resets at midnight, not an elapsed interval.`;
    case "daily": return `Every day at ${recurrence.time}.`;
    case "weekdays": return `Monday to Friday at ${recurrence.time}.`;
    case "weekly": return `${[...new Set(recurrence.weekdays)].sort((a, b) => a - b).map((day) => RECURRENCE_DAYS[day]).join(", ")} at ${recurrence.time}.`;
    case "monthly": return `Day ${Number(recurrence.monthDay)} of every month at ${recurrence.time}. Months without this day are skipped.`;
    case "yearly": return `${RECURRENCE_MONTHS[Number(recurrence.month) - 1]} ${Number(recurrence.monthDay)} each year at ${recurrence.time}.${Number(recurrence.month) === 2 && Number(recurrence.monthDay) === 29 ? " Non-leap years are skipped." : ""}`;
    case "cron": return `Custom cron: ${recurrence.cron}. Checked by the server when saved.`;
  }
}
