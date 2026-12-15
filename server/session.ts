import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import type { DaemonClientCore } from "@getpaseo/client/node/lean";
import type { Reply, Request } from "../shared/codex";
import type { Entry } from "./catalog";
import { Feed } from "./feed";
import { Activity, sample } from "./activity";
import { History } from "./history";
import { Local } from "./local";
import { Stores } from "./sqlite";
import { WriterProbe, type Owner, type Stamp } from "./writer";

export type NativeAgent = Awaited<ReturnType<DaemonClientCore["importAgent"]>>;
type Challenge = { thread: string; cwd: string; agent?: string; stamp: Stamp; turns: string; expires: number };
const error = (notice: string): Reply => ({ kind: "error", notice });
const changed = () => error("会话占用已变化，请重新检查后再操作。");
const available = async (cwd: string) => !!cwd && isAbsolute(cwd) && !!(await stat(cwd).catch(() => null))?.isDirectory();
const needsWriter = (e: unknown) => /active writer|thread-store conflict|already locked/i.test(String(e));
export function busy(a: NativeAgent) {
  return a.status === "running" || a.status === "initializing" || !!a.activeTurn ||
    !!a.pendingPermissions?.length || a.attentionReason === "permission" || (a.backgroundWork?.count ?? 0) > 0;
}
function matches(a: NativeAgent | undefined, id: string, thread: string): a is NativeAgent {
  return !!a && a.id === id && a.provider === "codex" && !a.archivedAt && !a.background && !a.internal &&
    a.persistence?.sessionId === thread;
}

