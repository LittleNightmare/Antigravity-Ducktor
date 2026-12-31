#!/usr/bin/env node
// Antigravity lifecycle hook adapter for HKUSTDial/Ducktor (MIT License).
// Bridges Antigravity's SessionStart, PreInvocation, and PreToolUse JSON contracts
// to Ducktor's core logic in ./duck.js without modifying upstream rules/ or skills/.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const duck = require('./duck.js');

const ROOT = duck.ROOT;
const REPLACING_LEAD =
  '（项目的 .duck/config.md 或 Ducktor 的规则变了，或者对话被压缩过：这一份替换前面的 Ducktor 开场说明。）';
const PRUNE_MAX_AGE_MS = 14 * 24 * 3600 * 1000;

const READ_TOOLS = new Set(['read_file', 'view_file']);
const WRITE_TOOLS = new Set(['write_file', 'write_to_file']);
const EDIT_TOOLS = new Set(['edit_file', 'replace_file_content', 'multi_replace_file_content']);
const DRAFT_TOOLS = new Set([...WRITE_TOOLS, ...EDIT_TOOLS]);

const LOG_PATH_RE = String.raw`(?:"[^"]*\.duck[/\\](?:notebook|decisions)\.md"|'[^']*\.duck[/\\](?:notebook|decisions)\.md'|(?:\\\s|[^\s"'|;&<>])*\.duck[/\\](?:notebook|decisions)\.md(?=$|[\s|;&)]))`;
const SHELL_LOG_WRITE_RE = new RegExp([
  String.raw`>>?\|?\s*${LOG_PATH_RE}`,
  String.raw`\btee\b[^|;&]*?\s${LOG_PATH_RE}`,
  String.raw`\b(?:sed|perl)\b[^|;&]*?\s(?:-[a-zA-Z]*i\S*|--in-place\S*)[^|;&]*?\s${LOG_PATH_RE}`,
  String.raw`\b(?:Out-File|Set-Content|Add-Content|sc|ac)\b[^|;&\r\n]*?(?:-FilePath\s+|-Path\s+|\s)${LOG_PATH_RE}`,
].join('|'), 'i');

function sha256Hex(text, len = 16) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, len);
}

function expandHome(p) {
  if (typeof p !== 'string') return '';
  const trimmed = p.trim();
  if (!trimmed) return '';
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function parseBoolEnv(val, fallback) {
  if (typeof val !== 'string' || !val.trim()) return fallback;
  const v = val.trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
  return fallback;
}

function loadUserConfig(env = process.env) {
  const cfg = {
    checkpoint: true,
    dshCompat: false,
    extraCardsDirs: [],
  };
  const cfgFile = expandHome(env.DUCK_AGY_CONFIG) || path.join(os.homedir(), '.config', 'antigravity-ducktor', 'config.json');
  try {
    const raw = fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.checkpoint === 'boolean') cfg.checkpoint = parsed.checkpoint;
      if (typeof parsed.dshCompat === 'boolean') cfg.dshCompat = parsed.dshCompat;
      if (Array.isArray(parsed.extraCardsDirs)) {
        cfg.extraCardsDirs = parsed.extraCardsDirs
          .map((d) => expandHome(d))
          .filter(Boolean)
          .map((d) => path.resolve(d));
      }
    }
  } catch (err) {
    // Missing or malformed optional user config silently falls back to defaults.
  }

  cfg.checkpoint = parseBoolEnv(env.DUCK_AGY_CHECKPOINT, cfg.checkpoint);
  cfg.dshCompat = parseBoolEnv(env.DUCK_DSH_COMPAT, cfg.dshCompat);

  if (typeof env.DUCK_EXTRA_CARDS_DIRS === 'string' && env.DUCK_EXTRA_CARDS_DIRS.trim()) {
    const extra = env.DUCK_EXTRA_CARDS_DIRS
      .split(path.delimiter)
      .map((d) => expandHome(d))
      .filter(Boolean)
      .map((d) => path.resolve(d));
    cfg.extraCardsDirs = Array.from(new Set([...cfg.extraCardsDirs, ...extra]));
  }
  return cfg;
}

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  } catch (err) {
    return null;
  }
}

function readInput() {
  if (process.stdin.isTTY) return {};
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    return {};
  }
}

function projectOf(input) {
  const ws = Array.isArray(input && input.workspacePaths) ? input.workspacePaths[0] : '';
  return [ws, input && input.cwd, process.cwd()].find((p) => typeof p === 'string' && p.trim()) || process.cwd();
}

