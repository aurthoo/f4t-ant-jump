# Ant Jump — Multiplayer Design

Date: 2026-12-30

## Intent and why

Free4Talk reviewed the published "Ant Jump" app and rejected it on one point: it runs as a
standalone game, with no interaction between participants. Their request, in their words:

1. A Lobby where participants join before the game starts. Guests join and take an available
   player position. The Lobby shows who joined. The Owner starts once players are ready.
2. Multiplayer gameplay: at least two participants play together in one session, their actions
   and game states synchronized so they can interact, and other participants can follow.

The app is a static page in a Free4Talk iframe. It has no backend, no accounts, no database, and
no server of its own. Multiplayer therefore has to be built entirely from participant-to-participant
messages through the Free4Talk host, with one participant acting as authority.

## Non-goals / anti-goals

- No new backend, no hosted game service, no accounts or logins. The app stays static and deployable
  to GitHub Pages.
- No peer-to-peer authority, no client-authoritative movement, no host election or takeover.
- No chat, emoji, or messaging features (out of scope for this review).
- No spectator *role* from the platform: Free4Talk defines only OWNER and GUEST. Non-player guests
  are app-level spectators.
- No migration of saved best scores into shared state. The existing local best stays local.

## Constraints

- Static app: GitHub Pages, relative asset URLs, no runtime analytics or external requests. The only
  allowed external request is the official profile iframe.
- The app loads inside an iframe of `https://www.free4talk.com` (or the configured dev origin).
  Readiness must not be gated on the local user appearing in `PARTICIPANT_LIST`; that list is
  remote-only in production. `ME` is the sole carrier of local identity. The local participant is
  synthesized into any roster view.
- One Free4Talk-assigned OWNER per app session. Do not elect or claim ownership. If runtime discovery
  shows zero, multiple, or changing owners, stop before game authority and add an explicit
  new-session rule.
- Participant ids are temporary and room-scoped. A refresh may produce a new id. A same-id return may
  reclaim a seat; a new id is a new participant and must not inherit a seat, board, or score.
- TCP for every authoritative state or control message. UDP is not used for game state.
- The platform has no spectator role. Seats are app-level.
- Keep the app dependency-light and license-clean. No new runtime dependencies beyond what is already
  used (React, Zustand, zod, Vite). The proven session code from the platform monorepo is vendored
  as source, not imported from another repository.

## Approaches considered

1. **Owner-authoritative snapshots over TCP (chosen).** The Free4Talk OWNER simulates the shared
   world at ~60 Hz, validates incoming input, and broadcasts full versioned snapshots to the other
   participants at ~20–30 Hz. Guests render the latest snapshot and never simulate the board.
   Late joiners request a snapshot; a new round increments an epoch. A proven owner-authoritative
   session core already exists in the platform monorepo
   (`/Users/hasib/Documents/Projects/free4talk/packages/multiplayer/src/session.ts` plus
   `free4talk-transport.ts`), with per-sender sequence numbers, revision checks, snapshot request/
   resync, and no takeover. We vendor a trimmed copy and write a small transport adapter over this
   app's Free4Talk client.
   Why: it matches the platform's message model, gives one unambiguous answer for conflicts, and
   covers the review's follow/spectator requirement without inventing a network.
2. Peer-to-peer sync with no authority. Both clients simulate and exchange states. They drift, and
   "who is right" has no answer. Rejected.
3. Turn-based, one ant at a time. The game is continuous bouncing; taking turns destroys the loop.
   Rejected.

## The decided how

### Authority and session

- The OWNER is the only authority and the only writer. Guests send actions (join, ready, input,
  rejoin) to the owner; the owner validates them against seats, epoch, phase, and local preconditions,
  then publishes a snapshot.
- Epoch 0 means lobby/no round. Each new round increments the epoch. Revision is monotonic within an
  epoch and increments for every authoritative transition, including every simulation tick, pause,
  resume, lobby/roster change, ready/start, and result — not only ticks. A paused snapshot that
  reuses the last tick revision would be dropped as a duplicate by guests, so every transition bumps
  it.
