# Ant Jump Multiplayer Implementation Plan

> **For agentic workers:** Implement natively in this session (all tasks here), one task at a
> time, with its own test cycle. No subagents.

**Goal:** Replace the single-player flow with an owner-authoritative two-player round: lobby,
join/ready/start, a shared world with one ant per seated player, synchronized snapshots, results,
rematch/back-to-lobby, read-only spectators, owner pause on minimize, and host-lost handling.

**Architecture:** A pure shared-world module (`src/utils/world.ts`) owns simulation. A vendored,
trimmed owner-authoritative session (`src/multiplayer/`) owns envelopes, per-sender sequences,
revision/epoch checks, bootstrap, resync, and the owner tick. `Game.tsx` becomes the shell: canvas
rendering, input, HUD, and lobby/result overlays, reading the authoritative world on the owner and
the latest interpolated snapshot on a guest. No authoritative state in storage.

**Tech Stack:** React 19 + TypeScript strict (Vite, Zustand, zod already present), node:test for
pure logic, manual two-iframe mock-parent harness for the wiring.

**Spec:** `docs/superpowers/specs/2026-12-30-ant-jump-multiplayer-design.md`

## Global Constraints

- Static GitHub Pages app; relative asset URLs; no new runtime dependencies; no analytics or
  external requests.
- Free4Talk roles are only OWNER/GUEST. One owner, fixed seat 1, no takeover, no host election.
- `PARTICIPANT_LIST` is remote-only; synthesize self from `ME` in every roster. Never gate readiness
  or start on self appearing in that list.
- TCP for every authoritative message; objects, not JSON strings, unless the host demonstrably
  stringifies (then parse in the transport).
- Epoch increments per round; revision increments on every authoritative transition, including every
  publish, pause, resume, lobby/roster change, ready/start, and result. New rounds never inherit a
  revision, seat, or board.
- New participant ids never take an empty seat mid-round; same-id rejoin may reclaim only under the
  documented paused/lobby conditions.
- Keep the existing local best and mute behavior; audio mutes on MINIMIZED.
- Work on a feature branch; commit only the verified increment; do not push.

## Review Focus

1. A guest joins mid-round with a new id while seat 2 is taken: must become a spectator, not steal
   a seat or a board. Pinned by Task 2 seat/epoch tests and Task 5 harness case.
2. A paused snapshot reuses the last tick revision: guests would drop it as a duplicate. Pinned by
   Task 2 transition-revision test and Task 5 pause/resume case.
3. A stale or duplicate snapshot arrives after a newer revision: must be ignored without partial
   apply. Pinned by Task 2 revision/sequence tests.
4. The owner's tick stops being started/stopped by re-renders (effect keyed on `isOwner`), stalling
   the round. Pinned by Task 3 loop-start test plus the two-client harness round-progress check.
5. A malformed snapshot (wrong shape/non-finite numbers/3 players) is ignored and triggers resync
   instead of being partially applied. Pinned by Task 2 validator test and Task 5 malformed case.

---

### Task 1: Shared pure world module

**Files:**
- Create: `src/utils/world.ts`
- Modify: `src/utils/game.ts` (remove duplicated world logic; keep `meters`, `medalFor`, constants
  re-exported or imported by `world.ts`)
- Test: `tests/world.test.mjs`

**Interfaces:**
- Consumes: existing constants in `src/utils/game.ts` (`W`, `H`, `PW`, `PH`, gravity/jump/spring
  values, `rand`, `gapRange`, `makePlatform`, `fillPlatforms`).
- Produces: `PlayerInput { left: boolean; right: boolean; touchX: number | null }`,
  `PlayerState { id: string; seat: 1 | 2; x; y; vx; vy; maxHeight; alive; squash; facing }`,
  `World { players: PlayerState[]; platforms: Platform[]; particles: Particle[]; camera: Camera;
  frames: number; tick: number }`,
  `createWorld(playerIds: string[]): World`,
  `stepWorld(world: World, inputs: Record<number, PlayerInput>, dt: number): void`
  (advances alive players, collisions, falling, shared platforms, camera, particles, `tick`,
  returns nothing; dead players stay put),
  `worldRoundOver(world: World, capHeight: number): boolean` (both dead or any `maxHeight >= cap`).

