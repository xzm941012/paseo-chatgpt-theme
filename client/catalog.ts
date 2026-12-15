import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { DirectoryBuffer, type Directory } from "./directory";
export type { Directory } from "./directory";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { bridge, catalog, readerWatch, type Reply, type Request } from "../shared/codex";
import { sidebarAction } from "../shared/actions";
import type { z } from "zod";

type Action = z.infer<typeof sidebarAction.input>;
export type Live = (input: z.infer<typeof readerWatch.input>, receive: (value: Reply) => void,
  offline: () => void) => () => void;
export function streamFor(client: PluginClientContext): Live {
  return (input, receive, offline) => {
    let live = true;
    const failed = () => { if (live) offline(); };
    try {
      const handle = client.subscribe(readerWatch, input, e => { if (live) receive(e); }, { onClosed: failed });
      void handle.ready.catch(failed);
      return () => { live = false; void handle.release().catch(() => {}); };
    } catch { failed(); return () => {}; }
  };
}
interface Installation {
  stream: Live;
  start(): void;
  stop(): void;
  directory?: Directory;
  call(input: Request): Promise<Reply>;
  action(input: Action): Promise<z.infer<typeof sidebarAction.output>>;
}
interface Registry {
  entries: Set<Installation>;
  subscribers: Set<() => void>;
  value: Directory[];
  timer?: ReturnType<typeof setTimeout>;
  resumeAfter?: number;
}

// Paseo evaluates approved installations separately, but mounts one shared sidebar.
// Keep only installation-scoped calls in the app process. Never relay a pairing link
// or send another machine's thread IDs to the host that provided the visible sidebar.
const key = Symbol.for("chatgpt-theme.codex.approved-installations.v1");
const context = globalThis as typeof globalThis & { [key]?: Registry };
const registry = context[key] ??= { entries: new Set(), subscribers: new Set(), value: [] } as Registry;
function publish() {
  registry.value = [...registry.entries].flatMap(e => e.directory ? [e.directory] : []);
  for (const listener of registry.subscribers) listener();
}
function subscribe(fn: () => void) {
  clearTimeout(registry.timer);
  registry.subscribers.add(fn);
  if (registry.subscribers.size === 1) for (const item of registry.entries) item.start();
  return () => {
    registry.subscribers.delete(fn);
    if (!registry.subscribers.size) registry.timer = setTimeout(() => {
      if (!registry.subscribers.size) for (const item of registry.entries) item.stop();
    }, 30_000);
  };
}
const snapshot = () => registry.value;
export function useDirectories() { return useSyncExternalStore(subscribe, snapshot, snapshot); }

export function registerDirectory(client: PluginClientContext) {
  let running = false;
  let lifetime = 0;
  let subscription: ReturnType<PluginClientContext["subscribe"]> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const buffer = new DirectoryBuffer();
  let delay = 1250;
  let active = !AppState.currentState || AppState.currentState === "active";
  const pause = () => {
    ++lifetime;
    clearTimeout(retry);
    void subscription?.release().catch(() => {});
    subscription = undefined;
    buffer.discard();
  };
  const listen = () => {
    if (!active || !running) return;
    const version = ++lifetime;
    const failed = () => {
      if (!running || version !== lifetime) return;
      pause();
      retry = setTimeout(listen, delay);
      delay = Math.min(30_000, delay * 2);
    };
    try {
      const cursor = buffer.value?.revision;
      const handle = client.subscribe(catalog, cursor ? { since:cursor } : {}, e => {
        if (!running || version !== lifetime) return;
        delay = 1250;
        if (buffer.receive(e)) { item.directory = buffer.value; publish(); }
      }, { onClosed: failed });
      void handle.ready.catch(failed);
      if (version === lifetime) subscription = handle;
      else void handle.release().catch(() => {});
    } catch { failed(); }
  };
  const resume = () => {
    if (!active || !running) return;
    clearTimeout(retry);
    // A reconnect can reinstall the plugin and drop this buffer. Still give the
    // app's own message stream first priority. A fresh first launch has no delay.
    const gap = Math.min(1450,(registry.resumeAfter ?? 0)-Date.now());
    if (gap > 0) retry = setTimeout(listen,gap);
    else listen();
  };
  const item: Installation = {
    start() { if (!running) { running = true; resume(); } },
    stop() { running = false; pause(); },
    stream: streamFor(client),
    call: input => client.rpc(bridge, input),
    action: input => client.rpc(sidebarAction, input),
  };
  const listener = AppState.addEventListener("change", state => {
    const foreground = state === "active";
    if (foreground === active) return;
    active = foreground;
    if (active) registry.resumeAfter = Date.now()+1450;
    if (active && running && registry.subscribers.size) resume();
    else if (!active) pause();
    if (!registry.subscribers.size && running) item.stop();
  });
  registry.entries.add(item);
  if (registry.subscribers.size) item.start();
  return () => {
    if (item.directory) registry.resumeAfter = Date.now()+1450;
    listener?.remove(); item.stop(); registry.entries.delete(item); publish();
  };
}

function endpoint(hostId: string) {
  return [...registry.entries].reverse().find(item => item.directory?.hostId === hostId);
}
export const stream: Live = (input, receive, offline) => {
  const host = endpoint(input.hostId);
  if (host) return host.stream(input, receive, offline);
  offline();
  return () => {};
};
export async function session(input: Request): Promise<Reply> {
  const host = endpoint(input.hostId);
  if (!host) return { kind: "error", notice: "会话所属主机未连接，请稍后重试。" };
  try { return await host.call(input); }
  catch { return { kind: "error", notice: "连接暂时中断，请重新检查会话状态。" }; }
}
export function actionFor(input: Action, fallback: Installation["action"]) {
  const host = endpoint(input.hostId);
  return host ? host.action(input) : fallback(input);
}
