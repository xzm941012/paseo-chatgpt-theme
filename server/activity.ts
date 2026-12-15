import { SleepCache } from "./sleep";
import type { ClockSample } from "../shared/activity";
import { validThread } from "../shared/codex";
import type { Stores } from "./sqlite";
import type { Local } from "./local";

type Turn = { turn_id: string; root_turn_id: string | null; status: string; start: number };
type Timing = { started: number; until?: number };
type Push = (event: { sample: ClockSample | null }) => Promise<void>;
export function sample(t: Timing, now = Date.now()): ClockSample {
  const elapsed = Math.max(0, now - t.started);
  return t.until && t.until > now ? { elapsed, remaining: t.until - now } : { elapsed };
}

// Use indexed turn metadata and check for a pending wait only at a new committed position.
export class Activity {
  private sleep: SleepCache;
  constructor(private db: Stores) { this.sleep = new SleepCache(db); }
  private turn(thread: string, root?: string) {
    return this.db.one<Turn>("history", `SELECT t.turn_id,t.root_turn_id,t.status,
      coalesce(i.created_at_ms,t.started_at*1000) AS start FROM thread_turns AS t
      LEFT JOIN thread_items AS i ON i.thread_id=t.thread_id AND i.turn_id=t.turn_id AND i.item_id=t.first_user_item_id
      WHERE t.thread_id=? ` + (root ? "AND t.turn_id=?" : "ORDER BY t.rollout_ordinal DESC LIMIT 1"),
      thread, ...(root ? [root] : []));
  }
  timing(thread: string, now = Date.now()): Timing | undefined {
    if (!this.db.has("history")) return;
    const latest = this.turn(thread);
    if (latest?.status !== "inProgress") return;
    const origin = latest.root_turn_id && latest.root_turn_id !== latest.turn_id
      ? this.turn(thread, latest.root_turn_id) : latest;
    const started = origin?.start || latest.start;
    if (!(started > 0)) return;
    // A completed, cancelled or superseded sleep never leaves a stale countdown.
    const item = this.db.one<{ until: number | null }>("history", `SELECT CASE
      WHEN item_type='sleep' AND completed_at_ms IS NULL THEN
        coalesce(started_at_ms,created_at_ms)+json_extract(item_json,'$.durationMs') END AS until
      FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal DESC LIMIT 1`, thread, latest.turn_id);
    const until = item?.until ?? this.sleep.until(thread,latest.turn_id,latest.start);
    return until && until > now ? { started, until } : { started };
  }
  // Used for a desktop-owned, read-only conversation. It needs no Paseo import or writer.
  desktop(thread: string) {
    try {
      const row = this.db.one<{ reasoning_effort: string }>("state",
        "SELECT reasoning_effort FROM threads WHERE id=? AND archived=0", thread);
      if (row?.reasoning_effort === "persistent") return this.timing(thread);
    } catch { /* Older Codex databases may not expose turn or sleep metadata. */ }
  }
  watch(local: Local, input: { hostId: string; agent: string }, signal: AbortSignal, push: Push) {
    if (input.hostId !== local.info.serverId || signal.aborted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previous = "", thread = "", refetch = 0, start = 0, version = -1;
    let observed: Timing | undefined;
    let grace = 2;
    const poll = async () => {
      if (signal.aborted) return;
      let delay = 1200;
      try {
        const now = Date.now();
        // fetchAgent reads one daemon snapshot. It never opens, refreshes or resumes the provider.
        if (now >= refetch) {
          const client = await local.connect(input.hostId);
          if (signal.aborted) return;
          const a = (await client.fetchAgent(input.agent))?.agent;
          if (signal.aborted) return;
          if (!a || a.id !== input.agent || a.provider !== "codex" || a.background || a.internal ||
            a.archivedAt || a.status !== "running" || (a.effectiveThinkingOptionId ?? a.thinkingOptionId) !== "persistent") {
            // An initial stale idle snapshot may briefly trail the phone's running
            // event. Don't clear a live anchor until confirmed. A real native idle
            // event removes the pill immediately and cancels this retry.
            if (!previous && a?.id === input.agent && (a.status === "idle" || a.status === "initializing") &&
                a.provider === "codex" && !a.archivedAt && !a.internal && !a.background &&
                a.thinkingOptionId === "persistent" && !signal.aborted && grace-- > 0) {
              timer = setTimeout(poll, 480);
              return;
            }
            await push({ sample: null });
            return;
          }
          const session = a.persistence?.sessionId;
          thread = validThread(session) ? session : "";
          start = Date.parse(a.activeTurn?.startedAt ?? a.lastUserMessageAt ?? "") || 0;
          refetch = now + (thread && start ? 30_000 : 1500);
          version = -1;
          observed = undefined;
        }
        if (thread && this.db.has("history")) {
          try {
            const next = this.db.one<{ data_version: number }>("history","PRAGMA data_version")?.data_version;
            if (next !== version || (observed?.until && observed.until <= now)) {
              observed = this.timing(thread, now);
              if (observed && start && observed.started < start - 3000) {
                // A continuation belongs to its original turn, but a stale row must not win a race.
                const latest = this.turn(thread);
                if (!latest?.root_turn_id || latest.root_turn_id === latest.turn_id) observed = undefined;
              }
              version = next ?? -1;
            }
          } catch { /* Fall back to the live daemon timestamp. */ }
        }
        const started = observed && (!start || Math.abs(observed.started - start) >= 1000) ? observed.started : start;
        const until = observed?.until;
        const key = started + "/" + (until ?? "");
        if (started && key !== previous && !signal.aborted) {
          await push({ sample: sample({ started, until }) });
          previous = key;
        }
        if (!started) delay = 500;
      } catch { refetch = 0; delay = 3000; }
      if (!signal.aborted) timer = setTimeout(poll, delay);
    };
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    void poll();
  }
}
