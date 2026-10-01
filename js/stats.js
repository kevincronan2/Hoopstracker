// Stat definitions and box-score math. Pure functions only (no DOM) so they can be unit tested.

export const TEAM = 'TEAM'; // pseudo-player for team rebounds / team turnovers
export const OPP = 'OPP'; // opponent scoring

// Every recordable event. `key` is the default keyboard shortcut in the tracker.
export const EVENT_TYPES = {
  FG2_MADE: { label: '2PT Make', short: '2 ✓', key: 'q', group: 'shot' },
  FG2_MISS: { label: '2PT Miss', short: '2 ✗', key: 'a', group: 'shot' },
  FG3_MADE: { label: '3PT Make', short: '3 ✓', key: 'w', group: 'shot' },
  FG3_MISS: { label: '3PT Miss', short: '3 ✗', key: 's', group: 'shot' },
  FT_MADE: { label: 'FT Make', short: 'FT ✓', key: 'e', group: 'shot' },
  FT_MISS: { label: 'FT Miss', short: 'FT ✗', key: 'd', group: 'shot' },
  OREB: { label: 'Off Rebound', short: 'OREB', key: 'r', group: 'other' },
  DREB: { label: 'Def Rebound', short: 'DREB', key: 'f', group: 'other' },
  AST: { label: 'Assist', short: 'AST', key: 't', group: 'other' },
  STL: { label: 'Steal', short: 'STL', key: 'g', group: 'other' },
  BLK: { label: 'Block', short: 'BLK', key: 'y', group: 'other' },
  TO: { label: 'Turnover', short: 'TO', key: 'h', group: 'other' },
  PF: { label: 'Personal Foul', short: 'PF', key: 'u', group: 'other' },
  TECH: { label: 'Technical Foul', short: 'TECH', key: 'j', group: 'other' },
  CHG: { label: 'Charge Taken', short: 'CHG', key: 'i', group: 'other' },
  DEFL: { label: 'Deflection', short: 'DEFL', key: 'k', group: 'other' },
  OPP_PTS: { label: 'Opponent Score', short: 'OPP', key: null, group: 'opp' },
};

// Columns of an individual stat line, in display order.
export const STAT_COLUMNS = [
  { key: 'min', label: 'MIN', title: 'Minutes played' },
  { key: 'pts', label: 'PTS', title: 'Points' },
  { key: 'fgm', label: 'FGM', title: 'Field goals made' },
  { key: 'fga', label: 'FGA', title: 'Field goals attempted' },
  { key: 'fgPct', label: 'FG%', title: 'Field goal percentage', pct: true },
  { key: 'twoPm', label: '2PM', title: '2-point field goals made' },
  { key: 'twoPa', label: '2PA', title: '2-point field goals attempted' },
  { key: 'tpm', label: '3PM', title: '3-pointers made' },
  { key: 'tpa', label: '3PA', title: '3-pointers attempted' },
  { key: 'tpPct', label: '3P%', title: '3-point percentage', pct: true },
  { key: 'ftm', label: 'FTM', title: 'Free throws made' },
  { key: 'fta', label: 'FTA', title: 'Free throws attempted' },
  { key: 'ftPct', label: 'FT%', title: 'Free throw percentage', pct: true },
  { key: 'oreb', label: 'OREB', title: 'Offensive rebounds' },
  { key: 'dreb', label: 'DREB', title: 'Defensive rebounds' },
  { key: 'reb', label: 'REB', title: 'Total rebounds' },
  { key: 'ast', label: 'AST', title: 'Assists' },
  { key: 'stl', label: 'STL', title: 'Steals' },
  { key: 'blk', label: 'BLK', title: 'Blocked shots' },
  { key: 'to', label: 'TO', title: 'Turnovers' },
  { key: 'pf', label: 'PF', title: 'Personal fouls' },
  { key: 'tech', label: 'TF', title: 'Technical fouls' },
  { key: 'chg', label: 'CHG', title: 'Charges taken' },
  { key: 'defl', label: 'DEFL', title: 'Deflections' },
];

const COUNTING = ['fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf', 'tech', 'chg', 'defl'];

export function emptyLine() {
  const line = { seconds: 0 };
  for (const k of COUNTING) line[k] = 0;
  return line;
}

export function applyEvent(line, type) {
  switch (type) {
    case 'FG2_MADE': line.fgm++; line.fga++; break;
    case 'FG2_MISS': line.fga++; break;
    case 'FG3_MADE': line.fgm++; line.fga++; line.tpm++; line.tpa++; break;
    case 'FG3_MISS': line.fga++; line.tpa++; break;
    case 'FT_MADE': line.ftm++; line.fta++; break;
    case 'FT_MISS': line.fta++; break;
    case 'OREB': line.oreb++; break;
    case 'DREB': line.dreb++; break;
    case 'AST': line.ast++; break;
    case 'STL': line.stl++; break;
    case 'BLK': line.blk++; break;
    case 'TO': line.to++; break;
    case 'PF': line.pf++; break;
    case 'TECH': line.tech++; break;
    case 'CHG': line.chg++; break;
    case 'DEFL': line.defl++; break;
    default: break;
  }
  return line;
}

const pct = (m, a) => (a > 0 ? m / a : null);

