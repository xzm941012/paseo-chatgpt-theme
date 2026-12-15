import { useRef, useState } from "react";
import { ActivityIndicator, Keyboard, StyleSheet, Text, View } from "react-native";
import {
  useAgent, useHosts, usePaseo, useRpc, useWorkspace,
  type AgentRef, type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { actionFor } from "./catalog";
import { sidebarAction } from "../shared/actions";
import { Button } from "./button";
import { aliasKey, chatTitle, pinPatch } from "./model";

type Sidebar = PluginSidebarViewProps;
type Colors = Sidebar["theme"]["colors"];
const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  title: { fontSize: 16, lineHeight: 23, fontWeight: "600" },
  caption: { fontSize: 13, lineHeight: 19 },
  body: { fontSize: 15, lineHeight: 22 },
  intro: { paddingHorizontal: 12, paddingVertical: 6, gap: 3 },
  action: { minHeight: 48, flexDirection: "row", gap: 14, alignItems: "center", paddingHorizontal: 12,
    borderRadius: 12, borderWidth: 2 },
  input: { fontSize: 16, minHeight: 48, borderWidth: 1, padding: 12, borderRadius: 12, marginVertical: 8 },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 12, marginVertical: 5 },
  error: { paddingHorizontal: 12, paddingVertical: 4, lineHeight: 20 },
});

function Action({ c, name, icon, run, disabled, danger, detail }: {
  c: Colors; name: string; icon: string; run(): void; disabled?: boolean; danger?: boolean; detail?: string;
}) {
  const color = danger ? c.statusDanger : c.foreground;
  return <Button label={name} colors={c} style={styles.action} disabled={disabled} onPress={run}>
    <Icon name={icon} color={color} size={19} />
    <View style={{flex: 1, minWidth: 0}}>
      <Text style={[styles.body, { color }]}>{name}</Text>
      {!!detail && <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.caption, {color:c.foregroundMuted}]}>{detail}</Text>}
    </View>
  </Button>;
}

