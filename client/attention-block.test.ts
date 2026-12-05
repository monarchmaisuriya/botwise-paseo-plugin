import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Botwise sidebar entry", () => {
  it("renders only the standard SDK row outside Morphise while keeping connection hooks unconditional", () => {
    const source = readFileSync(new URL("./attention-block.tsx", import.meta.url), "utf8");
    expect(source).toContain('<SidebarRow icon="Bot" label="Botwise" onPress={openBots} />');
    const block = source.slice(source.indexOf("const block ="), source.indexOf("const row ="));
    expect(block).toContain("morphise ? children : <SidebarRow");
    expect(block).toContain('morphise ? { paddingHorizontal: 8, paddingBottom: 4 } : undefined');
    expect(source.indexOf("useSubscription(attentionSubscription")).toBeLessThan(source.indexOf("const block ="));
    expect(source.indexOf("void ping({})")).toBeLessThan(source.indexOf("const block ="));
  });

  it("defaults to the normal row and never examines native refs as DOM elements", () => {
    const source = readFileSync(new URL("./attention-block.tsx", import.meta.url), "utf8");
    expect(source).toContain("const [morphise, setMorphise] = useState(false)");
    const effect = source.slice(source.indexOf("useLayoutEffect(() =>"), source.indexOf("const c ="));
    expect(effect.indexOf('if (Platform.OS !== "web") return;')).toBeGreaterThanOrEqual(0);
    expect(effect.indexOf('if (Platform.OS !== "web") return;')).toBeLessThan(effect.indexOf("observeSidebarEnvironment(anchor.current, setMorphise)"));
    expect(effect).toContain("return observeSidebarEnvironment(anchor.current, setMorphise)");
  });
});
