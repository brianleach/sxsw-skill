/**
 * How old a year's data is, and whether that age matters right now.
 *
 * Outside the festival the age is only reported. During the festival window
 * (start to end, in the festival's own time zone) schedules move by the hour,
 * so data older than STALE_HOURS gets a note pointing at `refresh` or a web
 * search for the event.
 */

export const STALE_HOURS = 24;

export interface DataAge {
  scraped_at: string;
  age_hours: number;
  age: string;
  during_festival: boolean;
  stale: boolean;
  note?: string;
}

export function ageText(hours: number): string {
  if (hours < 1) return 'under an hour';
  if (hours < 48) {
    const h = Math.floor(hours);
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  const d = Math.floor(hours / 24);
  return `${d} days`;
}

export function dataAge(
  scrapedAt: string,
  now: Date,
  festival: { start: string; end: string; time_zone?: string },
  year: string,
): DataAge {
  const ms = now.getTime() - Date.parse(scrapedAt);
  const hours = Math.max(0, ms / 3_600_000);
  const today = now.toLocaleDateString('en-CA', { timeZone: festival.time_zone ?? 'America/Chicago' });
  const during = today >= festival.start && today <= festival.end;
  const stale = during && hours > STALE_HOURS;
  const age = ageText(hours);
  return {
    scraped_at: scrapedAt,
    age_hours: Math.round(hours * 10) / 10,
    age,
    during_festival: during,
    stale,
    ...(stale
      ? {
          note: `The SXSW ${year} data is ${age} old during the festival: run "sxsw.ts refresh --year ${year}", ` +
            'or check the event on the web before going, since times and venues change.',
        }
      : {}),
  };
}

// The text lines every command prints under its "Data freshness" line.
export function ageLines(a: DataAge): string[] {
  const lines = [`Data age: ${a.age}${a.during_festival ? ' (festival in progress)' : ''}`];
  if (a.note) lines.push(a.note);
  return lines;
}
