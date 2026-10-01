import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBoxScore, computeSeason, parseClock, formatClock, TEAM, OPP } from '../js/stats.js';

const roster = [
  { id: 'a', number: '3', first: 'Ava', last: 'Ames' },
  { id: 'b', number: '23', first: 'Bo', last: 'Bell' },
  { id: 'c', number: '10', first: 'Cy', last: 'Cole' },
  { id: 'd', number: '5', first: 'Di', last: 'Day', active: false },
];
const ev = (playerId, type, period = 1, extra = {}) => ({ id: Math.random().toString(), playerId, type, period, ...extra });

function sampleGame() {
  return {
    status: 'final',
    played: [],
    seconds: { a: 600, b: 960 },
    events: [
      ev('a', 'FG2_MADE'), ev('a', 'FG3_MADE'), ev('a', 'FG3_MISS'), ev('a', 'FT_MADE'), ev('a', 'FT_MISS'),
      ev('b', 'FG2_MISS', 2), ev('b', 'OREB', 2), ev('b', 'FG2_MADE', 2), ev('b', 'AST', 2), ev('b', 'PF', 2),
      ev(TEAM, 'DREB', 2), ev(TEAM, 'TO', 2),
      ev(OPP, 'OPP_PTS', 1, { value: 3 }), ev(OPP, 'OPP_PTS', 2, { value: 2 }),
    ],
  };
}

test('computes shooting splits, points and rebounds', () => {
  const box = computeBoxScore(sampleGame(), roster);
  const a = box.players.find((r) => r.player.id === 'a').line;
  assert.equal(a.pts, 6);
  assert.equal(a.fgm, 2);
  assert.equal(a.fga, 3);
  assert.equal(a.tpm, 1);
  assert.equal(a.tpa, 2);
  assert.equal(a.twoPm, 1);
  assert.equal(a.twoPa, 1);
  assert.equal(a.ftm, 1);
  assert.equal(a.fta, 2);
  assert.equal(a.ftPct, 0.5);
  assert.equal(a.min, 10);

  const b = box.players.find((r) => r.player.id === 'b').line;
  assert.equal(b.pts, 2);
  assert.equal(b.reb, 1);
  assert.equal(b.min, 16);
});

test('team totals include team rebounds/turnovers; score by period', () => {
  const box = computeBoxScore(sampleGame(), roster);
  assert.equal(box.score, 8);
  assert.equal(box.opp, 5);
  assert.equal(box.totals.reb, 2);
  assert.equal(box.totals.to, 1);
  assert.deepEqual(box.byPeriod[1], { us: 6, them: 3 });
  assert.deepEqual(box.byPeriod[2], { us: 2, them: 2 });
});

test('played flags and jersey ordering; inactive players hidden unless they played', () => {
  const box = computeBoxScore(sampleGame(), roster);
  assert.deepEqual(box.players.map((r) => r.player.number), ['3', '10', '23']);
  assert.deepEqual(box.players.map((r) => r.played), [true, false, true]);
});

test('season aggregates games played, totals, averages and record', () => {
  const g1 = sampleGame();
  const g2 = { status: 'final', played: ['c'], seconds: {}, events: [ev('a', 'FG2_MADE'), ev(OPP, 'OPP_PTS', 1, { value: 3 })] };
  const { rows, record } = computeSeason([g1, g2], roster);
  const a = rows.find((r) => r.player.id === 'a');
  assert.equal(a.gp, 2);
  assert.equal(a.line.pts, 8);
  assert.equal(a.avg.pts, 4);
  assert.equal(rows.find((r) => r.player.id === 'c').gp, 1);
  assert.deepEqual(record, { w: 1, l: 1, t: 0, pf: 10, pa: 8 });
});

test('clock parsing and formatting', () => {
  assert.equal(parseClock('7:45'), 465);
  assert.equal(parseClock('30'), 30);
  assert.equal(parseClock('nope'), null);
  assert.equal(formatClock(480), '8:00');
  assert.equal(formatClock(59.2), '1:00');
  assert.equal(formatClock(5), '0:05');
});
