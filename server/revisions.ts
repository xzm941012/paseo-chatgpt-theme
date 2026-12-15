import { randomUUID } from "node:crypto";
import type { Snapshot } from "./catalog";
import type { Folder, Summary } from "../shared/codex";

export type Patch = { rows:Summary[]; remove:string[]; projects?:Folder[] };
type Change = { base:string; ids:string[]; projects:boolean };

// A short journal of changed IDs only. No old titles, roots or conversation text.
// Replaying against the current snapshot also handles a delete followed by a re-add.
export class Revisions {
  current:string = randomUUID();
  private changes:Change[] = [];
  private size = 0;
  record({rows,remove,projects}: Patch) {
    if (!rows.length && !remove.length && !projects) return;
    const base = this.current;
    this.current = randomUUID();
    const ids = [...rows.map(t => t.id), ...remove];
    this.changes.push({base,ids,projects:!!projects});
    this.size += ids.length;
    while (this.size > 2048 || this.changes.length > 64) this.size -= this.changes.shift()!.ids.length;
  }
  since(cursor:string|undefined, snapshot:Snapshot): Patch|undefined {
    if (!cursor) return;
    if (cursor === this.current) return {rows:[],remove:[]};
    const index = this.changes.findIndex(c => c.base === cursor);
    if (index < 0) return; // Plugin restarted, cursor is too old or belongs to another host.
    const changed = new Set<string>();
    let folders = false;
    for (let i=index;i<this.changes.length;i++) {
      const item=this.changes[i];
      if (item.projects) folders = true;
      for (const id of item.ids) changed.add(id);
    }
    const patch:Patch = {rows:[],remove:[],projects:folders ? snapshot.projects : undefined};
    for (const id of changed) {
      const entry=snapshot.threads.get(id);
      if (entry) patch.rows.push(entry.row);
      else patch.remove.push(id);
    }
    return patch;
  }
}
