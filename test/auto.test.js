import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  liveSpans, settledChanges, mergeSpans, watchSpans, planWindows, estimateCost, imageTokens, usageCost,
} from '../js/auto/plan.js';
import { reconcile, parsePeriod, splitPoints, cleanReadings, dedupeAiEvents } from '../js/auto/reconcile.js';

test('liveSpans finds running-clock stretches and bridges short gaps', () => {
  //            0  1  2  3  4  5  6  7  8  9 10 11 12 13 14
  const diffs = [0, 9, 9, 9, 0, 9, 9, 0, 0, 0, 0, 9, 0, 0, 0];
  assert.deepEqual(liveSpans(diffs, 1), [{ start: 0, end: 6 }]);
  assert.deepEqual(liveSpans(diffs, 2), [{ start: 0, end: 12 }]);
});

test('settledChanges reports a change only once the region holds steady', () => {
  //            0  1  2   3  4  5  6   7   8  9 10
  const diffs = [0, 0, 20, 30, 0, 0, 0, 25, 0, 25, 0];
  assert.deepEqual(settledChanges(diffs, 1), [4]); // second change never settles for 2 samples
});

test('watchSpans pads live play and covers the lead-up to our scores', () => {
  const spans = watchSpans({ duration: 100, live: [{ start: 10, end: 20 }], ourScoreTimes: [40] });
  assert.deepEqual(spans, [{ start: 8, end: 42 }]);
  assert.deepEqual(watchSpans({ duration: 90, hasScoreboard: false }), [{ start: 0, end: 90 }]);
});

test('planWindows chunks spans and carries context frames', () => {
  const w = planWindows([{ start: 0, end: 9 }], { fps: 1, framesPerRequest: 4, contextFrames: 2 });
  assert.equal(w.length, 3);
  assert.deepEqual(w[0].times, [0, 1, 2, 3]);
  assert.deepEqual(w[0].context, []);
  assert.deepEqual(w[1].times, [4, 5, 6, 7]);
  assert.deepEqual(w[1].context, [2, 3]);
  assert.deepEqual(w[2].times, [8, 9]);
});

test('cost estimate scales with frames and model', () => {
  assert.equal(imageTokens(1280, 720), 1229);
  const windows = planWindows([{ start: 0, end: 1919 }], { fps: 1, framesPerRequest: 16, contextFrames: 2 });
  const opus = estimateCost({ windows, readings: 60, model: 'claude-opus-5-5' });
  const sonnet = estimateCost({ windows, readings: 60, model: 'claude-sonnet-5-5' });
  assert.ok(opus.dollars > 5 && opus.dollars < 25, `opus ${opus.dollars}`);
  assert.ok(Math.abs(sonnet.dollars * 2 - opus.dollars) < 0.01);
  assert.equal(usageCost({ input_tokens: 1e6, output_tokens: 1e5 }, 'claude-opus-5-5'), 6);
});

const roster = [
  { id: 'a', number: '3', first: 'Ava', last: 'Ames' },
  { id: 'b', number: '23', first: 'Bo', last: 'Bell' },
];
const R = (t, our, opp, period = '1st', clock = '') => ({ t, our, opp, period, clock, legible: true });

test('reconcile: scoreboard + AI made shot -> assigned basket; opponent points; misses pass through', () => {
  const { proposals } = reconcile({
    roster,
    readings: [R(0, 0, 0), R(30, 2, 0, '1st', '7:20'), R(50, 2, 3), R(400, 2, 3, '2nd')],
    aiEvents: [
      { t: 26, type: 'FG2_MADE', jersey: '23', confidence: 0.7 },
      { t: 27, type: 'AST', jersey: '3', confidence: 0.8 },
      { t: 60, type: 'FG3_MISS', jersey: '#3', confidence: 0.9 },
      { t: 61, type: 'FG3_MISS', jersey: '3', confidence: 0.6 }, // duplicate from overlap
      { t: 410, type: 'STL', jersey: '99', confidence: 0.9 },
    ],
  });
  const byType = (t) => proposals.filter((p) => p.type === t);
  const basket = byType('FG2_MADE')[0];
  assert.equal(basket.playerId, 'b');
  assert.equal(basket.source, 'both');
  assert.equal(basket.status, 'accepted');
  assert.equal(basket.confidence, 0.85);
  assert.equal(byType('OPP_PTS')[0].value, 3);
  assert.equal(byType('FG3_MISS').length, 1);
  assert.equal(byType('FG3_MISS')[0].playerId, 'a');
  const stl = byType('STL')[0];
  assert.equal(stl.status, 'pending');
  assert.deepEqual(stl.flags, ['unknown-jersey']);
  assert.equal(stl.period, 2);
});

test('reconcile: two made FTs explain a +2; unexplained score creates unassigned basket', () => {
  const { proposals } = reconcile({
    roster,
    readings: [R(0, 10, 8), R(100, 12, 8), R(200, 15, 8)],
    aiEvents: [
      { t: 85, type: 'FT_MADE', jersey: '3', confidence: 0.8 },
      { t: 95, type: 'FT_MADE', jersey: '3', confidence: 0.8 },
    ],
  });
  const fts = proposals.filter((p) => p.type === 'FT_MADE');
  assert.equal(fts.length, 2);
  assert.ok(fts.every((p) => p.playerId === 'a'));
  const three = proposals.find((p) => p.type === 'FG3_MADE');
  assert.equal(three.playerId, null);
  assert.deepEqual(three.flags, ['player-unknown']);
  assert.equal(three.status, 'pending');
});

test('reconcile: wrong shot value is corrected; phantom basket is flagged', () => {
  const { proposals, warnings } = reconcile({
    roster,
    readings: [R(0, 0, 0), R(20, 3, 0), R(300, 3, 0), R(250, 1, 0)],
    aiEvents: [
      { t: 18, type: 'FG2_MADE', jersey: '23', confidence: 0.9 },
      { t: 150, type: 'FG2_MADE', jersey: '3', confidence: 0.9 },
    ],
  });
  assert.equal(proposals[0].type, 'FG3_MADE');
  assert.deepEqual(proposals[0].flags, ['type-corrected']);
  assert.equal(proposals[0].status, 'accepted');
  const phantom = proposals.find((p) => p.t === 150);
  assert.deepEqual(phantom.flags, ['no-score-change']);
  assert.equal(phantom.status, 'pending');
  assert.ok(warnings.some((w) => w.includes('backwards')));
});

test('helpers', () => {
  assert.equal(parsePeriod('2nd'), 2);
  assert.equal(parsePeriod('Q4'), 4);
  assert.equal(parsePeriod('OT'), 5);
  assert.equal(parsePeriod('2OT'), 6);
  assert.equal(parsePeriod('OT2', 2), 4);
  assert.equal(parsePeriod(''), null);
  assert.deepEqual(splitPoints(4), [2, 2]);
  assert.deepEqual(splitPoints(5), [2, 3]);
  assert.equal(cleanReadings([R(1, 5, 0), R(2, 4, 0)]).dropped, 1);
  assert.equal(dedupeAiEvents([{ t: 1, type: 'AST', jersey: '03' }, { t: 2, type: 'AST', jersey: '3' }]).length, 1);
});
