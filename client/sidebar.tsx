import { useContext, createContext, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Keyboard, Pressable, Text, View, type FlatList as NativeList } from "react-native";
import {
  defineTranslations, useTranslation, useAgent, useAgents, useHosts, useProject, useProjects, useSettings, useWorkspace, useWorkspaces,
  type AgentRef, type PluginSidebarViewProps, type ProjectRef,
} from "@getpaseo/plugin/client";
import { FlatList, Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { preferences } from "../shared/preferences";
import { themes } from "../shared/themes";
import { agentStatus, chatTitle, chatPinned, comparePins, compareRecent, matchesAgent, matchesQuery, statusLabels, visibleWorkspace, workspaceGroup, type Status } from "./model";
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
  toggle(ref: AgentRef): void;
  selection: readonly AgentRef[] | null;
  pinnedKeys: ReadonlySet<string>;
}
const Rows = createContext<RowActions | null>(null);

function ChatRow({ reference, props, showStatus, inset = false }: {
  reference: AgentRef; props: Props; showStatus: boolean; inset?: boolean;
}) {
  const agent = useAgent(reference);
  const workspace = useWorkspace(agent?.workspace ?? "__chatgpt-theme-missing__");
  const hosts = useHosts();
  const actions = useContext(Rows)!;
  if (!agent) return null;
  const c = props.theme.colors;
  const title = chatTitle(agent, workspace);
  const choosing = actions.selection !== null;
  const selected = actions.selection?.some(r => r.key === reference.key) ?? (props.active.agent?.key === reference.key);
  const online = hosts.find((host) => host.serverId === reference.hostId)?.status === "online";
  const status = agentStatus(agent);
  const dotColors: Record<Exclude<Status, "running">, string> = {
    needs_input: c.statusWarning,
    failed: c.statusDanger,
    finished: c.statusSuccess,
    idle: c.foregroundMuted,
    closed: c.foregroundMuted,
  };
  const hostName = hosts.find((host) => host.serverId === reference.hostId)?.label ?? reference.hostId;
  const secondary = hosts.length > 1 ? hostName : null;
  const pinned = actions.pinnedKeys.has(reference.key);
  return <View style={inset && styles.nested}>
    <View style={[styles.row, { backgroundColor: selected ? c.surface2 : "transparent" }]}>
      <Button colors={c} label={[title, secondary, showStatus ? statusLabels[status] : null, online ? null : "主机未连接"].filter(Boolean).join("，")}
        disabled={!online} selected={selected} style={[styles.main, { minHeight: props.layout.compact ? 44 : 36 }]}
        onLongPress={choosing ? undefined : () => actions.open(reference)}
        onPress={() => { Keyboard.dismiss(); if (choosing) actions.toggle(reference); else props.navigation.openAgent(reference); }}>
        {choosing && <Icon name={selected ? "CircleCheck" : "Circle"} size={18} color={c.foreground} />}
        {showStatus && <View style={styles.leading}>
          {status === "running"
            ? <ActivityIndicator size="small" color={c.foreground} style={styles.spinner} />
            : <View style={[styles.dot, { backgroundColor: dotColors[status],
                opacity: status === "idle" || status === "closed" ? 0.42 : 1 }]} />}
        </View>}
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.label, { color: c.foreground }]}>{title}</Text>
        {secondary && <Text numberOfLines={1} ellipsizeMode="tail"
          style={[styles.secondaryLabel, { color: c.foregroundMuted }]}>{secondary}</Text>}
      </Button>
      {!choosing && (selected || pinned || !props.layout.compact) && <Button colors={c} style={styles.iconButton}
        label={`会话操作：${title}`} disabled={!online} onPress={() => actions.open(reference)}>
        <Icon name="Ellipsis" size={18} color={c.foregroundMuted} />
      </Button>}
    </View>
  </View>;
}

