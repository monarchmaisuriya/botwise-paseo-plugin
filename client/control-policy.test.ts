import { expect, it } from "vitest";
import { controlGeometry } from "./control-policy";

it("matches Paseo pointer control heights and pill shape", () => {
  expect(controlGeometry(false)).toMatchObject({ minHeight: 32, paddingHorizontal: 16, borderRadius: 999 });
  expect(controlGeometry(false, true)).toMatchObject({ minHeight: 28, paddingHorizontal: 12, fontSize: 12 });
});

it("uses the host touch target without shrinking ordinary controls", () => {
  expect(controlGeometry(true)).toMatchObject({ minHeight: 44, paddingHorizontal: 24 });
  expect(controlGeometry(true, true)).toMatchObject({ minHeight: 32, paddingHorizontal: 12 });
});