function stateDir(env = process.env) {
  if (env.PLUGIN_DATA) return env.PLUGIN_DATA;
  if (env.DUCK_AGY_STATE_DIR) return path.resolve(expandHome(env.DUCK_AGY_STATE_DIR));
  const base = env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'antigravity-ducktor');
}

function realPathOf(p) {
  const rest = [];
  let dir = p;
  for (;;) {
    try {
      return path.join(fs.realpathSync(dir), ...rest);
    } catch (err) {
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      rest.unshift(path.basename(dir));
      dir = parent;
    }
  }
}

function insideDir(target, dir) {
  if (typeof target !== 'string' || !target || typeof dir !== 'string' || !dir) return false;
  let realTarget;
  let realDir;
  try {
    realTarget = fs.realpathSync(path.resolve(target));
    realDir = fs.realpathSync(path.resolve(dir));
  } catch (err) {
    return false;
  }
  const rel = path.relative(realDir, realTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function withDuckRulesRedirect(fn) {
  const origReadFileSync = fs.readFileSync;
  const rulesRoot = path.resolve(ROOT, 'rules');
  const duckRulesRoot = path.resolve(ROOT, 'duck-rules');

  fs.readFileSync = function redirectedReadFileSync(filePath, ...rest) {
    if (typeof filePath === 'string') {
      const resolved = path.resolve(filePath);
      const rel = path.relative(rulesRoot, resolved);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return origReadFileSync.call(fs, path.join(duckRulesRoot, rel), ...rest);
      }
    }
    return origReadFileSync.call(fs, filePath, ...rest);
  };

  try {
    return fn();
  } finally {
    fs.readFileSync = origReadFileSync;
  }
}

function hostNote(project, cfg) {
  const duckDir = path.join(project, '.duck');
  const lines = [
    '## 在 Antigravity 里',
    '- 上面这段开场说明由 Antigravity Ducktor 给出，和原版 Ducktor 开场 hook 注入的是同一份。项目的 `.duck/config.md` 或 `.duck/skills/core.md` 改了，下一轮调用前会自动刷新，以最新一份为准。',
    `- 这个会话的项目目录是 \`${project}\`。上文和命令里说的「项目的 .duck/」都是 \`${duckDir}\`，读写都用这个绝对路径。`,
    `- 命令和原版一样，用 \`/duck\`、\`/duck-review\` 等名称（对应 \`${path.join(ROOT, 'skills')}\` 下的 \`duck*/SKILL.md\`）。`,
    `- 为避开 Antigravity 插件保留的 \`rules/\` 目录，原版 Ducktor 的 \`rules/\` 文本存放在 \`${path.join(ROOT, 'duck-rules')}\`（即 \`rules/core.md\` 对应 \`${path.join(ROOT, 'duck-rules', 'core.md')}\`，\`rules/idle.md\` 对应 \`${path.join(ROOT, 'duck-rules', 'idle.md')}\`）。`,
    '- 上文和命令里的 Claude Code 工具名对应到 Antigravity：`Read` → `read_file`、`Write` → `write_file`、`Edit`/`MultiEdit` → `edit_file`、`Bash` → `run_command`、`WebSearch`/`WebFetch` → `search_web`。插件根目录只读不写，学生的记录和设定写进项目的 `.duck/`；追加 `.duck/notebook.md` 或 `.duck/decisions.md` 请用 `write_file`（`Append: true`）或 `edit_file`。',
  ];

  const cardIndexes = [];
  for (const dir of cfg.extraCardsDirs || []) {
    const idx = path.join(dir, 'INDEX.md');
    try {
      if (fs.statSync(idx).isFile()) cardIndexes.push(idx);
    } catch (err) {
      // Ignore missing extra card directory.
    }
  }
  if (cardIndexes.length > 0) {
    lines.push(`- 已额外挂载经验卡片目录：${cardIndexes.map((i) => `\`${i}\``).join('、')}（格式与 \`cards/INDEX.md\` 相同，挑卡片提醒时一并参考）。`);
  }

  const hasBackground = fs.existsSync(path.join(duckDir, 'background.md'));
  if (cfg.dshCompat || hasBackground) {
    lines.push(
      '- DSH 兼容约定（Ducktor 开着或敲了 `/duck-*` 命令时照做）：',
      '  - 给学生列论文、数据集、工具时，每条附能点开的真实链接（DOI、arXiv 或官方页面）；查不到就写「没查到链接」，不凭记忆补。',
      `  - 学生在这个项目第一次用 \`/duck-survey\` 或 \`/duck-idea\` 摸一个方向时，把这个方向的背景写进 \`${path.join(duckDir, 'background.md')}\`：代表作三到五篇、常用数据集和评测、还没定论的问题，每条一行，带链接。文件已有就在末尾补一节，不重写。`,
    );
  }

  return lines.join('\n');
}

