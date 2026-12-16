import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageLines, ageText, dataAge, STALE_HOURS } from '../scripts/freshness.ts';

const FEST = { start: '2040-03-10', end: '2040-03-14', time_zone: 'America/Chicago' };

test('age wording', () => {
  assert.equal(ageText(0.2), 'under an hour');
  assert.equal(ageText(1.5), '1 hour');
  assert.equal(ageText(30), '30 hours');
  assert.equal(ageText(50), '2 days');
});

test('outside the festival window old data only reports its age', () => {
  const a = dataAge('2040-01-01T00:00:00Z', new Date('2040-03-01T00:00:00Z'), FEST, '2040');
  assert.equal(a.during_festival, false);
  assert.equal(a.stale, false);
  assert.equal(a.note, undefined);
  assert.deepEqual(ageLines(a), ['Data age: 60 days']);
});

test('inside the window, data up to 24 hours old is not stale', () => {
  const a = dataAge('2040-03-11T12:00:00Z', new Date('2040-03-12T12:00:00Z'), FEST, '2040');
  assert.equal(a.age_hours, STALE_HOURS);
  assert.equal(a.during_festival, true);
  assert.equal(a.stale, false);
  assert.deepEqual(ageLines(a), ['Data age: 24 hours (festival in progress)']);
});

test('inside the window, older data suggests refresh or the web', () => {
  const a = dataAge('2040-03-11T12:00:00Z', new Date('2040-03-12T13:00:00Z'), FEST, '2040');
  assert.equal(a.stale, true);
  assert.match(a.note!, /^The SXSW 2040 data is 25 hours old during the festival: run "sxsw\.ts refresh --year 2040", or check the event on the web/);
  assert.equal(ageLines(a).length, 2);
});

test('the window is read in the festival time zone', () => {
  // 03:00 UTC on March 15 is still March 14 in Austin, the last day.
  assert.equal(dataAge('2040-03-10T00:00:00Z', new Date('2040-03-15T03:00:00Z'), FEST, '2040').during_festival, true);
  assert.equal(dataAge('2040-03-10T00:00:00Z', new Date('2040-03-15T07:00:00Z'), FEST, '2040').during_festival, false);
});
