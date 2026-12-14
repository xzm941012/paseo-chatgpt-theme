import { useRef, useState } from "react";
import { Platform, Pressable, type StyleProp, type ViewStyle } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
type Colors = PluginSidebarViewProps["theme"]["colors"];

/** Border space stays constant, so focus never shifts the row geometry. */
export function Button({ onLongPress, colors, label, onPress, children, disabled = false, style, selected = false, expanded }: {
  onLongPress?(): void; colors: Colors; label: string; onPress(): void; children: React.ReactNode;
  disabled?: boolean; style?: StyleProp<ViewStyle>; selected?: boolean; expanded?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  const [hover, setHover] = useState(false);
  const held = useRef(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled, selected, ...(expanded === undefined ? {} : { expanded }) }}
    disabled={disabled} delayLongPress={450}
    accessibilityHint={onLongPress ? "长按打开会话操作" : undefined}
    onPressIn={() => { held.current = false; }}
    onLongPress={onLongPress ? () => {
      held.current = true;
      if (Platform.OS !== "web") onLongPress();
    } : undefined}
    // Touch browsers synthesize a click at finger-up, which would hit the newly opened sheet.
    onPressOut={Platform.OS === "web" && onLongPress ? () => {
      if (held.current) setTimeout(onLongPress, 90);
    } : undefined}
    onPress={() => { if (!held.current) onPress(); held.current = false; }} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
    onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
    style={({ pressed }) => [style, {
      borderColor: focus ? colors.accent : "transparent", opacity: disabled ? 0.45 : 1,
      backgroundColor: pressed || hover || selected ? colors.surface2 : "transparent",
    }]}>{children}</Pressable>;
}

