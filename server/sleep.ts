import { closeSync, openSync, readSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { nativePath, normalPath, type Stores } from "./sqlite";
import { validThread } from "../shared/codex";

type Position = { end: number; next: number };
type Result = Position & { turn: string; until?: number };

// Codex 0.177 emits item/started live, but often indexes sleep only at item/completed.
// At the committed end of a rollout, the last action must be a real clock.sleep.
// A tool result, cancellation, message, partial line or a different turn invalidates it.
export function pendingSleep(tail: Buffer, next: number, start: number) {
  if (!tail.length || tail.at(-1) !== 10 || !tail.includes('"sleep"')) return;
  let end = tail.length - 1;
  for (let i = 0; i < 4 && end > 0; i++) {
    const begin = tail.lastIndexOf(10, end - 1) + 1;
    const chunk = tail.subarray(begin,end);
    end = begin - 1;
    try {
      const event = JSON.parse(chunk.toString("utf8"));
      if (event.ordinal !== next-1-i) return;
      if (event.type === "token_usage_record") continue;
      const p = event.payload;
      if (event.type !== "response_item" || p?.type !== "function_call" || p.namespace !== "clock" ||
          p.name !== "sleep" || !p.call_id || typeof p.arguments !== "string") return;
      const ms = JSON.parse(p.arguments)?.duration_ms;
      const at = Date.parse(event.timestamp);
      if (Number.isSafeInteger(ms) && ms > 0 && ms <= 43_200_000 && at >= start) return at + ms;
      return;
    } catch { return; }
  }
}

export class SleepCache {
  private seen = new Map<string,Result>();
  constructor(private db: Stores) {}
  until(thread: string, turn: string, start: number) {
    if (!validThread(thread)) return;
    try {
      const pos = this.db.one<Position>("history", `SELECT next_rollout_byte_offset AS "end",
        next_rollout_ordinal AS next FROM thread_history_projection_state WHERE thread_id=?`, thread);
      if (!pos || !Number.isSafeInteger(pos.end) || pos.end <= 0 || !Number.isSafeInteger(pos.next)) return;
      const hit = this.seen.get(thread);
      if (hit?.turn === turn && hit.end === pos.end && hit.next === pos.next) return hit.until;

      const row = this.db.one<{ rollout_path: string }>("state",
        "SELECT rollout_path FROM threads WHERE id=? AND archived=0", thread);
      if (!row?.rollout_path) return;
      const parent = join(this.db.home, "sessions");
      const source = nativePath(row.rollout_path);
      if (!normalPath(source).startsWith(normalPath(parent) + "/")) return;
      const path = realpathSync.native(source);
      const root = realpathSync.native(parent);
      if (!normalPath(path).startsWith(normalPath(root) + "/") || !basename(path).endsWith(thread + ".jsonl")) return;
      const size = Math.min(8192,pos.end);
      const data = Buffer.allocUnsafe(size);
      const file = openSync(path,"r");
      try {
        if (readSync(file,data,0,size,pos.end-size) !== size) return;
      } finally { closeSync(file); }
      // Cache only the numeric cursor and deadline, never file contents or a file handle.
      const until = pendingSleep(data,pos.next,start);
      this.seen.delete(thread);
      this.seen.set(thread,{...pos,turn,until});
      if (this.seen.size > 16) this.seen.delete(this.seen.keys().next().value!);
      return until;
    } catch { return; } // Fall back to the ordinary duration on older or busy stores.
  }
}
