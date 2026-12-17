import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const bytes = buildSync({
  stdin: {
    contents: 'export * from "./server/media";export * from "./shared/media";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
}).outputFiles[0].contents;
const { normalizeMedia, mediaChunk, block } = await import(
  "data:text/javascript;base64," + Buffer.from(bytes).toString("base64")
);
test("local media paths including file URLs", () => {
  assert.equal(normalizeMedia('"D:\\短片 01.MP4"'), "D:/短片 01.MP4");
  assert.equal(normalizeMedia("file:///C:/a%20b.png"), "C:/a b.png");
  for (const bad of [
    "abc.png",
    "https://site/file.mp4",
    "file://remote/file.mp4",
    "//share/a.png",
    "D:/x.exe",
    "/tmp/img.png\n2.mp4",
  ])
    assert.equal(normalizeMedia(bad), "");
});
test("ordered chunks, version checks and rejection of non-media", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-check-"));
  try {
    const p = path.join(root, "图 片.jpg"),
      a = Buffer.alloc(block + 31, 32);
    fs.writeFileSync(p, a);
    const first = await mediaChunk({ path: p, offset: 0 }),
      input = { path: p, offset: block, revision: first.revision };
    const last = await mediaChunk(input);
    assert.deepEqual(
      Buffer.concat([first, last].map((r) => Buffer.from(r.data, "base64"))),
      a,
    );
    fs.appendFileSync(p, "x");
    await assert.rejects(mediaChunk(input));
    for (const name of [
      "//remote/share/a.jpg",
      path.join(root, "x.txt"),
      "C:/foo.mp4:abc.mp4",
    ])
      await assert.rejects(mediaChunk({ path: name, offset: 0 }));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
