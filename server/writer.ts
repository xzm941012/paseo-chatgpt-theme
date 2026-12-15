import { setTimeout, clearTimeout } from "node:timers";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { windowsHelper } from "./windows";

export type Stamp = [number, string, string[], "paseo" | "external"];
export type Owner = { kind: "free" | "unknown" | "released" | "changed" } |
  { kind: "external" | "paseo"; stamp?: Stamp };
const unknown: Owner = { kind: "unknown" };

export class WriterProbe {
  private process?: ChildProcessWithoutNullStreams;
  private queue: Array<{ process: ChildProcessWithoutNullStreams; finish(value: Owner): void }> = [];
  private idle?: ReturnType<typeof setTimeout>;
  private stopped = false;
  constructor(private home: string, private daemon: number) {}
  private start() {
    const profile = homedir();
    const exe = [
      join(profile, "AppData/Local/Programs/Python/Python313/python.exe"),
      join(profile, "miniconda3/python.exe"),
      join(profile, "AppData/Local/Programs/Python/Python312/python.exe"),
    ].find(path => existsSync(path));
    if (!exe || process.platform !== "win32") return;
    const child = this.process = spawn(exe, ["-I", "-S", "-X", "utf8", "-u", "-c", windowsHelper, this.home, String(this.daemon)],
      { cwd: profile, windowsHide: true, stdio: "pipe" });
    const failed = () => this.stop(child);
    child.once("error", failed);
    child.once("exit", failed);
    child.stdin.on("error", failed);
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", line => {
      if (this.process !== child) return;
      const item = this.queue.shift();
      try { item?.finish(JSON.parse(line)); } catch { item?.finish(unknown); }
      if (!this.queue.length) this.idle = setTimeout(() => this.stop(child), 90_000);
    });
    return child;
  }
  private stop(child: ChildProcessWithoutNullStreams) {
    if (this.process !== child) return;
    this.process = undefined;
    clearTimeout(this.idle);
    for (const next of this.queue.splice(0)) next.finish(unknown);
    child.stdin.end();
    if (child.exitCode === null && !child.killed) child.kill();
  }
  close() {
    this.stopped = true;
    if (this.process) this.stop(this.process);
  }
  async inspect(thread: string, expected?: Stamp, full = false): Promise<Owner> {
    if (this.stopped) return unknown;
    // A missing file is the common case. Codex still arbitrates any race during resume.
    if (!expected && process.platform === "win32" && !existsSync(join(this.home, "thread-writer-locks", thread + ".lock"))) return { kind: "free" };
    const child = this.process ?? this.start();
    if (!child || this.queue.length > 32) return unknown;
    clearTimeout(this.idle);
    return new Promise(resolve => {
      const timer = setTimeout(() => this.stop(child), 4500);
      this.queue.push({ process: child, finish(value) { clearTimeout(timer); resolve(value); } });
      child.stdin.write(JSON.stringify({ thread, expected, full }) + "\n");
    });
  }
}
