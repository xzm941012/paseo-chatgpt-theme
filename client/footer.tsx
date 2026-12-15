import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useAgent, useRpc, useHosts, type PluginClientContext, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { bridge, type Reply } from "../shared/codex";
import { Reader, type ReaderState } from "./reader";
import { Button } from "./button";
import { streamFor, type Live } from "./catalog";
import { useForeground } from "./infinity";
import { styles } from "./styles";

type FooterProps = PluginHostProps & { agentId: string };
type Props = FooterProps & { live: Live; client: PluginClientContext };
function Watcher({ agentId, host, theme, live, client, error }: Props & {error:boolean}) {
  const hostId = host.id;
  const c = theme.colors;
  const rpc = useRpc(bridge);
  const toast = useToast();
  const foreground = useForeground();
  const online = useHosts().some(h => h.serverId === hostId && h.status === "online");
  const [reader, setReader] = useState<ReaderState | null>(null);
  const [loading, setLoading] = useState(false);
  const [status,setStatus] = useState<Reply>();
  const checked = useRef(false);
  // One quiet check per mounted idle tab. On an error, check again for an external writer.
  // No always-on occupancy stream, no automatic reload on AppState changes.
  useLayoutEffect(() => {
    if (!foreground || !online || reader || loading || (checked.current && !error && !status?.thread)) return;
    let alive = true;
    const timer = setTimeout(() => {
      void client.rpc(bridge,{op:"status",hostId,agent:agentId}).then(r=>{
        if (alive) { checked.current=true; setStatus(r); }
      }).catch(()=>{});
    }, error ? 100 : 2400);
    return () => { alive = false; clearTimeout(timer); };
  },[client,hostId,agentId,foreground,online,reader,loading,error]);
  const thread = status?.thread;
  const available = status?.owner === "free";
  const done = () => {
    setReader(null); setStatus(undefined); checked.current=true;
    toast.show(available ? "已同步 Codex 消息" : "会话已接管");
  };
  const visit = async () => {
    if (!thread || loading) return;
    setLoading(true);
    try {
      const result = await rpc({ op: "open", thread, hostId });
      if (result.kind === "open") done();
      else if (result.kind === "reader") setReader({ result, hostId, thread });
      else toast.error(result.notice ?? "暂时无法打开会话。");
    } catch { toast.error("连接中断，请稍后重试。"); }
    finally { setLoading(false); }
  };
  if (!thread && !reader) return null;
  const label = available ? "同步新消息" : "查看并接管";
  return <View style={{ paddingHorizontal: 10, marginVertical: 6 }}>
    {!!thread && <View style={[styles.row, { backgroundColor: c.surface1, paddingLeft: 12, gap: 9 }]}>
      <Icon name={available ? "RefreshCw" : "Lock"} size={15} color={c.foregroundMuted} />
      <Text style={[styles.body, { flex: 1, color: c.foreground }]}>{available ? "Codex 有新消息" :
        status?.owner === "unknown" ? "占用状态待确认" : "Codex 正在使用"}</Text>
      <Button colors={c} label={label} style={styles.sectionButton} disabled={loading || !online} onPress={() => void visit()}>
        {loading ? <ActivityIndicator size="small" color={c.foreground}/> :
          <Text style={[styles.sectionText, {color:c.foreground}]}>{label}</Text>}
      </Button>
    </View>}
    {reader && <Reader initial={reader} colors={c} request={rpc} live={live} close={() => setReader(null)} open={done} />}
  </View>;
}
function Footer(props: Props) {
  const available = useAgent(props.agentId, agent => agent.hostId === props.host.id && agent.provider === "codex" &&
    !agent.background && agent.status !== "running" && agent.status !== "initializing" && agent.status !== "closed" ? agent.status : null);
  if (!available) return null;
  return <Watcher {...props} error={available==="error"} key={props.host.id + "/" + props.agentId} />;
}

// The mobile 0.21 client has a chat footer slot. Older clients still have the sidebar reader.
export function registerFooter(client: PluginClientContext) {
  const app = client as PluginClientContext & {
    addChatFooterItem?(input: { id: string; Component: ComponentType<FooterProps> }): () => void;
  };
  const live = streamFor(client);
  return app.addChatFooterItem?.({ id: "codex-handoff", Component: props => <Footer {...props} client={client} live={live} /> }) ?? (() => {});
}
