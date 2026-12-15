import { useLayoutEffect, useState, type ComponentType } from "react";
import { View, useWindowDimensions } from "react-native";
import { useAgent, useHosts, type PluginClientContext, type PluginHostProps } from "@getpaseo/plugin/client";
import { useVisibleStream } from "./visible";
import { anchor, ClockMemory, isDark, type Anchor } from "./clock";
import { useForeground, Working } from "./infinity";

// The official app can remount an installation on transport recovery.
// Keep numbers only, never the installation, agent object, text or a network handle.
const key = Symbol.for("chatgpt-theme.clock.v1");
const scope = globalThis as typeof globalThis & { [key]?: ClockMemory };
const clocks = scope[key] ??= new ClockMemory();
type Props = PluginHostProps & { agentId:string };
type Run = { client:PluginClientContext; hostId:string; agent:string; dark:boolean; compact:boolean };

function Track({ client, hostId, agent, dark, compact }: Run) {
  const { width } = useWindowDimensions();
  const active = useForeground();
  const online = useHosts().some(v => v.serverId === hostId && v.status === "online");
  // The key on Track changes for every host/agent switch. Keep this sample across visibility changes.
  const [time,setTime] = useState<Anchor|null|undefined>(() => clocks.get(hostId,agent));
  const [expired,setExpired] = useState(false);
  useVisibleStream(client,hostId,agent,active && online,clocks,(sample) => {
    const value = sample ? anchor(sample,Date.now()) : null;
    if (value) clocks.put(hostId,agent,value);
    else clocks.clear(hostId,agent);
    setTime(value);
  });
  useLayoutEffect(() => {
    setExpired(false);
    if (!active || online) return;
    // Short transport rebuilds shouldn't flash an offline label. A real outage should be visible.
    const timer = setTimeout(() => setExpired(true),6000);
    return () => clearTimeout(timer);
  },[active,online]);
  if (!active || time === null) return null;
  return <View pointerEvents="none" style={compact && width < 600 ? {width:Math.max(0,width-32)} : undefined}>
    <Working dark={dark} time={time} message={expired && !online ? "等待重连" : undefined}/>
  </View>;
}

function Pill({ host, agentId, theme, layout, client }: Props & { client:PluginClientContext }) {
  const state = useAgent(agentId, v => {
    if (v.hostId !== host.id || v.background || v.provider !== "codex") return "other";
    if (v.status === "initializing") return "pending";
    if (v.status !== "running" || v.thinkingOptionId !== "persistent" || v.model !== "gpt-6.3-astra") return "inactive";
    return v.attentionReason === "permission" ? "waiting" : "active";
  });
  useLayoutEffect(() => {
    if (state === "inactive") clocks.clear(host.id,agentId);
  },[host.id,agentId,state]);
  if (state !== "active") return null;
  return <Track key={host.id + "/" + agentId} client={client} hostId={host.id} agent={agentId}
    dark={isDark(theme.colors.surface0)} compact={layout.compact}/>;
}

// Mode choice belongs entirely to Paseo. Never request the model list or change a draft.
export function registerPersistent(client: PluginClientContext) {
  const app = client as PluginClientContext & {
    addComposerPillItem?(input:{ id:string; title:string; Component:ComponentType<Props> }): () => void;
  };
  return app.addComposerPillItem?.({ id:"codex-persistent", title:"持续模式",
    Component: props => <Pill {...props} client={client}/> }) ?? (() => {});
}
