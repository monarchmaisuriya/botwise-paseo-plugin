import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../shared/templates";
import { TEMPLATE_SKILLS } from "./template-skills";

describe("Product branding", () => {
  it("keeps upstream mentions in credits and source attribution only", async () => {
    const root = join(import.meta.dirname, "..");
    const upstream = new RegExp("\\b" + "or" + "ca" + "\\b", "i");
    const files = ["README.md", "OVERVIEW.md", "CHANGELOG.md", "paseo-plugin.json", "package.json"];
    for (const folder of ["client", "server", "shared"]) {
      for (const name of await readdir(join(root, folder), { recursive: true })) {
        if (/\.tsx?$/.test(name)) files.push(join(folder, name));
      }
    }
    const unexpected: string[] = [];
    for (const file of files) {
      const lines = (await readFile(join(root, file), "utf8")).split("\n");
      let credits = false;
      for (const [index, line] of lines.entries()) {
        if (/^## /.test(line)) credits = line === "## Credits and licenses";
        if (!upstream.test(line)) continue;
        const attribution = line.trimStart().startsWith("//") &&
          /copied from|adapted from|MIT|src\/main\/bots/.test(line);
        if (!(file === "README.md" && credits) && !attribution) unexpected.push(`${file}:${index + 1}`);
      }
    }
    expect(unexpected).toEqual([]);
  });

  it("ships host-appropriate template text without upstream commands", () => {
    const upstream = new RegExp("\\b" + "or" + "ca" + "\\b", "i");
    expect(upstream.test(JSON.stringify(TEMPLATES))).toBe(false);
    expect(upstream.test(JSON.stringify(TEMPLATE_SKILLS))).toBe(false);
    expect(TEMPLATE_SKILLS["workspace-hygiene"]).toContain("after explicit approval");
  });
});
