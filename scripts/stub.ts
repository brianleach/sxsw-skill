/**
 * A local stand-in for the schedule host, for tests and `npm run demo`.
 *
 * It answers the requests check and refresh make, from fixtures only:
 *   GET  /<year>                         schedule page with a CSRF token, or 404
 *   POST /<year>/search                  search hits for models ['event'] or ['film']
 *   GET  /api/web/<year>/events/<id>     event detail JSON, or 404
 *   GET  /api/web/<year>/films/<id>      film detail JSON, or 404
 * Only the fixture year is published; every other year answers 404, as an
 * unpublished year does. It listens on 127.0.0.1 and never calls out.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { EventDetail, SearchHit } from '../scraper/parse.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const STUB_YEAR = '2040';
const FIXTURE = path.join(here, 'fixtures', 'stub-2040.json');
const PAGE = path.join(here, '..', 'scraper', 'test', 'fixtures', 'schedule-page.html');
const CSRF = 'fixture-token-AbC123_xyz==';

export interface StubFixture {
  calendar: { start: string; end: string; time_zone: string; status: string; city: string };
  events: SearchHit[];
  films: SearchHit[];
  details: Record<string, EventDetail>;
  mutation: {
    remove: string[];
    move: Record<string, Partial<SearchHit['_source']>>;
    add: { hit: SearchHit; detail: EventDetail };
    screenings: Record<string, EventDetail['screenings']>;
  };
}

export function loadFixture(): StubFixture {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
}

export interface Stub {
  url: string;
  state: StubFixture;
  requests: string[];
  // One cancelled, one moved, one added, and a film's screening announced.
  mutate(): void;
  close(): Promise<void>;
}

function send(res: http.ServerResponse, status: number, body: string, type = 'application/json', headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, ...headers });
  res.end(body);
}

// searchStatus: answer search POSTs with this status instead, as when search breaks for a year.
export async function startStub(state: StubFixture = loadFixture(), { searchStatus }: { searchStatus?: number } = {}): Promise<Stub> {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub');
    requests.push(`${req.method} ${url.pathname}`);
    const parts = url.pathname.split('/').filter(Boolean);
    const published = parts.includes(STUB_YEAR);

    if (req.method === 'GET' && parts.length === 1) {
      if (!published) return send(res, 404, '<html><body>Not found</body></html>', 'text/html');
      return send(res, 200, fs.readFileSync(PAGE, 'utf8'), 'text/html', { 'Set-Cookie': 'session=stub; Path=/' });
    }
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'search') {
      if (!published) return send(res, 404, '{}');
      if (searchStatus) return send(res, searchStatus, '{}');
      if (req.headers['x-csrf-token'] !== CSRF) return send(res, 422, '{"error":"bad token"}');
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const models: string[] = JSON.parse(body || '{}').models ?? [];
        const hits = models.includes('film') ? state.films : state.events;
        send(res, 200, JSON.stringify({ hits, aggregations: [] }));
      });
      return;
    }
    if (req.method === 'GET' && parts[0] === 'api' && parts.length === 5 && published) {
      const detail = state.details[parts[4]];
      if (detail) return send(res, 200, JSON.stringify(detail));
    }
    send(res, 404, '{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    state,
    requests,
    mutate() {
      const m = state.mutation;
      state.events = state.events.filter(h => !m.remove.includes(h._id));
      for (const [id, fields] of Object.entries(m.move)) {
        const hit = state.events.find(h => h._id === id);
        if (hit) hit._source = { ...hit._source, ...fields };
        const detail = state.details[id];
        if (detail && fields.venue) detail.venue = { ...detail.venue, ...fields.venue, address: undefined };
      }
      state.events.push(m.add.hit);
      state.details[m.add.hit._id] = m.add.detail;
      for (const [id, screenings] of Object.entries(m.screenings)) state.details[id].screenings = screenings;
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}
