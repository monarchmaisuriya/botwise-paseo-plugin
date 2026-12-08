export type ControlKind = "primary" | "secondary" | "danger" | "quiet";
export function controlGeometry(touch: boolean, small = false) {
  return { minHeight: small ? (touch ? 32 : 28) : (touch ? 44 : 32), paddingHorizontal: small ? 12 : touch ? 24 : 16, borderRadius: 999, fontSize: small ? 12 : 14, iconSize: small ? 12 : 14 };
}