- [ ] **Step 1: Write failing tests** in `tests/world.test.mjs` using `node:test`:
  two players with opposite inputs move independently on one platform set; a player falling below
  the camera sets `alive: false` and stops responding to input while the other continues; a player
  reaching the cap makes `worldRoundOver` true; camera follows the higher player; `createWorld`
  produces two players on seat 1 and seat 2.
- [ ] **Step 2:** Run `node --test tests/world.test.mjs`; expect FAIL on missing module.
- [ ] **Step 3:** Implement `world.ts` by generalizing the current physics in `Game.tsx`/`game.ts`:
  per-player input, per-player collision loop, per-player fall detection, shared platform movement,
  camera targeting the higher player, shared particles. Keep the existing tune values unchanged.
- [ ] **Step 4:** Run `node --test tests/world.test.mjs`; expect PASS. Also run the existing store
  tests to catch import breakage.
- [ ] **Step 5:** Commit `world: extract shared two-player world simulation`.

### Task 2: Transport, bootstrap, and session core

**Files:**
- Create: `src/multiplayer/bootstrap.ts` (vendored/trimmed room bootstrap helpers, game id `ant-jump`)
- Create: `src/multiplayer/transport.ts` (Free4Talk transport adapter: TCP sends to roster ids or
  `"room"` fallback; subscribes to `free4talk:message`; parses object/string envelopes; trusts `from`)
- Create: `src/multiplayer/session.ts` (envelope types, validators, owner tick + guest resync;
  trimmed from `packages/multiplayer/src/session.ts`)
- Test: `tests/session.test.mjs`

**Interfaces:**
- Consumes: `World`/`worldRoundOver` from Task 1; the app's Free4Talk client
  (`sendTcpMessage(to, data)`, `free4talk:message` events).
- Produces:
  - `createGameTransport({ sendTcpMessage, subscribe, localPlayerId, getRecipientIds })` with
    `sendReliable(envelope, to?)`, `subscribe(handler)`.
  - `createSession({ localPlayerId, transport, initialSnapshot, isOwner, onSnapshot, onAction,
    onStatus, tickHz, publishIntervalMs })` exposing `dispatch(action)`, `requestSnapshot()`,
    `getSnapshot()`, `start()`, `stop()`, `isSynchronized()`.
  - Action types: `{ type: 'JOIN' }`, `{ type: 'READY' }`, `{ type: 'START' }`,
    `{ type: 'REMATCH' }`, `{ type: 'LOBBY' }`, `{ type: 'INPUT', seat, left, right, touchX }`,
    `{ type: 'REJOIN', seat }`.

- [ ] **Step 1: Write failing tests** for the pure rules: owner accepts a seated player's INPUT and
  rejects a non-seat/new-id mid-round input; guest snapshots with lower/equal revision are ignored;
  malformed snapshots (wrong phase, non-finite number, 3 players) are rejected; a discrete pause
  bumps revision even with no tick; the owner tick publishes at most once per `publishIntervalMs`
  regardless of queued inputs; a new epoch resets seats/world and increments revision.
- [ ] **Step 2:** Run `node --test tests/session.test.mjs`; expect FAIL.
- [ ] **Step 3:** Implement `bootstrap.ts` by copying the generic helpers and using game id
  `ant-jump`. Implement `transport.ts` against the app client. Implement `session.ts` by adapting
  the proven core: keep envelope shape, per-sender sequence, stale rejection, snapshot request/retry,
  no-takeover; replace per-action reduce with an owner queue drained by a tick that steps the world
  and publishes throttled; guests request snapshots with retry and apply only higher revisions.
