// Merge scoreboard readings and Claude's play-by-play into proposed stat events (pure, unit tested).
//
// The scoreboard is treated as the source of truth for points: every increase in our score must be
// explained by made shots, and every made shot Claude reports should line up with a score change.

import { parseClock } from '../stats.js';

export const AI_EVENT_TYPES = [
  'FG2_MADE', 'FG2_MISS', 'FG3_MADE', 'FG3_MISS', 'FT_MADE', 'FT_MISS',
  'OREB', 'DREB', 'AST', 'STL', 'BLK', 'TO', 'PF', 'CHG', 'DEFL',
];
const MADE_POINTS = { FG2_MADE: 2, FG3_MADE: 3, FT_MADE: 1 };
const TYPE_FOR_POINTS = { 1: 'FT_MADE', 2: 'FG2_MADE', 3: 'FG3_MADE' };

export const AUTO_ACCEPT_CONFIDENCE = 0.6;
const MATCH_BEFORE = 25; // a made shot can show on the scoreboard up to this many seconds later
const MATCH_AFTER = 3;

export const FLAG_TEXT = {
  'player-unknown': 'Shooter not identified',
  'unknown-jersey': 'Jersey # not on roster',
  'type-corrected': 'Shot value corrected from scoreboard',
  'no-score-change': 'Scoreboard did not change — may be a miss',
  'combined-score-change': 'Several points registered at once — check the split',
  'score-went-down': 'Scoreboard reading went backwards and was ignored',
};

/** "1st", "Q2", "2nd Half", "OT", "2OT", "OT2" -> period number. */
export function parsePeriod(text, regPeriods = 4) {
  const s = String(text || '').toUpperCase();
  if (!s.trim()) return null;
  if (s.includes('OT')) {
    const n = s.match(/(\d+)/);
    return regPeriods + (n ? Number(n[1]) : 1);
  }
  const n = s.match(/(\d+)/);
  return n ? Number(n[1]) : null;
}

/** Keep legible readings whose scores never go down; returns { readings, dropped }. */
export function cleanReadings(raw) {
  const sorted = [...raw].filter((r) => r.legible !== false && r.our >= 0 && r.opp >= 0).sort((a, b) => a.t - b.t);
  const readings = [];
  let dropped = 0;
  for (const r of sorted) {
    const prev = readings[readings.length - 1];
    if (prev && (r.our < prev.our || r.opp < prev.opp)) {
      dropped++;
      continue;
    }
    readings.push(r);
  }
  return { readings, dropped };
}

export function scoreChanges(readings) {
  const out = [];
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1];
    const b = readings[i];
    if (b.our > a.our) out.push({ t: b.t, team: 'us', points: b.our - a.our });
    if (b.opp > a.opp) out.push({ t: b.t, team: 'opp', points: b.opp - a.opp });
  }
  return out;
}

/** Split a multi-point jump into plausible scoring plays (4 -> 2+2, 5 -> 2+3). */
export function splitPoints(d) {
  const out = [];
  let left = d;
  while (left > 3) {
    out.push(2);
    left -= 2;
  }
  if (left > 0) out.push(left);
  return out;
}

/** Remove duplicate reports of the same action from overlapping windows. */
export function dedupeAiEvents(events, within = 2.5) {
  const sorted = [...events].sort((a, b) => a.t - b.t);
  const out = [];
  for (const e of sorted) {
    const dup = out.find((o) => o.type === e.type && normJersey(o.jersey) === normJersey(e.jersey) && Math.abs(o.t - e.t) <= within);
    if (dup) {
      if ((e.confidence ?? 0) > (dup.confidence ?? 0)) Object.assign(dup, e);
    } else out.push({ ...e });
  }
  return out;
}

const normJersey = (j) => String(j ?? '').replace(/^#/, '').trim().replace(/^0+(?=\d)/, '');

export function playerForJersey(roster, jersey) {
  const j = normJersey(jersey);
  if (!j) return null;
  return roster.find((p) => normJersey(p.number) === j && p.active !== false)
    || roster.find((p) => normJersey(p.number) === j) || null;
}

/** Find unmatched made shots near time t whose points add up to `points`. */
function findMatch(candidates, points) {
  const single = candidates.filter((c) => MADE_POINTS[c.type] === points);
  if (single.length) return [single[single.length - 1]];
  // Try pairs and triples (e.g. two made free throws registering as +2).
  const n = candidates.length;
  let best = null;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const pair = [candidates[i], candidates[j]];
      if (sum(pair) === points && (!best || latest(pair) > latest(best))) best = pair;
      for (let k = j + 1; k < n; k++) {
        const tri = [...pair, candidates[k]];
        if (sum(tri) === points && (!best || latest(tri) > latest(best))) best = tri;
      }
    }
  }
  return best;
}
const sum = (evs) => evs.reduce((s, e) => s + MADE_POINTS[e.type], 0);
const latest = (evs) => Math.max(...evs.map((e) => e.t));

