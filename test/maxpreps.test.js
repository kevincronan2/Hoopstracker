import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMaxPrepsFile, maxPrepsFilename, DEFAULT_MP_FIELDS } from '../js/maxpreps.js';

const roster = [
  { id: 'a', number: '3', first: 'Ava', last: 'Ames' },
  { id: 'b', number: '23', first: 'Bo', last: 'Bell' },
  { id: 'c', number: '10', first: 'Cy', last: 'Cole' },
];
const SID = '0123456789abcdef0123456789abcdef';
const game = {
  date: '2026-12-05', opponent: "St. Mary's (Prep)", location: 'away',
  played: ['b'], seconds: {},
  events: [
    { playerId: 'a', type: 'FG3_MADE', period: 1 },
    { playerId: 'a', type: 'STL', period: 1 },
  ],
};

test('builds pipe-delimited file: supplier id, header, one row per player who played', () => {
  const { text, warnings } = buildMaxPrepsFile(game, roster, { supplierId: SID });
  const lines = text.trim().split('\r\n');
  assert.equal(lines[0], SID);
  const header = lines[1].split('|');
  assert.equal(header[0], 'Jersey');
  assert.ok(!header.includes('MinutesPlayed'), 'minutes omitted when not tracked');
  assert.equal(lines.length, 4); // id, header, #3, #23 (not #10 who did not play)
  const row3 = Object.fromEntries(header.map((h, i) => [h, lines[2].split('|')[i]]));
  assert.equal(row3.Jersey, '3');
  assert.equal(row3.Points, '3');
  assert.equal(row3.ThreePointsMade, '1');
  assert.equal(row3.Steals, '1');
  assert.equal(lines[3].split('|')[0], '23');
  assert.deepEqual(warnings, []);
});

test('respects disabled/renamed fields and includes minutes when tracked', () => {
  const mpFields = DEFAULT_MP_FIELDS.map((f) => ({ ...f, enabled: ['pts', 'min'].includes(f.key) }));
  mpFields.find((f) => f.key === 'pts').name = 'Pts';
  const { text } = buildMaxPrepsFile({ ...game, seconds: { a: 754 } }, roster, { supplierId: SID, mpFields });
  const lines = text.trim().split('\r\n');
  assert.equal(lines[1], 'Jersey|MinutesPlayed|Pts');
  assert.equal(lines[2], '3|13|3');
  assert.equal(lines[3], '23|0|0');
});

test('warns about missing supplier id and duplicate jerseys', () => {
  const dupRoster = roster.map((p) => (p.id === 'b' ? { ...p, number: '3' } : p));
  const { warnings } = buildMaxPrepsFile(game, dupRoster, { supplierId: '' });
  assert.ok(warnings.some((w) => w.includes('Supplier ID')));
  assert.ok(warnings.some((w) => w.includes('Duplicate')));
});

test('filename has no quotes or parentheses', () => {
  const name = maxPrepsFilename(game);
  assert.equal(name, '2026-12-05_at_St_Marys_Prep.txt');
  assert.ok(!/["'()]/.test(name));
});
