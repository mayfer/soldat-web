import { isTeamMode, type GameMode, type TeamId } from "../shared/gameModes";
import type { Identity } from "./auth";
import { statsIdentityKey, type StatDelta, type StatsStore } from "./stats";

type Participant = { identity?: Identity; key: string; score: number; team: TeamId };
type FinalPlayer = { id: string; kills: number; team?: TeamId };

/** One account gets one result per round, even after reconnecting or using two tabs. */
export class RoundStats {
  private participants = new Map<string, Participant>();
  private roundId = crypto.randomUUID();
  private finished = false;
  constructor(private store?: StatsStore) {}

  join(id: string, identity: Identity | undefined, team: TeamId = 0): void {
    if (this.finished || this.participants.has(id)) return;
    this.participants.set(id, { identity, key: identity ? statsIdentityKey(identity) : `bot:${id}`, team, score: 0 });
    if (identity) this.store?.record(identity);
  }

  record(id: string, delta: StatDelta): void {
    if (this.finished) return;
    const participant = this.participants.get(id);
    if (!participant) return;
    participant.score += delta.points ?? 0;
    if (participant.identity) this.store?.record(participant.identity, delta);
  }

  leave(player: FinalPlayer): void {
    const participant = this.participants.get(player.id);
    if (participant) { participant.score = player.kills; participant.team = player.team ?? 0; }
  }

  finish(mode: GameMode, players: Iterable<FinalPlayer>, teamScores: readonly number[]): void {
    if (this.finished) return;
    this.finished = true;
    const active = new Map([...players].map((player) => [player.id, player]));
    const accounts = new Map<string, { identity?: Identity; score: number; activeTeams: Set<TeamId>; teams: Set<TeamId> }>();
    for (const [id, participant] of this.participants) {
      const player = active.get(id);
      const team = player?.team ?? participant.team;
      let account = accounts.get(participant.key);
      if (!account) {
        account = { identity: participant.identity, score: 0, activeTeams: new Set(), teams: new Set() };
        accounts.set(participant.key, account);
      }
      account.score += player?.kills ?? participant.score;
      account.teams.add(team);
      if (player) account.activeTeams.add(team);
    }
    const teamMode = isTeamMode(mode);
    const competingTeams = new Set([...accounts.values()].flatMap((account) => [...account.teams]).filter((team) => team !== 0));
    // Empty rooms, solo practice, and one-team rounds don't award results.
    if (accounts.size < 2 || (teamMode && competingTeams.size < 2) || ![...accounts.values()].some((account) => account.identity)) return;
    const activeTeams = new Set([...accounts.values()].flatMap((account) => [...account.activeTeams]).filter((team) => team !== 0));
    const candidates = teamMode
      ? [...activeTeams].map((team) => ({ key: String(team), score: teamScores[team] ?? 0 }))
      : [...accounts].filter(([, account]) => account.activeTeams.size > 0).map(([key, account]) => ({ key, score: account.score }));
    const best = Math.max(...candidates.map((candidate) => candidate.score));
    const leaders = candidates.filter((candidate) => candidate.score === best);
    const winner = leaders.length === 1 ? leaders[0].key : undefined;
    const outcomes = [...accounts].flatMap(([key, account]) => {
      if (!account.identity) return [];
      const present = account.activeTeams.size > 0;
      const won = present && (teamMode
        ? account.activeTeams.size === 1 && String([...account.activeTeams][0]) === winner
        : key === winner);
      const result = !present ? "loss" : !winner ? "draw" : won ? "win" : "loss";
      return [{ identity: account.identity, result } as const];
    });
    this.store?.finishRound(this.roundId, outcomes);
  }

  reset(): void {
    this.participants.clear();
    this.roundId = crypto.randomUUID();
    this.finished = false;
  }
}
