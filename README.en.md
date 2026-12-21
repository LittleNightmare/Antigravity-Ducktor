<p align="center">
  <img src="plugins/ducktor/assets/logo.png" width="160" alt="Antigravity-Ducktor logo">
</p>

<h1 align="center">Antigravity-Ducktor</h1>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

**Ducktor** is an AI research mentor plugin (built on [**Supervisor-Skills**](https://github.com/HKUSTDial/Supervisor-Skills)) that accompanies the full research workflow—survey, ideation, outline, writing, polishing, and self-review—explaining key methodological trade-offs, logging decisions and principles into a `.duck/` workspace, and enforcing evidence guardrails instead of black-box "Data In, Paper Out" generation. New to Ducktor? Start with the original upstream project [**HKUSTDial/Ducktor**](https://github.com/HKUSTDial/Ducktor) for full methodology and background.

**Antigravity-Ducktor** is the native **Google Antigravity** (App / IDE / `agy` CLI) plugin adapter for [**HKUSTDial/Ducktor**](https://github.com/HKUSTDial/Ducktor), providing full Tier-1 lifecycle hooks, per-project dynamic mounting, and seamless `.duck/` interoperability across **Claude Code / Codex** (`HKUSTDial/Ducktor`) and [**DeepSeek-Ducktor**](https://github.com/HKUSTDial/DeepSeek-Ducktor) (`dsh`).

> **Attribution:** All `/duck*` skills, resident rules, experience cards, handbook chapters, `library/` skills, and core context/checkpoint logic in `bin/duck.js` come from [HKUSTDial/Ducktor](https://github.com/HKUSTDial/Ducktor) and [HKUSTDial/Supervisor-Skills](https://github.com/HKUSTDial/Supervisor-Skills).

---

## Features

- **All 14 `/duck*` commands** (`/duck`, `/duck-survey`, `/duck-idea`, `/duck-vibe`, `/duck-outline`, `/duck-intro`, `/duck-write`, `/duck-figure`, `/duck-polish`, `/duck-review`, `/duck-why`, `/duck-learn`, `/duck-notes`, `/duck-skill`) + 10 upstream `library/` skills + 23 experience cards + handbook.
- **Tier-1 Antigravity Lifecycle Hooks (`hooks.json` + `bin/agy-hook.js`)**:
  - `SessionStart`: Injects `rules/core.md` (when `.duck/config.md` has `on` or `quiet`) or `rules/idle.md` (when unset or `off`), plus Antigravity tool mappings (`read_file`, `write_file`, `edit_file`, `run_command`, `search_web`).
  - `PreInvocation`: Caches a SHA-256 hash per conversation; returns `{}` when unchanged (zero extra tokens), and hot-reloads immediately when `.duck/config.md` or `.duck/skills/core.md` changes mid-session (e.g., `/duck on`).
  - `PreToolUse`:
    - Auto-allows `read_file`/`view_file` inside the plugin root (and optional external card directories), and transparently redirects reads from `rules/*` to `duck-rules/*`.
    - Protects `.duck/notebook.md` and `.duck/decisions.md` from accidental full overwrites (`write_file` without `Append: true` or prefix preservation, and shell redirects / PowerShell `Out-File` / `Set-Content` / `Add-Content` in `run_command`), while allowing append writes and `.duck/reports/*.md`.
    - Supports Ducktor 0.2.4+ **edit checkpoint**: in `on`/`quiet` mode, intercepts the first text-draft edit per turn (and parallel calls in the same `stepIdx`) to surface `checkpoint.md` before letting the retry proceed. Can be toggled off in user config or via `DUCK_AGY_CHECKPOINT=0`.
- **Per-project dynamic mounting**: Keep Ducktor out of unrelated workspaces by mounting it only into specific research projects.
- **DSH (`DeepSeek-Ducktor`) interoperability**: Uses the exact same `.duck/` workspace layout (`config.md`, `notebook.md`, `decisions.md`, `reports/`, `cards/`, `skills/`) and optionally supports extra card packs + `.duck/background.md` conventions.

---

## Requirements

- **Node.js >= 18** (`node` available on `PATH`)
- **Google Antigravity** (App, IDE, or `agy` CLI)

---

## Installation

### Mode A: Global install (Recommended)

Install once and use Ducktor in any research workspace (via `agy` CLI):

1. **One-line install from GitHub**:

```bash
agy plugin install https://github.com/LittleNightmare/Antigravity-Ducktor/tree/main/plugins/ducktor
```

2. **Install from a local clone**:

```bash
git clone https://github.com/LittleNightmare/Antigravity-Ducktor.git
cd Antigravity-Ducktor
agy plugin install ./plugins/ducktor
```

Or copy `plugins/ducktor/` directly to `~/.gemini/config/plugins/ducktor/`.

- **What happens in unrelated projects?** Under global install, Ducktor stays **dormant (`idle`)** by default in every workspace whose `.duck/config.md` does not set `Switch: on` / `开关：on` (or `quiet`). It adds no mentor commentary, triggers no edit checkpoints, creates no `.duck/` files, and incurs zero per-turn `PreInvocation` token overhead—only a brief ~400-char `idle.md` note at `SessionStart` so `/duck` is ready whenever you decide to enable it in a project.
- To remove globally later:

```bash
agy plugin uninstall ducktor
```

### Mode B: Per-project isolated mount (Zero presence in unrelated projects)

If you want 0 commands, 0 hooks, and 0 tokens in unrelated workspaces, mount Ducktor only into specific research projects:

```bash
git clone https://github.com/LittleNightmare/Antigravity-Ducktor.git
cd Antigravity-Ducktor

# Mount into a target research project (copies ~1.1 MB into <project>/.agents/plugins/ducktor/)
node scripts/mount.mjs /path/to/your-research-project
```

- If the target project is a Git repository, `mount.mjs` automatically adds `.agents/plugins/ducktor/` to `.git/info/exclude` (pass `--track` if you want to commit it instead).
- Why directory copy instead of `.agents/plugins.json` or symlinks? Antigravity's workspace plugin scanner reliably discovers real directories at `<project>/.agents/plugins/ducktor/` across Windows, macOS, and Linux without symlink privilege errors or non-workspace file-read prompts.
- To remove Ducktor from that project later (your `.duck/` notebook, decisions, config, and reports stay untouched):

```bash
node scripts/unmount.mjs /path/to/your-research-project
```

### Updating & Reinstalling

- **Updating a global install (Mode A)**: uninstall the old version and reinstall via the one-line command:

```bash
agy plugin uninstall ducktor
agy plugin install https://github.com/LittleNightmare/Antigravity-Ducktor/tree/main/plugins/ducktor
```

  If installed from a local clone, run `git pull` first and then re-run `agy plugin install ./plugins/ducktor` (or copy `plugins/ducktor/` over `~/.gemini/config/plugins/ducktor/`).
- **Updating a per-project mount (Mode B)**: run `git pull` in the `Antigravity-Ducktor` repository, then re-run `node scripts/mount.mjs /path/to/your-research-project`. Re-running is idempotent (replaces the mounted plugin in place) and will not duplicate the entry in `.git/info/exclude`.
- **Data safety**: updating or reinstalling never touches your project's `.duck/` notebook, decisions, config, reports, or custom skills, nor `~/.config/antigravity-ducktor/config.json`.
- **Global + per-project coexistence**: if both a global install and a workspace mount exist for the same project, Antigravity prefers the workspace copy (`.agents/plugins/ducktor/`) and silently ignores the global one, so hooks never run twice.

---

## Quick Start

1. Open your project in Antigravity (start a new conversation).
2. Run `/duck` to list all 14 commands and verify Ducktor is ready (inactive by default until enabled per project).
3. Run `/duck on` (or `/duck quiet`) to enable companion mentoring in `.duck/config.md`. Run `/duck off` to return to on-demand command mode.

---

## Cross-Host Interoperability & User Configuration

> **Host compatibility:** `Antigravity-Ducktor` is a native plugin built specifically for **Google Antigravity** (App, IDE, and `agy` CLI). It does not install directly into Claude Code, Codex, or DeepSeek Harness—instead, use the respective native plugin on those hosts and share the same project `.duck/` workspace seamlessly.

### Using Alongside `HKUSTDial/Ducktor` (Claude Code & Codex)

`Antigravity-Ducktor` syncs directly from [`HKUSTDial/Ducktor`](https://github.com/HKUSTDial/Ducktor) and runs the same `bin/duck.js` core against the exact same `.duck/` workspace (`config.md`, `notebook.md`, `decisions.md`, `reports/`, `cards/`, `skills/core.md`). A single research project can switch freely between Antigravity, Claude Code, and Codex with zero migration:

- **Claude Code** (install upstream Ducktor):
  ```bash
  claude plugin marketplace add HKUSTDial/Ducktor
  claude plugin install duck@ducktor
  ```
  Then open any project and run `/duck`, `/duck on`, `/duck-review`, etc.
- **Codex** (install upstream Ducktor):
  ```bash
  codex plugin marketplace add HKUSTDial/Ducktor
  codex plugin add duck@ducktor
  ```
  In Codex, trust Ducktor's two hooks via `/hooks` and invoke commands with the `$duck:` prefix (e.g., `$duck:duck`, `$duck:duck-review`).
- **Clean coexistence**: `scripts/mount.mjs` installs into `<project>/.agents/plugins/ducktor/` and adds it to `.git/info/exclude`, so mounting Antigravity-Ducktor in a repo will not pollute git status or conflict with global Claude Code / Codex installs.

### Using Alongside `DeepSeek-Ducktor` (`dsh`) & Optional User Config

`Antigravity-Ducktor` shares the exact same `.duck/` workspace layout with [`DeepSeek-Ducktor`](https://github.com/HKUSTDial/DeepSeek-Ducktor) (`dsh`) and optionally supports its extra experience cards and `.duck/background.md` conventions.

By default, `antigravity-ducktor` requires zero configuration. You can optionally create `~/.config/antigravity-ducktor/config.json` (see `config.example.json`) or set environment variables:

```json
{
  "checkpoint": true,
  "dshCompat": false,
  "extraCardsDirs": [
    "/path/to/DeepSeek-Ducktor/mentor/cards"
  ]
}
```

| Option | Env Override | Default | Description |
| --- | --- | --- | --- |
| `checkpoint` | `DUCK_AGY_CHECKPOINT` (`1`/`0`) | `true` | Enables Ducktor 0.2.4+ first-edit-of-turn checkpoint on `.md`/`.tex`/`.txt` drafts in `on`/`quiet` mode. |
| `dshCompat` | `DUCK_DSH_COMPAT` (`1`/`0`) | `false` | Enables DSH conventions (attach verified URLs to papers/datasets/tools; write/append `.duck/background.md` on first `/duck-survey` or `/duck-idea`). Auto-activates if `.duck/background.md` already exists. |
| `extraCardsDirs` | `DUCK_EXTRA_CARDS_DIRS` (`:` or `;` separated) | `[]` | Extra card directories containing `INDEX.md` (for example, `DeepSeek-Ducktor/mentor/cards`, which adds its 10 extra cards). Automatically auto-allowed for `read_file`. |

You can also override the config file path via `DUCK_AGY_CONFIG`.

---

## Upstream Sync & Verification

```bash
# Sync latest HKUSTDial/Ducktor (updates plugins/ducktor/ and duck.lock.json)
npm run sync

# Or sync from a local checkout
node scripts/sync-duck.mjs --from /path/to/Ducktor --ref main

# Verify synced files match duck.lock.json
npm run check

# Run unit and structure tests
npm test

# Validate plugin strictly with Antigravity CLI
agy plugin validate ./plugins/ducktor --strict
```

Note on directory layout: Antigravity reserves `<plugin-root>/rules/` for native rule files with `trigger:` frontmatter. `sync-duck.mjs` relocates upstream `rules/` verbatim to `plugins/ducktor/duck-rules/` while keeping `duck.lock.json` SHA-256 verification intact, and `bin/agy-hook.js` transparently bridges `rules/` reads and hook injections.

---

## License

Dual-directory license (see `LICENSE`, `LICENSES/MIT.txt`, and `LICENSES/CC-BY-NC-SA-4.0.txt`):
- Adapter & tooling (`bin/agy-hook.js`, `bin/duck.js`, `plugin.json`, `hooks.json`, `scripts/`, `tests/`): **MIT**
- Synced `HKUSTDial/Ducktor` & `HKUSTDial/Supervisor-Skills` content (`skills/`, `duck-rules/`, `cards/`, `handbook/`, `library/`, docs): **CC BY-NC-SA 4.0**
