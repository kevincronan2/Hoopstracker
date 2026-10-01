import { activeTeam, upsertPlayer, removePlayer, deleteTeam, save } from '../store.js';
import { esc, modal, download, readFile, playerName, toast } from '../util.js';
import { parseRosterCsv, toCsv } from '../csv.js';
import { jerseySort } from '../stats.js';
import { render as rerender } from '../app.js';

const GRADES = ['', '9', '10', '11', '12', '8', '7'];
const POSITIONS = ['', 'G', 'PG', 'SG', 'F', 'SF', 'PF', 'C', 'G/F', 'F/C'];

export function render(el) {
  const team = activeTeam();
  const players = [...team.players].sort(jerseySort);
  const counts = {};
  for (const p of players) if (p.active !== false) counts[p.number] = (counts[p.number] || 0) + 1;

  el.innerHTML = `
    <section class="card">
      <div class="card-head">
        <div>
          <h1>${esc(team.name)}</h1>
          <p class="muted">${esc(team.level)} · ${esc(team.season)} · ${players.filter((p) => p.active !== false).length} active players</p>
        </div>
        <div class="actions">
          <button class="btn primary" data-add>+ Add player</button>
          <label class="btn">Import CSV<input type="file" accept=".csv,text/csv" hidden data-import /></label>
          <button class="btn" data-export>Export CSV</button>
          <button class="btn ghost" data-edit-team>Edit team</button>
          <button class="btn ghost danger" data-delete-team>Delete team</button>
        </div>
      </div>
      ${players.length ? `
      <div class="table-wrap">
        <table class="grid roster">
          <thead><tr><th>#</th><th>Name</th><th>Grade</th><th>Pos</th><th>Height</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${players.map((p) => `
              <tr class="${p.active === false ? 'inactive' : ''}">
                <td class="num ${counts[p.number] > 1 ? 'warn' : ''}" title="${counts[p.number] > 1 ? 'Duplicate jersey number' : ''}">${esc(p.number)}</td>
                <td>${esc(playerName(p))}</td>
                <td>${esc(p.grade)}</td>
                <td>${esc(p.pos)}</td>
                <td>${esc(p.height)}</td>
                <td>${p.active === false ? '<span class="pill">Inactive</span>' : '<span class="pill ok">Active</span>'}</td>
                <td class="row-actions">
                  <button class="btn sm" data-edit="${p.id}">Edit</button>
                  <button class="btn sm ghost" data-toggle="${p.id}">${p.active === false ? 'Activate' : 'Deactivate'}</button>
                  <button class="btn sm ghost danger" data-remove="${p.id}">Remove</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<p class="empty">No players yet. Add players one at a time or import a CSV with columns like <code>#, First, Last, Grade, Pos, Height</code>.</p>'}
      <p class="hint">MaxPreps matches imported stats to players by <strong>jersey number</strong>, so keep numbers identical to your MaxPreps roster.</p>
    </section>`;

  el.querySelector('[data-add]').onclick = () => editPlayer(team);
  el.querySelector('[data-export]').onclick = () => {
    const rows = [['#', 'First', 'Last', 'Grade', 'Pos', 'Height', 'Active']];
    for (const p of players) rows.push([p.number, p.first, p.last, p.grade, p.pos, p.height, p.active === false ? 'N' : 'Y']);
    download(`${team.name}_${team.season}_roster.csv`.replace(/[^\w.-]+/g, '_'), toCsv(rows), 'text/csv');
  };
  el.querySelector('[data-import]').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const parsed = parseRosterCsv(await readFile(file));
    let added = 0;
    let updated = 0;
    for (const p of parsed) {
      const existing = team.players.find((x) => x.number && x.number === p.number && x.active !== false);
      if (existing) {
        upsertPlayer(team, { ...existing, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)) });
        updated++;
      } else {
        upsertPlayer(team, p);
        added++;
      }
    }
    toast(`Imported roster: ${added} added, ${updated} updated.`);
    render(el);
  };
  el.querySelector('[data-edit-team]').onclick = async () => {
    const data = await modal('Edit team', `
      <label>School / team name<input name="name" required value="${esc(team.name)}" /></label>
      <div class="row">
        <label>Level<input name="level" value="${esc(team.level)}" /></label>
        <label>Season<input name="season" value="${esc(team.season)}" /></label>
      </div>`);
    if (!data) return;
    Object.assign(team, data);
    save();
    rerender();
  };
  el.querySelector('[data-delete-team]').onclick = () => {
    if (!confirm(`Delete ${team.name} ${team.season}, its roster and ALL of its games? This cannot be undone.`)) return;
    deleteTeam(team.id);
    rerender();
  };
  el.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => editPlayer(team, team.players.find((p) => p.id === b.dataset.edit));
  });
  el.querySelectorAll('[data-toggle]').forEach((b) => {
    b.onclick = () => {
      const p = team.players.find((x) => x.id === b.dataset.toggle);
      p.active = p.active === false;
      save();
      render(el);
    };
  });
  el.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => {
      const p = team.players.find((x) => x.id === b.dataset.remove);
      if (!confirm(`Remove ${playerName(p)}?`)) return;
      if (removePlayer(team, p.id)) toast(`${playerName(p)} has recorded stats, so they were marked inactive instead.`);
      render(el);
    };
  });

  async function editPlayer(t, player = {}) {
    const opt = (list, v) => list.map((o) => `<option ${o === (v || '') ? 'selected' : ''} value="${esc(o)}">${esc(o || '—')}</option>`).join('');
    const data = await modal(player.id ? 'Edit player' : 'Add player', `
      <div class="row">
        <label class="narrow">Jersey #<input name="number" required inputmode="numeric" maxlength="3" value="${esc(player.number)}" autofocus /></label>
        <label>First name<input name="first" required value="${esc(player.first)}" /></label>
        <label>Last name<input name="last" required value="${esc(player.last)}" /></label>
      </div>
      <div class="row">
        <label>Grade<select name="grade">${opt(GRADES, player.grade)}</select></label>
        <label>Position<select name="pos">${opt(POSITIONS, player.pos)}</select></label>
        <label>Height<input name="height" placeholder="6-2" value="${esc(player.height)}" /></label>
      </div>`);
    if (!data) return;
    const clash = t.players.find((p) => p.id !== player.id && p.active !== false && p.number === data.number);
    if (clash && !confirm(`#${data.number} is already used by ${playerName(clash)}. Save anyway?`)) return;
    upsertPlayer(t, { ...player, ...data });
    render(el);
    if (!player.id) editPlayer(t); // keep adding quickly
  }
}
