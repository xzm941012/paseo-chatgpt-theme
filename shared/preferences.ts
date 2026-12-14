import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const preferences = defineSettings({
  id: "sidebar-layout",
  scope: "device",
  version: 1,
  schema: z.object({
    hostId: z.string().nullable().default(null),
    expandedProjects: z.array(z.string()).default([]),
    view: z.enum(["projects", "recent"]).default("projects"),
    showStatus: z.boolean().default(true),
  }),
});
