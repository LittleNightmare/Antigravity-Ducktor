<p align="center">
  <img src="plugins/ducktor/assets/logo.png" width="160" alt="Antigravity-Ducktor logo">
</p>

<h1 align="center">Antigravity-Ducktor</h1>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

**Ducktor** 是一个面向 AI 科研场景的「学术导师」插件（基于 [**Supervisor-Skills**](https://github.com/HKUSTDial/Supervisor-Skills)）：它在 AI 协助推进综述、构思、提纲、写作、润色与自查的整个科研流程中，实时讲清关键取舍与科研原则、把决策与经验记入 `.duck/` 工作区，并守住证据护栏，避免研究者沦为「Data In, Paper Out」黑盒的旁观者。首次接触 Ducktor，请先阅读原版项目 [**HKUSTDial/Ducktor**](https://github.com/HKUSTDial/Ducktor) 了解完整方法论与背景。

**Antigravity-Ducktor** 是 [**HKUSTDial/Ducktor**](https://github.com/HKUSTDial/Ducktor) 的 **Google Antigravity**（App / IDE / `agy` CLI）原生插件适配层，提供完整的 Tier-1 生命周期 Hook、按项目动态挂载能力，并与 **Claude Code / Codex**（`HKUSTDial/Ducktor`）以及 [**DeepSeek-Ducktor**](https://github.com/HKUSTDial/DeepSeek-Ducktor)（`dsh`）在 `.duck/` 工作区上无缝互通。

> **致谢与来源说明：** 所有 `/duck*` 技能、常驻规则、经验卡片、手册章节、`library/` 技能库以及 `bin/duck.js` 的核心上下文与检查点逻辑均来自 [HKUSTDial/Ducktor](https://github.com/HKUSTDial/Ducktor) 和 [HKUSTDial/Supervisor-Skills](https://github.com/HKUSTDial/Supervisor-Skills)。

---

## 功能特性

- **完整收录全部 14 个 `/duck*` 命令**（`/duck`、`/duck-survey`、`/duck-idea`、`/duck-vibe`、`/duck-outline`、`/duck-intro`、`/duck-write`、`/duck-figure`、`/duck-polish`、`/duck-review`、`/duck-why`、`/duck-learn`、`/duck-notes`、`/duck-skill`）+ 10 个上游 `library/` 技能 + 23 张经验卡片 + 科研手册。
- **Tier-1 Antigravity 生命周期 Hook（`hooks.json` + `bin/agy-hook.js`）**：
  - `SessionStart`：根据项目的 `.duck/config.md` 自动注入 `rules/core.md`（`on` 或 `quiet` 模式）或 `rules/idle.md`（未设置或 `off`），并附带 Antigravity 工具映射说明（`read_file`、`write_file`、`edit_file`、`run_command`、`search_web`）。
  - `PreInvocation`：按会话缓存 SHA-256 摘要；内容未变时直接返回 `{}`（零额外 token 开销）；当 `.duck/config.md` 或 `.duck/skills/core.md` 在会话中途变化（如执行 `/duck on`）时立即热重载。
  - `PreToolUse`：
    - 自动放行插件根目录（及可选的外部经验卡片目录）内的 `read_file`/`view_file` 读取，并将对 `rules/*` 的读取透明重定向至 `duck-rules/*`。
    - 保护 `.duck/notebook.md` 与 `.duck/decisions.md` 免于意外全量覆盖（拦截不带 `Append: true` 或未保留前缀的 `write_file`，以及 `run_command` 中的重定向与 PowerShell `Out-File` / `Set-Content` / `Add-Content`），同时放行追加写入和 `.duck/reports/*.md`。
    - 支持 Ducktor 0.2.4+ **编辑检查点（edit checkpoint）**：在 `on`/`quiet` 模式下拦截每轮对文本草稿的首次编辑（以及同 `stepIdx` 的并行编辑），先向模型展示 `checkpoint.md` 再允许重试继续。可通过用户配置或 `DUCK_AGY_CHECKPOINT=0` 关闭。
- **按项目动态挂载**：仅将 Ducktor 挂载到需要的科研项目中，不污染其他无关工作区。
- **DSH（`DeepSeek-Ducktor`）兼容**：复用完全一致的 `.duck/` 目录结构（`config.md`、`notebook.md`、`decisions.md`、`reports/`、`cards/`、`skills/`），并可选支持额外卡片包与 `.duck/background.md` 约定。

---

## 环境要求

- **Node.js >= 18**（确保 `node` 在 `PATH` 中可用）
- **Google Antigravity**（App、IDE 或 `agy` CLI）

---

## 安装方式

### 方式 A：全局安装（推荐）

只需安装一次，即可在任意科研项目中使用（通过 `agy` CLI）：

1. **通过 GitHub 链接一行直装**：

```bash
agy plugin install https://github.com/LittleNightmare/Antigravity-Ducktor/tree/main/plugins/ducktor
```

2. **从本地克隆安装**：

```bash
git clone https://github.com/LittleNightmare/Antigravity-Ducktor.git
cd Antigravity-Ducktor
agy plugin install ./plugins/ducktor
```

或直接将 `plugins/ducktor/` 复制到 `~/.gemini/config/plugins/ducktor/`。

- **全局安装后，无关项目会受影响吗？** 不会。只要项目的 `.duck/config.md` 中没有配置 `开关：on`（或 `quiet`），Ducktor 默认保持**休眠（`idle`）**状态：不会附加导师讲解、不触发编辑检查点、不会主动创建 `.duck/` 文件、`PreInvocation` 零额外 token 开销，仅在 `SessionStart` 时注入约 400 字的简短休眠说明（`idle.md`），随时可用 `/duck on` 按项目开启。
- 如需全局卸载：

```bash
agy plugin uninstall ducktor
```

### 方式 B：按项目隔离挂载（无关项目彻底零痕迹）

如果你希望在非科研项目中做到 0 命令、0 Hook 进程、0 token 占用，可以仅将 Ducktor 挂载到指定科研项目：

```bash
git clone https://github.com/LittleNightmare/Antigravity-Ducktor.git
cd Antigravity-Ducktor

# 挂载到目标科研项目（会将约 1.1 MB 文件复制到 <project>/.agents/plugins/ducktor/）
node scripts/mount.mjs /path/to/your-research-project
```

- 如果目标项目是 Git 仓库，`mount.mjs` 会自动把 `.agents/plugins/ducktor/` 写入 `.git/info/exclude`（如希望纳入版本控制，可附加 `--track` 参数）。
- 为什么采用目录复制而不是 `.agents/plugins.json` 或符号链接？Antigravity 的工作区插件扫描器在 Windows、macOS 和 Linux 上对真实目录 `<project>/.agents/plugins/ducktor/` 识别最稳定，可避免符号链接权限报错或跨工作区读文件授权弹窗。
- 后续如需从项目中卸载（`.duck/` 下的笔记、决策日志、配置和报告会完整保留）：

```bash
node scripts/unmount.mjs /path/to/your-research-project
```

### 更新与重复安装

- **全局安装更新（方式 A）**：先卸载旧版，再重新执行一行直装：

```bash
agy plugin uninstall ducktor
agy plugin install https://github.com/LittleNightmare/Antigravity-Ducktor/tree/main/plugins/ducktor
```

  如果是从本地克隆安装，先 `git pull` 再执行 `agy plugin install ./plugins/ducktor`（或直接覆盖 `~/.gemini/config/plugins/ducktor/`）。
- **按项目挂载更新（方式 B）**：在 `Antigravity-Ducktor` 仓库中执行 `git pull` 后，重新运行 `node scripts/mount.mjs /path/to/your-research-project` 即可幂等覆盖更新，不会重复写入 `.git/info/exclude`。
- **数据安全**：更新或重装不会修改项目 `.duck/` 下的笔记、决策日志、配置、报告与自定义技能，也不会影响 `~/.config/antigravity-ducktor/config.json`。
- **全局与项目挂载共存**：若同一项目同时存在全局安装和工作区挂载，Antigravity 会优先加载工作区版本（`.agents/plugins/ducktor/`）并静默忽略全局版本，不会重复触发 Hook。

---

## 快速开始

1. 在 Antigravity 中打开你的项目（新建一个会话）。
2. 发送 `/duck` 查看全部 14 条命令，确认 Ducktor 已就绪（默认处于未开启状态，需按项目开启）。
3. 发送 `/duck on`（或 `/duck quiet`）在 `.duck/config.md` 中开启陪伴式指导；发送 `/duck off` 可切回按需调用模式。

---

## 跨宿主互通与用户配置

> **宿主兼容性说明：** `Antigravity-Ducktor` 是专门针对 **Google Antigravity**（App、IDE 与 `agy` CLI）开发的原生插件，不能直接安装进 Claude Code、Codex 或 DeepSeek Harness。如果在这些工具中使用 Ducktor，请安装各自对应的原生插件，各端会无缝共用同一个项目 `.duck/` 目录。

### 与原版 `HKUSTDial/Ducktor`（Claude Code & Codex）按场景切换

`Antigravity-Ducktor` 直接同步自 [`HKUSTDial/Ducktor`](https://github.com/HKUSTDial/Ducktor)，并在运行时复用相同的 `bin/duck.js` 核心逻辑与完全一致的 `.duck/` 目录结构（`config.md`、`notebook.md`、`decisions.md`、`reports/`、`cards/`、`skills/core.md`）。同一个科研项目可以在 Antigravity、Claude Code 和 Codex 之间随时切换，无需任何数据迁移：

- **在 Claude Code 中使用**（安装原版 Ducktor）：
  ```bash
  claude plugin marketplace add HKUSTDial/Ducktor
  claude plugin install duck@ducktor
  ```
  安装后进入任意项目即可使用 `/duck`、`/duck on`、`/duck-review` 等命令。
- **在 Codex 中使用**（安装原版 Ducktor）：
  ```bash
  codex plugin marketplace add HKUSTDial/Ducktor
  codex plugin add duck@ducktor
  ```
  在 Codex 中通过 `/hooks` 信任 Ducktor 的两条 hook，并使用 `$duck:` 前缀调用命令（例如 `$duck:duck`、`$duck:duck-review`）。
- **无冲突共存**：`scripts/mount.mjs` 会把插件放到 `<project>/.agents/plugins/ducktor/` 并写入 `.git/info/exclude`，既不会污染 Git 状态，也不会与全局安装的 Claude Code / Codex 插件冲突。

### 与 `DeepSeek-Ducktor`（`dsh`）兼容及可选用户配置

`Antigravity-Ducktor` 与 [`DeepSeek-Ducktor`](https://github.com/HKUSTDial/DeepSeek-Ducktor)（`dsh`）共用同一套 `.duck/` 工作区格式，并支持挂载其额外经验卡片与 `.duck/background.md` 约定。

默认情况下 `antigravity-ducktor` 零配置即可工作。你也可以按需创建 `~/.config/antigravity-ducktor/config.json`（参考 `config.example.json`）或设置环境变量：

```json
{
  "checkpoint": true,
  "dshCompat": false,
  "extraCardsDirs": [
    "/path/to/DeepSeek-Ducktor/mentor/cards"
  ]
}
```

| 配置项 | 环境变量覆盖 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `checkpoint` | `DUCK_AGY_CHECKPOINT`（`1`/`0`） | `true` | 在 `on`/`quiet` 模式下启用 Ducktor 0.2.4+ 每轮首次编辑 `.md`/`.tex`/`.txt` 草稿时的检查点拦截。 |
| `dshCompat` | `DUCK_DSH_COMPAT`（`1`/`0`） | `false` | 开启 DSH 约定（列论文/数据集/工具时附可点开真实链接；首次使用 `/duck-survey` 或 `/duck-idea` 时写入或追加 `.duck/background.md`）。若项目已有 `.duck/background.md` 会自动启用。 |
| `extraCardsDirs` | `DUCK_EXTRA_CARDS_DIRS`（以 `:` 或 `;` 分隔） | `[]` | 包含 `INDEX.md` 的额外经验卡片目录（例如 `DeepSeek-Ducktor/mentor/cards`，可接入其额外 10 张卡片）。对应目录会自动加入 `read_file` 放行列表。 |

也可以通过 `DUCK_AGY_CONFIG` 指定自定义配置文件路径。

---

## 上游同步与校验

```bash
# 同步最新 HKUSTDial/Ducktor（更新 plugins/ducktor/ 与 duck.lock.json）
npm run sync

# 或从本地检出目录同步
node scripts/sync-duck.mjs --from /path/to/Ducktor --ref main

# 校验已同步文件与 duck.lock.json 是否一致
npm run check

# 运行单元测试与结构检查
npm test

# 使用 Antigravity CLI 严格校验插件格式
agy plugin validate ./plugins/ducktor --strict
```

目录结构说明：由于 Antigravity 将 `<plugin-root>/rules/` 保留给带有 `trigger:` frontmatter 的原生规则文件，`sync-duck.mjs` 会将上游 `rules/` 原封不动重定位到 `plugins/ducktor/duck-rules/`（同时保持 `duck.lock.json` SHA-256 校验完整），再由 `bin/agy-hook.js` 透明桥接 `rules/` 的读取与 Hook 注入。

---

## 许可证

本仓库采用按目录区分的双许可证（详见 `LICENSE`、`LICENSES/MIT.txt` 和 `LICENSES/CC-BY-NC-SA-4.0.txt`）：
- 适配器代码与工具脚本（`bin/agy-hook.js`、`bin/duck.js`、`plugin.json`、`hooks.json`、`scripts/`、`tests/`）：**MIT**
- 同步自 `HKUSTDial/Ducktor` 与 `HKUSTDial/Supervisor-Skills` 的内容（`skills/`、`duck-rules/`、`cards/`、`handbook/`、`library/`、文档及图标）：**CC BY-NC-SA 4.0**
