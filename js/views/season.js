import { activeTeam, teamGames } from '../store.js';
import { esc, playerName, download } from '../util.js';
import { computeSeason, STAT_COLUMNS, formatStat } from '../stats.js';
import { toCsv } from '../csv.js';

let mode = 'avg'; // 'avg' | 'tot'

export function render(el) {
  const team = activeTeam();
  const games = teamGames(team.id);
  const { rows, record } = computeSeason(games, team.players);
  const shown = rows.filter((r) => r.gp > 0);
  const cols = STAT_COLUMNS;
  const val = (r, c) => formatStat(mode === 'avg' ? r.avg[c.key] : r.line[c.key], c);

  el.innerHTML = `
    <section class="card">
      <div class="card-head">
        <div>
          <h1>Season stats</h1>
          <p class="muted">${esc(team.name)} · ${esc(team.level)} ${esc(team.season)} ·
            Record ${record.w}-${record.l}${record.t ? `-${record.t}` : ''} (final games) ·
            ${games.length} game${games.length === 1 ? '' : 's'} tracked</p>
        </div>
        <div class="actions">
          <div class="seg">
            <button class="btn sm ${mode === 'avg' ? 'active' : ''}" data-mode="avg">Per game</button>
            <button class="btn sm ${mode === 'tot' ? 'active' : ''}" data-mode="tot">Totals</button>
          </div>
          <button class="btn" data-csv>Export CSV</button>
        </div>
      </div>
      ${shown.length ? `
      <div class="table-wrap">
        <table class="grid box">
          <thead><tr><th>#</th><th class="left">Player</th><th>GP</th>${cols.map((c) => `<th title="${c.title}">${c.label}</th>`).join('')}</tr></thead>
          <tbody>
            ${shown.map((r) => `<tr><td>${esc(r.player.number)}</td><td class="left">${esc(playerName(r.player))}</td><td>${r.gp}</td>${cols.map((c) => `<td>${val(r, c)}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">No stats yet — track a game to see season numbers.</p>'}
    </section>`;

  el.querySelectorAll('[data-mode]').forEach((b) => {
    b.onclick = () => {
      mode = b.dataset.mode;
      render(el);
    };
  });
  el.querySelector('[data-csv]').onclick = () => {
    const out = [['#', 'Player', 'GP', ...cols.map((c) => c.label)]];
    for (const r of shown) out.push([r.player.number, playerName(r.player), r.gp, ...cols.map((c) => val(r, c))]);
    download(`${team.name}_${team.season}_season_${mode === 'avg' ? 'per_game' : 'totals'}.csv`.replace(/[^\w.-]+/g, '_'), toCsv(out), 'text/csv');
  };
}
