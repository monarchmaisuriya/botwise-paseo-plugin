import { expect, it } from "vitest";
import { pipelineStartSettings } from "../shared/pipeline-start-settings";
import { canAbandonPipelineStart, savedPipelineStart } from "./pipeline-start-model";

it("persists the reviewed revision and exact inputs across a settings round trip", () => {
  const pending = savedPipelineStart(null, "11111111-1111-4111-8111-111111111111", 3, { topics: ["one", "two"] }, "request-one");
  expect(pipelineStartSettings.schema.parse(JSON.parse(JSON.stringify({ pending })))).toEqual({ pending: { definitionId: "11111111-1111-4111-8111-111111111111", expectedDefinitionRevision: 3, inputs: { topics: ["one", "two"] }, requestKey: "request-one" } });
});

it("does not silently rebind an unresolved request to changed inputs", () => {
  const pending = savedPipelineStart(null, "11111111-1111-4111-8111-111111111111", 3, { topic: "one" }, "request-one");
  expect(() => savedPipelineStart(pending, pending.definitionId, 4, { topic: "two" }, "request-two")).toThrow("Resolve the saved start request");
  expect(pending.inputs).toEqual({ topic: "one" });
});

it("copies input lists instead of retaining an editable draft reference", () => {
  const inputs = { topics: ["one"] };
  const pending = savedPipelineStart(null, "11111111-1111-4111-8111-111111111111", 1, inputs, "request-one");
  inputs.topics.push("two");
  expect(pending.inputs).toEqual({ topics: ["one"] });
});

it("cannot use an old abandonment confirmation for another pending request", () => {
  const pending = savedPipelineStart(null, "11111111-1111-4111-8111-111111111111", 3, { topic: "one" }, "request-new");
  expect(canAbandonPipelineStart({ requestKey: "request-old", revision: "revision-one" }, pending, "revision-two")).toBe(false);
  expect(canAbandonPipelineStart({ requestKey: "request-new", revision: "revision-two" }, pending, "revision-two")).toBe(true);
});
