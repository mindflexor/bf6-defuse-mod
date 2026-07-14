# DEFUSE

BF4-style DEFUSE for Battlefield Portal, built in TypeScript. The mode supports 5v5 capacity, six fixed rounds, a side swap after round three, one successful revive per player per round, a carried Bomb, two native M-COM sites, and team-only spectator cameras.

## Rules

- Team 1 attacks rounds 1–3; Team 2 attacks rounds 4–6.
- Every match plays all six rounds. The higher score wins; 3–3 is a draw.
- Deployment is 30 seconds, live play is 180 seconds, round result is five seconds, and redeploy is five seconds.
- Attackers win by destroying an armed M-COM or eliminating all defenders.
- Defenders win by defusing, eliminating all attackers before the Bomb is armed, or surviving the unarmed live clock.
- An armed 60-second fuse continues after the live clock or attacker elimination.
- A player can be successfully revived once per round. Their next lethal death is final and enters team-only spectator mode.

## Development

Requires Node.js 24+ and .NET SDK 10+.

```bash
npm install
npm run typecheck
npm run lint
npm run build
npm run minify-spatials
npm run modsim
```

`npm run build` creates and slims `dist/bundle.ts`, emits `dist/bundle.strings.json`, and checks top-level symbols and string keys. `npm run minify-spatials` builds the vendored source-only .NET minifier and writes minified exports under `dist/spatials`. `npm run modsim` uses the vendored SDK 1.3.3 simulator with test-only Bomb/revive shims and enforces the 400-call frame budget and 500-call hard ceiling.

Deploy commands are preserved, but deployment is never part of local validation:

```bash
npm run deploy
```

## Spatial export required

The checked-in spatial files predate DEFUSE and are not playable contracts. Runtime initialization validates every required object and stops with an object-specific error when the map does not match [DEFUSE_MODE.md](./DEFUSE_MODE.md).

The stale template thumbnail was removed. Add a new `src/thumbnail.png` only when DEFUSE artwork is ready.

## SDK references

The exact Portal SDK 1.3.3 `modlib` and type index are vendored under `src/vendor/portal-sdk/` for API reference. Runtime types use `bf6-portal-mod-types` 3.3.1.

Version: `0.3.1` · License: MIT