- [ ] **Step 4:** Run `node --test tests/session.test.mjs`; expect PASS.
- [ ] **Step 5:** Commit `multiplayer: add bootstrap, transport, and authoritative session core`.

### Task 3: Game shell, lobby, and owner tick

**Files:**
- Modify: `src/components/Game.tsx` (replace single-player start/over flow with lobby/results shell;
  keep canvas, drawing, input, audio; read world from a ref owned by the session)
- Modify: `src/App.tsx` (wire session/transport once; keep Free4Talk event handling for
  `ME`/`PARTICIPANT_LIST`/`DISPLAY_MODE`; remove the leftover Enter-to-room message)
- Modify: `src/App.css` (lobby/result roster and button states, spectator banner)
- Test: `tests/session-flow.test.mjs` if a pure reducer is introduced; otherwise harness-only

**Interfaces:**
- Consumes: `createSession`, `createGameTransport`, `world.ts`, store `me`/`participantList`.
- Produces: a `useMultiplayerGame()` hook returning `{ phase, players, roster, localSeat, isOwner,
  actions, worldRef, status }`; `Game.tsx` renders overlays and calls `actions.start/ready/rematch/
  backToLobby/input`.

- [ ] **Step 1: Write the hook and lobby only**, with a mock transport in tests: phase `lobby`,
  roster synthesized from `ME` + `PARTICIPANT_LIST`, seat 1 owner, guest `JOIN` assigns seat 2 or
  spectator, `READY` toggles, owner `START` disabled with reason unless both seated and ready.
- [ ] **Step 2:** Implement the owner tick: start once on mount with an `isOwner` ref, drain INPUT
  queue, step the world at 1/60, publish at ~30 Hz or immediately on discrete changes. In lobby,
  publish a snapshot with `world: null` and players/ready/seats so a late joiner sees the truth.
- [ ] **Step 3:** Render the lobby overlay (roster with text fallback names, seat/role/ready/you
  badges, READY for seated players, START for owner with disabled reason, Spectator banner) and the
  HUD for both players' heights.
- [ ] **Step 4:** Build and lint. Verify in a two-iframe mock parent that owner and guest reach the
  lobby and the owner can start only when both are ready.
- [ ] **Step 5:** Commit `game: add lobby and owner-authoritative tick`.

### Task 4: Guest rendering, input, and spectators

**Files:**
- Modify: `src/components/Game.tsx` (guest render path, interpolation, input throttling, spectator
  guard)
- Modify: `src/multiplayer/session.ts` (guest apply path: interpolate positions/camera between
  snapshots, snap on epoch jump)
- Test: `tests/world.test.mjs` additions for interpolation helpers if extracted; harness case in
  Task 6

**Interfaces:**
- Produces: `interpolateWorld(from, to, alpha, now)` (or equivalent pure helper) exported for tests;
  `Game.tsx` uses it for guest rendering only.

- [ ] **Step 1:** Implement guest input: while `phase === 'playing'` and local seat is set, send
  `INPUT` at ~20-25 Hz over TCP; never mutate the rendered world from input. Owner input goes through
  the same action path (local queue).
- [ ] **Step 2:** Implement guest snapshot application: validate, accept higher revisions, interpolate
  player positions/camera between snapshots at ~30 Hz, snap on epoch change or revision gap > 2.
- [ ] **Step 3:** Enforce read-only for spectators: no controls, no input dispatch, canvas renders
  the snapshot, banner shown. Unit-test the role guard (no dispatch for a non-seat spectator).
- [ ] **Step 4:** Build/lint; harness: guest's ant follows the owner's ant on the same board, and a
  third participant cannot move either ant.
- [ ] **Step 5:** Commit `game: add guest rendering, throttled input, and spectator guard`.

### Task 5: Round flow, results, pause, and host loss

