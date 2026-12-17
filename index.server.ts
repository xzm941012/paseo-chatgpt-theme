/// <reference types="node" />
import { mediaRpc } from "./shared/media";
import { mediaChunk } from "./server/media";
import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sidebarAction } from "./shared/actions";
import { readerWatch, bridge, catalog } from "./shared/codex";
import { hostInfo, Local } from "./server/local";
import { activity } from "./shared/activity";
import { Sessions } from "./server/session";

const agentWatch = defineSubscription({
  name:"codex.watch",
  input:z.object({hostId:z.string().min(1).max(256),agent:z.string().min(1).max(256)}),
  event:bridge.output,
});

export default function contribute(server: PluginServerContext) {
  // The daemon publishes paseo.pid after loading plugins. Resolve it on first use.
  let local: Local | undefined;
  let sessions: Sessions | undefined;
  const host = () => local ??= new Local(hostInfo());
  const service = () => sessions ??= new Sessions(host());
  server.handle(mediaRpc, input => { if(input.hostId!==host().info.serverId) throw Error("主机不匹配"); return mediaChunk(input); });
  server.handle(catalog, (input, context) => {
    if (context.signal.aborted) return;
    const release = service().feed.subscribe(event => context.push(event), input.since);
    context.signal.addEventListener("abort", release, { once: true });
  });
  server.handle(activity, (input, context) => {
    service().activity.watch(host(), input, context.signal, event => context.push(event));
  });
  // Older, still-open 0.6.0 clients may briefly have this subscription on reconnect.
  server.handle(agentWatch, (input, context) => {
    service().watch(input, context.signal, event => context.push(event));
  });
  server.handle(readerWatch, (input, context) => {
    service().watch(input, context.signal, event => context.push(event));
  });
  server.handle(bridge, input => service().request(input));
  server.handle(sidebarAction, async (input) => {
    const client = await host().connect(input.hostId);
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
  });
  return async () => { if (sessions) await sessions.close(); else await local?.close(); };
}
