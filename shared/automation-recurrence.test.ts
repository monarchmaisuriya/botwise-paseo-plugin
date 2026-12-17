import { describe, expect, it } from "vitest";
import { compileRecurrence, defaultRecurrence, parseRecurrence, recurrenceError, summarizeRecurrence, type Recurrence } from "./automation-recurrence";

it("compiles clock-anchored hourly intervals and minutes to cron", () => {
  expect(compileRecurrence({ ...defaultRecurrence("hourly"), everyHours: "5", minute: "17" })).toEqual({ kind: "cron", time: "00:17", day: 1, cron: "17 */5 * * *" });
});

it("ignores stale hidden time when compiling hourly", () => {
  expect(compileRecurrence({ ...defaultRecurrence("hourly"), time: "bad", minute: "59", everyHours: "23" })).toEqual({ kind: "cron", time: "00:59", day: 1, cron: "59 */23 * * *" });
});

it("normalizes leading-zero numeric input to schema-compatible time", () => {
  expect(compileRecurrence({ ...defaultRecurrence("hourly"), minute: "007", everyHours: "005" })).toEqual({ kind: "cron", time: "00:07", day: 1, cron: "7 */5 * * *" });
});

it("keeps daily as an existing simple schedule", () => {
  expect(compileRecurrence({ ...defaultRecurrence("daily"), time: "23:59" })).toEqual({ kind: "daily", time: "23:59", day: 1, cron: "" });
});

it("keeps weekdays as an existing simple schedule", () => {
  expect(compileRecurrence(defaultRecurrence("weekdays"))).toEqual({ kind: "weekdays", time: "09:00", day: 1, cron: "" });
});

it("compiles multiple weekdays in sorted unique order", () => {
  expect(compileRecurrence({ ...defaultRecurrence("weekly"), weekdays: [5, 0, 2, 2], time: "08:45" }).cron).toBe("45 8 * * 0,2,5");
});

it("compiles monthly day 31 without moving shorter months", () => {
  expect(compileRecurrence({ ...defaultRecurrence("monthly"), monthDay: "31", time: "00:00" }).cron).toBe("0 0 31 * *");
});

it("compiles leap day yearly without replacing its date", () => {
  expect(compileRecurrence({ ...defaultRecurrence("yearly"), month: "2", monthDay: "29" }).cron).toBe("0 9 29 2 *");
});

it("loads old hourly using minutes rather than the irrelevant hour", () => {
  expect(parseRecurrence({ kind: "hourly", time: "14:07", day: 1, cron: "" })).toMatchObject({ kind: "hourly", minute: "07", everyHours: "1" });
});

it("loads old weekly day zero", () => {
  expect(parseRecurrence({ kind: "weekly", time: "12:30", day: 0, cron: "" })).toMatchObject({ kind: "weekly", time: "12:30", weekdays: [0] });
});

it.each([
  ["17 */5 * * *", "hourly"],
  ["0 * * * *", "hourly"],
  ["0 9 * * *", "daily"],
  ["0 9 * * 1-5", "weekdays"],
  ["30 18 * * 0,2,6", "weekly"],
  ["0 9 31 * *", "monthly"],
  ["0 9 29 2 *", "yearly"],
])("loads and roundtrips the exact supported pattern %s", (cron, kind) => {
  const parsed = parseRecurrence({ kind: "cron", time: "09:00", day: 1, cron });
  expect(parsed.kind).toBe(kind);
  expect(parseRecurrence(compileRecurrence(parsed))).toEqual(parsed);
});

it.each([
  "  5,35  8-17 * * 1-5  ",
  "0 9 1 * 1",
  "0 9 * * 1-4",
  "0 9 * * 7",
  "0 */24 * * *",
  "0 9 31 2 *",
  "0 9 * *",
])("preserves unrecognized custom text byte-for-byte: %s", (cron) => {
  expect(parseRecurrence({ kind: "cron", time: "09:00", day: 1, cron })).toMatchObject({ kind: "cron", cron });
});

