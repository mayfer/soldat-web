import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Identity } from "./auth";

export type StatCounts = { kills: number; deaths: number; points: number; flags: number; wins: number; losses: number };
export type StatDelta = Partial<StatCounts>;
export type PlayerStats = StatCounts & { username: string; provider: "x" | "bypass" };
export const STAT_COLUMNS = ["kills", "deaths", "points", "flags", "wins", "losses"] as const;
export type StatColumn = typeof STAT_COLUMNS[number];

export function statsIdentityKey(identity: Identity): string {
  if (identity.provider === "x") {
    if (!identity.xId) throw new Error("X statistics require an authenticated account ID");
    return `x:${identity.xId}`;
  }
  return `bypass:${identity.username.toLowerCase()}`;
}

export class StatsStore {
  private readonly db: Database;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS player_stats (
        identity_key TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('x', 'bypass')),
        kills INTEGER NOT NULL DEFAULT 0,
        deaths INTEGER NOT NULL DEFAULT 0,
        points INTEGER NOT NULL DEFAULT 0,
        flags INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS completed_rounds (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS stats_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS stats_points ON player_stats(points DESC);
    `);
    this.db.query("INSERT OR IGNORE INTO stats_metadata VALUES ('startedAt', ?)").run(new Date().toISOString());
  }

  record(identity: Identity, delta: StatDelta = {}): void {
    const values = STAT_COLUMNS.map((column) => delta[column] ?? 0);
    if (values.some((value) => !Number.isSafeInteger(value))) throw new Error("Invalid statistics delta");
    this.db.query(`INSERT INTO player_stats (identity_key, username, provider, kills, deaths, points, flags, wins, losses)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(identity_key) DO UPDATE SET username = excluded.username,
        kills = kills + excluded.kills, deaths = deaths + excluded.deaths,
        points = points + excluded.points, flags = flags + excluded.flags,
        wins = wins + excluded.wins, losses = losses + excluded.losses
    `).run(statsIdentityKey(identity), identity.username, identity.provider, ...values);
  }

  finishRound(id: string, outcomes: Array<{ identity: Identity; result: "win" | "loss" | "draw" }>): void {
    this.db.transaction(() => {
      const inserted = this.db.query("INSERT OR IGNORE INTO completed_rounds VALUES (?)").run(id);
      if (!inserted.changes) return;
      for (const { identity, result } of outcomes) {
        this.record(identity, { wins: result === "win" ? 1 : 0, losses: result === "loss" ? 1 : 0 });
      }
    })();
  }

  dashboard(params: URLSearchParams) {
    const sort = STAT_COLUMNS.includes(params.get("sort") as StatColumn) ? params.get("sort") as StatColumn : "points";
    const search = (params.get("search") ?? "").trim().slice(0, 80);
    const direction = params.get("direction") === "asc" ? "ASC" : "DESC";
    const pageSize = 50;
    const matched = (this.db.query("SELECT COUNT(*) AS count FROM player_stats WHERE instr(lower(username), lower(?)) > 0").get(search) as { count: number }).count;
    const page = Math.min(Math.max(1, Math.floor(Number(params.get("page")) || 1)), Math.max(1, Math.ceil(matched / pageSize)));
    // Identifiers come exclusively from the allowlist above; values are bound.
    const players = this.db.query(`SELECT username, provider, kills, deaths, points, flags, wins, losses
      FROM player_stats WHERE instr(lower(username), lower(?)) > 0
      ORDER BY ${sort} ${direction}, wins DESC, kills DESC, username COLLATE NOCASE, identity_key
      LIMIT ? OFFSET ?`).all(search, pageSize, (page - 1) * pageSize) as PlayerStats[];
    const totals = this.db.query(`SELECT COUNT(*) AS players,
      COALESCE(SUM(kills), 0) AS kills, COALESCE(SUM(deaths), 0) AS deaths,
      COALESCE(SUM(points), 0) AS points, COALESCE(SUM(flags), 0) AS flags,
      COALESCE(SUM(wins), 0) AS wins, COALESCE(SUM(losses), 0) AS losses FROM player_stats`).get() as StatCounts & { players: number };
    const games = (this.db.query("SELECT COUNT(*) AS count FROM completed_rounds").get() as { count: number }).count;
    const startedAt = (this.db.query("SELECT value FROM stats_metadata WHERE key = 'startedAt'").get() as { value: string }).value;
    return { players, totals: { ...totals, games }, page, pageSize, matched, sort, direction: direction.toLowerCase(), startedAt, updatedAt: new Date().toISOString() };
  }

  close(): void { this.db.close(); }
}
