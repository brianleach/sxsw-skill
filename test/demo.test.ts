import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDemo } from '../scripts/demo.ts';

test('the demo chain passes every step in-process', async () => {
  const lines: string[] = [];
  const r = await runDemo(line => lines.push(line));
  const failed = r.steps.filter(s => !s.ok).map(s => s.name);
  assert.deepEqual(failed, [], lines.join('\n'));
  assert.ok(r.steps.length >= 9);
  assert.ok(r.stubRequests.some(q => q === 'GET /2027'), 'check asked the stub, not the real host');
});