- Snapshot envelope: `protocolVersion`, `sessionId`, `messageId`, `sequence`, `senderId`, `type`,
  `payload`, `sentAt`, exactly as the proven core. Payloads are JSON-safe objects, not JSON strings.
- Guests accept a snapshot only from the owner, with the matching session id, a valid revision, and a
  schema-valid payload. Invalid payloads are ignored and trigger a resync request; nothing is partially
  applied. Older or duplicate revisions are dropped. A new round never inherits an old revision, seat,
  or board: the epoch increments and the world is rebuilt.
- A guest bootstrap uses the proven correlated request/response pattern (request with kind/type/
  requestId/ownerId/guestId, owner replies with the same ids plus the session id). A guest never
  invents a session id. Duplicate bootstrap responses are ignored when a guest session already exists,
  so their first action is not dropped by sequence dedupe.

### Seats and lobby

- Seat 1 is the OWNER, fixed for the session. Seat 2 is the first guest who joins an open seat.
  Everyone else is an app-level spectator. There is no third player seat in v1.
- Seats are assigned in the lobby only. A new participant id never fills an empty seat mid-game. If a
  seated player leaves mid-round, the round pauses, the seat stays logically empty, and a new id cannot
  take it. A same-id rejoin can reclaim that seat only when the roster includes them and the other
  seat is filled and the round is paused or in the lobby; otherwise the seat stays empty and the
  owner must end the round and return to the lobby.
- When a round ends, the owner returns to the lobby and guest seats are released so new guests can
  take them. The owner keeps seat 1.
- Lobby gate: the owner's START is enabled only when both seats are filled and both players have
  READY. Disabled actions show their reason: "Waiting for opponent", "Waiting for both to ready",
  "Spectator". Guests in an open seat can READY; guests without a seat are spectators with no
  controls.
- Roster display: every participant with name and avatar from the official profile iframes when
  available, with a text fallback ("Guest <short id>"). Seat, role, ready, and "you" badges are shown.
  Names are display-only; identity is the id.

### Round and shared world

- One shared platform world per round, generated by the owner. Each player has their own ant, position,
  velocity, max height, and alive state, but both climb the same platform sequence and share the
  camera. The camera follows the higher ant.
- Input: each player sends `INPUT` (left/right/touchX, scoped to their seat) to the owner at a
  throttled ~20–30 Hz cadence. Guests never apply input to the board. The owner drains the queue in a
  single tick loop, validates each action against epoch/phase/seat, steps the world once, and publishes
  one snapshot when ~33 ms have passed since the last publish (immediately on lobby/start/over/pause
  changes). This avoids flooding the room with one snapshot per input event.
- Falling: an ant that falls below the visible world is dead for the round, not the whole session. It
  stops at the bottom and cannot be controlled. The other player continues. The round ends when both
  ants are dead or when any ant reaches the round cap (300 m). The result screen shows both heights,
  the winner or a draw, and owner-only Rematch / Back to Lobby.
- The round cap and the "both dead" rule are the round's end conditions; the owner computes them and
  publishes a result snapshot with the same revision bump.
- Effects: a compact FX log (jump, land, crack, spring) travels in snapshots so guests hear/see the
  same events. Audio stays muted in MINIMIZED. Guests also get a local cue on their own input so they
  are not silent while their input is in flight.

### Pause, absence, and host loss

- Owner hidden/minimized: pause the authoritative round and broadcast `paused` with a new revision.
  Resume on return to NORMAL only if seats and players are still valid. A guest minimizing does not
  pause by default.
- Seated player leaves: pause, keep the seat logically empty, do not let a new id fill it mid-game.
  Same-id rejoin may resume if the roster includes them and the other seat is filled; otherwise the
  owner ends the round and returns to the lobby to reseat.
- Host disappears: no takeover. Clients show host-lost/ended. A later OWNER is a new session with a
  fresh lobby, not a resume.
- Pause freezes simulation and input and must not change the board or score. A NEW_GAME or state
  message must not re-enable input or restart a paused/over/spectator state.