type Page = "chat" | "rename" | "workspace" | "renameWorkspace" | "labels";
const pageTitle = {
  chat: "会话操作", rename: "重命名会话", workspace: "工作区操作",
  renameWorkspace: "重命名工作区", labels: "工作区标签",
};
export function ChatActions({ reference, sidebar, close, pinned, onPin, select, archive, codex, desktopTitle, desktopPin }: {
  reference: AgentRef; sidebar: Sidebar; close(): void; pinned: boolean;
  desktopTitle?: string; desktopPin?: boolean;
  codex?(mode: "read" | "release"): void;
  onPin(): void; select(): void; archive(): void;
}) {
  const c = sidebar.theme.colors;
  const agent = useAgent(reference);
  const workspace = useWorkspace(agent?.workspace ?? "__chatgpt-theme-missing__");
  const host = useHosts().find(h => h.serverId === reference.hostId);
  const paseo = usePaseo();
  const fallback = useRpc(sidebarAction);
  const rpc = (input: Parameters<typeof fallback>[0]) => actionFor(input, fallback);
  const toast = useToast();
  const [page, setPage] = useState<Page>("chat");
  const [value, setValue] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const go = (next: Page, initial = "") => {
    Keyboard.dismiss();
    setValue(initial);
    setPage(next);
    setError("");
  };
  const perform = async (fn: () => Promise<unknown>, success?: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      await fn();
      if (success) { close(); toast.show(success); }
    } catch {
      setError("操作未完成，请确认会话仍在当前主机上，然后重试。");
    } finally { lock.current = false; setBusy(false); }
  };
  const action = (name: string, icon: string, run: () => void, detail?: string, disabled = false) =>
    <Action c={c} name={name} icon={icon} run={run} detail={detail} disabled={busy || disabled} />;
  const divider = <View style={[styles.divider, {backgroundColor:c.border}]} />;
  const title = agent ? chatTitle(agent, workspace, desktopTitle) : "";
  const hostId = reference.hostId;
  const wsTitle = workspace?.title || workspace?.name || workspace?.directory || "";
  const editingWorkspace = page === "renameWorkspace";
  const back = () => go(editingWorkspace || page === "labels" ? "workspace" : "chat");
  const rename = () => {
    const name = value.trim();
    if (!name || !agent || !workspace) return;
    void perform(() => editingWorkspace
      ? paseo.workspaces.ref(workspace.ref).setTitle(name)
      : rpc({action:"rename", hostId, agentId:agent.id, name}).then(async () => {
          if (codex) await paseo.agents.ref(reference).setMetadata({ [aliasKey]: true });
        }), "已重命名");
  };
  const updateLabel = (name: string, assigned: boolean) => {
    if (!workspace || !name.trim()) return;
    void perform(async () => {
      await paseo.workspaces.ref(workspace.ref).setLabel(name.trim(), { assigned });
      setValue("");
      setLabels(prev => [...new Set([...prev, name.trim()])]);
    });
  };
  const field = (label: string, submit: () => void, maxLength: number) =>
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={c.foregroundMuted}
      value={value} onChangeText={setValue} editable={!busy} selectTextOnFocus autoFocus={page !== "labels"}
      maxLength={maxLength} returnKeyType="done" onSubmitEditing={submit}
      style={[styles.input, {backgroundColor:c.surface1, borderColor:c.border, color:c.foreground}]} />;
  const read = workspace?.indicator === "attention" || workspace?.indicator === "failed";
  const canMark = read || workspace?.indicator === "done";
  const missing = !workspace || !agent || workspace.archivingAt || host?.status !== "online";
  return <Modal open title={pageTitle[page]} onOpenChange={(open) => { if (!open && !lock.current) close(); }}>
    <Modal.Content contentContainerStyle={styles.content}>
      {missing ? <Text style={[styles.body, {color:c.foregroundMuted}]}>会话已移除或主机未连接。</Text> : <>
        <View style={styles.intro}>
          <Text numberOfLines={2} style={[styles.title,{color:c.foreground}]}>{page === "chat" || page === "rename" ? title : wsTitle}</Text>
          <Text style={[styles.caption,{color:c.foregroundMuted}]} numberOfLines={1}>{[workspace.projectDisplayName, host.label].filter(Boolean).join(" · ")}</Text>
        </View>
        {page === "chat" && <>
          {action(pinned ? "取消置顶" : "置顶", pinned ? "PinOff" : "Pin", () => void perform(async () => {
            await paseo.agents.ref(reference).setMetadata(pinPatch(!pinned, !!workspace.pinnedAt || !!desktopPin));
            if (!pinned) onPin();
          }, pinned ? "已取消置顶" : "已置顶会话"))}
          {action("重命名", "Pencil", () => go("rename", title))}
          {action("新建工作区", "FolderPlus", () => { close(); sidebar.navigation.openProject(workspace.project); }, workspace.projectDisplayName)}
          {action("工作区操作", "Layers", () => go("workspace"), "复制路径、标签、重命名等")}
          {codex && action("只读查看", "Eye", () => codex("read"), "查看 Codex 最新消息")}
          {codex && action("交回 Codex", "Laptop", () => codex("release"), "仅释放这条空闲会话", agent.status === "running" || agent.status === "initializing" || agent.attentionReason === "permission" || !!agent.backgroundWork?.count)}
          {action("选择", "ListChecks", () => { close(); select(); })}
          {divider}
          <Action c={c} name="归档" icon="Archive" run={() => { close(); archive(); }} disabled={busy} />
        </>}
        {page === "workspace" && <>
          {action("重命名工作区", "Pencil", () => go("renameWorkspace", wsTitle))}
          {action(workspace.pinnedAt ? "取消置顶工作区" : "置顶工作区", workspace.pinnedAt ? "PinOff" : "Pin",
            () => void perform(() => paseo.workspaces.ref(workspace.ref).setPinned(!workspace.pinnedAt), "已更新工作区置顶"), "同时调整未单独置顶的会话")}
          {canMark && action(read ? "标记为已读" : "标记为未读", read ? "MailOpen" : "Mail",
            () => void perform(() => rpc({action:"read", hostId, workspaceId:workspace.id, read}), read ? "工作区已标为已读" : "工作区已标为未读"))}
          {action("标签", "Tag", () => {
            go("labels");
            void perform(async () => { setLabels((await rpc({action:"labels", hostId})).labels ?? []); });
          }, workspace.labels?.join("、"))}
          {divider}
          {!!workspace.directory && action("复制路径", "Copy", () => void perform(() => copyText(workspace.directory), "路径已复制"), workspace.directory)}
          {!!workspace.branch && action("复制分支名称", "GitBranch", () => void perform(() => copyText(workspace.branch!), "分支名称已复制"), workspace.branch)}
        </>}
        {(editingWorkspace || page === "rename") && <>
          {field("新名称", rename, 200)}
          {action("保存", "Check", rename, undefined, !value.trim())}
        </>}
        {page === "labels" && <>
          {field("标签名称", () => updateLabel(value, true), 48)}
          {action("添加标签", "Plus", () => updateLabel(value, true), undefined, !value.trim())}
          {[...new Set([...(workspace.labels ?? []), ...labels])].map(name => {
            const assigned = workspace.labels?.includes(name) ?? false;
            return <Action key={name} c={c} name={name} icon={assigned ? "Check" : "Tag"} disabled={busy}
              run={() => updateLabel(name, !assigned)} />;
          })}
        </>}
      </>}
      {busy && <ActivityIndicator size="small" color={c.foregroundMuted} />}
      {!!error && <Text accessibilityRole="alert" style={[styles.error, {color:c.statusDanger}]}>{error}</Text>}
      {(missing || page === "chat") ? action("取消", "X", close) : action("返回", "ArrowLeft", back)}
    </Modal.Content>
  </Modal>;
}

