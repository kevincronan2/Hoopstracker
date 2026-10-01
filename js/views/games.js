import { activeTeam, teamGames, addGame, deleteGame, save } from '../store.js';
import { esc, modal, fmtDate } from '../util.js';
import { computeBoxScore } from '../stats.js';

const LOC = { home: 'vs', away: '@', neutral: 'vs (N)' };

export function render(el) {
  const team = activeTeam();
  const games = teamGames(team.id);

  el.innerHTML = `
    <section class="card">
      <div class="card-head">
        <div>
          <h1>Games</h1>
          <p class="muted">${esc(team.name)} · ${esc(team.level)} ${esc(team.season)}</p>
        </div>
        <div class="actions"><button class="btn primary" data-add>+ Add game</button></div>
      </div>
      ${games.length ? `
      <div class="table-wrap">
        <table class="grid games">
          <thead><tr><th>Date</th><th>Opponent</th><th>Type</th><th>Result</th><th>Status</th><th>Video</th><th></th></tr></thead>
          <tbody>
            ${games.map((g) => {
              const box = computeBoxScore(g, team.players);
              const started = g.events.length > 0;
              const res = !started ? '' : box.score > box.opp ? 'W' : box.score < box.opp ? 'L' : 'T';
              return `
              <tr>
                <td>${esc(fmtDate(g.date))}</td>
                <td>${LOC[g.location] || 'vs'} <strong>${esc(g.opponent)}</strong></td>
                <td>${esc(g.gameType)}</td>
                <td>${started ? `<span class="result ${res}">${res}</span> ${box.score}–${box.opp}` : '—'}</td>
                <td><span class="pill ${g.status === 'final' ? 'ok' : g.status === 'in-progress' ? 'live' : ''}">${esc(g.status)}</span></td>
                <td>${g.nfhsUrl ? `<a href="${esc(g.nfhsUrl)}" target="_blank" rel="noopener">NFHS ↗</a>` : '<span class="muted">—</span>'}</td>
                <td class="row-actions">
                  <a class="btn sm primary" href="#/game/${g.id}/auto">Auto-track (AI)</a>
                  <a class="btn sm" href="#/game/${g.id}/track">Manual</a>
                  <a class="btn sm" href="#/game/${g.id}/box">Box score / Export</a>
                  <button class="btn sm ghost" data-edit="${g.id}">Edit</button>
                  <button class="btn sm ghost danger" data-del="${g.id}">Delete</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">No games yet. Add one to start tracking.</p>'}
    </section>`;

  el.querySelector('[data-add]').onclick = async () => {
    const data = await gameForm('Add game');
    if (!data) return;
    const g = addGame(team.id, data);
    location.hash = `#/game/${g.id}/auto`;
  };
  el.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = async () => {
      const g = games.find((x) => x.id === b.dataset.edit);
      const data = await gameForm('Edit game', g);
      if (!data) return;
      const { periodLen, ...rest } = data;
      Object.assign(g, rest, { periods: Number(data.periods), periodLen: Number(periodLen) * 60 });
      save();
      render(el);
    };
  });
  el.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = () => {
      const g = games.find((x) => x.id === b.dataset.del);
      if (!confirm(`Delete the game vs ${g.opponent} and all of its tracked stats?`)) return;
      deleteGame(g.id);
      render(el);
    };
  });
}

export function gameForm(title, g = {}) {
  const sel = (v, cur) => (v === cur ? 'selected' : '');
  const today = new Date().toISOString().slice(0, 10);
  return modal(title, `
    <div class="row">
      <label>Date<input type="date" name="date" required value="${esc(g.date || today)}" /></label>
      <label>Opponent<input name="opponent" required value="${esc(g.opponent)}" placeholder="Westside" /></label>
    </div>
    <div class="row">
      <label>Location
        <select name="location">
          <option value="home" ${sel('home', g.location)}>Home</option>
          <option value="away" ${sel('away', g.location)}>Away</option>
          <option value="neutral" ${sel('neutral', g.location)}>Neutral</option>
        </select>
      </label>
      <label>Game type
        <select name="gameType">
          ${['regular', 'conference', 'non-conference', 'tournament', 'playoff', 'scrimmage'].map((t) => `<option ${sel(t, g.gameType)}>${t}</option>`).join('')}
        </select>
      </label>
    </div>
    <div class="row">
      <label>Periods
        <select name="periods">
          <option value="4" ${sel(4, g.periods ?? 4)}>4 quarters</option>
          <option value="2" ${sel(2, g.periods)}>2 halves</option>
        </select>
      </label>
      <label>Period length (min)<input type="number" min="1" max="20" name="periodLen" value="${g.periodLen ? g.periodLen / 60 : 8}" /></label>
    </div>
    <label>NFHS Network game link (optional)
      <input type="url" name="nfhsUrl" value="${esc(g.nfhsUrl)}" placeholder="https://www.nfhsnetwork.com/events/..." />
    </label>`);
}