export class Sessions {
  readonly feed: Feed;
  readonly activity: Activity;
  private history: History;
  private probe: WriterProbe;
  private tokens = new Map<string, Challenge>();
  private mutations = new Map<string, { op: string; result: Promise<Reply> }>();
  private released = new Set<string>();
  constructor(private local: Local, private db = new Stores()) {
    this.activity = new Activity(db);
    this.history = new History(db);
    this.feed = new Feed(db, local.info.serverId);
    this.probe = new WriterProbe(db.home, local.info.pid);
  }
  async close() {
    this.feed.close();
    this.probe.close();
    this.tokens.clear();
    await this.local.close();
  }
  private connect() { return this.local.connect(this.feed.hostId); }
  async request(input: Request): Promise<Reply> {
    if (input.hostId !== this.feed.hostId) return error("主机不匹配，请重新连接。");
    try {
      if (input.op === "project") {
        const folder = (await this.feed.snapshot()).projects.find(p => p.id === input.project);
        const cwd = folder?.roots[0];
        if (!cwd || !await available(cwd)) return error("项目目录不存在或当前不可访问。");
        const result = await (await this.connect()).addProject(cwd);
        return result.project ? { kind: "project", project: result.project.projectId } : error("项目暂时无法在 Paseo 打开。");
      }
      if (input.op === "status") return await this.status(input.agent);
      if (input.op === "read") return await this.run(input);
      const pending = this.mutations.get(input.thread);
      if (pending) return input.op === "open" && pending.op === "open" ? await pending.result : error("会话正在切换，请稍候。");
      const job = this.run(input);
      this.mutations.set(input.thread, { op: input.op, result: job });
      try { return await job; } finally { this.mutations.delete(input.thread); }
    } catch {
      return error("暂时无法读取会话，请稍后重试。");
    }
  }
  watch(input: { hostId: string; agent: string } | { hostId: string; thread: string; known?: string },
    signal: AbortSignal, push: (r: Reply) => Promise<void>) {
    if (input.hostId !== this.feed.hostId) return;
    let last = "", signature = "", checked = 0;
    let known = "known" in input ? input.known : undefined;
    let timer: ReturnType<typeof setTimeout>;
    const viewing = "thread" in input;
    const poll = async () => {
      if (signal.aborted) return;
      try {
        const thread = viewing ? input.thread : this.feed.links.byAgent.get(input.agent)?.thread;
        let marker = "";
        if (thread) {
          const lock = await stat(join(this.db.home, "thread-writer-locks", thread + ".lock")).catch(() => null);
          const phase = viewing && this.history.lastTurn(thread)?.status === "inProgress" ? this.activity.desktop(thread) : undefined;
          marker = [thread, lock?.birthtimeMs, lock?.ino, this.history.version(thread), phase?.started, phase?.until].join(":");
        }
        // A periodic recheck accounts for a crashed writer that left the same file behind.
        if (marker !== signature || Date.now() - checked > (viewing ? 7000 : 20_000)) {
          const result = viewing
            ? await this.request({ op: "read", hostId: input.hostId, thread: input.thread, known })
            : await this.status(input.agent);
          signature = marker; checked = Date.now();
          const next = result.version ?? JSON.stringify(result);
          if (!signal.aborted && (result.kind !== "unchanged" || !!result.version) && next !== last) {
            await push(result);
            last = next; known = result.version;
          }
        }
      } catch { /* A busy or not-yet-created index is retried without sending a client error. */ }
      if (!signal.aborted) timer = setTimeout(poll, viewing ? 1100 : 2200);
    };
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    void poll();
  }
  private async status(agent: string): Promise<Reply> {
    const snapshot = await this.feed.snapshot();
    const link = this.feed.links.byAgent.get(agent);
    if (!link || link.hidden) return { kind: "none" };
    const entry = snapshot.threads.get(link.thread);
    if (!entry || entry.row.agent !== agent) return { kind: "none" };
    const owner = await this.probe.inspect(link.thread);
    const hasChanges = (owner.kind === "free" || owner.kind === "paseo") && this.history.changed(link.thread, agent);
    if (owner.kind !== "external" && owner.kind !== "unknown" && !hasChanges) return { kind: "none" };
    return { kind: "reader", agent, thread: link.thread, title: entry.row.title,
      owner: owner.kind === "external" ? "external" : hasChanges ? "free" : "unknown", changed: hasChanges };
  }
  private reader(entry: Entry, writer: Owner, before?: number, known?: string, notice?: string): Reply {
    const { id: thread, agent, title } = entry.row;
    const owner = writer.kind === "external" || writer.kind === "paseo" || writer.kind === "free" ? writer.kind : "unknown";
    const mark = this.history.version(thread);
    const busy = this.history.lastTurn(thread)?.status === "inProgress";
    const phase = busy && (owner === "external" || owner === "paseo") ? this.activity.desktop(thread) : undefined;
    const identity = [owner,agent,mark].join("|") + "|";
    const version = identity + [phase?.started,phase?.until].join("|");
    if (mark && !notice && !before && known?.startsWith(identity)) {
      // Sleep transitions or a restored client clock do not require another page of messages.
      if (phase || known !== version) return { kind: "unchanged", version, ...(phase ? { activity:sample(phase) } : {}) };
      return { kind: "unchanged" };
    }
    const page = this.history.page(thread, before);
    return { kind: "reader", thread, title, owner, version, ...page, ...(agent ? { agent } : {}),
      ...(notice ? { notice } : {}), busy, ...(phase ? { activity: sample(phase) } : {}) };
  }
  private turnState(stamp: Stamp) {
    return JSON.stringify(stamp[2].map(t => {
      const turn = this.history.lastTurn(t);
      return [turn?.turn_id, turn?.status];
    }));
  }
  private prepare(entry: Entry, writer: Owner): Reply {
    const { id:thread,agent } = entry.row;
    if (writer.kind !== "external" || !writer.stamp) return changed();
    const now = Date.now();
    for (const [key, value] of this.tokens) if (value.expires < now || value.thread === thread) this.tokens.delete(key);
    if (this.tokens.size >= 32) return error("已有多个操作等待确认，请稍后重试。");
    const token = randomUUID();
    const stamp = writer.stamp;
    this.tokens.set(token, { thread, agent, cwd:entry.cwd, stamp, turns: this.turnState(stamp), expires: now + 25_000 });
    return { kind: "confirm", token, count: stamp[2].length, active: this.history.active(stamp[2]).length };
  }
  private async run(input: Exclude<Request, { op: "project" | "status" }>): Promise<Reply> {
    const thread = input.thread;
    // Reject invalid or expired confirmations before a disk walk or lock enumeration.
    const ticket = input.op === "take" ? this.tokens.get(input.token) : undefined;
    if (input.op === "take") {
      this.tokens.delete(input.token);
      if (!ticket || ticket.thread !== thread || ticket.expires <= Date.now()) return changed();
    }
    // Overlap independent read-only work. The final process handle and lock set are
    // verified again inside the helper before any termination.
    const [entry,owner] = await Promise.all([
      ticket ? this.feed.forHandoff(thread,ticket.agent) :
        this.feed.snapshot(input.op === "release").then(s => s.threads.get(thread)),
      this.probe.inspect(thread, undefined, input.op === "release" || input.op === "prepare"),
    ]);
    if (!entry) return error("会话已移除、已归档或索引尚未更新。");
    if (input.op === "read") return this.reader(entry, owner, input.before, input.known);
    if (input.op === "prepare") return this.prepare(entry, owner);
    if (input.op === "release") return this.release(entry, owner, input.agent);
    if (input.op === "take") {
      if (!ticket || ticket.expires <= Date.now() || owner.kind !== "external" ||
        ticket.agent !== entry.row.agent || ticket.cwd !== entry.cwd ||
        (owner.stamp && JSON.stringify(ticket.stamp) !== JSON.stringify(owner.stamp))) return changed();
      // Fail before releasing the writer if Paseo cannot take the handoff.
      const [accessible,c] = await Promise.all([available(entry.cwd),this.connect()]);
      if (!accessible) return error("会话目录不可访问，未停止 Codex。");
      const agent = entry.row.agent;
      if (agent) {
        const a = (await c.fetchAgent(agent))?.agent;
        if (!matches(a, agent, thread) || busy(a)) return changed();
      }
      if (ticket.expires < Date.now() || ticket.turns !== this.turnState(ticket.stamp)) return changed();
      const ended = await this.probe.inspect(thread, ticket.stamp);
      if (ended.kind !== "released") return changed();
      // Do not scan every agent again or re-read message bodies: this handoff needs
      // exactly one native refresh (or import). Recheck busy state and ownership together.
      try {
        const [after,current] = await Promise.all([this.probe.inspect(thread),agent ? c.fetchAgent(agent) : undefined]);
        if (after.kind !== "free") return this.reader(entry, after, undefined, undefined, "其他客户端已重新占用，仍可只读查看。");
        if (agent) {
          if (!matches(current?.agent,agent,thread) || busy(current.agent)) return changed();
          return await this.refresh(entry,c,agent);
        }
        return await this.importThread(entry,c);
      } catch (err) { return this.recover(entry,err,true); }
    }
    if (owner.kind === "external" || owner.kind === "unknown") return this.reader(entry, owner);
    if (owner.kind === "paseo" && entry.row.agent) return this.resume(entry);
    if (owner.kind !== "free") return this.reader(entry, owner);
    return this.resume(entry);
  }

