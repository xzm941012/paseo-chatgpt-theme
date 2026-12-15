import { memo, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Image, PixelRatio, Platform, StyleSheet, Text, View } from "react-native";
import { type Anchor, displayTime, nextTick, phase, traceStep } from "./clock";
import { mask } from "./infinity-mask";

export function useForeground() {
  const [active, set] = useState(() => !AppState.currentState || AppState.currentState === "active");
  useLayoutEffect(() => {
    const sub = AppState.addEventListener("change", state => set(state === "active"));
    set(!AppState.currentState || AppState.currentState === "active");
    return () => sub?.remove();
  }, []);
  return active;
}
export const ink = (dark: boolean) => dark ? "#be95fa" : "#532d8d";

// On Android a fractional cell height lets a bilinear sample from the next frame
// bleed through at the edge. Snap cell and sheet together, leaving a clear guard band.
const cell = Platform.OS === "web" ? 10 : PixelRatio.roundToNearestPixel(10);
const styles = StyleSheet.create({
  symbol: { width: 16, height: 16, justifyContent: "center", alignItems: "center" },
  clip: { width: 16, height: cell, overflow: "hidden" },
  sheet: { width: 16, height: cell*122, position: "absolute", top: 0, left: 0 },
  badge: { flexDirection: "row", alignSelf: "center", alignItems: "center", justifyContent: "center",
    gap: 8, paddingHorizontal: 13, minHeight: 37, borderRadius: 32, borderWidth: 1 },
  text: { fontSize: 14, lineHeight: 20, fontWeight: "500", includeFontPadding: false },
  time: { fontVariant: ["tabular-nums"] },
});

// The two-second, 22% travelling stroke is pre-rendered. Only one transform animates.
// First cell: stationary. Last cell: duplicate of the first moving cell for seamless looping.
function Moving({ color }: {color: string}) {
  const y = useRef<Animated.Value | null>(null);
  if (!y.current) y.current = new Animated.Value(-cell);
  const [reduce, setReduce] = useState(true);
  useLayoutEffect(() => {
    let alive = true;
    const onChange = (value: boolean) => { if (alive) setReduce(value); };
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", onChange);
    void AccessibilityInfo.isReduceMotionEnabled().then(onChange).catch(() => {});
    return () => { alive = false; subscription?.remove(); };
  }, []);
  useLayoutEffect(() => {
    if (reduce) return;
    const value = y.current!;
    value.setValue(-cell);
    const loop = Animated.loop(Animated.timing(value, {
      toValue: -121*cell, duration: 2000, easing: traceStep, isInteraction: false,
      useNativeDriver: Platform.OS !== "web",
    }));
    loop.start();
    return () => loop.stop();
  }, [reduce]);
  if (reduce) return <Still color={color}/>;
  return <Animated.Image testID="codex-trace" source={mask} resizeMode="stretch" fadeDuration={0}
    accessible={false} style={[styles.sheet,{tintColor:color,transform:[{translateY:y.current}]}]}/>;
}
function Still({color}: {color:string}) {
  return <Image source={mask} resizeMode="stretch" fadeDuration={0} accessible={false}
    style={[styles.sheet,{tintColor:color}]}/>;
}
export const InfinityMark = memo(function InfinityMark({ color, running = false }: {color:string; running?:boolean}) {
  return <View style={styles.symbol} pointerEvents="none" accessible={false}>
    <View style={styles.clip}>{running ? <Moving color={color}/> : <Still color={color}/>}</View>
  </View>;
});

type BadgeProps = { dark: boolean; time?: Anchor; message?: string };
export const Working = memo(function Working({ dark, time, message }: BadgeProps) {
  const [now, setNow] = useState(Date.now);
  useLayoutEffect(() => {
    if (!time || message) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const value = Date.now();
      setNow(value);
      timer = setTimeout(tick, Math.max(30, nextTick(time,value)+8));
    };
    tick();
    return () => clearTimeout(timer);
  }, [time, message]);
  const value = time && !message ? phase(time, now) : undefined;
  const label = message ?? value?.label ?? "Working";
  const muted = dark ? "#b8b5b5" : "#656263";
  const working = label === "Working";
  return <View testID="codex-activity" accessibilityRole="timer" style={[styles.badge, {
    backgroundColor:dark ? "#2e2d2d" : "#ffffff", borderColor:dark ? "#3c3b3b" : "#e6e5e5",
  }]}>
    <InfinityMark color={working ? ink(dark) : muted} running={working} />
    <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[styles.text,{color:dark ? "#ffffff" : "#1a1919"}]}>{label}</Text>
    {value && <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[styles.text,styles.time,{color:muted}]}>{displayTime(value.seconds)}</Text>}
  </View>;
});
