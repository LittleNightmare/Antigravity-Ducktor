#!/usr/bin/env node
// Sync upstream HKUSTDial/Ducktor content into plugins/ducktor/ from an exact commit
// and record SHA-256 checksums in duck.lock.json.
//
// Usage:
//   node scripts/sync-duck.mjs [--repo <url>] [--ref <git-ref>] [--from <local-dir>]
//   node scripts/sync-duck.mjs --check

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_ROOT = join(HERE, 'plugins', 'ducktor');
const LOCK_PATH = join(HERE, 'duck.lock.json');
const DEFAULT_REPO = 'https://github.com/HKUSTDial/Ducktor.git';

const SYNC_FILE = 'bin/duck.js';
const SYNC_DIRS = ['cards', 'handbook', 'library', 'rules', 'skills', 'LICENSES'];
const DIR_MAP = { rules: 'duck-rules' };
const EXCLUDES = [];

function destDirFor(srcDir) {
  return DIR_MAP[srcDir] || srcDir;
}

export function parseArgs(argv) {
  const out = { repo: DEFAULT_REPO, ref: 'main', from: null, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--repo') out.repo = argv[++i];
    else if (arg === '--ref') out.ref = argv[++i];
    else if (arg === '--from') out.from = resolve(argv[++i]);
    else if (arg === '--check') out.check = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function isExcluded(relPosix, excludes = EXCLUDES) {
  return excludes.some((re) => re.test(relPosix));
}

export function collectSyncedFiles(pluginRoot = PLUGIN_ROOT, excludes = EXCLUDES, dirMap = DIR_MAP) {
  const files = {};
  const singleFile = join(pluginRoot, SYNC_FILE);
  if (statSync(singleFile, { throwIfNoEntry: false })?.isFile()) {
    files[SYNC_FILE] = sha256(singleFile);
  }
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const relPosix = relative(pluginRoot, full).split(sep).join('/');
      if (isExcluded(relPosix, excludes)) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files[relPosix] = sha256(full);
    }
  };
  for (const dir of SYNC_DIRS) walk(join(pluginRoot, dirMap[dir] || dir));
  return files;
}

export function verifyLock(pluginRoot = PLUGIN_ROOT, lockPath = LOCK_PATH) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const excludePatterns = (lock.excludes || []).map((src) => new RegExp(src));
  const dirMap = lock.dirMap || DIR_MAP;
  const actual = collectSyncedFiles(pluginRoot, excludePatterns, dirMap);
  const expected = lock.files || {};
  const problems = [];
  if (dirMap.rules && existsSync(join(pluginRoot, 'rules'))) {
    problems.push('unexpected: plugins/ducktor/rules/ must not exist (relocated to duck-rules/)');
  }
  for (const [file, sum] of Object.entries(expected)) {
    if (!(file in actual)) problems.push(`missing: plugins/ducktor/${file}`);
    else if (actual[file] !== sum) problems.push(`changed: plugins/ducktor/${file}`);
  }
  for (const file of Object.keys(actual)) {
    if (!(file in expected)) problems.push(`extra: plugins/ducktor/${file}`);
  }
  return {
    problems,
    count: Object.keys(actual).length,
    commit: lock.source?.commit || '',
  };
}

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function copyTree(srcDir, dstDir, pluginRoot, excludes) {
  if (!existsSync(srcDir)) return;
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    const relPosix = relative(pluginRoot, dst).split(sep).join('/');
    if (isExcluded(relPosix, excludes)) continue;
    if (entry.isDirectory()) copyTree(src, dst, pluginRoot, excludes);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

function sync({ repo, ref, from }) {
  let checkout = from;
  let tempDir = null;
  try {
    if (!checkout) {
      tempDir = mkdtempSync(join(tmpdir(), 'ducktor-sync-'));
      execFileSync('git', ['clone', '--depth', '1', '--branch', ref, repo, tempDir], {
        stdio: 'inherit',
      });
      checkout = tempDir;
    }

    const commit = git(checkout, 'rev-parse', '--verify', `${ref}^{commit}`);
    const committedAt = git(checkout, 'show', '-s', '--format=%cI', commit);
    const subject = git(checkout, 'show', '-s', '--format=%s', commit);

    mkdirSync(join(PLUGIN_ROOT, 'bin'), { recursive: true });
    copyFileSync(join(checkout, SYNC_FILE), join(PLUGIN_ROOT, SYNC_FILE));

    // Remove unmapped rules/ directory if relocated so Antigravity never scans it as rules.
    for (const srcDir of Object.keys(DIR_MAP)) {
      if (destDirFor(srcDir) !== srcDir) {
        rmSync(join(PLUGIN_ROOT, srcDir), { recursive: true, force: true });
      }
    }

    for (const dir of SYNC_DIRS) {
      const dst = join(PLUGIN_ROOT, destDirFor(dir));
      rmSync(dst, { recursive: true, force: true });
      copyTree(join(checkout, dir), dst, PLUGIN_ROOT, EXCLUDES);
    }

    const files = collectSyncedFiles(PLUGIN_ROOT, EXCLUDES, DIR_MAP);
    const lock = {
      note: 'plugins/ducktor/ synced paths are verbatim copies of HKUSTDial/Ducktor at this commit (rules/ relocated to duck-rules/ to avoid Antigravity rule-folder conflicts). Re-run `npm run sync` instead of editing them directly.',
      source: {
        repository: from ? repo : repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, ''),
        ref,
        commit,
        committedAt,
        subject,
      },
      paths: [SYNC_FILE, ...SYNC_DIRS],
      dirMap: DIR_MAP,
      excludes: EXCLUDES.map((re) => re.source),
      files,
    };
    writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
    console.log(`Synced ${Object.keys(files).length} files into plugins/ducktor/ from ${commit.slice(0, 7)} (${ref})`);
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const options = parseArgs(process.argv.slice(2));
  if (options.check) {
    const res = verifyLock();
    if (res.problems.length > 0) {
      console.error(`Differs from duck.lock.json (${res.commit.slice(0, 7)}):\n${res.problems.join('\n')}`);
      process.exit(1);
    }
    console.log(`plugins/ducktor/ matches duck.lock.json (${res.commit.slice(0, 7)}, ${res.count} files)`);
  } else {
    sync(options);
  }
}
