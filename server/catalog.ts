import { readFile, readdir } from "node:fs/promises";
import { join, basename, isAbsolute } from "node:path";
import { validThread, type Folder, type Summary } from "../shared/codex";
import { nativePath, normalPath, Stores } from "./sqlite";

type Link = { id: string; thread: string; hidden: boolean; updated: string };
type Stored = {
  id: string; provider: string; archivedAt?: string; background?: boolean; internal?: boolean;
  updatedAt?: string; persistence?: { sessionId?: string }; config?: { background?: boolean };
};

export class Links {
  readonly byAgent = new Map<string, Link>();
  readonly byThread = new Map<string, Link>();
  private files = new Map<string, Link>();
  constructor(private readonly paseo: string) {}
  private async read(file: string) {
    try {
      const data: Stored = JSON.parse(await readFile(file, "utf8"));
      const thread = data.persistence?.sessionId;
      if (data.provider === "codex" && validThread(thread) && data.id && basename(file) === data.id + ".json") {
        this.files.set(file, { id: data.id, thread, updated: data.updatedAt || "",
          hidden: !!(data.archivedAt || data.internal || data.background || data.config?.background) });
      } else this.files.delete(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") this.files.delete(file);
      // Keep the last valid record if a replacement is not fully written yet.
    }
  }
  async sync(changed?: Set<string>) {
    const root = join(this.paseo, "agents");
    let paths: string[];
    if (!changed) {
      const names = await readdir(root, { recursive: true }).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
        return [] as string[];
      });
      paths = names.filter(x => x.endsWith(".json")).map(x => join(root, x));
      const present = new Set(paths);
      for (const path of this.files.keys()) if (!present.has(path)) this.files.delete(path);
    } else paths = Array.from(changed, x => join(root, x));
    for (let i = 0; i < paths.length; i += 24) await Promise.all(paths.slice(i, i + 24).map(f => this.read(f)));
    this.byAgent.clear();
    this.byThread.clear();
    for (const link of this.files.values()) {
      this.byAgent.set(link.id, link);
      const previous = this.byThread.get(link.thread);
      if (!previous || (previous.hidden && !link.hidden) ||
        (previous.hidden === link.hidden && previous.updated < link.updated)) this.byThread.set(link.thread, link);
    }
  }
}

interface Desktop {
  "local-projects"?: Record<string, { id: string; name: string; rootPaths: string[] }>;
  "project-order"?: string[];
  "thread-project-assignments"?: Record<string, { projectId: string; projectKind: string }>;
  "app-server-project-id-by-legacy-project-id-by-host"?: Record<string, Record<string, string>>;
  "pinned-thread-ids"?: string[];
  "projectless-thread-ids"?: string[];
}
interface NativeProject { id: string; name: string; path: string | null }
interface Thread {
  id: string; cwd: string; name: string | null; title: string; at: number;
  project_id: string | null; is_pinned: number;
}
interface Display { thread_id: string; display_title: string; project_id: string | null; missing_candidate: number }
export interface Entry { row: Summary; cwd: string }
export interface Snapshot { projects: Folder[]; threads: Map<string, Entry> }
const short = (s: string | null | undefined) => s?.replace(/\s+/gu, " ").trim().slice(0, 100) || "";

function readDesktop(db: Stores): Desktop {
  if (!db.has("settings")) return {};
  const rows = db.rows<{ key: string; value: string }>("settings", `SELECT key,value FROM settings
    WHERE scope='global' AND key IN ('local-projects','project-order','thread-project-assignments',
      'app-server-project-id-by-legacy-project-id-by-host','pinned-thread-ids','projectless-thread-ids')`);
  return Object.fromEntries(rows.map(r => [r.key, JSON.parse(r.value)]));
}

