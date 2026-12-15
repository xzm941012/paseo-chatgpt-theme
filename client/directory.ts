import type { CatalogEvent, Folder, Summary } from "../shared/codex";

export interface Directory {
  hostId:string;
  projects:readonly Folder[];
  threads:ReadonlyMap<string, Summary>;
  warning?:string;
  revision?:string;
}
type Batch = Directory & { threads: Map<string,Summary> };

// Only a committed batch may be used as a resume cursor. Keep the old snapshot
// visible through reconnects, even if a transport disappears halfway through a page.
export class DirectoryBuffer {
  private batch?:Batch;
  value?:Directory;
  discard() { this.batch = undefined; }
  receive(e:CatalogEvent) {
    const prev = this.value;
    if (prev && prev.hostId !== e.hostId) return false;
    if (e.reset || e.begin || e.warning) this.discard();
    if (e.done && !this.batch && prev && !e.reset && !e.rows.length && !e.remove?.length && !e.projects) {
      const revision = e.revision ?? prev.revision;
      if (e.warning === prev.warning && revision === prev.revision) return false;
      this.value = { ...prev, warning:e.warning, revision };
      return true;
    }
    const base = e.reset ? undefined : prev;
    const batch = this.batch ??= {
      hostId:e.hostId, projects:e.projects ?? base?.projects ?? [],
      threads:new Map(base?.threads), warning:e.warning,
    };
    for (const id of e.remove ?? []) batch.threads.delete(id);
    for (const row of e.rows) batch.threads.set(row.id,row);
    if (e.done) {
      this.value = { ...batch, revision:e.revision };
      this.discard();
      return true;
    }
    if (e.reset && !prev) {
      // Publish the first 160 rows immediately without mutating a published map.
      this.value = { ...batch, threads:new Map(batch.threads) };
      return true;
    }
    return false;
  }
}
