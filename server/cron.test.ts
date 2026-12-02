import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../shared/templates";
import { describeSchedule, dueSlot, nextRun, parseCron, scheduleFromCron } from "./cron";

const at = (text: string) => new Date(text);

describe("cron", () => {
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
