#!/usr/bin/env node
// Unmount the Ducktor Antigravity plugin from <project>/.agents/plugins/ducktor/.
// Leaves the project's .duck/ notebook, decisions, config, and reports untouched.
// Usage: node scripts/unmount.mjs <project-dir>

import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXCLUDE_MARKER = '# antigravity-ducktor';
const EXCLUDE_RULE = '.agents/plugins/ducktor/';

function removeGitExclude(project) {
  const excludeFile = join(project, '.git', 'info', 'exclude');
  if (!statSync(excludeFile, { throwIfNoEntry: false })?.isFile()) return false;
  const raw = readFileSync(excludeFile, 'utf8');
  const lines = raw.split(/\r?\n/);
  const kept = [];
  let changed = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === EXCLUDE_MARKER && lines[i + 1]?.trim() === EXCLUDE_RULE) {
      i += 1;
      changed = true;
      continue;
    }
    if (line.trim() === EXCLUDE_RULE) {
      changed = true;
      continue;
    }
    kept.push(line);
  }

  if (!changed) return false;
  const text = kept.join('\n').replace(/\n+$/, '');
  writeFileSync(excludeFile, text ? `${text}\n` : '', 'utf8');
  return true;
}

function removeDirIfEmpty(dir) {
  try {
    if (existsSync(dir) && readdirSync(dir).length === 0) {
      rmdirSync(dir);
      return true;
    }
  } catch (err) {
    // Ignore if non-empty or busy.
  }
  return false;
}

export function unmountProject(targetDir) {
  const project = resolve(targetDir);
  const agentsDir = join(project, '.agents');
  const pluginsDir = join(agentsDir, 'plugins');
  const dest = join(pluginsDir, 'ducktor');

  const existed = existsSync(dest);
  if (existed) {
    rmSync(dest, { recursive: true, force: true });
    removeDirIfEmpty(pluginsDir);
    removeDirIfEmpty(agentsDir);
  }
  const removedExclude = removeGitExclude(project);

  return { project, dest, removed: existed, removedExclude };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const target = process.argv[2];
  if (!target || target === '-h' || target === '--help') {
    console.log('Usage: node scripts/unmount.mjs <project-dir>');
    process.exit(target ? 0 : 1);
  }
  const res = unmountProject(target);
  if (!res.removed && !res.removedExclude) console.log(`ducktor was not mounted in ${res.project}`);
  else console.log(`Unmounted ducktor from ${res.project} (kept .duck/ intact)`);
}
