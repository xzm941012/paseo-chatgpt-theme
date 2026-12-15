import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createLeanHostClient, type DaemonClientCore } from "@getpaseo/client/node/lean";
import { paseoHome } from "./sqlite";

export function hostInfo(home = paseoHome) {
  const { listen, pid, serverId } = JSON.parse(readFileSync(join(home, "paseo.pid"), "utf8"));
  if (typeof listen !== "string" || !/^127\.0\.0\.1:\d+$/.test(listen) ||
    !Number.isSafeInteger(pid) || pid < 1 || !serverId || typeof serverId !== "string") {
    throw new Error("本机 Paseo 连接不可用");
  }
  return { listen, pid: pid as number, serverId };
}

// Fixed loopback destination, never supplied by a plugin caller. Reuse one authenticated transport.
export class Local {
  private client?: DaemonClientCore;
  private pending?: Promise<DaemonClientCore>;
  constructor(public readonly info: ReturnType<typeof hostInfo>) {}
  async connect(hostId: string) {
    if (hostId !== this.info.serverId) throw new Error("会话所属主机已变更");
    if (this.client?.getConnectionState().status === "connected") return this.client;
    return this.pending ??= this.start().finally(() => { this.pending = undefined; });
  }
  private async start() {
    const old = this.client;
    if (old) await old.close().catch(() => {});
    const client = createLeanHostClient(this.info.listen, {
      clientId: randomUUID(), clientType: "cli", connectTimeoutMs: 5000, reconnect: { enabled: false },
    });
    this.client = client;
    try {
      await client.connect();
      if (client.getLastServerInfoMessage()?.serverId !== this.info.serverId) throw new Error("主机已变更");
      return client;
    } catch (error) {
      await client.close().catch(() => {});
      throw error;
    }
  }
  async close() { await this.client?.close(); }
}
