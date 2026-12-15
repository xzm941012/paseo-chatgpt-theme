import { useMemo } from "react";
import { useAgents, useProjects, useWorkspaces } from "@getpaseo/plugin/client";
import { useDirectories } from "./catalog";
import { chatPinned, chatPinKey, comparePins, matchesAgent, matchesQuery, visibleWorkspace } from "./model";
import { library, searchLibrary } from "./library";

// Project the native collections once. Collapsed folders do not subscribe to a separate
// workspace/agent collection, and typing only filters the already sorted combined list.
export function useLibrary(hostId: string | null, query: string, knownHosts: string[]) {
  const directories = useDirectories();
  const hostMask = JSON.stringify(knownHosts);
  const active = useMemo(() => directories.filter(d => (!hostId || d.hostId === hostId) &&
    (JSON.parse(hostMask) as string[]).includes(d.hostId)), [directories, hostId, hostMask]);
  const scope = hostId ? { hosts: [hostId] } : {};
  const searching = !!query.trim();
  const projects = useProjects({ ...scope, orderBy: "displayName",
    groupBy: p => JSON.stringify([p.ref.key, p.rootPath ?? "", p.displayName]) });
  const spaces = useWorkspaces({ ...scope, where: visibleWorkspace,
    groupBy: w => JSON.stringify([w.project.key, !!w.pinnedAt]) });
  const workspace = useMemo(() => {
    const result = new Map<string, { project: string; pinned: boolean }>();
    for (const group of spaces) {
      const [project, pinned] = JSON.parse(group.key);
      for (const w of group.items) result.set(w.key, { project, pinned });
    }
    return result;
  }, [spaces]);
  const visible = useAgents({ ...scope, where: a => !a.background && workspace.has(a.workspace.key),
    groupBy: a => JSON.stringify([a.workspace.key, a.lastActivityAt, a.metadata?.[chatPinKey] === 0]) });
  const pins = useAgents({ ...scope, where: a => !a.background && workspace.has(a.workspace.key) &&
    chatPinned(a, !!workspace.get(a.workspace.key)?.pinned), orderBy: comparePins });
  const tree = useMemo(() => {
    const pinIndexes = new Map(pins.map((a,i) => [a.key, i + 1]));
    return library(active, projects.map(group => {
      const [, path, name] = JSON.parse(group.key);
      return { ref: group.items[0], path, name };
    }), visible.flatMap(group => {
      const [space, last, unpinned] = JSON.parse(group.key);
      return group.items.map(ref => ({ ref, project: workspace.get(space)?.project, at: Date.parse(last) || 0,
        pin: pinIndexes.get(ref.key), unpinned }));
    }));
  }, [projects, visible, pins, workspace, active]);
  const matchingWorkspaces = useWorkspaces({
    ...scope, where: w => searching && visibleWorkspace(w) && matchesQuery(query, w.title, w.name, w.directory, w.projectDisplayName),
  });
  const matchingKeys = useMemo(() => new Set(matchingWorkspaces.map(w => w.key)), [matchingWorkspaces]);
  const matchingAgents = useAgents({ ...scope,
    where: a => searching && (matchingKeys.has(a.workspace.key) || matchesAgent(a, query)) });
  const filtered = useMemo(() => {
    if (!searching) return tree;
    const native = new Set(matchingAgents.map(r => r.key));
    return { ...tree, recent: searchLibrary(query, native, tree.recent), pinned: searchLibrary(query, native, tree.pinned) };
  }, [query, searching, matchingAgents, tree]);
  return { ...filtered, warning: active.find(d => d.warning)?.warning };
}
