import { state, activeTeam, save, addTeam } from './store.js';
import { esc, modal } from './util.js';
import * as roster from './views/roster.js';
import * as games from './views/games.js';
import * as tracker from './views/tracker.js';
import * as boxscore from './views/boxscore.js';
import * as season from './views/season.js';
import * as settings from './views/settings.js';
import * as auto from './views/auto.js';

const routes = [
  [/^#\/roster$/, roster, 'roster'],
  [/^#\/games$/, games, 'games'],
  [/^#\/game\/([\w]+)\/track$/, tracker, 'games'],
  [/^#\/game\/([\w]+)\/box$/, boxscore, 'games'],
  [/^#\/game\/([\w]+)\/auto$/, auto, 'games'],
  [/^#\/season$/, season, 'season'],
  [/^#\/settings$/, settings, 'settings'],
];

const view = document.getElementById('view');
let cleanup = null;

export function render() {
  cleanup?.();
  cleanup = null;
  renderTeamSwitch();
  const hash = location.hash || '#/games';
  const match = routes.find(([re]) => re.test(hash));
  if (!match) {
    location.hash = '#/games';
    return;
  }
  const [re, mod, tab] = match;
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.dataset.view = mod === tracker ? 'tracker' : '';
  const params = hash.match(re).slice(1);

  if (!activeTeam() && mod !== settings) {
    view.innerHTML = welcome();
    view.querySelector('[data-new-team]').onclick = newTeam;
    return;
  }
  cleanup = mod.render(view, ...params) || null;
}

function welcome() {
  return `
    <section class="card welcome">
      <h1>Welcome to HoopsTracker</h1>
      <p>Track every MaxPreps basketball stat while you watch NFHS Network video, then export a
      MaxPreps import file in one click.</p>
      <ol>
        <li>Create your team and add the roster (or import it from CSV).</li>
        <li>Add a game and attach the NFHS Network link or a downloaded/recorded video.</li>
        <li>Tag stats with clicks or keyboard shortcuts as you watch.</li>
        <li>Export the box score to MaxPreps.</li>
      </ol>
      <button class="btn primary" data-new-team>Create your team</button>
    </section>`;
}

export async function newTeam() {
  const year = new Date().getFullYear();
  const month = new Date().getMonth();
  const seasonGuess = month >= 6 ? `${year}-${String(year + 1).slice(2)}` : `${year - 1}-${String(year).slice(2)}`;
  const data = await modal('New team', `
    <label>School / team name<input name="name" required placeholder="Central High Eagles" /></label>
    <div class="row">
      <label>Level
        <select name="level"><option>Varsity</option><option>JV</option><option>Freshman</option><option>Sophomore</option></select>
      </label>
      <label>Season<input name="season" value="${seasonGuess}" /></label>
    </div>`, { submitLabel: 'Create team' });
  if (!data) return;
  addTeam(data);
  location.hash = '#/roster';
  render();
}

function renderTeamSwitch() {
  const el = document.getElementById('team-switch');
  const active = activeTeam();
  if (!state.teams.length) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `
    <select aria-label="Active team">
      ${state.teams.map((t) => `<option value="${t.id}" ${t.id === active?.id ? 'selected' : ''}>${esc(t.name)} · ${esc(t.level)} ${esc(t.season)}</option>`).join('')}
      <option value="__new">+ New team…</option>
    </select>`;
  el.querySelector('select').onchange = (e) => {
    if (e.target.value === '__new') {
      e.target.value = active?.id;
      newTeam();
      return;
    }
    state.activeTeamId = e.target.value;
    save();
    if (/^#\/game\//.test(location.hash)) location.hash = '#/games';
    render();
  };
}

window.addEventListener('hashchange', render);
render();
