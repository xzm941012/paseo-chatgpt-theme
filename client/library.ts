import type { AgentRef, ProjectRef } from "@getpaseo/plugin/client";
import type { Directory } from "./catalog";
import type { Summary } from "../shared/codex";
import { normalizeQuery } from "./model";

export interface Conversation {
  key: string; hostId: string; agent?: AgentRef; thread?: Summary; at: number;
  search?: string; pin?: number;
}
export interface Project {
  key: string; hostId: string; name: string; ref?: ProjectRef; codexId?: string; rows: Conversation[];
}
export interface NativeProject { ref: ProjectRef; name: string; path: string }
export interface NativeRow { ref: AgentRef; project?: string; at: number; pin?: number; unpinned?: boolean }
export const scoped = (host: string, id: string) => host + "\n" + id;
function pathKey(host: string, path: string) {
  return scoped(host, path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase());
}
// The directory buffer shares unchanged summaries. Avoid renormalizing thousands
// of titles on an unrelated native tab update. Weak keys cannot pin old rows.
const terms = new WeakMap<Summary,{ project:string; index:string }>();
function searchIndex(t:Summary, project:string) {
  const hit = terms.get(t);
  if (hit && hit.project === project) return hit.index;
  const index = termIndex(t.title,project,"codex");
  terms.set(t,{project,index});
  return index;
}
function termIndex(...values: string[]) {
  const full = normalizeQuery(values.join(" "));
  return full + "\n" + full.replace(/\s+/gu, "");
}
export function searchLibrary(query: string, native: ReadonlySet<string>, rows: Conversation[]) {
  const terms = normalizeQuery(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter(r => (r.agent && native.has(r.agent.key)) || (r.search && terms.every(q => r.search!.includes(q))));
}

export function library(dirs: readonly Directory[], nativeProjects: NativeProject[], agents: NativeRow[]) {
  const byPath = new Map(nativeProjects.map(p => [pathKey(p.ref.hostId, p.path), p]));
  const projects: Project[] = [];
  const byKey = new Map<string, Project>();
  const byId = new Map<string, Project>();
  const allAgents = new Map(agents.map(a => [scoped(a.ref.hostId, a.ref.id), a]));
  const linked = new Map<string, Conversation>();
  const recent: Conversation[] = [];
  const pinned: Conversation[] = [];
  function addProject(project: Project) { projects.push(project); byKey.set(project.key, project); }
  for (const d of dirs) {
    for (const folder of d.projects) {
      const native = folder.roots.map(path => byPath.get(pathKey(d.hostId, path))).find(Boolean);
      const ref = native?.ref;
      const key = "codex-project/" + scoped(d.hostId, folder.id);
      const project = byKey.get(key) ?? { key, hostId: d.hostId, name: folder.name, ref, codexId: folder.id, rows: [] };
      if (!byKey.has(key)) addProject(project);
      if (ref) byKey.set(ref.key, project);
      byId.set(scoped(d.hostId, folder.id), project);
    }
  }
  for (const { ref, name } of nativeProjects) {
    if (!byKey.has(ref.key)) addProject({ key: ref.key, hostId: ref.hostId, name, ref, rows: [] });
  }
  function insert(row: Conversation, project?: Project) {
    if (row.pin) pinned.push(row);
    else {
      recent.push(row);
      project?.rows.push(row);
    }
    if (row.agent) linked.set(row.agent.key, row);
  }
  for (const d of dirs) {
    for (const t of d.threads.values()) {
      const native = t.agent ? allAgents.get(scoped(d.hostId, t.agent)) : undefined;
      const project = (t.project ? byId.get(scoped(d.hostId, t.project)) : undefined) ??
        (native?.project ? byKey.get(native.project) : undefined);
      insert({ key: "thread/" + scoped(d.hostId, t.id), hostId: d.hostId, agent: native?.ref,
        thread: t, at: t.at || native?.at || 0, pin: native?.pin ?? (t.pinned && !native?.unpinned ? 1_000_000 + t.pinned : undefined),
        search: searchIndex(t, project?.name ?? "") }, project);
    }
  }
  for (const a of agents) {
    if (linked.has(a.ref.key)) continue;
    insert({ key: a.ref.key, agent: a.ref, hostId: a.ref.hostId, at: a.at, pin: a.pin },
      a.project ? byKey.get(a.project) : undefined);
  }
  const compare = (a: Conversation, b: Conversation) => b.at - a.at || a.key.localeCompare(b.key);
  for (const p of projects) p.rows.sort(compare);
  recent.sort(compare);
  pinned.sort((a,b) => (a.pin! - b.pin!) || compare(a,b));
  return { projects, recent, pinned, linked };
}
