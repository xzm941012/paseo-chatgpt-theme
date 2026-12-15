import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { Links, readCatalog, visibleCwd, type Snapshot } from "./catalog";
import { Revisions } from "./revisions";
import { Stores } from "./sqlite";
import type { CatalogEvent, Summary } from "../shared/codex";

type Send = (event: CatalogEvent) => Promise<void>;
type Consumer = { since?:string; send: Send; ready: boolean; queue: Promise<void> };

export function diff(prev: Snapshot | undefined, next: Snapshot) {
  const rows: Summary[] = [];
  for (const [id, entry] of next.threads) {
    const b = entry.row, a = prev?.threads.get(id)?.row;
    if (!a || a.at !== b.at || a.title !== b.title || a.project !== b.project ||
      a.agent !== b.agent || a.pinned !== b.pinned || a.named !== b.named) rows.push(b);
  }
  const remove = prev ? [...prev.threads.keys()].filter(id => !next.threads.has(id)) : [];
  const projects = !prev || JSON.stringify(prev.projects) !== JSON.stringify(next.projects) ? next.projects : undefined;
  return { rows, remove, projects };
}

// One host-local reader shared by all subscribed clients. Watch the WAL, never the entire sessions tree.
export class Feed {
  readonly links: Links;
  private current?: Snapshot;
  private revisions = new Revisions();
  private reading?: Promise<Snapshot>;
  private consumers = new Set<Consumer>();
  private watchers: FSWatcher[] = [];
  private agentWatch = false;
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private version = "";
  private fallback?: ReturnType<typeof setInterval>;
  private dirty = new Set<string>();
  private full = true;
  private last = 0;
  private failed = false;
  private stopped = false;
  constructor(readonly db: Stores, readonly hostId: string) {
    this.links = new Links(db.paseo);
  }
  private attach(path: string, recursive: boolean, change: (name: string | null) => void) {
    try {
      const w = watch(path, { recursive, persistent: false }, (_, name) => change(name));
      w.on("error", () => {
        if (recursive) { this.agentWatch = false; this.full = true; }
        w.close();
      });
      this.watchers.push(w);
      if (recursive) this.agentWatch = true;
    } catch { /* Some folders appear only after the first thread. Fallback catches these. */ }
  }
  private start() {
    this.attach(this.db.home, false, name => {
      if (!name || /^(state_5|\.codex-global-state)\.sqlite(-wal)?$/.test(name)) this.invalidate();
    });
    this.attach(join(this.db.home, "sqlite"), false, name => {
      if (!name || /^codex\.db(-wal)?$/.test(name)) this.invalidate();
    });
    this.attach(join(this.db.paseo, "agents"), true, name => {
      if (!name) this.full = true;
      else if (name.endsWith(".json")) this.dirty.add(name);
      else return;
      this.invalidate();
    });
    // Windows can defer the WAL file notification until the writer closes it.
    // data_version is a cheap change counter, not a reread of the directory.
    this.poll = setInterval(() => {
      try { if (this.db.catalogVersion() !== this.version) this.invalidate(); }
      catch { this.invalidate(); }
    }, 1150);
    this.fallback = setInterval(() => this.invalidate(true), 45_000);
  }
  invalidate(full = false) {
    if (full) this.full = true;
    if (this.timer || !this.consumers.size || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.reading) this.invalidate();
      else void this.read().catch(() => {});
    }, Math.max(260, this.last + 1350 - Date.now()));
  }
  private push(c: Consumer, event: CatalogEvent) {
    c.queue = c.queue.then(async () => {
      if (this.consumers.has(c)) await c.send(event);
    }).catch(() => this.remove(c));
  }
  private deliver(c: Consumer, update?: ReturnType<typeof diff>) {
    const firstBatch = !c.ready;
    const delta = firstBatch ? this.revisions.since(c.since,this.current!) : update;
    const reset = !delta;
    if (!firstBatch && delta && !delta.rows.length && !delta.remove.length && !delta.projects && !this.failed) return;
    const { rows, projects, remove } = delta ?? diff(undefined,this.current!);
    if (reset) rows.sort((a,b) => Number(!!(b.pinned || b.agent)) - Number(!!(a.pinned || a.agent)) || b.at-a.at);
    let pos = 0;
    do {
      const chunk = rows.slice(pos, pos + (pos ? 256 : 160));
      const first = pos === 0;
      pos += chunk.length;
      this.push(c, { hostId: this.hostId, rows: chunk,
        ...(first ? { begin:true } : {}),
        ...(first && reset ? { reset: true } : {}),
        ...(first && projects ? { projects } : {}),
        ...(first && remove.length ? { remove } : {}),
        ...(pos >= rows.length ? { done:true,revision:this.revisions.current } : {}),
      });
    } while (pos < rows.length);
    c.ready = true;
  }
  private async update(): Promise<Snapshot> {
    const changed = this.dirty;
    const full = this.full;
    this.full = false;
    this.dirty = new Set();
    this.last = Date.now();
    try {
      if (full || changed.size) await this.links.sync(full ? undefined : changed);
      if (this.stopped) throw new Error("closed");
      this.version = this.db.catalogVersion();
      const next = readCatalog(this.db, this.links);
      const delta = diff(this.current, next);
      if (this.current) this.revisions.record(delta);
      this.current = next;
      for (const c of this.consumers) this.deliver(c, delta);
      this.failed = false;
      return next;
    } catch (error) {
      this.full = true;
      for (const c of this.consumers) if (!this.failed || !c.ready)
        this.push(c, { hostId: this.hostId, rows: [], warning: "Codex 索引暂时不可用", done: true });
      this.failed = true;
      throw error;
    }
  }
  private read() {
    return this.reading ??= this.update().finally(() => { this.reading = undefined; });
  }
  async snapshot(refresh = false) {
    if (refresh) {
      if (this.reading) await this.reading;
      this.full = true;
      return this.read();
    }
    if (!this.current || this.failed || this.dirty.size || this.full || (!this.consumers.size && Date.now() - this.last > 5000))
      return this.read();
    return this.current;
  }
  // An already mapped agent is also checked against Paseo's live snapshot before
  // and after release. Revalidate just the selected Codex row on a watched, clean index.
  // A new import, a missed watch or a pending agent write needs the full mapping.
  async forHandoff(thread:string,agent?:string) {
    const entry = this.current?.threads.get(thread);
    if (!agent || !entry || entry.row.agent !== agent || !this.consumers.size || !this.agentWatch ||
        this.failed || this.full || this.reading || this.dirty.size) {
      return (await this.snapshot(true)).threads.get(thread);
    }
    const link = this.links.byThread.get(thread);
    if (!link || link.hidden || link.id !== agent || this.links.byAgent.get(agent)?.thread !== thread) return;
    if (visibleCwd(this.db,thread) === entry.cwd) return entry;
  }
  subscribe(send: Send, since?:string) {
    const c: Consumer = { send, since, queue: Promise.resolve(), ready: false };
    if (!this.consumers.size) {
      this.start();
      // Agent JSON files may have changed while no watcher was attached.
      this.full = true;
    }
    this.consumers.add(c);
    let reuse = false;
    if (this.current && !this.reading && !this.full && !this.dirty.size && !this.failed && Date.now() - this.last < 5000) {
      // A second client can arrive before the bounded WAL debounce fires.
      try { reuse = this.version === this.db.catalogVersion(); } catch { /* retry via the normal read */ }
    }
    if (reuse) this.deliver(c);
    else void this.read().catch(() => {});
    return () => this.remove(c);
  }
  private remove(c: Consumer) {
    this.consumers.delete(c);
    if (this.consumers.size) return;
    clearTimeout(this.timer);
    clearInterval(this.fallback);
    clearInterval(this.poll);
    this.timer = undefined;
    this.agentWatch = false;
    this.watchers.splice(0).forEach(w => w.close());
    this.full = true;
  }
  close() {
    this.stopped = true;
    for (const c of this.consumers) this.remove(c);
    this.db.close();
  }
}
