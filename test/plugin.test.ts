import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_JSON = path.join(ROOT, '.claude-plugin', 'plugin.json');

interface PluginJson {
  name: string;
  version: string;
  description: string;
  author: { name: string };
  homepage: string;
  license: string;
  skills: string[];
}

function pluginJson(): PluginJson {
  return JSON.parse(fs.readFileSync(PLUGIN_JSON, 'utf8'));
}

function skillDirs(): string[] {
  return pluginJson().skills.map((s) => path.join(ROOT, s));
}

test('plugin.json parses and has the required fields', () => {
  const m = pluginJson();
  assert.equal(m.name, 'sxsw');
  assert.match(m.version, /^\d+\.\d+\.\d+$/);
  assert.ok(m.description.length > 0);
  assert.doesNotMatch(m.description, /\b20\d\d\b/, 'description names no festival year');
  assert.ok(m.author.name.length > 0);
  assert.equal(m.homepage, 'https://github.com/brianleach/sxsw-skill');
  assert.equal(m.license, 'MIT');
  assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /MIT License/);
});

test('plugin version matches the skill package version', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'skill', 'package.json'), 'utf8'));
  assert.equal(pluginJson().version, pkg.version);
});

test('every skills entry holds a SKILL.md', () => {
  assert.ok(pluginJson().skills.length > 0);
  for (const dir of skillDirs()) {
    assert.ok(fs.existsSync(path.join(dir, 'SKILL.md')), `${dir}/SKILL.md`);
  }
});

test('no marketplace.json ships with the plugin', () => {
  assert.equal(fs.existsSync(path.join(ROOT, '.claude-plugin', 'marketplace.json')), false);
});

test('every path SKILL.md references exists in the skill folder', () => {
  for (const dir of skillDirs()) {
    const text = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    const refs = new Set<string>();
    for (const m of text.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+)/g)) refs.add(m[1]);
    for (const m of text.matchAll(/`((?:scripts|data)\/[\w.<>-]+)`/g)) refs.add(m[1]);
    for (const m of text.matchAll(/"((?:scripts|data)\/[\w.-]+)"/g)) refs.add(m[1]);
    assert.ok(refs.size >= 3, 'SKILL.md references its scripts and data');
    for (const ref of refs) {
      if (ref.includes('<year>')) {
        const [before, after] = ref.split('<year>');
        const folder = path.join(dir, path.dirname(before));
        const prefix = path.basename(before);
        const found = fs.readdirSync(folder).some((f) => /^\d{4}/.test(f.slice(prefix.length)) && f.startsWith(prefix) && f.endsWith(after));
        assert.ok(found, `${ref} has at least one year in ${folder}`);
      } else {
        assert.ok(fs.existsSync(path.join(dir, ref)), `${ref} exists`);
      }
    }
    assert.doesNotMatch(text, /node scripts\/sxsw\.ts (info|today|events|check)/, 'commands use ${CLAUDE_SKILL_DIR}');
  }
});

test('CLI runs info --year 2026 from an unrelated working directory', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sxsw-cwd-'));
  try {
    const env = { ...process.env };
    delete env.SXSW_DATA_DIR;
    delete env.SXSW_YEAR;
    delete env.SXSW_NOW;
    const cli = path.join(skillDirs()[0], 'scripts', 'sxsw.ts');
    const r = spawnSync(process.execPath, [cli, 'info', '--year', '2026', '--json'], { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.year, 2026);
    assert.ok(data.event_count > 0);
    assert.ok(data.scraped_at);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
