import { realpath, open, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { block, mediaType } from "../shared/media";
function check(p: string) {
  if (
    !isAbsolute(p) ||
    !mediaType(p) ||
    /^[\\/]{2}|[\x00-\x1f]/.test(p) ||
    p.replace(/^[a-z]:[\\/]/i, "").includes(":") ||
    /(?:^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p)
  )
    throw Error("请选择本机媒体文件");
}
export async function mediaChunk({
  path,
  offset,
  revision,
}: {
  path: string;
  offset: number;
  revision?: string;
}) {
  check(path);
  const p = await realpath(path);
  check(p);
  if (mediaType(p) !== mediaType(path) || !(await stat(p)).isFile())
    throw Error("无法打开此文件");
  const f = await open(p, "r");
  try {
    const st = await f.stat(),
      size = st.size,
      key = [size, st.mtimeMs, st.ino].join("-");
    if (
      !st.isFile() ||
      !size ||
      offset >= size ||
      offset % block ||
      ((offset || revision) && revision !== key)
    )
      throw Error("文件已变化，请重新打开");
    if (size > 1024 ** 3) throw Error("超过 1 GB");
    const bytes = Buffer.alloc(Math.min(block, size - offset));
    const { bytesRead } = await f.read(bytes, 0, bytes.length, offset);
    if (bytesRead !== bytes.length) throw Error("读取不完整");
    return { size, revision: key, data: bytes.toString("base64") };
  } finally {
    await f.close();
  }
}
