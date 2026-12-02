import { type ComponentProps, forwardRef, type Ref, useCallback } from "react";
import { Pressable } from "react-native";
import { type TooltipColors, useTooltip } from "./tooltip";

// A Pressable with a hover tooltip (web). The tooltip defaults to the accessibility label, so what a button says when
// hovered is what a screen reader hears. A forwarded ref still reaches the Pressable.
export const TipPressable = forwardRef<unknown, ComponentProps<typeof Pressable> & { tooltip?: string; tipColors: TooltipColors }>(function TipPressable({ tooltip, tipColors, ...props }, ref) {
  const tip = useTooltip(tooltip ?? props.accessibilityLabel ?? undefined, tipColors);
  const both = useCallback(
    (element: unknown) => {
      tip(element);
      if (typeof ref === "function") ref(element);
      else if (ref) (ref as { current: unknown }).current = element;
    },
    [tip, ref],
  );
  return <Pressable ref={both as Ref<never>} {...props} />;
});