it("compiles custom cron without using stale hidden fields or trimming", () => {
  expect(compileRecurrence({ ...defaultRecurrence("cron"), time: "bad", weekdays: [], cron: "  5,35  8-17 * * 1-5  " })).toEqual({ kind: "cron", time: "09:00", day: 1, cron: "  5,35  8-17 * * 1-5  " });
});

it.each<[Partial<Recurrence>, string]>([
  [{ kind: "hourly", everyHours: "0" }, "hours from 1 to 23"],
  [{ kind: "hourly", everyHours: "24" }, "hours from 1 to 23"],
  [{ kind: "hourly", everyHours: "1.5" }, "hours from 1 to 23"],
  [{ kind: "hourly", everyHours: "" }, "hours from 1 to 23"],
  [{ kind: "hourly", minute: "60" }, "minute from 0 to 59"],
  [{ kind: "hourly", minute: "-1" }, "minute from 0 to 59"],
  [{ kind: "daily", time: "24:00" }, "24-hour time"],
  [{ kind: "daily", time: "09:60" }, "24-hour time"],
  [{ kind: "daily", time: "9:00" }, "24-hour time"],
  [{ kind: "weekly", weekdays: [] }, "Select at least one weekday"],
  [{ kind: "weekly", weekdays: [7] }, "Select at least one weekday"],
  [{ kind: "monthly", monthDay: "0" }, "day of the month from 1 to 31"],
  [{ kind: "monthly", monthDay: "32" }, "day of the month from 1 to 31"],
  [{ kind: "yearly", month: "13" }, "Select a month"],
  [{ kind: "yearly", month: "0" }, "Select a month"],
  [{ kind: "yearly", month: "4", monthDay: "31" }, "date that exists"],
  [{ kind: "yearly", month: "2", monthDay: "30" }, "date that exists"],
  [{ kind: "cron", cron: "" }, "Add a cron schedule"],
  [{ kind: "cron", cron: "0 9 * *" }, "five cron fields"],
])("rejects invalid recurrence %j", (changes, message) => {
  expect(() => compileRecurrence({ ...defaultRecurrence(), ...changes })).toThrow(message);
});

it("accepts zero minutes and leap day", () => {
  expect(recurrenceError({ ...defaultRecurrence("yearly"), month: "2", monthDay: "29", time: "00:00" })).toBeNull();
});

it("leaves detailed custom cron parsing to the server", () => {
  expect(recurrenceError({ ...defaultRecurrence("cron"), cron: "0 25 * * *" })).toBeNull();
});

it("explains clock anchoring and the shorter overnight gap through actual times", () => {
  expect(summarizeRecurrence({ ...defaultRecurrence("hourly"), everyHours: "5", minute: "7" })).toBe("At 00:07, 05:07, 10:07, 15:07, 20:07 each day. Resets at midnight, not an elapsed interval.");
});

it("explains monthly skipped dates", () => {
  expect(summarizeRecurrence({ ...defaultRecurrence("monthly"), monthDay: "31" })).toBe("Day 31 of every month at 09:00. Months without this day are skipped.");
});

it("explains leap year skipping", () => {
  expect(summarizeRecurrence({ ...defaultRecurrence("yearly"), month: "2", monthDay: "29" })).toBe("February 29 each year at 09:00. Non-leap years are skipped.");
});

describe("interval recurrence", () => {
  it("compiles, reads back and summarizes every N minutes", () => {
    const recurrence = { ...defaultRecurrence("interval"), everyMinutes: "45" };
    const schedule = compileRecurrence(recurrence);
    expect(schedule.everyMinutes).toBe(45);
    expect(parseRecurrence(schedule)).toMatchObject({ kind: "interval", everyMinutes: "45" });
    expect(summarizeRecurrence(recurrence)).toContain("Every 45 minutes");
  });
  it("rejects intervals outside 5 to 1440 minutes", () => {
    expect(recurrenceError({ ...defaultRecurrence("interval"), everyMinutes: "4" })).toContain("5 to 1440");
    expect(recurrenceError({ ...defaultRecurrence("interval"), everyMinutes: "1441" })).toContain("5 to 1440");
    expect(recurrenceError({ ...defaultRecurrence("interval"), everyMinutes: "1.5" })).toContain("5 to 1440");
  });
});
