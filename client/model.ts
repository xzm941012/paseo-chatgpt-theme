import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";

export function normalizeQuery(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}
export function matchesQuery(query: string, ...values: (string | null | undefined)[]): boolean {
  const terms = normalizeQuery(query).split(/\s+/).filter(Boolean);
  const text = values.filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
  const compact = values.map(value => normalizeQuery(value ?? "").replace(/\s+/g, ""));
  return terms.every(term => text.includes(term) || compact.some(value => value.includes(term)));
}
export function visibleAgent(agent: PluginAgentSnapshot): boolean {
  // Paseo excludes archived records upstream. Closed agents can still be reopened.
  return !agent.background;
}
export function matchesAgent(agent: PluginAgentSnapshot, query: string): boolean {
  if (!visibleAgent(agent)) return false;
  const filter = /^(?:已关闭|closed)(?:\s+|$)/u;
  const normalized = normalizeQuery(query);
  if (filter.test(normalized) && agent.status !== "closed") return false;
  return matchesQuery(normalized.replace(filter, ""), agent.title, agent.cwd, agent.provider, agent.model, agent.id);
}
export function compareRecent(a: PluginAgentSnapshot, b: PluginAgentSnapshot): number {
  // ISO timestamps sort chronologically. Identity is the deterministic tie-break across hosts.
  return b.lastActivityAt.localeCompare(a.lastActivityAt) || a.ref.key.localeCompare(b.ref.key);
}
export const aliasKey = "chatgpt-theme.named";
export function chatTitle(agent: PluginAgentSnapshot, workspace: PluginWorkspaceSnapshot | null, desktopName?: string): string {
  if (desktopName && !agent.metadata?.[aliasKey]) return desktopName;
  return agent.title?.trim() || workspace?.title?.trim() || workspace?.name?.trim() || "新会话";
}
export const statusLabels = {
  needs_input: "待确认",
  failed: "运行失败",
  running: "运行中",
  finished: "已完成，待查看",
  idle: "空闲",
  closed: "已关闭",
} as const;
export type Status = keyof typeof statusLabels;

// The host clears finished attention when the agent is opened. Keep each tab
// independent, even if a different agent in the same workspace is running.
export function agentStatus(agent: PluginAgentSnapshot): Status {
  const reason = agent.requiresAttention ? agent.attentionReason : null;
  if (reason === "permission") return "needs_input";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (reason === "error" || agent.status === "error") return "failed";
  if (reason === "finished") return "finished";
  return agent.status;
}

export function visibleWorkspace(workspace: PluginWorkspaceSnapshot): boolean {
  return !workspace.background && !workspace.archivingAt;
}

export function workspaceGroup(workspace: PluginWorkspaceSnapshot): "pinned" | "recent" {
  return workspace.pinnedAt ? "pinned" : "recent";
}

// A workspace pin is still honored unless a chat in that workspace explicitly opts out.
export const chatPinKey = "chatgpt-theme.pinnedAt";
export function chatPinned(agent: PluginAgentSnapshot, workspacePinned: boolean): boolean {
  const value = agent.metadata?.[chatPinKey];
  return typeof value === "number" ? value > 0 : workspacePinned;
}
export function pinPatch(pin: boolean, workspacePinned: boolean) {
  return { [chatPinKey]: pin ? Date.now() : workspacePinned ? 0 : null };
}
export function comparePins(a: PluginAgentSnapshot, b: PluginAgentSnapshot): number {
  const time = (a: PluginAgentSnapshot) => {
    const value = a.metadata?.[chatPinKey];
    return typeof value === "number" ? value : 0;
  };
  return time(b) - time(a) || compareRecent(a, b);
}
