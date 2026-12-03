# Ducktor (Antigravity Plugin)

Native Google Antigravity plugin bundle for [HKUSTDial/Ducktor](https://github.com/HKUSTDial/Ducktor).

- Commands: `/duck`, `/duck on`, `/duck quiet`, `/duck off`, and `/duck-survey`, `/duck-idea`, `/duck-vibe`, `/duck-outline`, `/duck-intro`, `/duck-write`, `/duck-figure`, `/duck-polish`, `/duck-review`, `/duck-why`, `/duck-learn`, `/duck-notes`, `/duck-skill`.
- Upstream `rules/` files are stored in `duck-rules/` to avoid conflicting with Antigravity's reserved `rules/` directory; `bin/agy-hook.js` handles context injection, mid-session hot-reload, `.duck/` log protection, and edit checkpoints automatically.
- See the repository root `README.md` for per-project mounting (`scripts/mount.mjs`), optional `~/.config/antigravity-ducktor/config.json` settings, and licensing (`LICENSE`).