function ProjectRow({ reference, props, expanded, toggle, showStatus, disabled }: {
  reference: ProjectRef; props: Props; expanded: boolean; toggle(): void; showStatus: boolean; disabled: boolean;
}) {
  const project = useProject(reference);
  const workspaces = useWorkspaces({ where: (w) => w.project.key === reference.key && visibleWorkspace(w) });
  const { pinnedKeys, selection } = useContext(Rows)!;
  const keys = useMemo(() => new Set(workspaces.map((w) => w.key)), [workspaces]);
  const allAgents = useAgents({ where: a => keys.has(a.workspace.key) && !a.background, orderBy: compareRecent });
  const agents = useMemo(() => allAgents.filter(ref => !pinnedKeys.has(ref.key)), [allAgents, pinnedKeys]);
  const [limit, setLimit] = useState(20);
  const hosts = useHosts();
  const c = props.theme.colors;
  if (!project) return null;
  const online = hosts.find((h) => h.serverId === reference.hostId)?.status === "online";
  return <View>
    <View style={styles.row}>
      <Button colors={c} label={`${project.displayName}，${allAgents.length} 个会话，${expanded ? "收起" : "展开"}`}
        disabled={disabled} expanded={expanded} style={[styles.main, { minHeight: props.layout.compact ? 44 : 36 }]} onPress={toggle}>
        <View style={styles.leading}>
          <Icon name={expanded ? "FolderOpen" : "Folder"} size={17} color={c.foregroundMuted} />
        </View>
        <Text numberOfLines={1} style={[styles.label, styles.projectLabel, { color: c.foreground }]}>{project.displayName}</Text>
        {hosts.length > 1 && <Text numberOfLines={1} style={[styles.host, { color: c.foregroundMuted }]}>{hosts.find((h) => h.serverId === reference.hostId)?.label}</Text>}
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      </Button>
      {expanded && !selection && <Button colors={c} label={`在 ${project.displayName} 新建会话`} disabled={!online} style={styles.iconButton}
        onPress={() => { Keyboard.dismiss(); props.navigation.openProject(reference); }}>
        <Icon name="SquarePen" size={17} color={c.foregroundMuted} />
      </Button>}
    </View>
    {expanded && <View>
      {agents.length === 0 && <Text style={[styles.body, { color: c.foregroundMuted, paddingHorizontal: 24, paddingVertical: 8 }]}>{allAgents.length ? "本项目的会话都在置顶区。" : "还没有会话。"}</Text>}
      {agents.slice(0, limit).map((ref) => <ChatRow key={ref.key} reference={ref} props={props} showStatus={showStatus} inset />)}
      {agents.length > limit && <Button colors={c} style={styles.sectionButton} label="显示更多项目会话" onPress={() => setLimit((n) => n + 20)}><Text style={[styles.sectionText, { color: c.foregroundMuted }]}>显示更多</Text></Button>}
    </View>}
  </View>;
}

