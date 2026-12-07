import { expect, it } from "vitest";
import { operationDestination, operationLabel } from "./operations-model";
import { orderedOperationTabs } from "./operations-model";

it("uses the Inbox for the default plugin entry", () => {
  expect(operationDestination(undefined)).toBe("inbox");
});

it("retains only known global destinations", () => {
  expect(operationDestination("runs")).toBe("runs");
  expect(operationDestination("workflows")).toBe("workflows");
  expect(operationDestination("bots")).toBe("bots");
  expect(operationDestination("unknown")).toBe("inbox");
});

it("labels uncertain execution as needing inspection rather than completion", () => {
  expect(operationLabel("unknown")).toBe("Inspect execution");
});

it("puts decisions before monitoring and configuration", () => {
  expect(orderedOperationTabs()).toEqual(["inbox", "runs", "workflows", "bots"]);
});
