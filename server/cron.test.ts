import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../shared/templates";
import { describeSchedule, dueSlot, nextRun, parseCron, scheduleFromCron } from "./cron";
import { compileRecurrence, defaultRecurrence } from "../shared/automation-recurrence";

const at = (text: string) => new Date(text);

describe("cron", () => {
  it.each([
    ["Pacific/Chatham", "45 3 * * *", "2026-09-26T13:30:00Z", "2026-09-26T14:00:00.000Z"],
    ["Australia/Lord_Howe", "35 1 * * *", "2026-04-04T14:40:00Z", "2026-04-04T15:05:00.000Z"],
  ])("keeps next-run search safe across offset changes in %s", (timezone, cron, from, expected) => {
    expect(nextRun({ ...scheduleFromCron(cron), timezone }, at(from))?.toISOString()).toBe(expected);
  });
  it("executes monthly controls by skipping months without the selected date", () => {
    const schedule = { ...compileRecurrence({ ...defaultRecurrence("monthly"), time: "09:00", monthDay: "31" }), timezone: "UTC" };
    expect(nextRun(schedule, at("2026-02-01T00:00:00Z"))?.toISOString()).toBe("2026-03-31T09:00:00.000Z");
  });
  it("previews the next leap-day yearly run beyond the following year", () => {
    const schedule = { ...compileRecurrence({ ...defaultRecurrence("yearly"), time: "09:00", month: "2", monthDay: "29" }), timezone: "UTC" };
    expect(nextRun(schedule, at("2028-03-01T00:00:00Z"))?.toISOString()).toBe("2032-02-29T09:00:00.000Z");
  });
  it("executes multi-day weekly and clock-anchored hourly controls", () => {
    const weekly = { ...compileRecurrence({ ...defaultRecurrence("weekly"), time: "10:15", weekdays: [1, 3, 5] }), timezone: "UTC" };
    expect(nextRun(weekly, at("2026-12-07T11:00:00Z"))?.toISOString()).toBe("2026-12-09T10:15:00.000Z");
    const hourly = { ...compileRecurrence({ ...defaultRecurrence("hourly"), everyHours: "5", minute: "20" }), timezone: "UTC" };
    expect(nextRun(hourly, at("2026-12-07T21:00:00Z"))?.toISOString()).toBe("2026-12-08T00:20:00.000Z");
  });
  it("rejects empty cron fields rather than treating them as zero", () => {
    expect(() => parseCron(", 9 * * *")).toThrow();
    expect(() => parseCron("0 9 * * 1,")).toThrow();
  });
  it("keeps a saved timezone independent of the host and handles daylight-saving gaps", () => {
    const india = { ...scheduleFromCron("0 9 * * *"), timezone: "Asia/Kolkata" };
    expect(nextRun(india, at("2026-12-01T00:00:00Z"))?.toISOString()).toBe("2026-12-01T03:30:00.000Z");
    const gap = { ...scheduleFromCron("30 2 * * *"), timezone: "America/New_York" };
    expect(nextRun(gap, at("2026-03-08T05:00:00Z"))?.toISOString()).toBe("2026-03-09T06:30:00.000Z");
  });

  it("matches UTC calendar fields even when the host has a daylight-saving gap", () => {
    const previous = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      expect(nextRun({ ...scheduleFromCron("30 2 * * *"), timezone: "UTC" }, at("2026-03-08T00:00:00Z"))?.toISOString()).toBe("2026-03-08T02:30:00.000Z");
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("parses every template schedule", () => {
    for (const template of TEMPLATES) for (const schedule of template.schedules) expect(() => parseCron(schedule.cron)).not.toThrow();
  });

  it("reads 7 as Sunday and gives up quickly on a date that never comes", () => {
    expect(nextRun(scheduleFromCron("0 9 * * 7"), at("2026-12-01T10:00:00"))?.getDay()).toBe(0);
    const started = Date.now();
    expect(nextRun(scheduleFromCron("0 0 31 2 *"), at("2026-12-01T10:00:00"))).toBeNull();
    expect(Date.now() - started).toBeLessThan(200);
  });

  it("refuses malformed expressions", () => {
    expect(() => parseCron("0 9 * *")).toThrow("five fields");
    expect(() => parseCron("0 25 * * *")).toThrow();
    expect(() => parseCron("*/0 * * * *")).toThrow();
  });

  it("finds the next weekday run and the next Monday run", () => {
    const weekdays = { kind: "weekdays" as const, time: "09:00", day: 1, cron: "" };
    // 2026-12-04 is a Friday; the next weekday 9:00 after Friday 10:00 is Monday 2026-12-07.
    expect(nextRun(weekdays, at("2026-12-04T10:00:00"))?.toString()).toBe(at("2026-12-07T09:00:00").toString());
    expect(nextRun(scheduleFromCron("0 9-17/2 * * 1-5"), at("2026-12-01T09:30:00"))?.toString()).toBe(at("2026-12-01T11:00:00").toString());
  });

  it("returns the newest due slot within the grace period only", () => {
    const daily = { kind: "daily" as const, time: "09:00", day: 1, cron: "" };
    const grace = 30 * 60_000;
    expect(dueSlot(daily, at("2026-12-01T08:00:00"), at("2026-12-01T09:10:00"), grace)?.toString()).toBe(at("2026-12-01T09:00:00").toString());
    expect(dueSlot(daily, at("2026-12-01T08:00:00"), at("2026-12-01T10:00:00"), grace)).toBeNull();
    // Already run for that slot.
    expect(dueSlot(daily, at("2026-12-01T09:00:00"), at("2026-12-01T09:10:00"), grace)).toBeNull();
  });

  it("describes schedules and maps template crons to presets", () => {
    expect(describeSchedule(scheduleFromCron("0 9 * * 1-5"))).toBe("Weekdays at 9:00 AM");
    expect(describeSchedule(scheduleFromCron("0 16 * * 5"))).toBe("Fridays at 4:00 PM");
    expect(describeSchedule(scheduleFromCron("0 16 * * *"))).toBe("Daily at 4:00 PM");
    expect(scheduleFromCron("0 9 1 * *")).toMatchObject({ kind: "cron", cron: "0 9 1 * *" });
  });
});
