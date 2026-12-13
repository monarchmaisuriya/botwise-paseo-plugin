import { useEffect, useRef, useSyncExternalStore } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Platform, View } from "react-native";
import { hasStatusMark, STATUS_MOTION, statusMarkColor, type StatusState } from "./status-model";

type Colors = Parameters<typeof statusMarkColor>[0];
let motionAllowed = false;
const listeners = new Set<() => void>();
let release: (() => void) | undefined;

function subscribeMotion(listener: () => void): () => void {
  listeners.add(listener);
  if (!release) {
    let alive = true;
    let reduced = true;
    let active = AppState.currentState === "active";
    let preferenceChanged = false;
    const update = () => {
      if (!alive) return;
      const next = !reduced && active;
      if (motionAllowed === next) return;
      motionAllowed = next;
      listeners.forEach((notify) => notify());
    };
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => { preferenceChanged = true; reduced = value; update(); });
    const app = AppState.addEventListener("change", (value) => { active = value === "active"; update(); });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (!preferenceChanged) { reduced = value; update(); } }).catch(() => { reduced = true; update(); });
    release = () => { alive = false; motion.remove(); app.remove(); motionAllowed = false; };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { release?.(); release = undefined; }
  };
}

export function StatusIndicator({ state, colors, size = 12, label }: { state: StatusState; colors: Colors; size?: number; label?: string }) {
  const allowed = useSyncExternalStore(subscribeMotion, () => motionAllowed, () => false);
  const rotation = useRef(new Animated.Value(0)).current;
  const motion = STATUS_MOTION[state];
  useEffect(() => {
    rotation.setValue(0);
    if (!allowed || !motion.duration) return;
    const loop = Animated.loop(Animated.timing(rotation, { toValue: 1, duration: motion.duration, easing: Easing.linear, isInteraction: false, useNativeDriver: Platform.OS !== "web" }));
    loop.start();
    return () => { loop.stop(); rotation.stopAnimation(); rotation.setValue(0); };
  }, [allowed, motion.duration, rotation]);
  const color = statusMarkColor(colors, state);
  // Morphise's mini spinner: a faint ring with one full-colour quarter turning round it. Its size follows the box
  // (8 px in the usual 12 px box); a settled state keeps the box, label and test id but draws nothing.
  const ring = Math.max(7, Math.round((size * 2) / 3));
  const circle = { position: "absolute" as const, width: ring, height: ring, borderRadius: ring, borderWidth: 1.5 };
  return <View testID={`botwise-status-${state}`} accessible accessibilityRole="image" accessibilityLabel={label ?? motion.label} style={{ width: size, height: size, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
    {hasStatusMark(state) ? <>
      <View style={{ ...circle, borderColor: color, opacity: 0.3 }} />
      <Animated.View style={{ ...circle, borderColor: "transparent", borderTopColor: color, transform: [{ rotate: rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }} />
    </> : null}
  </View>;
}