**Files:**
- Modify: `src/utils/world.ts` (round-end helper already in Task 1; add result heights/labels)
- Modify: `src/components/Game.tsx` (results overlay, rematch/back-to-lobby, pause/resume,
  host-lost overlay, local best update on round end)
- Modify: `src/App.tsx` (wire display-mode pause for the owner; host-lost timeout)
- Test: `tests/session.test.mjs` additions (round end, rematch epoch increment, pause revision,
  host-lost status)

**Interfaces:**
- Produces: result snapshot with `winner`, `reason`, `heights`; owner-only `REMATCH`/`LOBBY` actions;
  pause/resume transitions that bump revision; `hostlost` status for guests after a bounded timeout.

- [ ] **Step 1:** Implement round end: both dead or any `maxHeight >= 300` → phase `over`, result
  with heights and winner/draw, local best update for the local player, broadcast.
- [ ] **Step 2:** Implement owner-only REMATCH (new epoch, new world, seats kept, players reset at
  bottom) and BACK TO LOBBY (guest seats released, `world: null`, phase `lobby`). Verify a new round
  does not inherit the old revision, seat, or board.
- [ ] **Step 3:** Implement owner pause on own `MINIMIZED` and resume on `NORMAL` when seats/players
  are valid; guest minimize does not pause; paused snapshots bump revision; input is rejected while
  paused/over/spectator.
- [ ] **Step 4:** Implement guest host-lost detection (no owner snapshot beyond a bounded timeout)
  with an overlay and no takeover; owner leaving is not resumed by a later owner in the same session.
- [ ] **Step 5:** Build/lint; harness: results show both heights, rematch starts a fresh round, pause
  freezes the board, host-lost shows and stays put.
- [ ] **Step 6:** Commit `game: add results, rematch, pause, and host-lost flow`.

### Task 6: End-to-end mock harness, build, and publication prep

**Files:**
- Create: `tests/harness/mock-room.html` + `tests/harness/run-harness.mjs` (two iframes: owner and
  guest in one mock room, relaying Free4Talk messages; asserts lobby, join, ready, start, both ants
  moving on one board, spectator read-only, pause, rematch)
- Modify: `package.json` (`test` script covering `tests/*.test.mjs`)
- Modify: `README.md` / `docs/Publish.md` only if the feature description changes (multiplayer note)
- Verify: `pnpm lint`, `pnpm build`, `pnpm test`, production preview from the final subpath

- [ ] **Step 1:** Build the mock parent that sends `ME`, remote-only `PARTICIPANT_LIST`, `READY`, and
  relays `MESSAGE` envelopes between two app iframes, with a debug handle to assert state.
- [ ] **Step 2:** Run the harness through the built app (not dev-only) in a headless browser if
  available; otherwise run the pure session/world suites and label the wiring result
  `mock-verified` / `not browser-verified` honestly.
- [ ] **Step 3:** Run the reviewer's scenario: two profiles join a lobby, both ready, owner starts,
  both ants climb the same board, a third participant is read-only, pause/resume, rematch, refresh/new
  id does not steal a seat.
- [ ] **Step 4:** Run `pnpm lint`, `pnpm build`, `pnpm test`; serve `dist/` from the final subpath and
  smoke-load it.
- [ ] **Step 5:** Update `PROJECT_DOC`/design status, then report: what changed, what was verified,
  what needs the user's real Free4Talk dev-mode check, and the resubmission note text.

---

## Self-Check

- Spec coverage: lobby/seats/ready/start (Tasks 3, 5); synchronized two-player play (Tasks 1, 3, 4);
  spectators follow (Tasks 4, 5); pause/absent/host-lost (Task 5); resync/epoch/revision (Task 2);
  verification (Task 6); no storage authority (global constraints; Task 3).
- Known deliberate simplification: guest audio is a local input cue plus shared particles; full SFX
  sync is a refinement, not a protocol change.
- No task leaves a type or signature undefined for a later task; later tasks consume the names above.