import { useLibrary } from "./use-library";
import { useOpen } from "./use-open";
import { session } from "./catalog";
import { Reader } from "./reader";
import type { Conversation, Project } from "./library";
import { useContext, createContext, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Keyboard, Pressable, Text, View, type FlatList as NativeList } from "react-native";
import {
  defineTranslations, useTranslation, useAgent, useHosts, useSettings, useWorkspace,
  type AgentRef, type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { FlatList, Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/preferences";
import { themes } from "../shared/themes";
import { agentStatus, chatTitle, statusLabels, type Status } from "./model";
import { styles } from "./styles";
import { Button } from "./button";
import { ChatActions, ArchiveConfirmation } from "./actions";

type Props = PluginSidebarViewProps;
type Colors = Props["theme"]["colors"];

// 1×256 RGBA strips, constant RGB and alpha 0..255. Precolor our two surfaces
// because React Native Web's tint filter introduces visible bands on dark gray.
const fadeRamps: Record<string, { uri: string }> = {
  "#f9f9f9": { uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAEACAYAAAByPhyYAAAAG0lEQVR42mP4+fMnAxMDAwPjKDFKjBKjxMgiAAv4BenyU9UXAAAAAElFTkSuQmCC" },
  "#1a1d1e": { uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAEACAYAAAByPhyYAAAAG0lEQVR42mOQkpVjYGJgYGAcJUaJUWKUGFkEACJdA1PIfIJmAAAAAElFTkSuQmCC" },
};

function FooterFade({ colors }: { colors: Colors }) {
  // Paseo reserves the controls and safe area, but omits the 48pt overhang for plugin lists.
  // The SDK omits surfaceSidebar. Match our own palettes and use the canvas for other themes.
  const theme = themes.find(({ colors: c }) => c.background === colors.surface0 && c.foreground === colors.foreground);
  const color = theme?.colors.sidebar ?? colors.surface0;
  const ramp = fadeRamps[color];
  return <View testID="chatgpt-footer-fade" pointerEvents="none" style={styles.footerFade}>
    <Image accessible={false} source={ramp ?? fadeRamps["#f9f9f9"]} resizeMode="stretch" fadeDuration={0}
      tintColor={ramp ? undefined : color} style={styles.fadeImage} />
  </View>;
}

interface RowActions {
  open(ref: AgentRef): void;
  visit(row: Conversation, mode?: "open" | "read" | "release"): void;
  create(project: Project): void;
  loading: string;
  toggle(ref: AgentRef): void;
  selection: readonly AgentRef[] | null;
}
const Rows = createContext<RowActions | null>(null);

function ConversationRow({ row, props, showStatus, inset = false }: {
  row: Conversation; props: Props; showStatus: boolean; inset?: boolean;
}) {
  const agent = useAgent(row.agent ?? "__chatgpt-theme-missing__");
  const workspace = useWorkspace(agent?.workspace ?? "__chatgpt-theme-missing__");
  const hosts = useHosts();
  const actions = useContext(Rows)!;
  if (!agent && !row.thread) return null;
  const c = props.theme.colors;
  const title = agent ? chatTitle(agent, workspace, row.thread?.named ? row.thread.title : undefined) : row.thread!.title;
  const choosing = actions.selection !== null;
  const selected = !!row.agent && (actions.selection?.some(r => r.key === row.agent!.key) ?? (props.active.agent?.key === row.agent.key));
  const online = hosts.find(host => host.serverId === row.hostId)?.status === "online";
  const loading = actions.loading === row.key;
  const status = agent ? agentStatus(agent) : "closed";
  const dotColors: Record<Exclude<Status, "running">, string> = {
    needs_input: c.statusWarning, failed: c.statusDanger, finished: c.statusSuccess,
    idle: c.foregroundMuted, closed: c.foregroundMuted,
  };
  const options = () => row.agent ? actions.open(row.agent) : actions.visit(row, "read");
  return <View style={inset && styles.nested}>
    <View style={[styles.row, { backgroundColor: selected ? c.surface2 : "transparent" }]}>
      <Button colors={c} label={[title, loading ? "正在打开" : showStatus ? (agent ? statusLabels[status] : "Codex 会话") : null, online ? null : "主机未连接"].filter(Boolean).join("，")}
        disabled={!online || loading || (choosing && !row.agent)} selected={selected} style={[styles.main, { minHeight: props.layout.compact ? 44 : 36 }]}
        onLongPress={choosing ? undefined : options}
        onPress={() => { Keyboard.dismiss(); if (choosing && row.agent) actions.toggle(row.agent); else actions.visit(row); }}>
        {choosing && <Icon name={selected ? "CircleCheck" : "Circle"} size={18} color={c.foreground} />}
        {(showStatus || loading) && <View style={styles.leading}>
          {loading || status === "running"
            ? <ActivityIndicator size="small" color={c.foreground} style={styles.spinner} />
            : <View style={[styles.dot, { backgroundColor: dotColors[status],
                opacity: status === "idle" || status === "closed" ? 0.42 : 1 }]} />}
        </View>}
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.label, { color: c.foreground }]}>{title}</Text>
      </Button>
      {!choosing && (selected || !!row.pin || !props.layout.compact) && <Button colors={c} style={styles.iconButton}
        label={(row.agent ? "会话操作：" : "只读查看：") + title} disabled={!online || loading} onPress={options}>
        <Icon name={row.agent ? "Ellipsis" : "Eye"} size={18} color={c.foregroundMuted} />
      </Button>}
    </View>
  </View>;
}

function ProjectRow({ project, props, expanded, toggle, showStatus, disabled }: {
  project: Project; props: Props; expanded: boolean; toggle(): void; showStatus: boolean; disabled: boolean;
}) {
  const actions = useContext(Rows)!;
  const [limit, setLimit] = useState(20);
  const hosts = useHosts();
  const c = props.theme.colors;
  const online = hosts.find(h => h.serverId === project.hostId)?.status === "online";
  return <View>
    <View style={styles.row}>
      <Button colors={c} label={project.name + "，" + project.rows.length + " 个会话，" + (expanded ? "收起" : "展开")}
        disabled={disabled} expanded={expanded} style={[styles.main, { minHeight: props.layout.compact ? 44 : 36 }]} onPress={toggle}>
        <View style={styles.leading}>
          <Icon name={expanded ? "FolderOpen" : "Folder"} size={17} color={c.foregroundMuted} />
        </View>
        <Text numberOfLines={1} style={[styles.label, styles.projectLabel, { color: c.foreground }]}>{project.name}</Text>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      </Button>
      {expanded && !actions.selection && <Button colors={c} label={"在 " + project.name + " 新建会话"} disabled={!online || actions.loading === project.key} style={styles.iconButton}
        onPress={() => actions.create(project)}>
        {actions.loading === project.key ? <ActivityIndicator size="small" color={c.foregroundMuted} /> : <Icon name="SquarePen" size={17} color={c.foregroundMuted} />}
      </Button>}
    </View>
    {expanded && <View>
      {project.rows.length === 0 && <Text style={[styles.body, { color: c.foregroundMuted, paddingHorizontal: 24, paddingVertical: 8 }]}>还没有未置顶的会话。</Text>}
      {project.rows.slice(0, limit).map(row => <ConversationRow key={row.key} row={row} props={props} showStatus={showStatus} inset />)}
      {project.rows.length > limit && <Button colors={c} style={styles.sectionButton} label="显示更多项目会话" onPress={() => setLimit(n => n + 20)}><Text style={[styles.sectionText, { color: c.foregroundMuted }]}>显示更多</Text></Button>}
    </View>}
  </View>;
}

type Item =
  | { kind: "project"; folder: Project }
  | { kind: "agent"; row: Conversation }
  | { kind: "pinned" }
  | { kind: "bar" }
  | { kind: "empty" }
  | { kind: "more" };

const messages = defineTranslations({
  resources: {
    en: { all: "All hosts", projects: "Projects", recent: "Recent", pinned: "Pinned", search: "Search chats", results: "Results", offline: "Offline" },
    zh: { all: "全部主机", projects: "项目", recent: "最近", pinned: "置顶", search: "搜索会话", results: "搜索结果", offline: "未连接" },
  },
});

export function ChatGPTSidebar(props: Props) {
  const { t } = useTranslation(messages);
  const c = props.theme.colors;
  const settings = useSettings(preferences);
  const list = useRef<NativeList<Item>>(null);
  const [menu, setMenu] = useState<AgentRef | null>(null);
  const [archive, setArchive] = useState<readonly AgentRef[] | null>(null);
  const [selection, setSelection] = useState<AgentRef[] | null>(null);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [limit, setLimit] = useState(60);
  const [writeFailed, setWriteFailed] = useState(false);
  const locked = useRef(false);
  const searching = Boolean(query.trim());
  const hosts = useHosts();
  const [hostMenu, setHostMenu] = useState(false);
  const values = settings.status === "ready" ? settings.values : null;
  const multiHost = hosts.length > 1;
  const selectedHost = multiHost ? hosts.find(h => h.serverId === values?.hostId) : undefined;
  const hostId = selectedHost?.serverId ?? null;
  const hostLabel = selectedHost?.label ?? t("all");
  const view = searching ? "search" : values?.view ?? "projects";
  const { projects, pinned: pinnedAgents, recent, linked, warning } = useLibrary(hostId, query, hosts.map(h => h.serverId));
  const controller = useOpen(props, hostId);
  const current = menu ? linked.get(menu.key) : undefined;
  const actions: RowActions = {
    visit: controller.visit, create: controller.create, loading: controller.loading, selection,
    open(ref) { Keyboard.dismiss(); setMenu(ref); },
    toggle(ref) {
      setSelection(current => !current ? current : current.some(r => r.key === ref.key)
        ? current.filter(r => r.key !== ref.key) : [...current, ref]);
    },
  };
  const expanded = useMemo(() => new Set(values?.expandedProjects ?? []), [values?.expandedProjects]);
  const save = async (patch: Partial<NonNullable<typeof values>>) => {
    if (settings.status !== "ready" || locked.current) return;
    locked.current = true; setWriteFailed(false);
    try { setWriteFailed(!await settings.save({ ...settings.values, ...patch }, settings.revision)); }
    finally { locked.current = false; }
  };
  const items: Item[] = [];
  if (values && pinnedAgents.length) {
    items.push({ kind: "pinned" });
    items.push(...pinnedAgents.map((row): Item => ({ kind: "agent", row })));
  }
  if (!multiHost && values && pinnedAgents.length && (!searching || recent.length)) items.push({ kind: "bar" });
  if (values && view === "projects") {
    items.push(...projects.map((folder): Item => ({ kind: "project", folder })));
    if (!projects.length) items.push({ kind: "empty" });
  } else if (values) {
    items.push(...recent.slice(0, limit).map((row): Item => ({ kind: "agent", row })));
    if (!recent.length && !pinnedAgents.length) items.push({ kind: "empty" });
    if (recent.length > limit) items.push({ kind: "more" });
  }
  const showProjects = view === "projects";
  const targetLabel = showProjects ? t("recent") : t("projects");
  const viewBar = <View style={styles.viewBar}>
      {multiHost ? <Pressable accessibilityRole="button" accessibilityLabel={`筛选主机，当前${hostLabel}`}
        accessibilityState={{ expanded: hostMenu, disabled: settings.saving }}
        disabled={settings.saving} style={styles.hostTrigger}
        onPress={() => { Keyboard.dismiss(); setHostMenu(open => !open); }}>
        {({ pressed }) => <View style={[styles.hostTitleRow, { opacity: pressed ? 0.6 : 1 }]}>
          <Text numberOfLines={1} style={[styles.viewTitle, styles.switchText, { color: c.foreground }]}>{hostLabel}</Text>
          <Icon name={hostMenu ? "ChevronUp" : "ChevronDown"} size={16} color={c.foregroundMuted} />
        </View>}
      </Pressable> : <Text accessibilityRole="header" numberOfLines={1} style={[styles.viewTitle, { color: c.foreground, flex: 1 }]}>
        {searching ? t("results") : showProjects ? t("projects") : t("recent")}
      </Text>}
      {!searching && <Pressable accessibilityRole="button" accessibilityLabel={`切换到${targetLabel}`}
        style={styles.switchButton} disabled={settings.saving} onPress={() => {
          Keyboard.dismiss();
          setHostMenu(false); setLimit(60);
          void save({ view: showProjects ? "recent" : "projects" });
        }}>
        {({ pressed }) => <View style={[styles.switchLabel, { backgroundColor: pressed || settings.saving ? c.border : c.surface2 }]}>
          <Icon name={showProjects ? "Clock" : "Folder"} size={15} color={c.foreground} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.sectionText, styles.switchText, { color: c.foreground }]}>{targetLabel}</Text>
        </View>}
      </Pressable>}
    </View>;
  return <View style={styles.root} testID="chatgpt-sidebar">
    <View style={[styles.search, { borderColor: focused ? c.accent : c.border, backgroundColor: c.surface1 }]}>
      <Icon name="Search" size={17} color={c.foregroundMuted} />
      <TextInput accessibilityLabel="搜索项目、会话标题、目录或模型" placeholder={t("search")} placeholderTextColor={c.foregroundMuted}
        value={query} onChangeText={(text) => { setQuery(text); setLimit(60); }} autoCorrect={false} autoCapitalize="none"
        returnKeyType="search" onSubmitEditing={Keyboard.dismiss} onFocus={() => { setFocused(true); setHostMenu(false); }} onBlur={() => setFocused(false)}
        style={[styles.input, { color: c.foreground }]} />
      {query !== "" && <Button colors={c} label="清除搜索" style={styles.iconButton} onPress={() => { setQuery(""); setLimit(60); }}><Icon name="X" size={16} color={c.foregroundMuted} /></Button>}
    </View>
    {hosts.every((h) => h.status !== "online") && <Text style={[styles.body, { color: c.foregroundMuted, paddingHorizontal: 20, paddingBottom: 8 }]}>主机未连接。连接后可打开会话。</Text>}
    {settings.status === "loading" && <View style={styles.empty}><ActivityIndicator color={c.foregroundMuted} accessibilityLabel="正在读取侧边栏布局" /></View>}
    {(settings.status === "error" || settings.status === "invalid" || writeFailed) && <View style={[styles.note, { backgroundColor: c.surface1 }]}>
      <Text accessibilityRole="alert" style={[styles.body, { color: c.statusDanger }]}>{settings.status === "invalid" ? "侧边栏设置无法读取，可以恢复默认布局。" : writeFailed ? "布局未保存。请重试。" : "无法读取侧边栏设置，请重试。"}</Text>
      <Button colors={c} style={styles.sectionButton} label={settings.status === "invalid" ? "恢复默认布局" : "重试读取布局"} onPress={() => { setWriteFailed(false); void (settings.status === "invalid" ? settings.reset() : settings.reload()); }}>
        <Text style={[styles.body, { color: c.foreground }]}>{settings.status === "invalid" ? "恢复默认布局" : "重试"}</Text>
      </Button>
    </View>}
    {selection && <View style={styles.viewBar}>
      <Button colors={c} label="退出选择" style={styles.sectionButton} onPress={() => setSelection(null)}>
        <Text style={[styles.body, {color:c.foreground}]}>取消</Text>
      </Button>
      <Text style={[styles.viewTitle, {color:c.foreground}]}>已选 {selection.length} 项</Text>
      <Button colors={c} label="归档所选会话" style={styles.sectionButton} disabled={!selection.length} onPress={() => setArchive(selection)}>
        <Text style={[styles.body, {color:c.foreground}]}>归档</Text>
      </Button>
    </View>}
    {(multiHost || !pinnedAgents.length) && values && viewBar}
    {!!warning && <Text style={[styles.body, { color: c.statusWarning, paddingHorizontal: 20 }]}>{warning}</Text>}
    <Rows.Provider value={actions}>
    <View style={styles.listViewport}>
      <FlatList ref={list} key={JSON.stringify([view, hostId])} data={items} onScrollBeginDrag={() => setHostMenu(false)} contentContainerStyle={[styles.content, props.layout.compact && styles.compactContent]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        initialNumToRender={18} windowSize={7} keyExtractor={(item) => item.kind === "agent" ? "a/" + item.row.key : item.kind === "project" ? "p/" + item.folder.key : item.kind}
        renderItem={({ item }) => {
          if (!values) return null;
          if (item.kind === "bar") return viewBar;
          if (item.kind === "agent") return <ConversationRow row={item.row} props={props} showStatus={values.showStatus} />;
          if (item.kind === "project") return <ProjectRow project={item.folder} props={props} expanded={expanded.has(item.folder.key) || !!item.folder.ref && expanded.has(item.folder.ref.key)} showStatus={values.showStatus} disabled={settings.saving}
            toggle={() => { const next = new Set(expanded);
              const wasOpen = next.delete(item.folder.key);
              const legacyOpen = item.folder.ref && next.delete(item.folder.ref.key);
              if (!wasOpen && !legacyOpen) next.add(item.folder.key);
              void save({ expandedProjects: [...next] }); }} />;
          if (item.kind === "pinned") return <View style={[styles.section, styles.sectionHeading]}>
            <Icon name="Pin" size={15} color={c.foregroundMuted} />
            <Text accessibilityRole="header" style={[styles.viewTitle, { color: c.foreground }]}>{t("pinned")}</Text>
          </View>;
          if (item.kind === "more") return <Button colors={c} style={styles.sectionButton} label="显示更多会话" onPress={() => setLimit((n) => n + 60)}><Text style={[styles.body, { color: c.foregroundMuted }]}>显示更多</Text></Button>;
          return <View style={styles.empty}><Icon name="MessageCircle" size={22} color={c.foregroundMuted} /><Text style={[styles.body, { color: c.foregroundMuted }]}>{searching ? "没有匹配的会话。试试其他标题或目录。" : showProjects ? "还没有项目。" : "还没有会话。"}</Text></View>;
        }} />
      {props.layout.compact && <FooterFade colors={c} />}
      {multiHost && values && hostMenu && <View style={styles.hostOverlay} accessibilityViewIsModal
        onAccessibilityEscape={() => setHostMenu(false)}>
        <Pressable style={styles.dismissArea} accessibilityRole="button" accessibilityLabel="收起主机菜单"
          onPress={() => setHostMenu(false)} />
        <View testID="host-dropdown" style={[styles.hostMenu, { backgroundColor: c.surface1, borderColor: c.border }]}>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.hostOptions}>
            {[{ serverId: null, label: t("all"), status: "online" }, ...hosts].map(host => {
              const checked = host.serverId === hostId;
              return <Button key={host.serverId ?? "all-hosts"} colors={c} label={host.label}
                style={styles.sectionButton} selected={checked} disabled={settings.saving}
                onPress={() => {
                  setHostMenu(false);
                  if (checked) return;
                  setSelection(null);
                  setLimit(60);
                  void save({ hostId: host.serverId });
                }}>
                <Text numberOfLines={1} style={[styles.body, { flex: 1, color: c.foreground }]}>{host.label}</Text>
                {host.status !== "online" && <Text style={[styles.host, { color: c.foregroundMuted }]}>{t("offline")}</Text>}
                {checked && <Icon name="Check" size={18} color={c.statusSuccess} />}
              </Button>;
            })}
          </ScrollView>
        </View>
      </View>}
    </View>
    </Rows.Provider>
    {menu && <ChatActions key={menu.key} reference={menu} sidebar={props} close={() => setMenu(null)}
      pinned={!!current?.pin} desktopPin={!!current?.thread?.pinned}
      desktopTitle={current?.thread?.named ? current.thread.title : undefined}
      codex={current?.thread ? mode => { setMenu(null); controller.visit(current, mode); } : undefined}
      onPin={() => list.current?.scrollToOffset({offset: 0, animated: true})}
      select={() => setSelection([menu])} archive={() => setArchive([menu])} />}
    {controller.reader && <Reader initial={controller.reader} colors={c} request={session}
      close={controller.reset} open={reply => controller.navigate(controller.reader!.hostId, reply)} />}
    {archive && <ArchiveConfirmation references={archive} sidebar={props} close={() => setArchive(null)}
      complete={(failed) => {setArchive(null); if (selection) setSelection(failed.length ? failed : null);}} />}
  </View>;
}
