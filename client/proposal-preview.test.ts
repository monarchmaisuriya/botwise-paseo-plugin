import { expect, it } from "vitest";
import { proposalPreview } from "./proposal-preview";

it("describes fresh background runs and their Home Chat report destination", () => {
  expect(proposalPreview({ kind: "automation-save", id: null, name: "Report", prompt: "Summarize", schedule: { kind: "daily", time: "09:00", day: 1, cron: "" }, runIn: "background", runtime: null, expected: null })).toContainEqual({ label: "Runs in", value: "Background, report to Home Chat" });
});

it("keeps full instructions and Skill text in readable previews", () => {
  expect(proposalPreview({ kind: "profile", expected: "revision", soulRevision: "soul", change: { name: "Scout", soul: "Never publish without approval.\nReview every change." } })).toEqual([{ label: "Name", value: "Scout" }, { label: "Instructions", value: "Never publish without approval.\nReview every change." }]);
  expect(proposalPreview({ kind: "skill", change: { action: "save", id: "review", revision: "hash", text: "Complete workflow text" } })).toContainEqual({ label: "Workflow", value: "Complete workflow text" });
});

it("shows availability changes and scheduled task destination", () => {
  expect(proposalPreview({ kind: "skill", change: { action: "toggle", id: "review", revision: "hash", enabled: false } })).toContainEqual({ label: "Availability", value: "Disabled" });
  expect(proposalPreview({ kind: "automation", id: "daily", action: "delete", expected: "snapshot" })).toEqual([{ label: "Automation", value: "daily" }, { label: "Action", value: "delete" }]);
  expect(proposalPreview({ kind: "automation-save", id: null, name: "Daily", prompt: "Full prompt", schedule: { kind: "daily", time: "09:00", day: 1, cron: "", timezone: "Asia/Kolkata" }, runIn: "workspace", runtime: null, expected: null })).toContainEqual({ label: "Task", value: "Full prompt" });
});

it("shows a workspace request's whole prompt and where it will run", () => {
  const fields = proposalPreview({ kind: "workspace", projectId: "p1", projectName: "web-app", isolation: "worktree", branch: "fix-login", base: "main", title: "Fix login", prompt: "Fix the Safari redirect, then run the tests.", thread: "slack:T1:C1:1.1", requestedBy: "U1" });
  expect(fields).toContainEqual({ label: "Where", value: "New branch fix-login from main" });
  expect(fields).toContainEqual({ label: "First prompt", value: "Fix the Safari redirect, then run the tests." });
});

it("shows new bot runtime and working folder without hiding the full name", () => {
  const fields = proposalPreview({ kind: "create-bot", input: { name: "Release reviewer", purpose: "Review releases", provider: "claude", model: "test-model", modeId: "plan", cwd: "/example/project", enabled: true } });
  expect(fields).toContainEqual({ label: "Name", value: "Release reviewer" });
  expect(fields).toContainEqual({ label: "Working folder", value: "/example/project" });
  expect(fields.find((field) => field.label === "Runtime & permissions")?.value).toContain('"mode": "plan"');
});
