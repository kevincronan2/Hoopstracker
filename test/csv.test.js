import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv, parseRosterCsv } from '../js/csv.js';

test('round-trips quoted CSV', () => {
  const rows = [['a', 'b,c', 'say "hi"'], ['1', '', 'line\nbreak']];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test('parses roster CSV with aliased headers and full names', () => {
  const csv = 'Jersey #,Name,Class,Position,Ht\n#4,"Smith, John",12,G,6-1\n21,Jane Doe Ray,10,F,5-11\n';
  assert.deepEqual(parseRosterCsv(csv), [
    { number: '4', first: 'John', last: 'Smith', grade: '12', pos: 'G', height: '6-1' },
    { number: '21', first: 'Jane', last: 'Doe Ray', grade: '10', pos: 'F', height: '5-11' },
  ]);
});

test('parses headerless roster CSV by position', () => {
  assert.deepEqual(parseRosterCsv('12,Al,Lee,11,C,6-6'), [
    { number: '12', first: 'Al', last: 'Lee', grade: '11', pos: 'C', height: '6-6' },
  ]);
});
