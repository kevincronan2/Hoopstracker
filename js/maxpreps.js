// MaxPreps stat-import file builder.
//
// MaxPreps "Stat Import" format (https://www.maxpreps.com/utility/stat_import/field_specs.aspx):
//   - plain .txt file, every field pipe (|) delimited, filename without quotes or parentheses
//   - line 1: your 32-character Stat Supplier ID
//   - line 2: field names; the first must be the jersey number, the rest in any order.
//     Names must match MaxPreps' field names exactly, and only declared fields are updated,
//     so several imports for the same game can be layered.
//   - line 3+: one line per athlete, values in the same order as line 2
//
// Field names are editable in Settings so they can be matched to the spec page if MaxPreps
// renames anything; these defaults are our best mapping of MaxPreps' basketball fields.

import { computeBoxScore } from './stats.js';

export const JERSEY_FIELD = 'Jersey';

export const DEFAULT_MP_FIELDS = [
  { key: 'min', name: 'MinutesPlayed', enabled: true },
  { key: 'pts', name: 'Points', enabled: true },
  { key: 'fgm', name: 'FieldGoalsMade', enabled: true },
  { key: 'fga', name: 'FieldGoalAttempts', enabled: true },
  { key: 'tpm', name: 'ThreePointsMade', enabled: true },
  { key: 'tpa', name: 'ThreePointAttempts', enabled: true },
  { key: 'ftm', name: 'FreeThrowsMade', enabled: true },
  { key: 'fta', name: 'FreeThrowAttempts', enabled: true },
  { key: 'oreb', name: 'OffensiveRebounds', enabled: true },
  { key: 'dreb', name: 'DefensiveRebounds', enabled: true },
  { key: 'ast', name: 'Assists', enabled: true },
  { key: 'stl', name: 'Steals', enabled: true },
  { key: 'blk', name: 'BlockedShots', enabled: true },
  { key: 'to', name: 'Turnovers', enabled: true },
  { key: 'pf', name: 'PersonalFouls', enabled: true },
  { key: 'tech', name: 'TechnicalFouls', enabled: true },
  { key: 'chg', name: 'Charges', enabled: true },
  { key: 'defl', name: 'Deflections', enabled: true },
];

/** Merge saved settings with defaults so newly added stats show up for existing users. */
export function resolveMpFields(saved) {
  const byKey = new Map((saved || []).map((f) => [f.key, f]));
  return DEFAULT_MP_FIELDS.map((d) => ({ ...d, ...(byKey.get(d.key) || {}) }));
}

const clean = (v) => String(v ?? '').replace(/[|\r\n]/g, ' ').trim();

/**
 * Build the MaxPreps import text for one game.
 * Only players who appeared in the game are included (MaxPreps asks that zeros are only
 * sent when the stat really is zero; for a player who played, a 0 is a real zero).
 * Minutes are omitted entirely when the game has no tracked minutes, so an import never
 * overwrites minutes entered elsewhere with zeros.
 */
export function buildMaxPrepsFile(game, roster, settings) {
  const supplierId = clean(settings?.supplierId);
  const box = computeBoxScore(game, roster);
  const played = box.players.filter((r) => r.played);
  const tracksMinutes = Object.values(game.seconds || {}).some((s) => s > 0);

  const fields = resolveMpFields(settings?.mpFields).filter(
    (f) => f.enabled && clean(f.name) && (f.key !== 'min' || tracksMinutes),
  );

  const lines = [supplierId, [JERSEY_FIELD, ...fields.map((f) => clean(f.name))].join('|')];
  const warnings = [];
  for (const { player, line } of played) {
    if (!clean(player.number)) {
      warnings.push(`${player.first} ${player.last} has no jersey number and was skipped.`);
      continue;
    }
    lines.push([clean(player.number), ...fields.map((f) => line[f.key] ?? 0)].join('|'));
  }
  const dupes = findDuplicateNumbers(played.map((r) => r.player));
  if (dupes.length) warnings.push(`Duplicate jersey numbers: ${dupes.join(', ')}. MaxPreps matches on jersey number.`);
  if (!/^[A-Za-z0-9-]{32,36}$/.test(supplierId)) {
    warnings.push('Stat Supplier ID is missing or not 32 characters (set it in Settings). MaxPreps requires it on line 1.');
  }
  if (!played.length) warnings.push('No players have stats in this game.');
  return { text: lines.join('\r\n') + '\r\n', filename: maxPrepsFilename(game), warnings };
}

export function maxPrepsFilename(game) {
  const base = `${game.date || 'game'}_${game.location === 'away' ? 'at' : 'vs'}_${game.opponent || 'opponent'}`;
  return base.replace(/["'()]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_') + '.txt';
}

function findDuplicateNumbers(players) {
  const seen = new Map();
  for (const p of players) seen.set(clean(p.number), (seen.get(clean(p.number)) || 0) + 1);
  return [...seen].filter(([n, c]) => n && c > 1).map(([n]) => `#${n}`);
}