/**
 * Build proposals from scoreboard readings and Claude's events.
 * @returns {{ proposals: object[], warnings: string[] }}
 */
export function reconcile({ readings: rawReadings = [], aiEvents = [], roster = [], periods = 4, hasScoreboard = true }) {
  const warnings = [];
  const { readings, dropped } = cleanReadings(rawReadings);
  if (dropped) warnings.push(`${dropped} scoreboard reading(s) went backwards and were ignored.`);
  if (hasScoreboard && readings.length && (readings[0].our > 0 || readings[0].opp > 0)) {
    warnings.push(`The video starts at ${readings[0].our}–${readings[0].opp}; points scored before that aren't counted.`);
  }
  const changes = hasScoreboard ? scoreChanges(readings) : [];
  const events = dedupeAiEvents(aiEvents.filter((e) => AI_EVENT_TYPES.includes(e.type)));
  const used = new Set();
  const proposals = [];
  let seq = 0;

  const add = (p) => {
    const player = p.playerId !== undefined ? null : playerForJersey(roster, p.jersey);
    const flags = [...(p.flags || [])];
    let playerId = p.playerId ?? player?.id ?? null;
    if (p.team !== 'opp' && !playerId) flags.push(normJersey(p.jersey) ? 'unknown-jersey' : 'player-unknown');
    const where = locate(readings, p.t, periods);
    const proposal = {
      id: `p${seq++}`,
      t: p.t,
      type: p.type,
      team: p.team || 'us',
      value: p.value,
      jersey: normJersey(p.jersey),
      playerId,
      confidence: round2(p.confidence ?? 0.5),
      source: p.source,
      note: p.note || '',
      flags: [...new Set(flags)],
      period: where.period,
      clock: where.clock,
    };
    const blocking = proposal.flags.some((f) => f !== 'type-corrected');
    proposal.status = proposal.team === 'opp' || (playerId && !blocking && proposal.confidence >= AUTO_ACCEPT_CONFIDENCE) ? 'accepted' : 'pending';
    proposals.push(proposal);
  };

  for (const ch of changes) {
    if (ch.team === 'opp') {
      add({ t: ch.t, type: 'OPP_PTS', team: 'opp', value: ch.points, confidence: 0.95, source: 'scoreboard', playerId: null });
      continue;
    }
    const near = events.filter((e) => !used.has(e) && MADE_POINTS[e.type] && e.t >= ch.t - MATCH_BEFORE && e.t <= ch.t + MATCH_AFTER);
    const match = findMatch(near, ch.points);
    if (match) {
      for (const e of match) {
        used.add(e);
        add({ ...e, confidence: Math.max(e.confidence ?? 0.5, 0.85), source: 'both' });
      }
      continue;
    }
    if (ch.points <= 3 && near.length) {
      // Claude saw a basket but valued it differently (e.g. foot on the line): trust the scoreboard.
      const e = near[near.length - 1];
      used.add(e);
      add({ ...e, type: TYPE_FOR_POINTS[ch.points], confidence: Math.max(e.confidence ?? 0.5, 0.7), source: 'both', flags: ['type-corrected'] });
      continue;
    }
    const parts = splitPoints(ch.points);
    for (const pts of parts) {
      add({
        t: ch.t, type: TYPE_FOR_POINTS[pts], jersey: '', confidence: 0.9, source: 'scoreboard',
        flags: parts.length > 1 ? ['combined-score-change'] : [],
      });
    }
  }

  const covered = (t) => readings.length && t >= readings[0].t && t <= readings[readings.length - 1].t + MATCH_AFTER;
  for (const e of events) {
    if (used.has(e)) continue;
    if (MADE_POINTS[e.type] && hasScoreboard && covered(e.t)) {
      add({ ...e, confidence: (e.confidence ?? 0.5) * 0.4, source: 'ai', flags: ['no-score-change'] });
    } else {
      add({ ...e, source: 'ai' });
    }
  }

  proposals.sort((a, b) => a.t - b.t);
  return { proposals, warnings };
}

/** Period and clock for a video time, from the nearest scoreboard reading. */
export function locate(readings, t, periods = 4) {
  if (!readings.length) return { period: 1, clock: null };
  let before = null;
  let after = null;
  for (const r of readings) {
    if (r.t <= t) before = r;
    else if (!after) after = r;
  }
  const ref = before || after;
  const periodOf = (r) => parsePeriod(r?.period, periods);
  const period = periodOf(before) ?? periodOf(after) ?? 1;
  const close = Math.abs(ref.t - t) <= 3 ? parseClock(ref.clock ?? '') : null;
  return { period, clock: close };
}

const round2 = (x) => Math.round(x * 100) / 100;
