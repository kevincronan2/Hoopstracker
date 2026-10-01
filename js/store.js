// App state, persisted to localStorage. Everything lives in one JSON document so it can be
// backed up / restored as a single file.

const KEY = 'hoopstracker.v1';
const listeners = new Set();

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function blank() {
  return {
    version: 1,
    settings: { supplierId: '', mpFields: null, periodLen: 8, periods: 4, otLen: 4 },
    teams: [],
    games: [],
    activeTeamId: null,
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...blank(), ...JSON.parse(raw) };
  } catch (err) {
    console.error('Could not read saved data', err);
  }
  return blank();
}

export const state = load();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150);
  for (const fn of listeners) fn();
}

export function flush() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    alert(`Could not save data: ${err.message}`);
  }
}
window.addEventListener('beforeunload', flush);

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---- Teams -------------------------------------------------------------------------------

export function activeTeam() {
  return state.teams.find((t) => t.id === state.activeTeamId) || state.teams[0] || null;
}

export function addTeam({ name, season, level }) {
  const team = { id: uid(), name, season, level, players: [] };
  state.teams.push(team);
  state.activeTeamId = team.id;
  save();
  return team;
}

export function deleteTeam(id) {
  state.teams = state.teams.filter((t) => t.id !== id);
  state.games = state.games.filter((g) => g.teamId !== id);
  if (state.activeTeamId === id) state.activeTeamId = state.teams[0]?.id || null;
  save();
}

// ---- Players -----------------------------------------------------------------------------

export function upsertPlayer(team, data) {
  if (data.id) {
    Object.assign(team.players.find((p) => p.id === data.id), data);
  } else {
    team.players.push({ active: true, ...data, id: uid() });
  }
  save();
}

export function removePlayer(team, id) {
  const used = state.games.some((g) => g.teamId === team.id && g.events.some((e) => e.playerId === id));
  if (used) {
    // Keep history intact: deactivate instead of deleting.
    team.players.find((p) => p.id === id).active = false;
  } else {
    team.players = team.players.filter((p) => p.id !== id);
  }
  save();
  return used;
}

// ---- Games -------------------------------------------------------------------------------

export function teamGames(teamId) {
  return state.games
    .filter((g) => g.teamId === teamId)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

export function addGame(teamId, data) {
  const s = state.settings;
  const game = {
    id: uid(),
    teamId,
    date: data.date,
    opponent: data.opponent,
    location: data.location || 'home',
    gameType: data.gameType || 'regular',
    nfhsUrl: data.nfhsUrl || '',
    periods: Number(data.periods) || s.periods || 4,
    periodLen: (Number(data.periodLen) || s.periodLen || 8) * 60,
    otLen: (Number(s.otLen) || 4) * 60,
    status: 'scheduled',
    events: [],
    played: [],
    onCourt: [],
    seconds: {},
    clock: null,
    notes: '',
  };
  game.clock = { period: 1, remaining: game.periodLen, running: false };
  state.games.push(game);
  save();
  return game;
}

export function getGame(id) {
  return state.games.find((g) => g.id === id);
}

export function deleteGame(id) {
  state.games = state.games.filter((g) => g.id !== id);
  save();
}

// ---- Backup ------------------------------------------------------------------------------

export function exportBackup() {
  flush();
  return JSON.stringify(state, null, 2);
}

export function importBackup(json) {
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.teams) || !Array.isArray(data.games)) {
    throw new Error('Not a HoopsTracker backup file.');
  }
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, blank(), data);
  save();
  flush();
}
