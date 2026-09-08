import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Identity } from "./auth";

type Session = { identity: Identity; expiresAt: number };
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Stores only session-token hashes, never bearer cookies or X access tokens. */
export class SessionStore {
  private readonly db: Database;

  constructor(path = ":memory:") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash TEXT PRIMARY KEY,
        identity TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at);
    `);
  }

  get(token: string): Session | undefined {
    const row = this.db.query<{ identity: string; expires_at: number }, [string]>(
      "SELECT identity, expires_at FROM auth_sessions WHERE token_hash = ?",
    ).get(tokenHash(token));
    return row ? { identity: JSON.parse(row.identity), expiresAt: row.expires_at } : undefined;
  }

  set(token: string, session: Session): void {
    this.db.query("INSERT INTO auth_sessions (token_hash, identity, expires_at) VALUES (?, ?, ?)")
      .run(tokenHash(token), JSON.stringify(session.identity), session.expiresAt);
  }

  delete(token: string): void {
    this.db.query("DELETE FROM auth_sessions WHERE token_hash = ?").run(tokenHash(token));
  }

  prune(now: number): void {
    this.db.query("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
  }

  close(): void { this.db.close(); }
}
