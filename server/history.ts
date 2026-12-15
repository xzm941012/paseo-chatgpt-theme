import { openSync, closeSync, fstatSync, readSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { normalPath, Stores } from "./sqlite";
import type { Chat } from "../shared/codex";

const PAGE = 36;
const MAX_TEXT = 32_000;
const MAX_PAGE = 72_000;
type Message = Chat & { id: string; time: number; turn?: string };
type Item = { id?: string; type: string; text?: string; message?: string; content?: Array<{ type: string; text?: string }> };
type Turn = { turn_id: string; status: string; rollout_ordinal: number; started_at: number };
type RecordRow = { rollout_ordinal: number; created_at_ms: number; turn_id: string; item_json: string };

function textOf(item: Item) {
  if (typeof item.text === "string") return item.text;
  if (typeof item.message === "string") return item.message;
  if (!Array.isArray(item.content)) return "";
  return item.content.map(c => {
    switch (c.type) {
      case "text": case "Text": return c.text ?? "";
      case "image": case "localImage": return "［图片］";
      case "file": return "［文件］";
      default: return "";
    }
  }).filter(Boolean).join("\n");
}

// Only the user's own input and visible assistant messages. No tool, reasoning, system or developer items.
function message(item: Item, key: number, time: number, turn?: string): Message | null {
  const role = ["userMessage", "UserMessage", "user_message"].includes(item.type) ? "user" :
    ["agentMessage", "AgentMessage", "agent_message"].includes(item.type) ? "assistant" : null;
  if (!role) return null;
  const text = textOf(item).trim();
  return text ? { id: item.id || "", key, time, role, text, turn } : null;
}
function visible(row: RecordRow) {
  return message(JSON.parse(row.item_json), row.rollout_ordinal, row.created_at_ms, row.turn_id);
}
const normalize = (s: string) => s.replace(/\r\n/g, "\n").trim();

export class History {
  constructor(private db: Stores) {}
  lastTurn(thread: string) {
    if (!this.db.has("history")) return;
    return this.db.one<Turn>("history", `SELECT turn_id,status,rollout_ordinal,started_at FROM thread_turns
      WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1`, thread);
  }
  active(ids: string[]) {
    return ids.filter(id => this.lastTurn(id)?.status === "inProgress");
  }
  private indexed(thread: string, before: number, limit: number) {
    if (!this.db.has("history")) return [];
    return this.db.rows<RecordRow>("history", `SELECT rollout_ordinal,created_at_ms,turn_id,item_json
      FROM thread_items WHERE thread_id=? AND rollout_ordinal<? AND item_type IN ('userMessage','agentMessage')
      ORDER BY rollout_ordinal DESC LIMIT ?`, thread, before, limit).map(visible).filter((m): m is Message => !!m);
  }
  version(thread: string) {
    const turn = this.lastTurn(thread);
    if (!turn) return "";
    const marker = this.db.one<{ seq: number; rev: number }>("history",
      `SELECT rollout_ordinal seq,updated_at_ordinal rev FROM thread_items
        WHERE thread_id=? AND item_type IN ('userMessage','agentMessage') ORDER BY rollout_ordinal DESC LIMIT 1`, thread);
    return [turn.turn_id, turn.status, marker?.seq ?? 0, marker?.rev ?? 0].join("/");
  }
  // Legacy rollouts without a projection. Read backwards in bounded pages under CODEX_HOME only.
  private legacy(thread: string, before?: number) {
    const result = this.db.one<{ rollout_path: string }>("state",
      "SELECT rollout_path FROM threads WHERE id=? AND archived=0", thread);
    if (!result) return { rows: [] as Message[] };
    const path = realpathSync(result.rollout_path);
    const root = normalPath(realpathSync(join(this.db.home, "sessions"))) + "/";
    if (!normalPath(path).startsWith(root) || !basename(path).endsWith(thread + ".jsonl")) return { rows: [] as Message[] };
    const fd = openSync(path, "r");
    try {
      const end = Math.min(before ?? Infinity, fstatSync(fd).size);
      const start = Math.max(0, end - 2 * 1024 * 1024);
      const data = Buffer.alloc(end - start);
      readSync(fd, data, 0, data.length, start);
      let pos = data.length;
      const rows: Message[] = [];
      while (pos > 0 && rows.length <= PAGE) {
        const from = pos <= 1 ? 0 : data.lastIndexOf(10, pos - 2) + 1;
        if (from === 0 && start) break;
        if (data.subarray(from, Math.min(pos, from + 160)).includes('"event_msg"')) {
          try {
            const event = JSON.parse(data.toString("utf8", from, pos));
            if (event.type === "event_msg") {
              const p = event.payload;
              const row = message(p.type === "item_completed" ? p.item : p, start + from, Date.parse(event.timestamp));
              if (row) rows.push(row);
            }
          } catch { /* Partial last line during a write. */ }
        }
        pos = from;
      }
      return { rows, next: start > 0 ? start + (pos === data.length ? 0 : pos) : undefined };
    } finally { closeSync(fd); }
  }
  page(thread: string, before?: number): { messages: Chat[]; before?: number } {
    const indexed = this.lastTurn(thread) !== undefined;
    const { rows, next } = indexed
      ? { rows: this.indexed(thread, before ?? Number.MAX_SAFE_INTEGER, PAGE + 1), next: undefined }
      : this.legacy(thread, before);
    const messages: Chat[] = [];
    let chars = 0;
    for (const row of rows) {
      if (messages.length >= PAGE || chars >= MAX_PAGE) break;
      const text = row.text.length > MAX_TEXT ? row.text.slice(0, MAX_TEXT) + "\n［长消息已截断］" : row.text;
      messages.push({ key: row.key, role: row.role, text });
      chars += text.length;
    }
    const cursor = messages.length < rows.length ? messages.at(-1)?.key : next;
    return { messages: messages.reverse(), ...(cursor ? { before: cursor } : {}) };
  }

  // Without a stored timeline, Paseo itself loads provider history on its first read.
  // Never use file mtime as proof of a new turn. Metadata and token accounting touch the same files.
  changed(thread: string, agent: string) {
    if (!this.db.has("paseo")) return false;
    const previous = this.db.rows<{ row: string; turn_id: string | null }>("paseo", `SELECT row,turn_id FROM timeline_rows
      WHERE scope_id=(SELECT id FROM timeline_scopes WHERE agent_id=? AND subagent_id IS NULL)
      AND retired_by IS NULL AND item_type IN ('user_message','assistant_message') ORDER BY seq_start DESC LIMIT 6`, agent);
    if (!previous.length) return false;
    const last = this.indexed(thread, Number.MAX_SAFE_INTEGER, 3)[0];
    if (!last) return false;
    const seen = previous.map(r => ({ ...JSON.parse(r.row), turn: r.turn_id }));
    if (last.id && seen.some(r => r.item.messageId === last.id)) return false;
    const latest = seen[0];
    if (last.role === "user" && latest.item.type === "user_message" &&
      normalize(latest.item.text || "") === normalize(last.text) && last.time <= Date.parse(latest.timestamp) + 1500) return false;
    if (last.turn && latest.turn === last.turn && latest.item.type === "assistant_message" && last.role === "user") return false;
    // Imported timelines retain Codex IDs. A later message, or a known previous message
    // earlier in the Codex projection, proves an append even when timestamps were rewritten.
    if (last.time > Date.parse(latest.timestamp) + 1000) return true;
    const ids = seen.map(r => r.item.messageId).filter(Boolean);
    if (!ids.length) return false;
    return !!this.db.one("history", `SELECT 1 FROM thread_items WHERE thread_id=? AND rollout_ordinal<?
      AND item_id IN (` + ids.map(() => "?").join(",") + ") LIMIT 1", thread, last.key, ...ids);
  }
}
