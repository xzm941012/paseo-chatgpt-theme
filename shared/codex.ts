import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { clockSample } from "./activity";
import { z } from "zod";

const id = z.string().min(1).max(256);
const uuid = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const folder = z.object({ id, name: z.string(), roots: z.array(z.string()) });
const summary = z.object({
  id: uuid, title: z.string(), at: z.number(), project: id.optional(),
  named: z.boolean().optional(), pinned: z.number().optional(), agent: id.optional(),
});
export type Folder = z.infer<typeof folder>;
export type Summary = z.infer<typeof summary>;
export const catalog = defineSubscription({
  name: "codex.catalog",
  input: z.object({ since: uuid.optional() }),
  event: z.object({
    hostId: id, reset: z.boolean().optional(), projects: z.array(folder).optional(),
    rows: z.array(summary), remove: z.array(id).optional(), done: z.boolean().optional(),
    warning: z.string().optional(), begin: z.boolean().optional(), revision: uuid.optional(),
  }),
});
export type CatalogEvent = z.infer<typeof catalog.event>;
const target = { hostId: id, thread: uuid };
const chat = z.object({ key: z.number(), role: z.enum(["user", "assistant"]), text: z.string() });
export type Chat = z.infer<typeof chat>;
export const bridge = defineRpc({
  name: "codex.session",
  input: z.discriminatedUnion("op", [
    z.object({ op: z.literal("open"), ...target }),
    z.object({ op: z.literal("read"), ...target, before: z.number().int().nonnegative().optional(), known: z.string().max(200).optional() }),
    z.object({ op: z.literal("prepare"), ...target }),
    z.object({ op: z.literal("take"), ...target, token: uuid }),
    z.object({ op: z.literal("release"), ...target, agent: id }),
    z.object({ op: z.literal("project"), hostId: id, project: id }),
    z.object({ op: z.literal("status"), hostId: id, agent: id }),
  ]),
  output: z.object({
    kind: z.enum(["open", "reader", "confirm", "released", "project", "unchanged", "none", "error"]),
    thread: uuid.optional(), agent: id.optional(), workspace: id.optional(), project: id.optional(),
    title: z.string().optional(), notice: z.string().optional(),
    owner: z.enum(["external", "paseo", "free", "unknown"]).optional(),
    messages: z.array(chat).optional(), before: z.number().optional(), version: z.string().optional(),
    token: uuid.optional(), count: z.number().optional(), active: z.number().optional(),
    activity: clockSample.optional(), busy: z.boolean().optional(), changed: z.boolean().optional(), refreshed: z.boolean().optional(),
  }),
});
export type Request = z.infer<typeof bridge.input>;
export type Reply = z.infer<typeof bridge.output>;
export const validThread = (value: unknown): value is string => typeof value === "string" && uuid.safeParse(value).success;

export const readerWatch = defineSubscription({
  name: "codex.reader",
  input: z.object({ ...target, known: z.string().max(200).optional() }),
  event: bridge.output,
});