function ArchiveTitle({ reference, c }: { reference: AgentRef; c: Colors }) {
  const a = useAgent(reference);
  const w = useWorkspace(a?.workspace ?? "__chatgpt-theme-missing__");
  const host = useHosts().find(h => h.serverId === reference.hostId);
  return <View style={styles.intro}>
    <Text style={[styles.title, {color:c.foreground}]} numberOfLines={2}>{a ? chatTitle(a,w) : "会话已不可用"}</Text>
    <Text style={[styles.caption, {color:c.foregroundMuted}]}>{[w?.projectDisplayName, host?.label].filter(Boolean).join(" · ")}</Text>
  </View>;
}

export function ArchiveConfirmation({references, sidebar, close, complete}: {
  references: readonly AgentRef[]; sidebar: Sidebar; close(): void; complete(failed: AgentRef[]): void;
}) {
  const c = sidebar.theme.colors;
  const paseo = usePaseo();
  const toast = useToast();
  const hosts = useHosts();
  const lock = useRef(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const archive = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(false);
    const failed: AgentRef[] = [];
    for (const ref of references) {
      try {
        if (!hosts.some(h => h.serverId === ref.hostId && h.status === "online")) { failed.push(ref); continue; }
        await paseo.agents.ref(ref).archive();
      } catch { failed.push(ref); }
    }
    lock.current = false; setBusy(false);
    if (failed.length === references.length) { setError(true); return; }
    complete(failed);
    if (failed.length) toast.error(`有 ${failed.length} 条归档失败，已保留选择。`);
    else toast.show("已归档");
  };
  return <Modal open title={references.length > 1 ? `归档 ${references.length} 条会话？` : "归档这条会话？"}
    onOpenChange={open => { if (!open && !lock.current) close(); }}>
    <Modal.Content contentContainerStyle={styles.content}>
      {references.map(ref => <ArchiveTitle key={ref.key} reference={ref} c={c} />)}
      <Text style={[styles.body, styles.intro, {color:c.foregroundMuted}]}>归档会停止所选会话的任务，关联的子会话也可能一起归档。Paseo 会尝试同步归档 Codex 原会话。工作区会保留。</Text>
      {error && <Text accessibilityRole="alert" style={[styles.error, {color:c.statusDanger}]}>归档未完成，请检查连接后重试。</Text>}
      <Action c={c} name={busy ? "正在归档…" : "确认归档"} icon="Archive" danger disabled={busy} run={() => void archive()} />
      <Action c={c} name="取消" icon="X" disabled={busy} run={close} />
    </Modal.Content>
  </Modal>;
}
