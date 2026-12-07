# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## 5. Commit Messages

**Never mention Claude, AI, or any assistant tool in commit messages or code comments.**

Write commit messages as the developer: describe what changed and why, not who or what wrote it.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

## Project: Cyberia

3D multiplayer browser game frontend. Phaser 3 + Three.js + Vite. Connects directly to the drawvidverse worldserver via WebSocket — no matchmaker.

### Stack

- **Framework**: Phaser 3 + Three.js (3D rendering inside Phaser canvas)
- **Bundler**: Vite
- **Language**: JavaScript (ES modules)
- **Live URL**: https://cyberia.drawvid.com

### Key Files

```
cyberia/
├── src/
│   ├── core/
│   │   ├── config.js       # PRODUCTION/LOCAL config — worldServerUrl lives here
│   │   └── ...
│   ├── network/
│   │   └── network.js      # WebSocket client — handles auth + join on open
│   └── ...
├── deploy.sh               # Build + S3 sync + CloudFront invalidation
└── vite.config.js
```

### Connection Flow

Connects directly to `wss://world-cyberia.drawvid.com` (nginx → ws://localhost:7777 on Lightsail).

The connection is the shared drawvidverse client, `src/network/drawvid-net.js` with `wire.js` (copies: re-run `tools/scripts/copy-wire.sh ../cyberia/src/network` from drawvidverse after either changes there). `network.js` loads them as classic scripts (Vite `?url`; bundled, their UMD check breaks) and calls `DrawvidNet.connect`, which sends `auth` + `join` (`coatColor`), pings, and reconnects after a restart or a dropped link. Snapshots send a player's name/coat and the mob's isAlive/health/animation only when first seen or changed; `network.js` fills them in from the last values.

`src/core/config.js` has `PRODUCTION.worldServerUrl = "wss://world-cyberia.drawvid.com"` and `mode: "direct"`.

### Local Development

```bash
npm install
npm run dev:local   # connects to ws://localhost:7777
```

The worldserver must be running separately (from drawvidverse repo):
```bash
npm run dev:cyberia --workspace=worldserver
```

### Deploy

```bash
./deploy.sh
```

Builds with Vite, syncs to S3 bucket `cyberia-drawvid-frontend-593615615124`, invalidates CloudFront distribution `EJDZHTYPQ4BNP`.

### AWS Resources

- S3 bucket: `cyberia-drawvid-frontend-593615615124` (us-east-2, private, OAI access)
- CloudFront: `EJDZHTYPQ4BNP` → cyberia.drawvid.com
- World server DNS: world-cyberia.drawvid.com → 3.142.214.211 (Lightsail)
