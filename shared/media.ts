import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
export const kinds: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
};
export function mediaType(path: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return ext && Object.prototype.hasOwnProperty.call(kinds, ext)
    ? kinds[ext]
    : null;
}
export const block = 192 * 1024;
export const mediaRpc = defineRpc({
  name: "media.chunk",
  input: z.object({
    hostId: z.string().min(1).max(256),
    path: z.string().min(1).max(4096),
    offset: z
      .number()
      .int()
      .nonnegative()
      .max(1024 ** 3),
    revision: z.string().max(120).optional(),
  }),
  output: z.object({
    size: z.number(),
    revision: z.string(),
    data: z.string(),
  }),
});
export function normalizeMedia(raw: string) {
  let path = raw
    .trim()
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/\\/g, "/");
  if (/^file:\/\/(localhost)?\//i.test(path)) {
    try {
      path = decodeURIComponent(path.replace(/^file:\/\/(localhost)?/i, ""));
    } catch {
      return "";
    }
  }
  path = path.replace(/^\/([a-z]:\/)/i, "$1");
  return /^(?:[a-z]:\/|\/(?!\/))/i.test(path) &&
    !/[\x00-\x1f]/.test(path) &&
    mediaType(path)
    ? path
    : "";
}