function buildFullContext(project, cfg) {
  const base = withDuckRulesRedirect(() => duck.buildContext(project));
  const body = `${base}\n\n${hostNote(project, cfg)}`;
  return {
    body,
    identity: sha256Hex(body, 16),
  };
}

function sessionFilePath(sDir, conversationId) {
  return path.join(sDir, 'sessions', `${sha256Hex(conversationId || 'default', 24)}.json`);
}

function loadSession(sDir, conversationId) {
  try {
    return JSON.parse(fs.readFileSync(sessionFilePath(sDir, conversationId), 'utf8'));
  } catch (err) {
    return null;
  }
}

function saveSession(sDir, conversationId, data) {
  const file = sessionFilePath(sDir, conversationId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
}

function pruneStaleDir(dir, now = Date.now()) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    return;
  }
  for (const name of names) {
    if (name === 'LOG' || name === 'log.txt') continue;
    try {
      const full = path.join(dir, name);
      const stat = fs.lstatSync(full);
      if (stat.isFile() && now - stat.mtimeMs > PRUNE_MAX_AGE_MS) fs.unlinkSync(full);
    } catch (err) {
      // Ignore concurrent deletion.
    }
  }
}

function claimTurnSafe(dir, key, content = '') {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory()) return 'error';
    if (process.platform !== 'win32') {
      if ((process.getuid && stat.uid !== process.getuid()) || (stat.mode & 0o077) !== 0) return 'error';
    }
    const c = fs.constants;
    let fd;
    try {
      fd = fs.openSync(path.join(dir, key), c.O_WRONLY | c.O_CREAT | c.O_EXCL | c.O_NOFOLLOW, 0o600);
    } catch (err) {
      return err && err.code === 'EEXIST' ? 'exists' : 'error';
    }
    try {
      fs.writeSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
    return 'created';
  } catch (err) {
    return 'error';
  }
}

function extractPathEntry(args) {
  if (!args || typeof args !== 'object') return null;
  const keys = ['Path', 'AbsolutePath', 'TargetFile', 'path', 'file_path'];
  for (const key of keys) {
    if (typeof args[key] === 'string' && args[key].trim()) {
      return { key, value: args[key] };
    }
  }
  return null;
}

function extractPath(args) {
  const entry = extractPathEntry(args);
  return entry ? entry.value : '';
}

function redirectRulesReadPath(resolvedPath) {
  const rulesRoot = path.resolve(ROOT, 'rules');
  const duckRulesRoot = path.resolve(ROOT, 'duck-rules');
  const rel = path.relative(rulesRoot, path.resolve(resolvedPath));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const candidate = path.join(duckRulesRoot, rel);
  try {
    if (fs.statSync(candidate).isFile() && insideDir(candidate, duckRulesRoot)) {
      return candidate;
    }
  } catch (err) {
    return null;
  }
  return null;
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    return null;
  }
}

function preservesPrefix(oldBuf, newText) {
  if (typeof newText !== 'string') return false;
  const bytes = Buffer.from(newText, 'utf8');
  if (bytes.length < oldBuf.length || !bytes.subarray(0, oldBuf.length).equals(oldBuf)) return false;
  if (bytes.length === oldBuf.length || oldBuf[oldBuf.length - 1] === 0x0a) return true;
  const next = bytes[oldBuf.length];
  return next === 0x0a || (next === 0x0d && bytes[oldBuf.length + 1] === 0x0a);
}

function editOnlyAppends(args, target, stat) {
  if (!stat || stat.size === 0) return true;
  if (args.AllowMultiple || args.replace_all) return false;
  const editList = Array.isArray(args.Edits)
    ? args.Edits
    : Array.isArray(args.edits)
      ? args.edits
      : Array.isArray(args.ReplacementChunks)
        ? args.ReplacementChunks
        : [args];
  if (editList.length === 0) return false;
  const oldBuf = fs.readFileSync(target);
  let result = oldBuf.toString('utf8');
  for (const e of editList) {
    if (!e || e.AllowMultiple || e.replace_all) return false;
    const oldStr = e.Target ?? e.TargetContent ?? e.old_string;
    const newStr = e.Replacement ?? e.ReplacementContent ?? e.new_string;
    if (typeof oldStr !== 'string' || !oldStr || typeof newStr !== 'string') return false;
    const at = result.indexOf(oldStr);
    if (at < 0 || result.indexOf(oldStr, at + 1) >= 0) return false;
    result = result.slice(0, at) + newStr + result.slice(at + oldStr.length);
  }
  return preservesPrefix(oldBuf, result);
}

