import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

export const codexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
export const paseoHome = process.env.PASEO_HOME || join(homedir(), ".paseo");

type Named = "state" | "desktop" | "settings" | "history" | "paseo";
export class Stores {
  readonly files: Record<Named, string>;
  constructor(public home = codexHome, public paseo = paseoHome) {
    this.files = {
      state: join(home, "state_5.sqlite"),
      desktop: join(home, "sqlite", "codex.db"),
      settings: join(home, ".codex-global-state.sqlite"),
      history: join(home, "thread_history_1.sqlite"),
      paseo: join(paseo, "paseo.db"),
    };
  }
  private dbs = new Map<Named, DatabaseSync>();
  private database(which: Named) {
    let db = this.dbs.get(which);
    if (!db) {
      db = new DatabaseSync(this.files[which], { readOnly: true, enableDoubleQuotedStringLiterals: false });
      db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=50; PRAGMA cache_size=-1536");
      this.dbs.set(which, db);
    }
    return db;
  }
  has(which: Named) { return existsSync(this.files[which]); }
  rows<T>(which: Named, sql: string, ...params: SQLInputValue[]) {
    return this.database(which).prepare(sql).all(...params) as T[];
  }
  one<T>(which: Named, sql: string, ...params: SQLInputValue[]) {
    return this.database(which).prepare(sql).get(...params) as T | undefined;
  }
  catalogVersion() {
    return (["state", "settings", "desktop"] as const).map(name =>
      this.has(name) ? this.one<{ data_version: number }>(name, "PRAGMA data_version")?.data_version : 0
    ).join("/");
  }
  close() { for (const db of this.dbs.values()) db.close(); this.dbs.clear(); }
}

// Codex persists Win32 extended paths. Paseo also derives a file name from cwd,
// and a literal '?' is not legal there.
export function nativePath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
}

export function normalPath(path: string) {
  return path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
