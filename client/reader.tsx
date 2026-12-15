import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import type { Chat, Reply, Request } from "../shared/codex";
import { stream, type Live } from "./catalog";
import { Button } from "./button";
import { useHosts } from "@getpaseo/plugin/client";
import { useForeground, Working } from "./infinity";
import { anchor, isDark } from "./clock";

type Colors = PluginSidebarViewProps["theme"]["colors"];
export type ReaderState = { hostId: string; thread: string; result: Reply };
type Props = {
  initial: ReaderState; colors: Colors; live?: Live;
  request(args: Request): Promise<Reply>; close(): void; open(response: Reply): void;
};
const s = StyleSheet.create({
  body: { gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  top: { flexDirection: "row", alignItems: "center", gap: 10 },
  title: { flex: 1, fontSize: 16, lineHeight: 22, fontWeight: "600" },
  info: { fontSize: 13, lineHeight: 19 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 8 },
  buttons: { flexDirection: "row", alignItems: "center", gap: 8 },
  button: { minHeight: 44, flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 14,
    paddingHorizontal: 12, flexDirection: "row", gap: 8 },
  label: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  bubble: { alignSelf: "flex-end", maxWidth: "91%", paddingVertical: 10, paddingHorizontal: 14, borderRadius: 17 },
  message: { fontSize: 15, lineHeight: 23 },
  entry: { marginVertical: 9, gap: 4 },
  earlier: { minHeight: 44, justifyContent: "center", alignItems: "center" },
});

function combine(older: Chat[], newer: Chat[]) {
  const seen = new Set(newer.map(m => m.key));
  return [...older.filter(m => !seen.has(m.key)), ...newer];
}
export function Reader({ initial, colors: c, request, close, open, live = stream }: Props) {
  const { hostId, thread } = initial;
  const [snapshot, setSnapshot] = useState(initial.result);
  const foreground = useForeground();
  const connected = useHosts().some(h => h.serverId === hostId && h.status === "online");
  const timing = useMemo(() => snapshot.activity ? anchor(snapshot.activity,Date.now()) : undefined, [snapshot.activity]);
  const [confirm, setConfirm] = useState<Reply | null>(null);
  const [notice, setNotice] = useState(initial.result.notice);
  const [loading, setLoading] = useState("");
  const data = useMemo(() => [...snapshot.messages ?? []].reverse(), [snapshot.messages]);
  const toast = useToast();
  const inFlight = useRef(false);
  const generation = useRef(0);
  const active = useRef(true);
  const visibility = useRef(0);
  const dimensions = useWindowDimensions();
  useEffect(() => { active.current = true; return () => { active.current = false; ++generation.current; }; }, []);
  useLayoutEffect(() => {
    if (!foreground || !connected) { ++visibility.current; setConfirm(null); }
  }, [foreground, connected]);
  const action = async (input: Request, automatic = false, pushed?: Reply) => {
    if (inFlight.current) return;
    const version = ++generation.current;
    const epoch = visibility.current;
    if (!automatic) {
      inFlight.current = true; setLoading(input.op); setNotice(undefined);
    }
    try {
      const result = pushed ?? await request(input);
      if (generation.current !== version || !active.current) return;
      if (!automatic) setConfirm(null);
      if (result.kind === "unchanged") {
        if (result.version) setSnapshot(prev => ({ ...prev, version:result.version, activity:result.activity }));
        return;
      }
      if (result.kind === "open") { open(result); return; }
      if (result.kind === "released") { toast.show(result.notice || "已交回 Codex"); close(); return; }
      if (result.kind === "confirm") { if (visibility.current === epoch) setConfirm(result); return; }
      if (result.kind !== "reader") {
        if (!automatic) setNotice(result.notice || "暂时无法切换，请重试。");
        return;
      }
      const older = input.op === "read" && input.before !== undefined;
      setSnapshot(prev => {
        if (older) return { ...prev, before: result.before, messages: combine(result.messages ?? [], prev.messages ?? []) };
        const past = prev.messages ?? [], latest = result.messages ?? [];
        // Retain paged history only while the two windows still overlap.
        if (latest.length && past.some(m => m.key === latest[0].key)) {
          return { ...result, before: prev.before, messages: combine(past.filter(m => m.key < latest[0].key), latest) };
        }
        return result;
      });
      if (!automatic || result.notice) setNotice(result.notice);
    } catch { if (!automatic && active.current) setNotice("连接暂时中断，请重试。"); }
    finally {
      if (!automatic) { inFlight.current = false; if (active.current) setLoading(""); }
    }
  };
  const latest = useRef({ action, known: snapshot.version });
  latest.current = { action, known: snapshot.version };
  useLayoutEffect(() => {
    if (confirm || loading || !foreground || !connected) return;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const input = { op: "read" as const, hostId, thread };
    const run = async () => {
      if (done) return;
      const { action, known } = latest.current;
      await action({ ...input, ...(known ? { known } : {}) }, true);
      if (!done) timer = setTimeout(run, 4500);
    };
    const known = latest.current.known;
    const dispose = live({ hostId, thread, ...(known ? { known } : {}) }, result => {
      if (!done) void latest.current.action(input, true, result);
    }, () => { if (!timer && !done) timer = setTimeout(run, 3000); });
    return () => { done = true; clearTimeout(timer); dispose(); };
  }, [thread, hostId, confirm, loading, live, foreground, connected]);
  const external = snapshot.owner === "external";
  const owned = snapshot.owner === "paseo";
  const unknown = snapshot.owner === "unknown";
  const busy = !!loading;
  const canClose = loading !== "take" && loading !== "release";
  const status = !connected ? "主机未连接 · 上次同步的消息" : external ? (snapshot.busy ? "Codex 正在回复 · 只读" : "Codex 正在使用 · 只读") :
    owned ? "Paseo 正在使用 · 只读预览" : unknown ? "尚未确认占用状态 · 只读" : "会话空闲 · 只读预览";
  function command(title: string, press: () => void, danger = false, secondary = false) {
    const progress = loading === "take" ? "正在接管并加载会话…" : loading === "prepare" ? "检查影响范围…" :
      loading === "open" ? "正在打开会话…" : loading === "release" ? "正在交回…" : "";
    const color = secondary ? c.foreground : c.surface0;
    const disabled = busy || (!connected && title !== "取消");
    return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled}
      onPress={press} style={({ pressed }) => [s.button, {
        backgroundColor: secondary ? c.surface2 : danger ? c.statusDanger : c.foreground,
        opacity: pressed || disabled ? 0.65 : 1,
      }]}>
      {busy && !secondary && <ActivityIndicator size="small" color={color} />}
      <Text style={[s.label, { color }]}>{!secondary && progress || title}</Text>
    </Pressable>;
  }
  const base = { hostId, thread };
  return <Modal title="Codex 会话" open onOpenChange={v => { if (!v && canClose) close(); }}>
    <Modal.Content scrollable={false} contentContainerStyle={s.body}>
      <View style={s.top}>
        <Text style={[s.title, { color: c.foreground }]} numberOfLines={2}>{snapshot.title || "会话"}</Text>
        <Button disabled={busy || !connected || !!confirm} colors={c} style={{ width: 42, height: 42, alignItems: "center", justifyContent: "center", borderRadius: 18 }}
          label="刷新只读消息" onPress={() => void action({ ...base, op: "read" })}>
          {loading === "read" ? <ActivityIndicator size="small" color={c.foreground} /> : <Icon name="RefreshCw" size={17} color={c.foregroundMuted} />}
        </Button>
      </View>
      <View style={{ height: Math.max(100, Math.min(490, dimensions.height - (confirm ? 402 : timing ? 375 : 328))), minHeight: 0, flexShrink: 1 }}>
        {!!data.length && <FlatList data={data} inverted keyExtractor={m => String(m.key)} style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled" initialNumToRender={7} maxToRenderPerBatch={6} windowSize={5}
          renderItem={({ item }) => <View style={[s.entry, item.role === "user" && [s.bubble, { backgroundColor: c.surface2 }]]}>
            <Text selectable style={[s.message, { color: c.foreground }]}>{item.text}</Text>
          </View>}
          ListFooterComponent={snapshot.before !== undefined ? <Button colors={c} label="加载更早消息" style={s.earlier} disabled={busy || !connected}
            onPress={() => void action({ ...base, op: "read", before: snapshot.before })}>
            <Text style={[s.info, { color: c.foregroundMuted }]}>加载更早消息</Text>
          </Button> : null} />}
        {!data.length && <Text style={[s.info, { color: c.foregroundMuted }]}>暂时没有可显示的消息。</Text>}
      </View>
      {timing && foreground && !confirm &&
        <Working dark={isDark(c.surface0)} time={timing} message={!connected ? "等待重连" : undefined}/>}
      <View style={[s.divider, { borderColor: c.border }]}>
        {!!notice && <Text accessibilityRole="alert" style={[s.info, { color: c.statusWarning }]}>{notice}</Text>}
        {loading === "take" ? <View style={s.buttons}>
          {command("接管中", () => {})}
        </View> : confirm ? <>
          <Text accessibilityRole="alert" style={[s.label, { color: c.statusDanger }]}>
            {(confirm.count ?? 0) > 1 ? "同一进程持有 " + confirm.count + " 条会话" : "将结束占用这条会话的 Codex 进程"}
          </Text>
          <Text style={[s.info, { color: c.foreground }]}>
            {!!confirm.active && "其中 " + confirm.active + " 条可能仍在运行。"}
            {(confirm.count ?? 0) > 1 ? "强制接管会同时断开这些会话，" : "接管会中断当前任务，"}未保存的内容可能丢失。仅接续当前会话。
          </Text>
          <View style={s.buttons}>
            {command("取消", () => setConfirm(null), false, true)}
            {command("强制接管", () => void action({ ...base, op: "take", token: confirm.token! }), true)}
          </View>
        </> : <>
          <Text style={[s.info, { color: c.foregroundMuted }]}>{status}</Text>
          <View style={s.buttons}>
            {owned && snapshot.agent && command("交回 Codex", () => void action({ ...base, op: "release", agent: snapshot.agent! }), false, true)}
            {external ? command("接管会话", () => void action({ ...base, op: "prepare" })) :
              command(unknown ? "重新检查" : owned ? "返回会话" : "在 Paseo 继续", () => void action({ ...base, op: "open" }))}
          </View>
        </>}
      </View>
    </Modal.Content>
  </Modal>;
}