// Add derived fields (points, rebounds, percentages, minutes) to a raw counting line.
export function finalizeLine(line) {
  const out = { ...line };
  out.twoPm = line.fgm - line.tpm;
  out.twoPa = line.fga - line.tpa;
  out.pts = out.twoPm * 2 + line.tpm * 3 + line.ftm;
  out.reb = line.oreb + line.dreb;
  out.fgPct = pct(line.fgm, line.fga);
  out.tpPct = pct(line.tpm, line.tpa);
  out.ftPct = pct(line.ftm, line.fta);
  out.min = Math.round((line.seconds || 0) / 60);
  return out;
}

export function addLines(a, b) {
  const out = { ...a };
  for (const k of [...COUNTING, 'seconds']) out[k] = (a[k] || 0) + (b[k] || 0);
  return out;
}

export function pointsForEvent(type) {
  if (type === 'FG2_MADE') return 2;
  if (type === 'FG3_MADE') return 3;
  if (type === 'FT_MADE') return 1;
  return 0;
}

export function periodLabel(period, regPeriods = 4) {
  if (period <= regPeriods) return regPeriods === 2 ? `H${period}` : `Q${period}`;
  return `OT${period - regPeriods}`;
}

/**
 * Build the full box score for one game.
 * Returns { players: [{player, line, played}], team (TEAM pseudo-player line), totals, score, opp, byPeriod }
 */
export function computeBoxScore(game, roster) {
  const lines = new Map();
  const get = (pid) => {
    if (!lines.has(pid)) lines.set(pid, emptyLine());
    return lines.get(pid);
  };
  const byPeriod = {}; // period -> {us, them}
  const bump = (period, side, pts) => {
    byPeriod[period] ??= { us: 0, them: 0 };
    byPeriod[period][side] += pts;
  };

  for (const ev of game.events || []) {
    if (ev.type === 'OPP_PTS') {
      bump(ev.period, 'them', ev.value || 0);
      continue;
    }
    applyEvent(get(ev.playerId), ev.type);
    const pts = pointsForEvent(ev.type);
    if (pts) bump(ev.period, 'us', pts);
  }
  for (const [pid, secs] of Object.entries(game.seconds || {})) get(pid).seconds += secs;

  const playedSet = new Set([...(game.played || []), ...lines.keys()]);
  const players = roster
    .filter((p) => playedSet.has(p.id) || p.active !== false)
    .map((player) => ({
      player,
      played: playedSet.has(player.id),
      line: finalizeLine(lines.get(player.id) || emptyLine()),
    }))
    .sort((a, b) => jerseySort(a.player, b.player));

  const team = finalizeLine(lines.get(TEAM) || emptyLine());
  let total = emptyLine();
  for (const [pid, l] of lines) if (pid !== TEAM) total = addLines(total, l);
  total = addLines(total, { ...(lines.get(TEAM) || emptyLine()), seconds: 0 });
  const totals = finalizeLine(total);

  const opp = Object.values(byPeriod).reduce((s, p) => s + p.them, 0);
  return { players, team, totals, score: totals.pts, opp, byPeriod };
}

export function jerseySort(a, b) {
  const na = parseInt(a.number, 10);
  const nb = parseInt(b.number, 10);
  if (Number.isNaN(na) && Number.isNaN(nb)) return String(a.number).localeCompare(String(b.number));
  if (Number.isNaN(na)) return 1;
  if (Number.isNaN(nb)) return -1;
  return na - nb || String(a.number).length - String(b.number).length;
}

/** Season aggregate across games: [{player, gp, line (totals), avg (per game)}] */
export function computeSeason(games, roster) {
  const acc = new Map(roster.map((p) => [p.id, { player: p, gp: 0, raw: emptyLine() }]));
  const record = { w: 0, l: 0, t: 0, pf: 0, pa: 0 };
  for (const g of games) {
    const box = computeBoxScore(g, roster);
    for (const row of box.players) {
      if (!row.played) continue;
      const a = acc.get(row.player.id);
      a.gp++;
      a.raw = addLines(a.raw, row.line);
    }
    if (g.status === 'final') {
      record.pf += box.score;
      record.pa += box.opp;
      if (box.score > box.opp) record.w++;
      else if (box.score < box.opp) record.l++;
      else record.t++;
    }
  }
  const rows = [...acc.values()]
    .map(({ player, gp, raw }) => {
      const line = finalizeLine(raw);
      const avg = {};
      for (const c of STAT_COLUMNS) {
        avg[c.key] = c.pct ? line[c.key] : gp ? line[c.key] / gp : 0;
      }
      avg.min = gp ? raw.seconds / 60 / gp : 0;
      return { player, gp, line, avg };
    })
    .sort((a, b) => jerseySort(a.player, b.player));
  return { rows, record };
}

export function formatStat(value, col) {
  if (col?.pct) return value == null ? '–' : (value * 100).toFixed(1);
  if (typeof value !== 'number') return '';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function parseClock(text) {
  const m = String(text).trim().match(/^(\d+):(\d{1,2}(?:\.\d)?)$|^(\d+(?:\.\d)?)$/);
  if (!m) return null;
  if (m[3] !== undefined) return Number(m[3]);
  return Number(m[1]) * 60 + Number(m[2]);
}