function folders(db: Stores, prefs: Desktop) {
  const rows = db.rows<NativeProject>("state", `SELECT p.id, p.name, r.path FROM projects p
    LEFT JOIN project_roots r ON r.project_id=p.id ORDER BY p.position, r.position`);
  const projects = new Map<string, Folder>();
  const roots = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const { id, name, path } of rows) {
    if (!projects.has(id)) projects.set(id, { id, name: short(name) || basename(path ?? "") || "项目", roots: [] });
    if (path && isAbsolute(path)) {
      projects.get(id)!.roots.push(nativePath(path));
      roots.set(normalPath(path), id);
    }
  }
  for (const host of Object.values(prefs["app-server-project-id-by-legacy-project-id-by-host"] ?? {})) {
    for (const [legacy, id] of Object.entries(host)) if (projects.has(id)) aliases.set(legacy, id);
  }
  for (const [id, legacy] of Object.entries(prefs["local-projects"] ?? {})) {
    const paths = legacy.rootPaths?.filter(p => typeof p === "string" && isAbsolute(p)) ?? [];
    const existing = paths.map(p => roots.get(normalPath(p))).find(Boolean);
    if (existing) aliases.set(id, existing);
    else if (!rows.length && paths.length) {
      projects.set(id, { id, name: short(legacy.name) || basename(paths[0]), roots: paths.map(nativePath) });
      for (const root of paths) roots.set(normalPath(root), id);
    }
  }
  const order = new Map((prefs["project-order"] ?? []).map((id, i) => [aliases.get(id) ?? id, i]));
  const list = [...projects.values()].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  return { roots, projects, aliases, list };
}

const visibleThread = `archived=0 AND source IN ('cli','vscode') AND attached_thread_parent_id IS NULL
    AND (thread_source IS NULL OR thread_source IN ('user','agent_created_thread'))`;
export function visibleCwd(db:Stores, thread:string) {
  const row = db.one<{cwd:string}>("state", `SELECT cwd FROM threads WHERE id=? AND ${visibleThread}`,thread);
  return row && nativePath(row.cwd);
}

export function readCatalog(db: Stores, links: Links): Snapshot {
  const prefs = readDesktop(db);
  const { roots, aliases, projects, list } = folders(db, prefs);
  const assignments = prefs["thread-project-assignments"] ?? {};
  const loose = new Set(prefs["projectless-thread-ids"]);
  const pins = new Map((prefs["pinned-thread-ids"] ?? []).map((id, i) => [id, i + 1]));
  const display = new Map((db.has("desktop") ? db.rows<Display>("desktop",
    `SELECT thread_id, substr(display_title,1,110) display_title, project_id, missing_candidate
     FROM local_thread_catalog WHERE host_id='local'`) : []).map(t => [t.thread_id, t]));
  const rows = db.rows<Thread>("state", `SELECT id,cwd,substr(name,1,110) name,
    substr(COALESCE(NULLIF(title,''),first_user_message),1,110) title,
    COALESCE(recency_at_ms,updated_at_ms,updated_at*1000) at,project_id,is_pinned
    FROM threads WHERE ${visibleThread} ORDER BY 5 DESC`);
  const threads = new Map<string, Entry>();
  for (const t of rows) {
    const link = links.byThread.get(t.id);
    const entry = display.get(t.id);
    if (link?.hidden || (entry?.missing_candidate && !link) || !validThread(t.id)) continue;
    const title = short(t.name) || short(entry?.display_title) || short(t.title);
    if (!title && !link) continue;
    const assignment = assignments[t.id];
    const assigned = t.project_id || entry?.project_id || (assignment?.projectKind === "local" && assignment.projectId);
    const project = assigned ? aliases.get(assigned) ?? assigned :
      !loose.has(t.id) ? roots.get(normalPath(t.cwd)) : undefined;
    const row: Summary = { id: t.id, title: title || "新会话", at: t.at };
    if (project && projects.has(project)) row.project = project;
    if (link) { row.agent = link.id; if (short(t.name)) row.named = true; }
    if (pins.has(t.id) || t.is_pinned) row.pinned = pins.get(t.id) ?? pins.size + 1;
    threads.set(t.id, { row, cwd: nativePath(t.cwd) });
  }
  return { threads, projects: list };
}
