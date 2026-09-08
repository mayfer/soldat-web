import type { SnapshotPlayer } from "../src/shared/protocol";
import type { RoundState } from "../src/shared/gameModes";
import type { PlayerStats } from "../src/server/stats";

type Board = { players: PlayerStats[]; page: number; pageSize: number; matched: number; updatedAt: string };
const columns = ["kills", "deaths", "points", "flags", "wins", "losses"] as const;
const number = new Intl.NumberFormat();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const cell = (value: string | number) => {
  const td = document.createElement("td");
  td.textContent = typeof value === "number" ? number.format(value) : value;
  return td;
};
const name = (player: PlayerStats) => player.provider === "x" ? `@${player.username}` : player.username;

export function createLeaderboard(clearControls: () => void) {
  const dialog = $<HTMLDialogElement>("leaderboardDialog");
  const search = $<HTMLInputElement>("leaderboardSearch");
  const sort = $<HTMLSelectElement>("leaderboardSort");
  const previous = $<HTMLButtonElement>("leaderboardPrevious");
  const next = $<HTMLButtonElement>("leaderboardNext");
  const hud = $("leaderboardHud");
  const match = $("matchScoreboard");
  let page = 1;
  let controller: AbortController | undefined;
  let previewPending = false;
  let previewLoaded = false;
  let returnFocus: HTMLElement | null = null;
  let debounce: ReturnType<typeof setTimeout>;
  let latestMatch: { players: SnapshotPlayer[]; round: RoundState; localId: string; map: string } | undefined;

  const lobbyRows = $("lobbyLeaderboardRows");
  const showMore = $<HTMLButtonElement>("leaderboardShowMore");
  const retry = $<HTMLButtonElement>("lobbyLeaderboardRetry");
  let visibleCount = 10;
  let totalPlayers = 0;

  function renderLobbyBoard(players: PlayerStats[]) {
    const rows = document.createDocumentFragment();
    // Keep ten real, numbered slots even before the server has ten players.
    for (let index = 0; index < Math.max(10, players.length); index++) {
      const player = players[index];
      const row = document.createElement("tr");
      row.className = player ? "ranked-player" : "vacant-rank";
      row.append(cell(String(index + 1)), cell(player ? name(player) : "—"), cell(player ? player.kills : "—"), cell(player ? player.points : "—"));
      rows.append(row);
    }
    $("matchGlobalRows").replaceChildren(rows.cloneNode(true));
    lobbyRows.replaceChildren(rows);
  }
  renderLobbyBoard([]);

  async function refreshPreview(requestedCount = visibleCount) {
    if (previewPending) return;
    previewPending = true;
    showMore.disabled = true;
    retry.disabled = true;
    $<HTMLButtonElement>("matchGlobalShowMore").disabled = true;
    try {
      const response = await fetch("/api/stats?sort=points", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data: Board = await response.json();
      const pagesNeeded = Math.ceil(Math.min(requestedCount, data.matched) / data.pageSize);
      const extra = await Promise.all(Array.from({ length: Math.max(0, pagesNeeded - 1) }, async (_, index) => {
        const response = await fetch(`/api/stats?sort=points&page=${index + 2}`, { cache: "no-store" });
        if (!response.ok) throw new Error();
        return (await response.json() as Board).players;
      }));
      const players = [...data.players, ...extra.flat()].slice(0, requestedCount);
      visibleCount = requestedCount;
      totalPlayers = data.matched;
      renderLobbyBoard(players);
      $("lobbyLeaderboardStatus").textContent = totalPlayers
        ? `${players.length} of ${number.format(totalPlayers)} ${totalPlayers === 1 ? "player" : "players"} · Updates every 15s`
        : "No scores yet.";
      retry.hidden = true;
      for (const preview of document.querySelectorAll<HTMLElement>("[data-leaderboard-preview]")) {
        preview.replaceChildren();
        for (const [index, player] of data.players.slice(0, 3).entries()) {
          const row = document.createElement("span");
          row.className = "leaderboard-preview-row";
          const rank = document.createElement("span"); rank.textContent = String(index + 1);
          const username = document.createElement("strong"); username.textContent = name(player);
          const points = document.createElement("span"); points.textContent = `${number.format(player.points)} pts`;
          row.append(rank, username, points); preview.append(row);
        }
        if (!data.players.length) preview.textContent = "No scores yet.";
      }
      previewLoaded = true;
      for (const status of document.querySelectorAll<HTMLElement>("[data-leaderboard-status]")) status.textContent = "All-time points · Public rooms";
    } catch {
      $("lobbyLeaderboardStatus").textContent = previewLoaded ? "Refresh failed. Last scores are still shown." : "Scores unavailable. Retry to reconnect.";
      retry.hidden = false;
      if (!previewLoaded) for (const preview of document.querySelectorAll<HTMLElement>("[data-leaderboard-preview]")) preview.textContent = "Scores are temporarily unavailable.";
      for (const status of document.querySelectorAll<HTMLElement>("[data-leaderboard-status]")) status.textContent = previewLoaded ? "Refresh unavailable · Showing last scores" : "Leaderboard unavailable · Click to retry";
    } finally {
      previewPending = false;
      showMore.disabled = !previewLoaded || visibleCount >= totalPlayers;
      retry.disabled = false;
      $("matchGlobalStatus").textContent = $("lobbyLeaderboardStatus").textContent;
      $<HTMLButtonElement>("matchGlobalShowMore").disabled = showMore.disabled;
      $("matchGlobalRetry").hidden = retry.hidden;
    }
  }
  $("matchGlobalShowMore").addEventListener("click", () => void refreshPreview(visibleCount + 50));
  $("matchGlobalRetry").addEventListener("click", () => void refreshPreview());
  showMore.addEventListener("click", () => void refreshPreview(visibleCount + 50));
  retry.addEventListener("click", () => void refreshPreview());

  async function refreshBoard() {
    controller?.abort();
    const current = controller = new AbortController();
    previous.disabled = next.disabled = true;
    $("leaderboardStatus").textContent = "Loading leaderboard…";
    try {
      const query = new URLSearchParams({ sort: sort.value, search: search.value.trim(), page: String(page) });
      const response = await fetch(`/api/stats?${query}`, { signal: current.signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const data: Board = await response.json();
      if (controller !== current) return;
      const rows = $("leaderboardRows"); rows.replaceChildren();
      for (const [index, player] of data.players.entries()) {
        const row = document.createElement("tr");
        row.append(cell((data.page - 1) * data.pageSize + index + 1), cell(name(player)));
        for (const column of columns) row.append(cell(player[column]));
        rows.append(row);
      }
      if (!data.players.length) {
        const row = document.createElement("tr"); const empty = cell(search.value.trim() ? "No matching players." : "No scores yet. Play a public room to join the leaderboard.");
        empty.colSpan = 8; row.append(empty); rows.append(row);
      }
      for (const th of dialog.querySelectorAll("th[data-stat]")) {
        if ((th as HTMLElement).dataset.stat === sort.value) th.setAttribute("aria-sort", "descending");
        else th.removeAttribute("aria-sort");
      }
      page = data.page;
      const pages = Math.max(1, Math.ceil(data.matched / data.pageSize));
      $("leaderboardPage").textContent = `Page ${page} of ${pages} · ${number.format(data.matched)} ${data.matched === 1 ? "player" : "players"}`;
      previous.disabled = page <= 1; next.disabled = page >= pages;
      $("leaderboardStatus").textContent = `Updated ${new Date(data.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Refreshes every 15s`;
    } catch {
      if (!current.signal.aborted) $("leaderboardStatus").textContent = "Could not refresh the leaderboard. Use Refresh to retry.";
    }
  }

  function open() {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    match.hidden = true;
    clearControls();
    dialog.showModal();
    search.focus();
    void refreshBoard();
  }
  for (const button of document.querySelectorAll("[data-open-leaderboard]")) button.addEventListener("click", open);
  $("leaderboardClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dialog.close(); } });
  dialog.addEventListener("close", () => { controller?.abort(); clearControls(); if (!hud.hidden) $("game").focus(); else returnFocus?.focus(); });
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { page = 1; void refreshBoard(); }, 250); });
  sort.addEventListener("change", () => { page = 1; void refreshBoard(); });
  previous.addEventListener("click", () => { page--; void refreshBoard(); });
  next.addEventListener("click", () => { page++; void refreshBoard(); });
  $("leaderboardRefresh").addEventListener("click", () => { void refreshBoard(); void refreshPreview(); });
  setInterval(() => { if (!document.hidden) { void refreshPreview(); if (dialog.open) void refreshBoard(); } }, 15_000);
  void refreshPreview();

  function renderMatch() {
    if (match.hidden || !latestMatch) return;
    const { players, round, localId, map } = latestMatch;
    const seconds = Math.max(0, Math.ceil(round.ticksRemaining / 60));
    $("matchDetails").textContent = `${round.modeLabel} · ${map.replace(/\.pms$/i, "")} · Round ${round.round} · ${round.phase === "intermission" ? "Next round in " : ""}${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} · Score limit ${round.scoreLimit}`;
    const teams = ["Solo", "Alpha", "Bravo", "Charlie", "Delta"];
    $("matchTeams").textContent = ["ctf", "infiltration", "htf", "teammatch"].includes(round.mode)
      ? round.teamScores.slice(1, round.mode === "teammatch" ? 5 : 3).map((score, index) => `${teams[index + 1]} ${score}`).join(" · ") : "";
    const rows = $("matchRows"); rows.replaceChildren();
    for (const player of [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name))) {
      const row = document.createElement("tr");
      if (player.id === localId) row.className = "scoreboard-self";
      row.append(cell(player.name), cell(teams[player.team] ?? "Solo"), cell(player.kills), cell(player.deaths), cell(player.health > 0 ? "Alive" : "Respawning"));
      rows.append(row);
    }
  }
  return {
    get open() { return dialog.open; },
    get matchOpen() { return !match.hidden; },
    setPlaying(playing: boolean) { hud.hidden = !playing; },
    showMatch(show: boolean) { match.hidden = !show; if (show) { clearControls(); renderMatch(); } },
    updateMatch(players: SnapshotPlayer[], round: RoundState, localId: string, map: string) { latestMatch = { players, round, localId, map }; renderMatch(); },
  };
}
