import { activeTeam, getGame, save, state } from '../store.js';
import { esc, playerName, download, fmtDate, toast } from '../util.js';
import { computeBoxScore, STAT_COLUMNS, formatStat, periodLabel } from '../stats.js';
import { buildMaxPrepsFile } from '../maxpreps.js';
import { toCsv } from '../csv.js';

export function render(el, gameId) {
  const team = activeTeam();
  const game = getGame(gameId);
  if (!game || game.teamId !== team.id) {
    el.innerHTML = '<section class="card"><p>Game not found. <a href="#/games">Back to games</a></p></section>';
    return;
  }
  const box = computeBoxScore(game, team.players);
  const periods = Object.keys(box.byPeriod).map(Number);
  const maxPeriod = Math.max(game.periods, ...periods, game.clock.period);
  const allPeriods = Array.from({ length: maxPeriod }, (_, i) => i + 1);
  const mp = buildMaxPrepsFile(game, team.players, state.settings);
  const cols = STAT_COLUMNS;

  el.innerHTML = `
    <section class="card">
      <div class="card-head">
        <div>
          <a href="#/games" class="back">← Games</a>
          <h1>${esc(team.name)} ${box.score} – ${box.opp} ${esc(game.opponent)}</h1>
          <p class="muted">${esc(fmtDate(game.date))} · ${game.location === 'away' ? 'Away' : game.location === 'neutral' ? 'Neutral' : 'Home'} · ${esc(game.gameType)} · <span class="pill">${esc(game.status)}</span></p>
        </div>
        <div class="actions no-print">
          <a class="btn" href="#/game/${game.id}/track">← Back to tracking</a>
          <button class="btn primary" data-mp>Download MaxPreps file</button>
          <button class="btn" data-csv>Export CSV</button>
          <button class="btn ghost" onclick="window.print()">Print</button>
        </div>
      </div>

      <div class="table-wrap">
        <table class="grid linescore">
          <thead><tr><th>Team</th>${allPeriods.map((p) => `<th>${periodLabel(p, game.periods)}</th>`).join('')}<th>Final</th></tr></thead>
          <tbody>
            <tr><td>${esc(team.name)}</td>${allPeriods.map((p) => `<td>${box.byPeriod[p]?.us ?? 0}</td>`).join('')}<td><b>${box.score}</b></td></tr>
            <tr><td>${esc(game.opponent)}</td>${allPeriods.map((p) => `<td>${box.byPeriod[p]?.them ?? 0}</td>`).join('')}<td><b>${box.opp}</b></td></tr>
          </tbody>
        </table>
      </div>

      <div class="table-wrap">
        <table class="grid box">
          <thead><tr><th class="no-print" title="Include in MaxPreps export">Played</th><th>#</th><th class="left">Player</th>${cols.map((c) => `<th title="${c.title}">${c.label}</th>`).join('')}</tr></thead>
          <tbody>
            ${box.players.map(({ player, line, played }) => `
              <tr class="${played ? '' : 'dnp'}">
                <td class="no-print"><input type="checkbox" data-played="${player.id}" ${played ? 'checked' : ''} /></td>
                <td>${esc(player.number)}</td>
                <td class="left">${esc(playerName(player))}</td>
                ${cols.map((c) => c.key === 'min'
                  ? `<td><input class="min-input" type="number" min="0" max="64" step="1" data-min="${player.id}" value="${played ? line.min : ''}" aria-label="Minutes" /></td>`
                  : `<td>${played ? formatStat(line[c.key], c) : ''}</td>`).join('')}
              </tr>`).join('')}
            ${box.team.oreb + box.team.dreb + box.team.to ? `
              <tr class="teamrow"><td class="no-print"></td><td></td><td class="left">Team</td>
                ${cols.map((c) => `<td>${['oreb', 'dreb', 'reb', 'to'].includes(c.key) ? box.team[c.key] || '' : ''}</td>`).join('')}</tr>` : ''}
          </tbody>
          <tfoot>
            <tr><td class="no-print"></td><td></td><td class="left">Totals</td>${cols.map((c) => `<td>${c.key === 'min' ? '' : formatStat(box.totals[c.key], c)}</td>`).join('')}</tr>
          </tfoot>
        </table>
      </div>
      <p class="hint no-print">Uncheck <b>Played</b> for anyone who did not appear (they're left out of the MaxPreps file).
      Minutes come from the tracker's game clock; you can adjust them here.</p>
    </section>

    <section class="card no-print">
      <h2>MaxPreps export</h2>
      <ol class="steps">
        <li>Click <b>Download MaxPreps file</b> to save <code>${esc(mp.filename)}</code>.</li>
        <li>In MaxPreps, open your team's Stats for this game and choose the option to import a stats file, then upload it.</li>
        <li>Enter the final score (${box.score}–${box.opp}) on the game's schedule entry if MaxPreps hasn't already got it.</li>
      </ol>
      ${mp.warnings.length ? `<ul class="warnings">${mp.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="ok-msg">✓ File looks ready to import.</p>'}
      <details><summary>Preview file contents</summary><pre class="preview">${esc(mp.text)}</pre></details>
    </section>`;

  el.querySelector('[data-mp]').onclick = () => {
    const fresh = buildMaxPrepsFile(game, team.players, state.settings);
    if (fresh.warnings.some((w) => w.startsWith('Stat Supplier ID')) &&
      !confirm('Your MaxPreps Stat Supplier ID is not set (Settings). MaxPreps will reject the file without it. Download anyway?')) return;
    download(fresh.filename, fresh.text);
  };
  el.querySelector('[data-csv]').onclick = () => {
    const rows = [['#', 'Player', ...cols.map((c) => c.label)]];
    for (const { player, line, played } of box.players) {
      if (played) rows.push([player.number, playerName(player), ...cols.map((c) => formatStat(line[c.key], c))]);
    }
    rows.push(['', 'Team', ...cols.map((c) => (['oreb', 'dreb', 'reb', 'to'].includes(c.key) ? box.team[c.key] : ''))]);
    rows.push(['', 'Totals', ...cols.map((c) => formatStat(box.totals[c.key], c))]);
    download(`${game.date}_${game.opponent}_boxscore.csv`.replace(/[^\w.-]+/g, '_'), toCsv(rows), 'text/csv');
  };
  el.querySelectorAll('[data-played]').forEach((cb) => {
    cb.onchange = () => {
      const pid = cb.dataset.played;
      const hasEvents = game.events.some((e) => e.playerId === pid);
      if (!cb.checked && hasEvents) {
        toast('This player has recorded stats — delete them in the tracker to mark them as not played.', 'warn');
        cb.checked = true;
        return;
      }
      game.played = cb.checked ? [...new Set([...game.played, pid])] : game.played.filter((x) => x !== pid);
      if (!cb.checked) delete game.seconds[pid];
      save();
      render(el, gameId);
    };
  });
  el.querySelectorAll('[data-min]').forEach((inp) => {
    inp.onchange = () => {
      const pid = inp.dataset.min;
      const v = Number(inp.value);
      if (inp.value === '' || Number.isNaN(v)) delete game.seconds[pid];
      else {
        game.seconds[pid] = v * 60;
        if (!game.played.includes(pid)) game.played.push(pid);
      }
      save();
      render(el, gameId);
    };
  });
}
