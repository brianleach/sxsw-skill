/**
 * Is a festival year's schedule published? Two GETs, no POST, no scraping.
 *
 * Shared by the skill CLI (`sxsw.ts check`) and the scraper (`scrape.ts check`).
 *
 *   External endpoints accessed (only when `check` runs):
 *     - GET https://schedule.sxsw.com/<year> (the year's schedule page)
 *     - GET https://schedule.sxsw.com/api/web/<year>/events/<probe id> (a detail path)
 */

export const SCHEDULE_HOST = 'https://schedule.sxsw.com';

// SXSW_BASE_URL points check, refresh and the scraper at another host (a local
// stub in tests and the demo); unset, they use the real schedule host.
export function scheduleHost(): string {
  const override = process.env.SXSW_BASE_URL;
  if (!override) return SCHEDULE_HOST;
  if (!/^https?:\/\/[^/]+/.test(override)) throw new Error(`SXSW_BASE_URL must be an http(s) URL, got "${override}"`);
  return override.replace(/\/+$/, '');
}

// A 2026 event id. Its detail path in another year shows whether the detail
// API answers for that year at all; the schedule page alone decides the state.
export const DEFAULT_PROBE_ID = 'PP1150698';

export type CheckState = 'published' | 'not_published' | 'unreachable';

// Distinct per state, and distinct from the CLI's 1 (error) and 3 (no data).
export const CHECK_EXIT_CODES: Record<CheckState, number> = {
  published: 0,
  not_published: 4,
  unreachable: 5,
};

export interface ProbeResult {
  url: string;
  status: number | null;
  final_url?: string;
  error?: string;
}

export interface CheckResult {
  year: string;
  state: CheckState;
  reason: string;
  schedule: ProbeResult;
  detail: ProbeResult | null;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

async function probe(fetchImpl: FetchLike, url: string, accept: string): Promise<ProbeResult> {
  try {
    const res = await fetchImpl(url, { headers: { ...HEADERS, Accept: accept } });
    // The body is not needed; release the connection.
    await res.body?.cancel().catch(() => {});
    const result: ProbeResult = { url, status: res.status };
    if (res.url && res.url !== url) result.final_url = res.url;
    return result;
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    const detail = e.cause?.code || e.cause?.message;
    return { url, status: null, error: detail ? `${e.message} (${detail})` : e.message };
  }
}

// A 2xx answer that redirected off the year's own path is not that year's schedule.
function stayedOnYear(result: ProbeResult, year: string): boolean {
  if (!result.final_url) return true;
  try {
    const p = new URL(result.final_url).pathname;
    return p === `/${year}` || p.startsWith(`/${year}/`);
  } catch {
    return false;
  }
}

export async function checkYear(
  year: string,
  {
    fetchImpl = fetch as FetchLike,
    probeId = DEFAULT_PROBE_ID,
    host = SCHEDULE_HOST,
  }: { fetchImpl?: FetchLike; probeId?: string; host?: string } = {},
): Promise<CheckResult> {
  if (!/^\d{4}$/.test(year)) throw new Error(`Year must be four digits, got "${year}"`);

  const schedule = await probe(fetchImpl, `${host}/${year}`, 'text/html');

  if (schedule.status === null) {
    // The host itself did not answer, so the detail GET would not either.
    return { year, state: 'unreachable', reason: `network error: ${schedule.error}`, schedule, detail: null };
  }

  const detail = await probe(fetchImpl, `${host}/api/web/${year}/events/${probeId}`, 'application/json');

  if (schedule.status === 404) {
    return { year, state: 'not_published', reason: 'schedule page returned 404', schedule, detail };
  }
  if (schedule.status >= 200 && schedule.status < 300) {
    if (!stayedOnYear(schedule, year)) {
      return { year, state: 'not_published', reason: `schedule page redirected to ${schedule.final_url}`, schedule, detail };
    }
    return { year, state: 'published', reason: `schedule page returned ${schedule.status}`, schedule, detail };
  }
  return { year, state: 'unreachable', reason: `schedule page returned ${schedule.status}`, schedule, detail };
}

export function formatCheck(r: CheckResult): string {
  const headline: Record<CheckState, string> = {
    published: `The SXSW ${r.year} schedule is published.`,
    not_published: `The SXSW ${r.year} schedule is not published yet.`,
    unreachable: `Could not tell whether the SXSW ${r.year} schedule is published: ${new URL(r.schedule.url).host} was unreachable.`,
  };
  const status = (p: ProbeResult) => (p.status === null ? `no answer (${p.error})` : String(p.status));
  const lines = [headline[r.state], `  state:         ${r.state} (${r.reason})`, `  schedule page: ${status(r.schedule)}  ${r.schedule.url}`];
  if (r.schedule.final_url) lines.push(`                 redirected to ${r.schedule.final_url}`);
  if (r.detail) lines.push(`  detail path:   ${status(r.detail)}  ${r.detail.url}`);
  return lines.join('\n');
}