type Item =
  | { kind: "project"; ref: ProjectRef }
  | { kind: "agent"; ref: AgentRef }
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
  const scope = hostId ? { hosts: [hostId] } : {};
  const projects = useProjects({ ...scope, orderBy: "displayName" });
  const view = searching ? "search" : values?.view ?? "projects";
  const workspaces = useWorkspaces({
    ...scope,
    where: visibleWorkspace,
    groupBy: workspaceGroup,
  });
  const workspaceGroups = useMemo(() => {
    const groups = new Map<string, string>();
    for (const group of workspaces) {
      for (const workspace of group.items) groups.set(workspace.key, group.key);
    }
    return groups;
  }, [workspaces]);
  const matchingWorkspaces = useWorkspaces({
    ...scope,
    where: (w) => searching && visibleWorkspace(w) && matchesQuery(query, w.title, w.name, w.directory, w.projectDisplayName),
  });
  const matchingKeys = useMemo(() => new Set(matchingWorkspaces.map((w) => w.key)), [matchingWorkspaces]);
  const pinnedAgents = useAgents({
    ...scope,
    where: (a) => workspaceGroups.has(a.workspace.key) && !a.background &&
      chatPinned(a, workspaceGroups.get(a.workspace.key) === "pinned") &&
      (!searching || matchesAgent(a, query) || matchingKeys.has(a.workspace.key)),
    orderBy: comparePins,
  });
  const pinnedKeys = useMemo(() => new Set(pinnedAgents.map(ref => ref.key)), [pinnedAgents]);
  const recent = useAgents({
    ...scope,
    where: (a) => view !== "projects" && !pinnedKeys.has(a.ref.key) && workspaceGroups.has(a.workspace.key) && !a.background &&
      (matchesAgent(a, query) || matchingKeys.has(a.workspace.key)),
    orderBy: compareRecent,
  });
  const actions = useMemo<RowActions>(() => ({
    pinnedKeys, selection,
    open(ref) { Keyboard.dismiss(); setMenu(ref); },
    toggle(ref) {
      setSelection(current => !current ? current : current.some(r => r.key === ref.key)
        ? current.filter(r => r.key !== ref.key) : [...current, ref]);
    },
  }), [pinnedKeys, selection]);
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
    items.push(...pinnedAgents.map((ref): Item => ({ kind: "agent", ref })));
  }
  if (!multiHost && values && pinnedAgents.length && (!searching || recent.length)) items.push({ kind: "bar" });
  if (values && view === "projects") {
    items.push(...projects.map((ref): Item => ({ kind: "project", ref })));
    if (!projects.length) items.push({ kind: "empty" });
  } else if (values) {
    items.push(...recent.slice(0, limit).map((ref): Item => ({ kind: "agent", ref })));
    if (!recent.length && !pinnedAgents.length) items.push({ kind: "empty" });
    if (recent.length > limit) items.push({ kind: "more" });
  }
  const showProjects = view === "projects";
  const targetLabel = showProjects ? t("recent") : t("projects");
  const viewBar = <View style={styles.viewBar}>
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.viewTitle, { color: c.foreground, flex: 1 }]}>
        {searching ? t("results") : showProjects ? t("projects") : t("recent")}
      </Text>
      {multiHost && <Pressable accessibilityRole="button" accessibilityLabel={`筛选主机，当前${hostLabel}`}
        accessibilityState={{ expanded: hostMenu, disabled: settings.saving }}
        disabled={settings.saving} style={styles.hostTrigger}
        onPress={() => { Keyboard.dismiss(); setHostMenu(open => !open); }}>
        {({ pressed }) => <View style={[styles.switchLabel, styles.hostPill, { backgroundColor: pressed || hostMenu ? c.border : c.surface2 }]}>
          <Text numberOfLines={1} style={[styles.sectionText, styles.switchText, { color: c.foreground }]}>{hostLabel}</Text>
          <Icon name={hostMenu ? "ChevronUp" : "ChevronDown"} size={14} color={c.foregroundMuted} />
        </View>}
      </Pressable>}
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
    {multiHost && values && hostMenu && <ScrollView keyboardShouldPersistTaps="handled" style={[
      styles.hostMenu, { backgroundColor: c.surface1, borderColor: c.border },
    ]}>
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
    </ScrollView>}
    <Rows.Provider value={actions}>
    <View style={styles.listViewport}>
      <FlatList ref={list} key={JSON.stringify([view, hostId])} data={items} onScrollBeginDrag={() => setHostMenu(false)} contentContainerStyle={[styles.content, props.layout.compact && styles.compactContent]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        initialNumToRender={18} windowSize={7} keyExtractor={(item) => "ref" in item ? `${item.kind}:${item.ref.key}` : item.kind}
        renderItem={({ item }) => {
          if (!values) return null;
          if (item.kind === "bar") return viewBar;
          if (item.kind === "agent") return <ChatRow reference={item.ref} props={props} showStatus={values.showStatus} />;
          if (item.kind === "project") return <ProjectRow reference={item.ref} props={props} expanded={expanded.has(item.ref.key)} showStatus={values.showStatus} disabled={settings.saving}
            toggle={() => { const next = new Set(expanded); next.has(item.ref.key) ? next.delete(item.ref.key) : next.add(item.ref.key); void save({ expandedProjects: [...next] }); }} />;
          if (item.kind === "pinned") return <View style={[styles.section, styles.sectionHeading]}>
            <Icon name="Pin" size={15} color={c.foregroundMuted} />
            <Text accessibilityRole="header" style={[styles.viewTitle, { color: c.foreground }]}>{t("pinned")}</Text>
          </View>;
          if (item.kind === "more") return <Button colors={c} style={styles.sectionButton} label="显示更多会话" onPress={() => setLimit((n) => n + 60)}><Text style={[styles.body, { color: c.foregroundMuted }]}>显示更多</Text></Button>;
          return <View style={styles.empty}><Icon name="MessageCircle" size={22} color={c.foregroundMuted} /><Text style={[styles.body, { color: c.foregroundMuted }]}>{searching ? "没有匹配的会话。试试其他标题或目录。" : showProjects ? "还没有项目。" : "还没有会话。"}</Text></View>;
        }} />
      {props.layout.compact && <FooterFade colors={c} />}
    </View>
    </Rows.Provider>
    {menu && <ChatActions key={menu.key} reference={menu} sidebar={props} close={() => setMenu(null)}
      pinned={pinnedKeys.has(menu.key)}
      onPin={() => list.current?.scrollToOffset({offset: 0, animated: true})}
      select={() => setSelection([menu])} archive={() => setArchive([menu])} />}
    {archive && <ArchiveConfirmation references={archive} sidebar={props} close={() => setArchive(null)}
      complete={(failed) => {setArchive(null); if (selection) setSelection(failed.length ? failed : null);}} />}
  </View>;
}
