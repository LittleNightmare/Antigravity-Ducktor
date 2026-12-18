#!/usr/bin/env node
// Mount the Ducktor Antigravity plugin into a single project at <project>/.agents/plugins/ducktor/.
// Usage: node scripts/mount.mjs <project-dir> [--track]

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN_SRC = join(HERE, 'plugins', 'ducktor');
const EXCLUDE_MARKER = '# antigravity-ducktor';
const EXCLUDE_RULE = '.agents/plugins/ducktor/';

function isInside(child, parent) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function addGitExclude(project) {
  const gitDir = join(project, '.git');
  if (!statSync(gitDir, { throwIfNoEntry: false })?.isDirectory()) return false;
  const infoDir = join(gitDir, 'info');
  const excludeFile = join(infoDir, 'exclude');
  mkdirSync(infoDir, { recursive: true });

  const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  if (lines.some((line) => line.trim() === EXCLUDE_RULE)) return false;

  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  const block = `${prefix}${EXCLUDE_MARKER}\n${EXCLUDE_RULE}\n`;
  writeFileSync(excludeFile, `${existing}${block}`, 'utf8');
  return true;
}

function readPluginVersion(dir) {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'));
    return typeof parsed?.version === 'string' && parsed.version.trim() ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

export function mountProject(targetDir, options = {}) {
  const { track = false, pluginSrc = PLUGIN_SRC } = options;
  const project = resolve(targetDir);
  if (isInside(project, HERE)) {
    throw new Error(`Refusing to mount inside the Antigravity-Ducktor repository itself: ${project}`);
  }
  if (!statSync(project, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Target project directory does not exist: ${project}`);
  }

  const dest = join(project, '.agents', 'plugins', 'ducktor');
  const updated = existsSync(dest);
  const previousVersion = updated ? readPluginVersion(dest) : null;
  const version = readPluginVersion(pluginSrc);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(pluginSrc, dest, { recursive: true });

  const excludedInGit = track ? false : addGitExclude(project);
  return { project, dest, excludedInGit, updated, previousVersion, version };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  let target = '';
  let track = false;
  for (const arg of args) {
    if (arg === '--track') track = true;
    else if (arg === '-h' || arg === '--help') {
      console.log('Usage: node scripts/mount.mjs <project-dir> [--track]');
      process.exit(0);
    } else if (!target) target = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!target) {
    console.error('Usage: node scripts/mount.mjs <project-dir> [--track]');
    process.exit(1);
  }
  const res = mountProject(target, { track });
  let summary;
  if (res.updated) {
    if (res.previousVersion && res.version && res.previousVersion !== res.version) {
      summary = `Updated ducktor (${res.previousVersion} -> ${res.version}) at ${res.dest}`;
    } else if (res.version) {
      summary = `Updated ducktor (${res.version}) at ${res.dest}`;
    } else {
      summary = `Updated ducktor at ${res.dest}`;
    }
  } else if (res.version) {
    summary = `Mounted ducktor (${res.version}) at ${res.dest}`;
  } else {
    summary = `Mounted ducktor at ${res.dest}`;
  }
  console.log(`${summary}${res.excludedInGit ? ' (added to .git/info/exclude)' : ''}`);
}
