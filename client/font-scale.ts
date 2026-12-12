import type { PluginFontSizes } from "@getpaseo/plugin";

// Paseo's default size for each key (packages/app/src/styles/theme.ts FONT_SIZE). Botwise's own sizes are drawn
// against these, so a size that differs from its key's default keeps the same proportion when the owner changes
// Settings > Appearance. A host that sends no font sizes keeps every size as written.
const DEFAULT: PluginFontSizes = { code: 12, content: 15, sm: 12, base: 14, lg: 16, xl: 18, "2xl": 20, "3xl": 22, "4xl": 26 };

export type FontKey = keyof PluginFontSizes;

// The interface key a size belongs to: 10-12 small, 13-14 base, 15-16 large, 17-19 xl, 20-23 2xl.
export function fontKeyFor(size: number): FontKey {
  if (size <= 12) return "sm";
  if (size <= 14) return "base";
  if (size <= 16) return "lg";
  if (size <= 19) return "xl";
  return "2xl";
}

export type FontScale = (size: number, key?: FontKey) => number;

// A size scaled with the owner's font settings; `key` overrides the interface key for code or reading text.
export function fontScale(sizes: PluginFontSizes | undefined): FontScale {
  return (size, key = fontKeyFor(size)) => (sizes ? Math.round((size * sizes[key]) / DEFAULT[key]) : size);
}
