/// <reference types="node" />
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createLeanHostClient } from "@getpaseo/client/node/lean";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sidebarAction } from "./shared/actions";

export default function contribute(server: PluginServerContext) {
  server.handle(sidebarAction, async (input) => {
    // A plugin surface may show another host's rows. Never accept an endpoint from the UI.
    const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
    const { listen } = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8"));
    if (typeof listen !== "string" || !/^127\.0\.0\.1:\d+$/.test(listen)) {
      throw new Error("本机 Paseo 连接不可用");
    }
    const client = createLeanHostClient(listen, {
      clientId: randomUUID(), clientType: "cli", connectTimeoutMs: 5000, reconnect: { enabled: false },
    });
    try {
      await client.connect();
      if (client.getLastServerInfoMessage()?.serverId !== input.hostId) {
        throw new Error("请在会话所属主机上使用此操作");
      }
      switch (input.action) {
        case "rename":
          await client.updateAgent(input.agentId, { name: input.name });
          break;
        case "read":
          if (input.read) await client.clearWorkspaceAttention(input.workspaceId);
          else await client.markWorkspaceUnread(input.workspaceId);
          break;
        case "labels":
          return { labels: (await client.listWorkspaceLabels()).labels.map(label => label.name) };
      }
      return {};
    } finally {
      await client.close();
    }
  });
  return () => {};
}