### Transport adapter

- A ~40-line adapter maps the app's Free4Talk client to the proven `GameTransport` contract:
  `sendTcpMessage(ids joined by '|', envelopeObject)` for TCP, and a subscription to the app's
  `free4talk:message` CustomEvent, whose detail is `{ from, data }`. The sender is taken from the
  forwarded `from`, never from the payload.
- Recipients are the roster ids excluding self. If the roster is empty (early join), fall back to the
  app's existing `"room"` target; this path is verified in development. The transport parses and
  validates envelopes and rejects sender mismatches.
- The app's own `public/free4talk.js` passes `data` through untouched, so objects can be relayed as
  objects rather than stringified. If a real host delivers them as strings, the adapter parses them;
  this is one of the verification items.

### UI and rendering

- Lobby overlay: roster, seat/role/ready/you badges, current phase, next action, READY button for
  seated players, START for the owner (disabled with reason otherwise), Back/Leave where useful.
- Playing: shared canvas with two ants in distinct colors and small name tags; HUD shows both heights
  and the leader. Spectators see the same canvas with controls hidden and a "Spectator" banner.
- Results overlay: both heights, winner/draw, owner-only Rematch and Back to Lobby.
- Connecting/sync overlay until the guest has the owner's first snapshot. Host-lost overlay when the
  owner disappears.
- The existing single-player start/over overlays are replaced by the lobby/result flow; the canvas,
  physics, particles, and audio stay.

### Persistence and scores

- No authoritative game state in localStorage/IndexedDB. The existing persisted best stays local to
  the browser and is labelled as the local player's best. A guest's best is their own browser's best.
- Best is updated when a local ant's round ends, using the same meter/medal rules as today.

### Verification plan

1. Unit tests for the pure session/protocol layer: sequence and revision rejection, stale/duplicate
   snapshots, malformed envelopes, epoch reset, seat rules, ready/start gating, pause/resume,
   host-lost, duplicate bootstrap, and the owner tick batching (one publish per cadence, not per input).
2. Unit tests for the world step: two players independent on one platform set, falling equals out,
   round cap ends the round, camera follows the leader, and the existing single-player fixtures are
   updated to the new shared-world shape rather than left failing silently.
3. Two-client mock-parent harness with the real app: owner and guest in one room, lobby join, ready,
   start, both ants moving on one shared board, scores converging, a third participant read-only,
   pause/resume, rematch, refresh/new id, and stale-epoch rejection. Real game logic, no mocked clock.
4. Real Free4Talk developer mode with two browser profiles if available; otherwise the report is
   labelled mock-verified and the resubmission note says so. A synthetic mock that passes while a real
   room fails is not done.
5. `pnpm lint`, `pnpm build`, and the existing manual checklist. Static build served from the final
   subpath, `index.html` and the 48×48 icon present.

### What is left to the builder

- Exact snapshot payload shape and field names (builder proposes, keeps the invariants above).
- Whether the app already has a suitable DOM overlay layer for the lobby, or whether the overlays are
  added inside the existing canvas wrapper (builder decides from the code).
- How much of the proven session core to vendor vs. re-implement, keeping its envelope, sequence,
  revision, and resync rules intact.

## Builder decisions (from the design review)

The design review's questions are resolved here, marked as the builder's calls unless noted.

1. Snapshot shape. One JSON-safe object per snapshot, schema versioned:

   ```
   {
     version: 1,
     phase: "lobby" | "playing" | "paused" | "over",
     epoch: number,          // 0 in lobby, +1 per round
     round: number,
     hostId: string,         // participant id of the owner
     players: [              // seated players only, seat 1 = owner, seat 2 = guest
       { id, seat, x, y, vx, vy, maxHeight, alive, ready }
     ],
     world: {                // null in lobby
       platforms: [{ x, y, type, vx, dead }],
       cameraY: number,
       particles: [{ x, y, vx, vy, life, color, size }]
     } | null,
     result: { winner: string | null, reason: "both-dead" | "cap", heights: Record<string, number> } | null
   }
   ```

   Names are not in the snapshot; each client maps player ids to names from its roster. Seats live
   on the player entries, so the owner's assignment is the single source of truth. The payload is
   validated on receipt (shapes, finite numbers, allowed types, player count 1-2) before it is
   applied; an invalid snapshot triggers a resync request and is never partially applied.

