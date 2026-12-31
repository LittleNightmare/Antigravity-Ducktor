import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountProject } from '../scripts/mount.mjs';
import { unmountProject } from '../scripts/unmount.mjs';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_ROOT = join(HERE, 'plugins', 'ducktor');
const HOOK_SCRIPT = join(PLUGIN_ROOT, 'bin', 'agy-hook.js');

function makeSandbox() {
  const base = mkdtempSync(join(tmpdir(), 'agy-ducktor-test-'));
  const project = join(base, 'project');
  const stateDir = join(base, 'state');
  const missingCfg = join(base, 'no-config.json');
  mkdirSync(project, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  return { base, project, stateDir, missingCfg };
}

function runHook(command, payload, envOverrides = {}) {
  const stdout = execFileSync(process.execPath, [HOOK_SCRIPT, command], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      ...envOverrides,
    },
  });
  return JSON.parse(stdout);
}

test('session-start injects idle.md when .duck/ is absent and core.md when switch is on', () => {
  const { base, project, stateDir, missingCfg } = makeSandbox();
  try {
    const env = { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: missingCfg };
    const idleOut = runHook('session-start', {
      conversationId: 'conv-idle',
      workspacePaths: [project],
    }, env);
    const idleMsg = idleOut.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(idleMsg, /Ducktor 没在这个项目开启/);
    assert.match(idleMsg, /## 在 Antigravity 里/);
    assert.match(idleMsg, /duck-rules/);

    mkdirSync(join(project, '.duck'), { recursive: true });
    writeFileSync(join(project, '.duck', 'config.md'), '# Ducktor 设定\n\n开关：on\n', 'utf8');

    const onOut = runHook('session-start', {
      conversationId: 'conv-on',
      workspacePaths: [project],
    }, env);
    const onMsg = onOut.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(onMsg, /每次都照做/);
    assert.match(onMsg, /开关：on/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('session-start injects extraCardsDirs and dshCompat rules from external user config', () => {
  const { base, project, stateDir } = makeSandbox();
  try {
    const cardsDir = join(base, 'extra-cards');
    const cfgFile = join(base, 'user-config.json');
    mkdirSync(cardsDir, { recursive: true });
    writeFileSync(join(cardsDir, 'INDEX.md'), '# Extra Cards\n', 'utf8');
    writeFileSync(cfgFile, JSON.stringify({
      checkpoint: true,
      dshCompat: true,
      extraCardsDirs: [cardsDir],
    }), 'utf8');

    const out = runHook('session-start', {
      conversationId: 'conv-dsh',
      workspacePaths: [project],
    }, {
      DUCK_AGY_STATE_DIR: stateDir,
      DUCK_AGY_CONFIG: cfgFile,
    });
    const msg = out.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(msg.includes(join(cardsDir, 'INDEX.md')));
    assert.match(msg, /DSH 兼容约定/);
    assert.match(msg, /background\.md/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('pre-invocation skips injection when unchanged and hot-reloads when .duck/config.md switches on', () => {
  const { base, project, stateDir, missingCfg } = makeSandbox();
  try {
    const env = { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: missingCfg };
    mkdirSync(join(project, '.duck'), { recursive: true });
    writeFileSync(join(project, '.duck', 'config.md'), '# Ducktor\n\n开关：off\n', 'utf8');

    runHook('session-start', {
      conversationId: 'conv-hot',
      workspacePaths: [project],
    }, env);

    const sameOut = runHook('pre-invocation', {
      conversationId: 'conv-hot',
      workspacePaths: [project],
      lastUserInput: 'hello',
    }, env);
    assert.deepEqual(sameOut, {});

    writeFileSync(join(project, '.duck', 'config.md'), '# Ducktor\n\n开关：on\n', 'utf8');
    const reloadOut = runHook('pre-invocation', {
      conversationId: 'conv-hot',
      workspacePaths: [project],
      lastUserInput: '/duck on',
    }, env);
    const reloadMsg = reloadOut.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.match(reloadMsg, /这一份替换前面的 Ducktor 开场说明/);
    assert.match(reloadMsg, /每次都照做/);

    const afterOut = runHook('pre-invocation', {
      conversationId: 'conv-hot',
      workspacePaths: [project],
      lastUserInput: 'next question',
    }, env);
    assert.deepEqual(afterOut, {});
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('pre-tool-use allows plugin/extra-card reads, redirects rules/ to duck-rules/, and defers external reads', () => {
  const { base, project, stateDir } = makeSandbox();
  try {
    const cardsDir = join(base, 'extra-cards');
    const cfgFile = join(base, 'user-config.json');
    mkdirSync(cardsDir, { recursive: true });
    writeFileSync(join(cardsDir, 'INDEX.md'), '# Extra\n', 'utf8');
    writeFileSync(join(project, 'notes.md'), 'hello\n', 'utf8');
    writeFileSync(cfgFile, JSON.stringify({ extraCardsDirs: [cardsDir] }), 'utf8');

    const env = { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: cfgFile };

    const pluginRead = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'read_file', args: { Path: join(PLUGIN_ROOT, 'cards', 'INDEX.md') } },
    }, env);
    assert.equal(pluginRead.decision, 'allow');

    const extraRead = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'read_file', args: { Path: join(cardsDir, 'INDEX.md') } },
    }, env);
    assert.equal(extraRead.decision, 'allow');

    const rulesRead = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'read_file', args: { Path: join(PLUGIN_ROOT, 'rules', 'core.md') } },
    }, env);
    assert.equal(rulesRead.decision, 'allow');
    assert.equal(rulesRead.overwrite?.Path, join(PLUGIN_ROOT, 'duck-rules', 'core.md'));

    const outsideRead = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'read_file', args: { Path: join(project, 'notes.md') } },
    }, env);
    assert.equal(outsideRead.decision, 'allow');

    const gitStatus = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'run_command', args: { CommandLine: 'git status --short' } },
    }, env);
    assert.equal(gitStatus.decision, 'allow');

    const unknownTool = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'list_dir', args: { DirectoryPath: project } },
    }, env);
    assert.equal(unknownTool.decision, 'allow');

    const invalidStdin = JSON.parse(execFileSync(process.execPath, [HOOK_SCRIPT, 'pre-tool-use'], {
      input: '{not-valid-json',
      encoding: 'utf8',
      env: { ...process.env, ...env },
    }));
    assert.equal(invalidStdin.decision, 'allow');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('pre-tool-use protects .duck/ logs from overwrite and shell redirects while allowing appends & reports', () => {
  const { base, project, stateDir, missingCfg } = makeSandbox();
  try {
    const env = { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: missingCfg };
    mkdirSync(join(project, '.duck', 'reports'), { recursive: true });
    writeFileSync(join(project, '.duck', 'notebook.md'), '- 11-26 existing entry\n', 'utf8');

    const denyOverwrite = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'write_file',
        args: { Path: join(project, '.duck', 'notebook.md'), Content: '- overwritten\n', Overwrite: true },
      },
    }, env);
    assert.equal(denyOverwrite.decision, 'deny');

    const allowAppend = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'write_file',
        args: { Path: join(project, '.duck', 'notebook.md'), Content: '- 11-26 second entry\n', Append: true },
      },
    }, env);
    assert.equal(allowAppend.decision, 'allow');

    const allowPrefix = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'write_file',
        args: {
          Path: join(project, '.duck', 'notebook.md'),
          Content: '- 11-26 existing entry\n- 11-26 second entry\n',
          Overwrite: true,
        },
      },
    }, env);
    assert.equal(allowPrefix.decision, 'allow');

    const allowEditAppend = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'edit_file',
        args: {
          Path: join(project, '.duck', 'notebook.md'),
          Target: '- 11-26 existing entry\n',
          Replacement: '- 11-26 existing entry\n- 11-26 edit append\n',
        },
      },
    }, env);
    assert.equal(allowEditAppend.decision, 'allow');

    const askEditModify = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'edit_file',
        args: {
          Path: join(project, '.duck', 'notebook.md'),
          Target: '- 11-26 existing entry',
          Replacement: '- 11-26 rewritten entry',
        },
      },
    }, env);
    assert.equal(askEditModify.decision, 'ask');

    const allowEditsArrayAppend = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'edit_file',
        args: {
          Path: join(project, '.duck', 'notebook.md'),
          Edits: [
            {
              Target: '- 11-26 existing entry\n',
              Replacement: '- 11-26 existing entry\n- 11-26 batch append\n',
            },
          ],
        },
      },
    }, env);
    assert.equal(allowEditsArrayAppend.decision, 'allow');

    const askEditsArrayModify = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'edit_file',
        args: {
          Path: join(project, '.duck', 'notebook.md'),
          Edits: [
            {
              Target: '- 11-26 existing entry',
              Replacement: '- 11-26 batch rewritten entry',
            },
          ],
        },
      },
    }, env);
    assert.equal(askEditsArrayModify.decision, 'ask');

    const allowReport = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: {
        name: 'write_file',
        args: { Path: join(project, '.duck', 'reports', '2026-11-26-review.md'), Content: '# Report\n' },
      },
    }, env);
    assert.equal(allowReport.decision, 'allow');

    const denyPosixShell = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'run_command', args: { CommandLine: 'echo x >> .duck/notebook.md' } },
    }, env);
    assert.equal(denyPosixShell.decision, 'deny');

    const denyPwshShell = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'run_command', args: { CommandLine: 'Add-Content .duck\\decisions.md "x"' } },
    }, env);
    assert.equal(denyPwshShell.decision, 'deny');

    const allowCat = runHook('pre-tool-use', {
      workspacePaths: [project],
      toolCall: { name: 'run_command', args: { CommandLine: 'cat .duck/notebook.md' } },
    }, env);
    assert.equal(allowCat.decision, 'allow');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('pre-tool-use edit checkpoint blocks first draft edit + same stepIdx batch, allows retry, skips code/reports/off/disabled', () => {
  const { base, project, stateDir, missingCfg } = makeSandbox();
  try {
    const env = { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: missingCfg };
    mkdirSync(join(project, '.duck', 'reports'), { recursive: true });
    mkdirSync(join(project, 'paper'), { recursive: true });
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, '.duck', 'config.md'), '开关：on\n', 'utf8');
    writeFileSync(join(project, 'paper', 'draft.md'), '# Draft\n', 'utf8');
    writeFileSync(join(project, 'paper', 'intro.tex'), '\\section{Intro}\n', 'utf8');
    writeFileSync(join(project, 'src', 'train.py'), 'print(1)\n', 'utf8');

    runHook('session-start', { conversationId: 'conv-cp', workspacePaths: [project] }, env);
    runHook('pre-invocation', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'edit draft',
    }, env);

    // Code file is never blocked
    const codeEdit = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'edit draft',
      stepIdx: 1,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'src', 'train.py') } },
    }, env);
    assert.equal(codeEdit.decision, 'allow');

    // First text draft edit in turn is denied with checkpoint reminder
    const firstDraft = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'edit draft',
      stepIdx: 2,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'draft.md') } },
    }, env);
    assert.equal(firstDraft.decision, 'deny');
    assert.match(firstDraft.reason, /Ducktor 插件的自动检查/);

    // Parallel tool call in the same stepIdx is also denied
    const batchDraft = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'edit draft',
      stepIdx: 2,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'intro.tex') } },
    }, env);
    assert.equal(batchDraft.decision, 'deny');

    // Retry on a later stepIdx in the same turn proceeds
    const retryDraft = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'edit draft',
      stepIdx: 4,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'draft.md') } },
    }, env);
    assert.equal(retryDraft.decision, 'allow');

    // New turn triggers checkpoint again unless disabled by env or config
    runHook('pre-invocation', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'second turn',
    }, env);

    const envDisabled = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'second turn',
      stepIdx: 6,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'draft.md') } },
    }, { ...env, DUCK_AGY_CHECKPOINT: '0' });
    assert.equal(envDisabled.decision, 'allow');

    const cfgFile = join(base, 'no-cp.json');
    writeFileSync(cfgFile, JSON.stringify({ checkpoint: false }), 'utf8');
    const cfgDisabled = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'second turn',
      stepIdx: 7,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'draft.md') } },
    }, { DUCK_AGY_STATE_DIR: stateDir, DUCK_AGY_CONFIG: cfgFile });
    assert.equal(cfgDisabled.decision, 'allow');

    // Mode off bypasses checkpoint
    writeFileSync(join(project, '.duck', 'config.md'), '开关：off\n', 'utf8');
    const offMode = runHook('pre-tool-use', {
      conversationId: 'conv-cp',
      workspacePaths: [project],
      lastUserInput: 'second turn',
      stepIdx: 8,
      toolCall: { name: 'edit_file', args: { Path: join(project, 'paper', 'draft.md') } },
    }, env);
    assert.equal(offMode.decision, 'allow');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('mountProject and unmountProject copy 14 skills + hooks, exclude in git, and preserve .duck/', () => {
  const { base, project } = makeSandbox();
  try {
    execFileSync('git', ['-C', project, 'init'], { stdio: 'ignore' });
    mkdirSync(join(project, '.duck'), { recursive: true });
    writeFileSync(join(project, '.duck', 'notebook.md'), '- keep me\n', 'utf8');

    const expectedVersion = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version;
    const mounted = mountProject(project);
    assert.ok(existsSync(join(mounted.dest, 'plugin.json')));
    assert.ok(existsSync(join(mounted.dest, 'hooks.json')));
    assert.ok(existsSync(join(mounted.dest, 'skills', 'duck', 'SKILL.md')));
    assert.equal(mounted.excludedInGit, true);
    assert.equal(mounted.updated, false);
    assert.equal(mounted.previousVersion, null);
    assert.equal(mounted.version, expectedVersion);

    const excludeText = readFileSync(join(project, '.git', 'info', 'exclude'), 'utf8');
    assert.match(excludeText, /\.agents\/plugins\/ducktor\//);

    writeFileSync(join(mounted.dest, 'plugin.json'), JSON.stringify({ name: 'ducktor', version: '0.2.5' }), 'utf8');
    const remounted = mountProject(project);
    assert.equal(remounted.updated, true);
    assert.equal(remounted.previousVersion, '0.2.5');
    assert.equal(remounted.version, mounted.version);
    assert.equal(remounted.excludedInGit, false);
    const excludeAfterRemount = readFileSync(join(project, '.git', 'info', 'exclude'), 'utf8');
    assert.equal(excludeAfterRemount.match(/\.agents\/plugins\/ducktor\//g)?.length, 1);

    const unmounted = unmountProject(project);
    assert.equal(unmounted.removed, true);
    assert.equal(unmounted.removedExclude, true);
    assert.ok(!existsSync(join(project, '.agents')));
    assert.equal(readFileSync(join(project, '.duck', 'notebook.md'), 'utf8'), '- keep me\n');
    const excludeAfter = readFileSync(join(project, '.git', 'info', 'exclude'), 'utf8');
    assert.doesNotMatch(excludeAfter, /\.agents\/plugins\/ducktor\//);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
