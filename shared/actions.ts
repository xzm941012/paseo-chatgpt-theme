import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// The high-level plugin handles expose workspace titles, but not agent names or read flags.
const id = z.string().min(1).max(4096);
export const sidebarAction = defineRpc({
  name: "sidebar.action",
  input: z.discriminatedUnion("action", [
    z.object({ action: z.literal("rename"), hostId: id, agentId: id, name: z.string().trim().min(1).max(200) }),
    z.object({ action: z.literal("read"), hostId: id, workspaceId: id, read: z.boolean() }),
    z.object({ action: z.literal("labels"), hostId: id }),
  ]),
  output: z.object({ labels: z.array(z.string()).optional() }),
});
