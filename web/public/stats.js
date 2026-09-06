const columns = ["kills", "deaths", "points", "flags", "wins", "losses"];
const number = new Intl.NumberFormat();
const search = document.querySelector("#stats-search");
const sort = document.querySelector("#stats-sort");
const rows = document.querySelector("#stats-rows");
const status = document.querySelector("#stats-status");
const error = document.querySelector("#stats-error");
const previous = document.querySelector("#stats-previous");
const next = document.querySelector("#stats-next");
const params = new URLSearchParams(location.search);
search.value = (params.get("search") ?? "").slice(0, 80);
sort.value = columns.includes(params.get("sort")) ? params.get("sort") : "points";
let page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
let controller;
let debounce;
let loaded = false;

async function refresh() {
  controller?.abort();
  const current = controller = new AbortController();
  previous.disabled = next.disabled = true;
  const query = new URLSearchParams({ sort: sort.value, page: String(page) });
  if (search.value.trim()) query.set("search", search.value.trim());
  try {
    const response = await fetch(`/api/stats?${query}`, { signal: current.signal, cache: "no-store" });
    if (!response.ok) throw new Error("Statistics unavailable");
    const data = await response.json();
    if (current !== controller) return;
    loaded = true;
    error.hidden = true;
    for (const column of columns) document.querySelector(`#total-${column}`).textContent = number.format(data.totals[column]);
    document.querySelector("#stats-coverage").textContent = `${number.format(data.totals.players)} players · ${number.format(data.totals.games)} completed rounds`;
    rows.replaceChildren();
    for (const [index, player] of data.players.entries()) {
      const row = document.createElement("tr");
      const rank = document.createElement("td");
      rank.textContent = number.format((data.page - 1) * data.pageSize + index + 1);
      const name = document.createElement("td");
      name.textContent = player.provider === "x" ? `@${player.username}` : player.username;
      if (player.provider === "bypass") {
        const badge = document.createElement("span");
        badge.className = "stats-badge";
        badge.textContent = "GUEST";
        name.append(badge);
      }
      row.append(rank, name);
      for (const column of columns) {
        const cell = document.createElement("td");
        cell.textContent = number.format(player[column]);
        if (column === data.sort) cell.className = "stats-selected";
        row.append(cell);
      }
      rows.append(row);
    }
    if (!data.players.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      cell.className = "stats-empty";
      cell.textContent = search.value.trim() ? "No players match that username." : "No players yet. Stats start when someone joins a room.";
      row.append(cell);
      rows.append(row);
    }
    for (const header of document.querySelectorAll("th[data-stat]")) {
      if (header.dataset.stat === data.sort) header.setAttribute("aria-sort", "descending");
      else header.removeAttribute("aria-sort");
    }
    page = data.page;
    query.set("page", String(page));
    history.replaceState(null, "", `/stats?${query}`);
    const pages = Math.max(1, Math.ceil(data.matched / data.pageSize));
    document.querySelector("#stats-page-number").textContent = `Page ${page} of ${pages}`;
    previous.disabled = page <= 1;
    next.disabled = page >= pages;
    status.textContent = `Updated ${new Date(data.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Refreshes every 15s`;
    document.querySelector("#stats-since").textContent = `Tracked since ${new Date(data.startedAt).toLocaleDateString()}.`;
  } catch (reason) {
    if (current.signal.aborted) return;
    error.textContent = loaded ? "Could not refresh. Showing the last loaded stats; retry with Refresh." : "Could not load stats. Please try Refresh.";
    error.hidden = false;
    status.textContent = "Update unavailable";
    if (!loaded) rows.replaceChildren();
  }
}
search.addEventListener("input", () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => { page = 1; void refresh(); }, 250);
});
sort.addEventListener("change", () => { page = 1; void refresh(); });
previous.addEventListener("click", () => { page -= 1; void refresh(); });
next.addEventListener("click", () => { page += 1; void refresh(); });
document.querySelector("#stats-refresh").addEventListener("click", () => void refresh());
setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
void refresh();