  private async release(entry: Entry, owner: Owner, agent: string): Promise<Reply> {
    const { id: thread } = entry.row;
    if (entry.row.agent !== agent) return changed();
    if (owner.kind === "free") return { kind: "released", notice: "会话已空闲，可以在 Codex 继续。" };
    if (owner.kind !== "paseo") return error("Paseo 当前未持有这条会话。");
    if (!owner.stamp || owner.stamp[2].length !== 1) return error("此工作进程还持有其他会话，已保留进程。");
    const a = (await (await this.connect()).fetchAgent(agent))?.agent;
    if (!matches(a, agent, thread)) return changed();
    if (busy(a) || this.history.lastTurn(thread)?.status === "inProgress")
      return error("会话还有任务、后台工作或待确认请求。请先完成或停止任务。");
    // closeItems archives both the Paseo agent and its native thread. Release the exclusive
    // idle worker instead. Never terminate the daemon, any sibling, or a shared worker.
    const ended = await this.probe.inspect(thread, owner.stamp);
    if (ended.kind !== "released") return changed();
    this.released.add(thread);
    const after = await this.probe.inspect(thread);
    if (after.kind !== "free" && after.kind !== "external") return error("尚未确认写锁释放，请重新查看。");
    return { kind: "released", notice: "已释放这条会话，可以在 Codex 继续。" };
  }

  private async importThread(entry:Entry,client:DaemonClientCore):Promise<Reply> {
    const thread=entry.row.id;
    const imported = await client.importAgent({ providerId:"codex", providerHandleId:thread, cwd:entry.cwd });
    if (!matches(imported, imported.id, thread)) return error("Paseo 返回的会话与当前选择不匹配。");
    this.feed.invalidate(true);
    return {kind:"open",agent:imported.id,...(imported.workspaceId ? {workspace:imported.workspaceId} : {})};
  }

  private async refresh(entry:Entry,client:DaemonClientCore,agent:string):Promise<Reply> {
    const status = await client.refreshAgent(agent);
    this.released.delete(entry.row.id);
    if (status.historyDiverged) return this.reader(entry, await this.probe.inspect(entry.row.id), undefined, undefined,
      "两端历史已分叉，已保留原记录。当前只读显示 Codex 历史。");
    return { kind:"open",agent,refreshed:true };
  }

  private async resume(entry: Entry): Promise<Reply> {
    const { id:thread,agent } = entry.row;
    try {
      if (!agent) {
        const [ok,snapshot] = await Promise.all([available(entry.cwd),this.feed.snapshot(true)]);
        if (!ok) return this.reader(entry,{kind:"free"},undefined,undefined,"原目录不可用，可只读查看。");
        const fresh = snapshot.threads.get(thread);
        if (!fresh) return changed();
        if (fresh.row.agent) return this.resume(fresh);
        return await this.importThread(fresh,await this.connect());
      }
      if (!this.released.has(thread) && !this.history.changed(thread,agent)) return {kind:"open",agent};
      const client=await this.connect();
      const [state,writer] = await Promise.all([client.fetchAgent(agent),this.probe.inspect(thread)]);
      const a=state?.agent;
      if (!matches(a,agent,thread)) return changed();
      if (busy(a)) return {kind:"open",agent};
      if (writer.kind !== "free" && writer.kind !== "paseo") return this.reader(entry,writer);
      if (writer.kind === "paseo" && !this.history.changed(thread,agent)) return {kind:"open",agent};
      return await this.refresh(entry,client,agent);
    } catch (err) { return this.recover(entry,err,false); }
  }

  private async recover(entry:Entry,err:unknown,takeover:boolean):Promise<Reply> {
    const { id:thread,agent }=entry.row;
      if (!agent && /already imported/i.test(String(err))) {
        const newest = (await this.feed.snapshot(true)).threads.get(thread);
        if (newest?.row.agent) return { kind: "open", agent: newest.row.agent };
      }
      const current = await this.probe.inspect(thread);
      return this.reader(entry, current, undefined, undefined, needsWriter(err) ? "会话正在其他进程中使用。" :
        takeover ? "原进程已释放，但 Paseo 未能续接。可重试，记录仍在。" : "Paseo 暂时无法续接，可先只读查看。");
  }
}
