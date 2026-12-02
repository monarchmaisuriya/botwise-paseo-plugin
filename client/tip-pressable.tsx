import { type ComponentProps, forwardRef } from "react";
import { Pressable } from "react-native";
import { type TooltipColors, useTooltip } from "./tooltip";

// A Pressable with a hover tooltip (web). The tooltip defaults to the accessibility label, so what a button says when
// hovered is what a screen reader hears.
export const TipPressable = forwardRef<unknown, ComponentProps<typeof Pressable> & { tooltip?: string; tipColors: TooltipColors }>(function TipPressable({ tooltip, tipColors, ...props }, _ref) {
  const tip = useTooltip(tooltip ?? props.accessibilityLabel ?? undefined, tipColors);
  return <Pressable ref={tip as never} {...props} />;
});
