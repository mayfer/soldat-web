import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatsStore } from "../src/server/stats";
import { RoundStats } from "../src/server/roundStats";
import { GameRoom } from "../src/server/room";
import { DEFAULT_ROOM_CONFIG, type GameMode, type ObjectiveState } from "../src/shared/gameModes";
import { PROTOCOL_VERSION, type ServerGameEvent } from "../src/shared/protocol";
import type { SimPlayer } from "../src/shared/sim";
import type { Identity } from "../src/server/auth";

const alpha: Identity = { provider: "x", xId: "account-a", username: "Alpha" };
const bravo: Identity = { provider: "x", xId: "account-b", username: "Bravo" };
const charlie: Identity = { provider: "bypass", username: "Charlie" };
const stores: StatsStore[] = [];
const directories: string[] = [];
function store(path = ":memory:") { const value = new StatsStore(path); stores.push(value); return value; }
function dashboard(stats: StatsStore, query = "") { return stats.dashboard(new URLSearchParams(query)); }
function player(stats: StatsStore, username: string) { return dashboard(stats).players.find((row) => row.username === username)!; }
afterEach(() => {
  for (const stats of stores.splice(0)) stats.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("persistent global statistics", () => {
  test("survives reopening, follows X account IDs after renames, and separates bypass identities", () => {
    const directory = mkdtempSync(join(tmpdir(), "soldat-stats-"));
    directories.push(directory);
    const path = join(directory, "stats.sqlite");
    const first = new StatsStore(path);
    first.record(alpha, { kills: 3, deaths: 2, points: 8, flags: 1 });
    first.record({ ...alpha, username: "NewHandle" }, { kills: 1 });
    first.record({ provider: "bypass", username: "NewHandle" }, { kills: 9 });
    const since = dashboard(first).startedAt;
    first.close();
    const reopened = store(path);
    expect(dashboard(reopened).startedAt).toBe(since);
    expect(dashboard(reopened).players).toHaveLength(2);
    expect(dashboard(reopened).players.find((row) => row.provider === "x")).toMatchObject({ username: "NewHandle", kills: 4, deaths: 2, points: 8, flags: 1 });
    expect(JSON.stringify(dashboard(reopened))).not.toContain("account-a");
    expect(JSON.stringify(dashboard(reopened))).not.toContain("identity_key");
  });
  test("aggregates all rooms, bounds and sorts pages, searches safely, and keeps totals independent of search", () => {
    const stats = store();
    for (let i = 0; i < 55; i++) stats.record({ provider: "x", username: `Player${i}`, xId: String(i) }, { kills: i, points: 100 - i });
    expect(dashboard(stats, "sort=kills").players[0].kills).toBe(54);
    expect(dashboard(stats, "page=2").players).toHaveLength(5);
    expect(dashboard(stats, "page=Infinity").page).toBe(2);
    expect(dashboard(stats, "page=-5").page).toBe(1);
    const match = dashboard(stats, "search=player54");
    expect(match.matched).toBe(1);
    expect(match.totals.players).toBe(55);
    expect(dashboard(stats, "sort=points%3BDROP%20TABLE%20player_stats&search=%27%20OR%201=1--").matched).toBe(0);
    expect(dashboard(stats).totals.players).toBe(55);
  });
  test("persists round outcomes exactly once and permits negative mode point deltas", () => {
    const stats = store();
    stats.record(alpha, { kills: 2, points: 1 });
    stats.record(alpha, { points: -1 });
    const outcomes = [{ identity: alpha, result: "win" as const }, { identity: bravo, result: "loss" as const }];
    stats.finishRound("round-1", outcomes);
    stats.finishRound("round-1", outcomes);
    expect(player(stats, "Alpha")).toMatchObject({ kills: 2, points: 0, wins: 1 });
    expect(player(stats, "Bravo").losses).toBe(1);
    expect(dashboard(stats).totals.games).toBe(1);
  });
});

describe("round accounting", () => {
  test("counts a reconnect and multiple tabs as one account result and ignores intermission", () => {
    const stats = store(), round = new RoundStats(stats);
    round.join("a1", alpha, 0);
    round.record("a1", { kills: 2, points: 2 });
    round.leave({ id: "a1", kills: 2, team: 0 });
    round.join("a2", alpha, 0);
    round.join("a3", alpha, 0);
    round.join("b", bravo, 0);
    round.record("a2", { kills: 2, points: 2 });
    round.finish("deathmatch", [{ id: "a2", kills: 2, team: 0 }, { id: "a3", kills: 0, team: 0 }, { id: "b", kills: 3, team: 0 }], [0, 0, 0, 0, 0]);
    round.record("a2", { kills: 99, flags: 10 });
    round.finish("deathmatch", [], []);
    expect(player(stats, "Alpha")).toMatchObject({ kills: 4, points: 4, wins: 1, flags: 0 });
    expect(player(stats, "Bravo").losses).toBe(1);
  });
  test("uses team scores, deduplicates teammates, and records ties as neither won nor lost", () => {
    const stats = store(), round = new RoundStats(stats);
    round.join("a", alpha, 1); round.join("b", bravo, 2); round.join("c", charlie, 1);
    const players = [{ id: "a", kills: 0, team: 1 as const }, { id: "b", kills: 30, team: 2 as const }, { id: "c", kills: 1, team: 1 as const }];
    round.finish("ctf", players, [0, 3, 1, 0, 0]);
    expect(player(stats, "Alpha").wins).toBe(1);
    expect(player(stats, "Charlie").wins).toBe(1);
    expect(player(stats, "Bravo").losses).toBe(1);
    round.reset();
    round.join("a", alpha, 1); round.join("b", bravo, 2);
    round.finish("ctf", players, [0, 2, 2, 0, 0]);
    expect(player(stats, "Alpha").wins).toBe(1);
    expect(player(stats, "Bravo").losses).toBe(1);
    expect(dashboard(stats).totals.games).toBe(2);
  });
  test("does not award solo or one-team practice wins, but includes bots as opponents", () => {
    const stats = store(), round = new RoundStats(stats);
    round.join("a", alpha, 0);
    round.finish("deathmatch", [{ id: "a", kills: 5 }], []);
    expect(dashboard(stats).totals.games).toBe(0);
    round.reset(); round.join("a", alpha, 1); round.join("b", bravo, 1);
    round.finish("ctf", [{ id: "a", kills: 5, team: 1 }, { id: "b", kills: 0, team: 1 }], [0, 3, 0, 0, 0]);
    expect(dashboard(stats).totals.games).toBe(0);
    round.reset(); round.join("a", alpha, 0); round.join("bot", undefined, 0);
    round.finish("deathmatch", [{ id: "a", kills: 5 }, { id: "bot", kills: 1 }], []);
    expect(player(stats, "Alpha").wins).toBe(1);
    expect(dashboard(stats).totals.players).toBe(2); // Only the two human accounts.
  });
  test("records a departed player as a loss at completion and starts fresh on next round", () => {
    const stats = store(), round = new RoundStats(stats);
    round.join("a", alpha, 0); round.join("b", bravo, 0);
    round.record("b", { deaths: 2 });
    round.leave({ id: "b", kills: 0 });
    round.finish("deathmatch", [{ id: "a", kills: 1 }], []);
    expect(player(stats, "Bravo")).toMatchObject({ deaths: 2, losses: 1 });
    round.reset(); round.join("a", alpha, 0); round.join("b2", bravo, 0);
    round.finish("deathmatch", [{ id: "a", kills: 0 }, { id: "b2", kills: 2 }], []);
    expect(player(stats, "Bravo")).toMatchObject({ losses: 1, wins: 1, deaths: 2 });
  });
  test("a departed leader forfeits rather than preventing the remaining player from winning", () => {
    const stats = store(), round = new RoundStats(stats);
    round.join("a", alpha, 0); round.join("b", bravo, 0);
    round.leave({ id: "a", kills: 10 });
    round.finish("deathmatch", [{ id: "b", kills: 2 }], []);
    expect(player(stats, "Alpha")).toMatchObject({ wins: 0, losses: 1 });
    expect(player(stats, "Bravo")).toMatchObject({ wins: 1, losses: 0 });
  });
});

type DebugRoom = {
  players: Map<string, SimPlayer>;
  objectives: ObjectiveState[];
  roundTicksRemaining: number;
  teamScores: number[];
  intermissionTicks: number;
  scoreKill(killer: SimPlayer, victim: SimPlayer): void;
  captureObjective(player: SimPlayer, objective: ObjectiveState): void;
  broadcastEvent(event: Omit<ServerGameEvent, "id">): void;
  stepRoundAndObjectives(): void;
  startNextRound(): Promise<void>;
};
async function roomWithPlayers(stats: StatsStore, mode: GameMode = "deathmatch") {
  const room = await GameRoom.create({ stats, config: { ...DEFAULT_ROOM_CONFIG, modePolicy: "fixed", modes: [mode], mapPolicy: "fixed", maps: [mode === "ctf" ? "ctf_B2b.pms" : "Arena.pms"], botCount: 0 } });
  for (const [id, identity] of [["a", alpha], ["b", bravo]] as const) {
    room.addConnection({ id, identity, transport: "websocket", sendReliable: () => {}, sendUnreliable: () => {} });
    room.handleParsedMessage(id, { type: "hello", protocol: PROTOCOL_VERSION, name: identity.username });
  }
  return { room, debug: room as unknown as DebugRoom };
}

describe("authoritative game statistics hooks", () => {
  test("separates actual kills from Pointmatch score bonuses and records self-deaths", async () => {
    const stats = store();
    const { debug } = await roomWithPlayers(stats, "pointmatch");
    const a = debug.players.get("a")!, b = debug.players.get("b")!;
    debug.scoreKill(a, b); debug.scoreKill(a, b);
    debug.scoreKill(a, a);
    debug.broadcastEvent({ kind: "death", playerId: "b", targetId: "b", x: 0, y: 0 });
    expect(player(stats, "Alpha")).toMatchObject({ kills: 2, points: 3, deaths: 0 });
    expect(player(stats, "Bravo").deaths).toBe(1);
  });
  test("tracks captures, ignores friendly kills, and freezes results during intermission", async () => {
    const stats = store();
    const { debug } = await roomWithPlayers(stats, "ctf");
    const a = debug.players.get("a")!, b = debug.players.get("b")!;
    a.team = 1; b.team = 1;
    debug.scoreKill(a, b);
    expect(player(stats, "Alpha").kills).toBe(0);
    b.team = 2;
    debug.captureObjective(a, debug.objectives.find((objective) => objective.team === 2)!);
    expect(player(stats, "Alpha").flags).toBe(1);
    expect(debug.teamScores[1]).toBe(1);
    debug.roundTicksRemaining = 1;
    debug.stepRoundAndObjectives();
    expect(player(stats, "Alpha").wins).toBe(1);
    expect(player(stats, "Bravo").losses).toBe(1);
    debug.scoreKill(a, b);
    expect(player(stats, "Alpha").kills).toBe(0);
    await debug.startNextRound();
    debug.scoreKill(a, b);
    expect(player(stats, "Alpha").kills).toBe(1);
    expect(player(stats, "Alpha").flags).toBe(1);
  });
  test("retains disconnected player statistics when a room removes the connection", async () => {
    const stats = store();
    const { room, debug } = await roomWithPlayers(stats);
    debug.scoreKill(debug.players.get("a")!, debug.players.get("b")!);
    room.removeConnection("b");
    debug.roundTicksRemaining = 1;
    debug.stepRoundAndObjectives();
    expect(player(stats, "Alpha")).toMatchObject({ kills: 1, wins: 1 });
    expect(player(stats, "Bravo").losses).toBe(1);
  });
});
