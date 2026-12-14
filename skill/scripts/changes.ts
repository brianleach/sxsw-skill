/**
 * What changed between two copies of one year's schedule: the copy `refresh`
 * kept as sxsw-<year>.prev.json and the current one. Pure, no file access.
 *
 *   added:        in the current data only
 *   removed:      in the previous data only (likely cancelled)
 *   rescheduled:  dated before, and its date, start, end or venue moved
 *   newly_dated:  undated before, dated now
 */

export type ChangeKind = 'added' | 'removed' | 'rescheduled' | 'newly_dated';

export const CHANGE_KINDS: ChangeKind[] = ['removed', 'rescheduled', 'newly_dated', 'added'];

export interface Slot {
  date: string;
  start_time: string;
  end_time: string;
  venue: string;
}

export interface EventLike extends Slot {
  id: string;
  title: string;
  url: string;
}

export interface Change {
  kind: ChangeKind;
  id: string;
  title: string;
  url: string;
  // The day the change is listed under: the current date, or the previous one for a removal.
  day: string;
  before?: Slot;
  after?: Slot;
  moved?: (keyof Slot)[];
}

export interface DayChanges {
  date: string;
  changes: Change[];
}

const SLOT_KEYS: (keyof Slot)[] = ['date', 'start_time', 'end_time', 'venue'];

function slot(e: Slot): Slot {
  return { date: e.date, start_time: e.start_time, end_time: e.end_time, venue: e.venue };
}

export function diffSchedules(previous: { events: EventLike[] }, current: { events: EventLike[] }): Change[] {
  const before = new Map(previous.events.map(e => [e.id, e]));
  const after = new Map(current.events.map(e => [e.id, e]));
  const changes: Change[] = [];

  for (const cur of current.events) {
    const prev = before.get(cur.id);
    const base = { id: cur.id, title: cur.title, url: cur.url, day: cur.date };
    if (!prev) {
      changes.push({ kind: 'added', ...base, after: slot(cur) });
      continue;
    }
    const moved = SLOT_KEYS.filter(k => (prev[k] || '') !== (cur[k] || ''));
    if (moved.length === 0) continue;
    const kind: ChangeKind = !prev.date && cur.date ? 'newly_dated' : 'rescheduled';
    changes.push({ kind, ...base, before: slot(prev), after: slot(cur), moved });
  }
  for (const prev of previous.events) {
    if (!after.has(prev.id)) {
      changes.push({ kind: 'removed', id: prev.id, title: prev.title, url: prev.url, day: prev.date, before: slot(prev) });
    }
  }
  return changes;
}

// Grouped by day, days in order with undated changes last; within a day by kind, then start time.
export function groupByDay(changes: Change[]): DayChanges[] {
  const days = new Map<string, Change[]>();
  for (const c of changes) {
    if (!days.has(c.day)) days.set(c.day, []);
    days.get(c.day)!.push(c);
  }
  const start = (c: Change) => (c.after ?? c.before)?.start_time ?? '';
  return [...days.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([date, list]) => ({
      date,
      changes: list.sort((a, b) => CHANGE_KINDS.indexOf(a.kind) - CHANGE_KINDS.indexOf(b.kind) || start(a).localeCompare(start(b))),
    }));
}

export function countByKind(changes: Change[]): Record<ChangeKind, number> {
  const counts: Record<ChangeKind, number> = { added: 0, removed: 0, rescheduled: 0, newly_dated: 0 };
  for (const c of changes) counts[c.kind]++;
  return counts;
}