2. Proven core. Vendor the proven envelope/sequence/revision/resync logic from
   `packages/multiplayer/src/session.ts` and `free4talk-transport.ts`, trimmed of diagnostics and
   monorepo-only plumbing, and adapt the owner path to a tick loop: the proven per-action reduce is
   replaced by an action queue drained once per owner tick, with one publish per ~33 ms and
   immediate publishes on lobby/start/over/pause transitions. Guest INPUT is throttled to ~20-25 Hz.
   The envelope constants, per-sender sequence map, revision check, snapshot request/retry, and
   no-takeover rule stay verbatim in behavior.

3. DOM layer. Add the lobby and results overlays inside the existing `.wrap` container, reusing the
   existing `.overlay`, `.btn-primary`, `.btn-ghost`, and `.hud` classes. The canvas stays the same
   420x640 surface; no new layout system.

4. World shape. Replace the single `ant` with `players: Player[]` (max two). Shared `platforms`,
   `particles`, and `camera`. `stepWorld(world, inputsBySeat, dt)` advances every alive player with
   its own input, resolves collisions per player, marks a fallen player `alive: false` (they stop at
   the bottom and are not controlled), advances shared platforms/camera, and emits FX. The round-end
   rule is computed by the session layer, not the pure step: both dead, or any player at the 300 m
   cap. The existing single-player physics is generalized in place, not duplicated.

5. Spectators. Two players plus unlimited app-level spectators. A guest without a seat sees the same
   canvas read-only with a "Spectator" banner and no controls. The existing `participantScores`
   store is not reused for shared scores; results come from the authoritative snapshot.

6. Bootstrap. Use the proven room-bootstrap helpers from the monorepo (`createRoomBootstrapRequest`,
   `parseRoomBootstrapResponse`, and the room kind constant) with the app's game id, rather than
   inventing a new kind. A guest sends the correlated request to the owner, the owner replies with the
   session id, and only then does the guest open its session and request a snapshot.

7. Identity mapping. Participant ids are the player ids. The owner maps guest ids to seat 2 when they
   join; it never treats "seat 2" as an identity. Inputs carry the sender's participant id and the
   owner validates that this id holds the sending seat. A guest's input includes its seat only as a
   consistency check, not as authority.

8. FX. The snapshot already carries particles, so no separate FX log is needed; guests see the same
   dust/crack/spring particles. Audio: the owner plays full SFX; a guest gets a local cue on its own
   input plus matching sounds for FX events that cross a small per-snapshot event list only if the
   simple implementation proves too silent. This is a refinement, not a protocol change.

9. Tick. The owner runs one fixed loop at 60 Hz (`setInterval`/ref-driven, started once, not in an
   effect keyed on `isOwner`), steps the world at 1/60 per tick, and publishes a snapshot at ~30 Hz
   (every ~33 ms) or immediately on discrete changes. Guests render at frame rate, interpolating player
   and camera positions between the last two snapshots and snapping on an epoch/revision jump. The
   loop is started once per mount with an `isOwner` ref; publishing continues while in the lobby so a
   joining guest's roster/seat view is never stale.

10. Owner minimize. The app receives `free4talk:display-mode` for its own window, so the owner pauses
    on its own `MINIMIZED` event and resumes on `NORMAL` if seats/players are still valid. A guest
    minimizing does not pause. Host loss is detected on the guest side by missing owner snapshots
    beyond a bounded timeout, and on the owner side there is no takeover.

No question remains that only the project owner can answer for v1. The one thing that cannot be
proven locally is the real host's delivery behavior (object vs. string payload, `"room"` fallback,
and whether the owner receives its own display-mode change); that is verified in developer mode with
two profiles, and if a real room is unavailable the result is labelled mock-verified.