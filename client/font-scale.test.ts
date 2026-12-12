import { expect, it } from "vitest";
import { fontKeyFor, fontScale } from "./font-scale";

const sizes = { code: 12, content: 15, sm: 12, base: 14, lg: 16, xl: 18, "2xl": 20, "3xl": 22, "4xl": 26 };

it("keeps every size as written when the host sends no font sizes", () => {
  expect(fontScale(undefined)(13)).toBe(13);
  expect(fontScale(undefined)(20, "base")).toBe(20);
});

it("follows the owner's interface, code and reading sizes, in proportion to Paseo's default for each key", () => {
  const larger = fontScale({ ...sizes, sm: 15, base: 17, lg: 19, xl: 21, code: 15 });
  expect(larger(12)).toBe(15);
  expect(larger(11)).toBe(14);
  expect(larger(14)).toBe(17);
  expect(larger(13)).toBe(16);
  expect(larger(18)).toBe(21);
  expect(larger(12, "code")).toBe(15);
  expect(larger(20, "base")).toBe(24);
  expect(fontScale(sizes)(13)).toBe(13);
});

it("puts each size in the brief's interface band", () => {
  expect([10, 12, 13, 14, 15, 16, 17, 19, 20, 23].map(fontKeyFor)).toEqual(["sm", "sm", "base", "base", "lg", "lg", "xl", "xl", "2xl", "2xl"]);
});