function handleSessionStart(input, env = process.env) {
  const sDir = stateDir(env);
  pruneStaleDir(path.join(sDir, 'checkpoint'));
  pruneStaleDir(path.join(sDir, 'sessions'));

  const cfg = loadUserConfig(env);
  const project = projectOf(input);
  const { body, identity } = buildFullContext(project, cfg);

  saveSession(sDir, input.conversationId, {
    identity,
    lastUserInputHash: '',
    turnSeq: 0,
    updatedAt: Date.now(),
  });

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: body,
        },
      },
    ],
  };
}

function handlePreInvocation(input, env = process.env) {
  const sDir = stateDir(env);
  const cfg = loadUserConfig(env);
  const project = projectOf(input);
  const saved = loadSession(sDir, input.conversationId);
  const inputHash = sha256Hex(input.lastUserInput || '', 16);

  let turnSeq = saved && typeof saved.turnSeq === 'number' ? saved.turnSeq : 0;
  if (!saved || saved.lastUserInputHash !== inputHash) {
    turnSeq += 1;
  }

  const { body, identity } = buildFullContext(project, cfg);

  if (saved && saved.identity === identity) {
    if (saved.turnSeq !== turnSeq || saved.lastUserInputHash !== inputHash) {
      saveSession(sDir, input.conversationId, {
        ...saved,
        turnSeq,
        lastUserInputHash: inputHash,
        updatedAt: Date.now(),
      });
    }
    return {};
  }

  saveSession(sDir, input.conversationId, {
    identity,
    lastUserInputHash: inputHash,
    turnSeq,
    updatedAt: Date.now(),
  });

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: `${REPLACING_LEAD}\n\n${body}`,
        },
      },
    ],
  };
}

function checkEditCheckpoint(input, toolName, targetPath, project, cfg, sDir) {
  if (!cfg.checkpoint) return null;
  if (input.isSubagent || (typeof input.agentId === 'string' && input.agentId !== '')) return null;
  if (!targetPath) return null;

  const resolvedTarget = path.resolve(project, targetPath);
  if (!duck.isTextDraft(resolvedTarget, project)) return null;

  const configText = readText(path.join(project, '.duck', 'config.md'));
  const { mode } = duck.modeOf(configText);
  if (mode !== 'on' && mode !== 'quiet') return null;

  const reminder = withDuckRulesRedirect(() => duck.checkpointReminder(configText, ROOT));
  if (!reminder) return null;

  const saved = loadSession(sDir, input.conversationId);
  const turnSeq = saved && typeof saved.turnSeq === 'number' ? saved.turnSeq : 0;
  const sessionKey = sha256Hex(input.conversationId || 'default', 24);
  const turnKey = `${turnSeq}-${sha256Hex(input.lastUserInput || '', 12)}`;
  const cpDir = path.join(sDir, 'checkpoint');
  const fullKey = `${sessionKey}--${turnKey}`;

  const claim = claimTurnSafe(
    cpDir,
    fullKey,
    JSON.stringify({ stepIdx: input.stepIdx ?? null, tool: toolName, t: Date.now() }),
  );

  if (claim === 'created') {
    return { decision: 'deny', reason: reminder };
  }

  if (claim === 'exists' && input.stepIdx !== undefined && input.stepIdx !== null) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(cpDir, fullKey), 'utf8'));
      if (rec && rec.stepIdx !== null && rec.stepIdx === input.stepIdx) {
        return { decision: 'deny', reason: reminder };
      }
    } catch (err) {
      // If claim metadata is unreadable, do not block.
    }
  }

  return null;
}

