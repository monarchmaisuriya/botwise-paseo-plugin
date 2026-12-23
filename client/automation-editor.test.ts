import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = readFileSync(new URL("./automation-editor.tsx", import.meta.url), "utf8");
const editor = source.slice(source.indexOf("export function AutomationEditor("));
const before = editor.slice(0, editor.indexOf("{moreOpen ? <View"));
const inside = editor.slice(editor.indexOf("{moreOpen ? <View"));

it("shows Name, What it does, When, Timezone and Runs in before More options, and every other control inside it", () => {
  for (const label of ['label="Name"', 'label="What it does"', 'label="When"', 'label="Timezone"', 'label="Runs in"']) expect(before).toContain(label);
  for (const label of ['label="Folder"', 'label="Works on item"', "<WebhookField", 'label="Run after"', 'label="Overlapping runs"', 'label="Provider"', 'label="Permissions"']) {
    expect(before).not.toContain(label);
    expect(inside).toContain(label);
  }
});

it("offers the three run settings", () => {
  expect([...before.matchAll(/<Chip label="([^"]+)" on=\{runIn === "(\w+)"\}/g)].map((match) => [match[1], match[2]])).toEqual([["Home Chat", "home"], ["Its own workspace", "workspace"], ["In the background", "background"]]);
});
