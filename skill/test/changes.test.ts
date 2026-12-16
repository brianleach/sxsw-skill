import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countByKind, diffSchedules, groupByDay, type EventLike } from '../scripts/changes.ts';

function evt(id: string, date: string, start: string, venue: string): EventLike {
  return { id, title: `Event ${id}`, url: `https://example.invalid/${id}`, date, start_time: start, end_time: '', venue };
}

const previous = {
  events: [
    evt('same', '2040-03-10', '2040-03-10T15:00:00Z', 'Hall A'),
    evt('gone', '2040-03-11', '2040-03-11T15:00:00Z', 'Hall B'),
    evt('timed', '2040-03-11', '2040-03-11T17:00:00Z', 'Hall C'),
    evt('venue', '2040-03-12', '2040-03-12T17:00:00Z', 'Hall C'),
    evt('day', '2040-03-12', '2040-03-12T18:00:00Z', 'Hall D'),
    evt('film', '', '', ''),
    evt('undated-gone', '', '', ''),
  ],
};
const current = {
  events: [
    evt('same', '2040-03-10', '2040-03-10T15:00:00Z', 'Hall A'),
    evt('timed', '2040-03-11', '2040-03-11T19:00:00Z', 'Hall C'),
    evt('venue', '2040-03-12', '2040-03-12T17:00:00Z', 'Hall E'),
    evt('day', '2040-03-13', '2040-03-13T18:00:00Z', 'Hall D'),
    evt('film', '2040-03-13', '2040-03-13T20:00:00Z', 'Theater'),
    evt('new', '2040-03-12', '2040-03-12T22:00:00Z', 'Hall A'),
  ],
};

test('an unchanged event is not reported', () => {
  assert.equal(diffSchedules(previous, previous).length, 0);
  assert.ok(!diffSchedules(previous, current).some(c => c.id === 'same'));
});

test('each change kind is detected', () => {
  const byId = new Map(diffSchedules(previous, current).map(c => [c.id, c]));
  assert.equal(byId.get('new')?.kind, 'added');
  assert.equal(byId.get('gone')?.kind, 'removed');
  assert.equal(byId.get('undated-gone')?.kind, 'removed');
  assert.equal(byId.get('timed')?.kind, 'rescheduled');
  assert.deepEqual(byId.get('timed')?.moved, ['start_time']);
  assert.equal(byId.get('venue')?.kind, 'rescheduled');
  assert.deepEqual(byId.get('venue')?.moved, ['venue']);
  assert.equal(byId.get('day')?.kind, 'rescheduled');
  assert.deepEqual(byId.get('day')?.moved, ['date', 'start_time']);
  assert.equal(byId.get('film')?.kind, 'newly_dated');
  assert.deepEqual(countByKind([...byId.values()]), { added: 1, removed: 2, rescheduled: 3, newly_dated: 1 });
});

test('changes group by day, removals under their old day, undated last', () => {
  const days = groupByDay(diffSchedules(previous, current));
  assert.deepEqual(days.map(d => d.date), ['2040-03-11', '2040-03-12', '2040-03-13', '']);
  assert.deepEqual(days[0].changes.map(c => c.id), ['gone', 'timed']);
  assert.deepEqual(days[1].changes.map(c => [c.kind, c.id]), [['rescheduled', 'venue'], ['added', 'new']]);
  assert.deepEqual(days[3].changes.map(c => c.id), ['undated-gone']);
});