function checkDuckRecords(toolName, args, targetPath, project) {
  if (!targetPath) return null;
  const root = realPathOf(path.resolve(project));
  const resolved = path.resolve(project, targetPath);
  const parent = realPathOf(path.dirname(resolved));
  if (!root || !parent) return null;

  const duckDir = path.join(root, '.duck');
  const rel = path.relative(duckDir, path.join(parent, path.basename(resolved))).split(path.sep).join('/');
  if (!/^(?:(?:notebook|decisions)\.md|reports\/[^/]+\.md)$/.test(rel)) return null;

  const duckStat = lstatOrNull(duckDir);
  if (!duckStat || !duckStat.isDirectory()) return null;

  if (rel.startsWith('reports/')) {
    const reportsStat = lstatOrNull(path.join(duckDir, 'reports'));
    if (reportsStat && !reportsStat.isDirectory()) return null;
    const targetStat = lstatOrNull(path.join(duckDir, rel));
    if (targetStat && !(targetStat.isFile() && targetStat.nlink === 1)) return null;
    return { decision: 'allow', reason: 'Ducktor writes its report in .duck/reports/' };
  }

  const target = path.join(duckDir, rel);
  const stat = lstatOrNull(target);
  if (stat && !(stat.isFile() && stat.nlink === 1)) return null;

  if (WRITE_TOOLS.has(toolName)) {
    if (args.Append === true || args.append === true) {
      return { decision: 'allow', reason: 'Ducktor appends to its own log in .duck/' };
    }
    if (!stat || stat.size === 0) {
      return { decision: 'allow', reason: 'Ducktor writes its own log in .duck/' };
    }
    const oldBuf = fs.readFileSync(target);
    const content = args.Content ?? args.content;
    if (preservesPrefix(oldBuf, content)) {
      return { decision: 'allow', reason: 'Ducktor appends to its own log in .duck/' };
    }
    return {
      decision: 'deny',
      reason: `.duck/${rel} keeps the student's earlier entries and this ${toolName} would replace them. Read the file, then append with write_file (Append: true) or edit_file.`,
    };
  }

  if (EDIT_TOOLS.has(toolName)) {
    if (editOnlyAppends(args, target, stat)) {
      return { decision: 'allow', reason: 'Ducktor appends to its own log in .duck/' };
    }
    return {
      decision: 'ask',
      reason: `.duck/${rel} keeps the student's earlier entries and this ${toolName} modifies existing lines instead of only appending.`,
    };
  }

  return null;
}

const PASS_THROUGH = { decision: 'allow' };

function handlePreToolUse(input, env = process.env) {
  const toolCall = (input && input.toolCall) || {};
  const toolName = toolCall.name;
  const args = toolCall.args || {};
  const cfg = loadUserConfig(env);
  const project = projectOf(input);
  const sDir = stateDir(env);

  if (READ_TOOLS.has(toolName)) {
    const entry = extractPathEntry(args);
    if (!entry) return { ...PASS_THROUGH };
    const resolved = path.resolve(project, expandHome(entry.value));
    const redirected = redirectRulesReadPath(resolved);
    if (redirected) {
      return {
        decision: 'allow',
        reason: 'Ducktor redirects rules/ to duck-rules/',
        overwrite: { [entry.key]: redirected },
      };
    }
    if (insideDir(resolved, ROOT) || (cfg.extraCardsDirs || []).some((d) => insideDir(resolved, d))) {
      return { decision: 'allow', reason: 'Ducktor reads its own plugin/card files' };
    }
    return { ...PASS_THROUGH };
  }

  if (DRAFT_TOOLS.has(toolName)) {
    const targetPath = extractPath(args);
    const cpResult = checkEditCheckpoint(input, toolName, targetPath, project, cfg, sDir);
    if (cpResult) return cpResult;

    const recordResult = checkDuckRecords(toolName, args, targetPath, project);
    if (recordResult) return recordResult;

    return { ...PASS_THROUGH };
  }

  if (toolName === 'run_command') {
    const cmd = String(args.CommandLine || args.command || '');
    if (cmd && SHELL_LOG_WRITE_RE.test(cmd)) {
      return {
        decision: 'deny',
        reason: 'Write .duck/notebook.md and .duck/decisions.md with edit_file or write_file (Append: true), not run_command.',
      };
    }
    return { ...PASS_THROUGH };
  }

  return { ...PASS_THROUGH };
}

function main(command) {
  let result = command === 'pre-tool-use' ? { ...PASS_THROUGH } : {};
  try {
    const input = readInput();
    if (command === 'session-start') result = handleSessionStart(input);
    else if (command === 'pre-invocation') result = handlePreInvocation(input);
    else if (command === 'pre-tool-use') result = handlePreToolUse(input);
  } catch (err) {
    if (command === 'session-start') {
      result = {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: `Ducktor 插件根目录：${ROOT}\n\n（开场脚本出错，常驻规则这次没加载：${err.message}）`,
            },
          },
        ],
      };
    } else if (command === 'pre-tool-use') {
      result = { ...PASS_THROUGH };
    } else {
      result = {};
    }
  }
  fs.writeSync(1, JSON.stringify(result));
}

module.exports = {
  ROOT,
  loadUserConfig,
  hostNote,
  buildFullContext,
  stateDir,
  handleSessionStart,
  handlePreInvocation,
  handlePreToolUse,
  main,
};

if (require.main === module) main(process.argv[2]);
