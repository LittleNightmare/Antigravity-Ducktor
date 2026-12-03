import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyLock } from '../scripts/sync-duck.mjs';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_ROOT = join(HERE, 'plugins', 'ducktor');

const ALLOWED_MANIFEST_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

test('plugin.json and hooks.json match Antigravity schema', () => {
  const manifest = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'ducktor');
  assert.ok(manifest.description && manifest.description.length > 10);
  for (const key of Object.keys(manifest)) {
    assert.ok(ALLOWED_MANIFEST_FIELDS.has(key), `unexpected top-level field in plugin.json: ${key}`);
  }

  const hooks = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'hooks.json'), 'utf8'));
  assert.ok(Array.isArray(hooks['ducktor-session']?.SessionStart));
  assert.ok(Array.isArray(hooks['ducktor-session']?.PreInvocation));
  assert.ok(Array.isArray(hooks['ducktor-guardrails']?.PreToolUse));
});

test('all 14 upstream duck skills exist with valid frontmatter', () => {
  const skillsDir = join(PLUGIN_ROOT, 'skills');
  const dirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.equal(dirs.length, 14);
  assert.ok(dirs.includes('duck'));
  assert.ok(dirs.includes('duck-review'));

  for (const name of dirs) {
    const text = readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
    assert.ok(fm, `${name}/SKILL.md must have YAML frontmatter`);
    assert.match(fm[1], new RegExp(`^name:\\s*${name}\\s*$`, 'm'));
    assert.match(fm[1], /^description:\s*\S+/m);
  }
});

test('duck-rules relocation and duck.lock.json checksums match cleanly', () => {
  assert.ok(!existsSync(join(PLUGIN_ROOT, 'rules')), 'plugins/ducktor/rules/ must not exist');
  assert.ok(existsSync(join(PLUGIN_ROOT, 'duck-rules', 'core.md')));
  assert.ok(existsSync(join(PLUGIN_ROOT, 'duck-rules', 'idle.md')));
  assert.ok(existsSync(join(PLUGIN_ROOT, 'duck-rules', 'checkpoint.md')));

  const res = verifyLock();
  assert.deepEqual(res.problems, []);
  assert.equal(res.count, 177);
});

test('repository contains zero personal paths or machine-specific usernames', () => {
  const forbidden = [
    /[A-Za-z]:[/\\]Users[/\\][^/\\\s"']+/,
    /[A-Za-z]:[/\\]GitHub[/\\]/i,
  ];
  const genericUsers = new Set(['root', 'admin', 'user', 'runner']);
  const currentUser = userInfo().username;
  if (currentUser && currentUser.length >= 3 && !genericUsers.has(currentUser.toLowerCase())) {
    const escaped = currentUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    forbidden.push(new RegExp(escaped, 'i'));
  }
  const violations = [];

  const scanFile = (full, rel) => {
    if (rel === 'tests/structure.test.js' || /\.(png|jpe?g|webp|gif|ico)$/i.test(rel)) return;
    const content = readFileSync(full, 'utf8');
    for (const re of forbidden) {
      if (re.test(content)) violations.push(`${rel} matched ${re}`);
    }
  };

  let trackedOrVisible = null;
  try {
    const out = execFileSync('git', ['-C', HERE, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
    });
    trackedOrVisible = out.split('\0').filter(Boolean);
  } catch (err) {
    trackedOrVisible = null;
  }

  if (trackedOrVisible) {
    for (const rel of trackedOrVisible) {
      const full = join(HERE, rel);
      if (existsSync(full)) scanFile(full, rel);
    }
  } else {
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) scanFile(full, relative(HERE, full).split(sep).join('/'));
      }
    };
    walk(HERE);
  }
  assert.deepEqual(violations, []);
});
