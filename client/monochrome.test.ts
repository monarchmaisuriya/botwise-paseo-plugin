import { expect, it } from "vitest";
import { monochromeColor, monochromeSvg } from "./monochrome";

it("converts native avatar and icon colors to neutral luminance while preserving alpha", () => {
  expect(monochromeColor("#ff0000")).toBe("#363636");
  expect(monochromeColor("#00ff0080")).toBe("#b6b6b680");
  expect(monochromeColor("#fff")).toBe("#ffffff");
  expect(monochromeColor("transparent")).toBe("transparent");
  expect(monochromeSvg('<svg><path fill="#ff0000" stroke="#fff"/></svg>')).toBe('<svg><path fill="#363636" stroke="#ffffff"/></svg>');
});
