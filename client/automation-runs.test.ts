import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

it("shows honest execution and usage labels, complete notes and native inspection", async () => {
  const source = await readFile(new URL("./automation-runs.tsx", import.meta.url), "utf8");
  expect(source).toContain("Turn finished; deliverable not verified");
  expect(source).toContain("Usage unknown");
  expect(source).toContain("navigation.openAgent({ agentId: run.agentId!");
  expect(source).toContain("run.deliveryNote");
  expect(source).toContain("run.dispatchNote");
  expect(source).not.toContain("numberOfLines");
});

it("acknowledges an exact inspected snapshot without hiding uncertainty or resending", async () => {
  const source = await readFile(new URL("./automation-runs.tsx", import.meta.url), "utf8");
  expect(source).toContain("expected: JSON.stringify(snapshot)");
  expect(source).toContain("Execution or delivery may still exist");
  expect(source).toContain("retry: false");
  expect(source).toContain("accessibilityState={{ expanded: open }}");
  expect(source).not.toMatch(/\.send\(|\.create\(|\.archive\(|\.reload\(/);
});
