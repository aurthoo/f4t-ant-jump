import assert from "node:assert/strict";
import { test } from "node:test";
import { createSession } from "../src/multiplayer/session.ts";
import {
  applyMPAction,
  createLobbyState,
  isMPAction,
  isMPState,
  isInputAction,
  stepMPInputs,
} from "../src/game/mpState.ts";

const HOST = "host-1";
const GUEST = "guest-2";

function makeTransport() {
  const sent = [];
  let handler = null;
  return {
    sent,
    emit(message) {
      if (handler) handler(message);
    },
    transport: {
      sendReliable(message, to) {
        sent.push({ message, to });
        return true;
      },
      sendEphemeral() {
        return true;
      },
      subscribe(next) {
        handler = next;
        return () => {
          handler = null;
        };
      },
    },
  };
}

function envelope(type, payload, senderId, sequence, sessionId = "session-1") {
  return {
    protocolVersion: 1,
    sessionId,
    messageId: `${senderId}:${sequence}`,
    sequence,
    senderId,
    type,
    payload,
    sentAt: sequence,
  };
}

function playingState() {
  let state = createLobbyState(HOST, [HOST, GUEST]);
  state = applyMPAction(state, { type: "JOIN" }, GUEST);
  state = applyMPAction(state, { type: "READY" }, HOST);
  state = applyMPAction(state, { type: "READY" }, GUEST);
  return applyMPAction(state, { type: "START" }, HOST);
}

function ownerSession(initialState = playingState()) {
  const made = makeTransport();
  const session = createSession({
    localPlayerId: HOST,
    transport: made.transport,
    initialSnapshot: {
      sessionId: "session-1",
      revision: 0,
      ownerId: HOST,
      state: initialState,
    },
    isOwner: true,
    isAction: isMPAction,
    isState: isMPState,
    applyAction: (state, action, senderId) => applyMPAction(state, action, senderId),
    stepInputs: (state, items) => stepMPInputs(state, items, 0),
    isInputAction,
    now: () => 0,
  });
  return { ...made, session };
}

function guestSession() {
  const made = makeTransport();
  const session = createSession({
    localPlayerId: GUEST,
    transport: made.transport,
    initialSnapshot: {
      sessionId: "session-1",
      revision: 0,
      ownerId: HOST,
      state: createLobbyState(HOST, [HOST]),
    },
    isOwner: false,
    isAction: isMPAction,
    isState: isMPState,
    applyAction: () => null,
    stepInputs: (state) => state,
    isInputAction,
    now: () => 0,
  });
  return { ...made, session };
}

test("owner applies a guest join and broadcasts a new revision", () => {
  const { session, emit, sent } = ownerSession(createLobbyState(HOST, [HOST, GUEST]));
  emit(envelope("SESSION_ACTION", { type: "JOIN" }, GUEST, 1));
  const state = session.getSnapshot().state;
  assert.equal(state.seats.length, 2);
  assert.equal(state.seats.find((entry) => entry.id === GUEST).seat, 2);
  const last = sent[sent.length - 1].message;
  assert.equal(last.type, "SESSION_SNAPSHOT");
  assert.equal(last.payload.revision, 1);
  assert.equal(last.payload.state.seats.length, 2);
});

test("guest applies a higher snapshot and drops an older one", () => {
  const { session, emit } = guestSession();
  const playing = playingState();
  emit(envelope("SESSION_SNAPSHOT", { revision: 6, ownerId: HOST, state: playing }, HOST, 10));
  assert.equal(session.getSnapshot().revision, 6);
  assert.equal(session.getSnapshot().state.phase, "playing");
  assert.equal(session.isSynchronized(), true);

  emit(envelope("SESSION_SNAPSHOT", { revision: 4, ownerId: HOST, state: playing }, HOST, 11));
  assert.equal(session.getSnapshot().revision, 6, "older revision must be dropped");
});

test("guest rejects a snapshot from a non-owner", () => {
  const { session, emit } = guestSession();
  emit(
    envelope(
      "SESSION_SNAPSHOT",
      { revision: 2, ownerId: "someone-else", state: createLobbyState(HOST) },
      "someone-else",
      3,
    ),
  );
  assert.equal(session.getSnapshot().revision, 0);
  assert.equal(session.isSynchronized(), false);
});

test("owner rejects a duplicate action sequence", () => {
  const { session, emit } = ownerSession();
  emit(envelope("SESSION_ACTION", { type: "JOIN" }, GUEST, 1));
  emit(envelope("SESSION_ACTION", { type: "READY" }, GUEST, 2));
  const afterFirst = session.getSnapshot().state.seats.find((entry) => entry.id === GUEST).ready;
  emit(envelope("SESSION_ACTION", { type: "READY" }, GUEST, 2));
  const afterSecond = session.getSnapshot().state.seats.find((entry) => entry.id === GUEST).ready;
  assert.equal(afterFirst, true);
  assert.equal(afterSecond, afterFirst, "duplicate sequence must be ignored");
});

test("owner ticks queued inputs and publishes at most per interval", () => {
  let clock = 0;
  const made = makeTransport();
  const session = createSession({
    localPlayerId: HOST,
    transport: made.transport,
    initialSnapshot: {
      sessionId: "session-1",
      revision: 0,
      ownerId: HOST,
      state: playingState(),
    },
    isOwner: true,
    isAction: isMPAction,
    isState: isMPState,
    applyAction: (state, action, senderId) => applyMPAction(state, action, senderId),
    stepInputs: (state, items) => stepMPInputs(state, items, clock),
    isInputAction,
    now: () => clock,
    publishIntervalMs: 50,
  });
  const before = session.getSnapshot().revision;
  const xBefore = session.getSnapshot().state.world.players[0].x;
  session.dispatch({ type: "INPUT", seat: 1, left: true, right: false, touchX: null });
  clock = 1000;
  session.tick();
  assert.ok(session.getSnapshot().revision > before, "tick should publish after the cadence");
  assert.ok(session.getSnapshot().state.world.players[0].x !== xBefore);
  const afterTick = session.getSnapshot().revision;
  session.tick();
  assert.equal(session.getSnapshot().revision, afterTick, "tick must not republish without new inputs");
});

test("guest requests a snapshot and applies the owner reply", () => {
  const { session, emit } = guestSession();
  assert.equal(session.isSynchronized(), false);
  assert.equal(session.requestSnapshot(), true);
  emit(
    envelope(
      "SESSION_SNAPSHOT",
      { revision: 3, ownerId: HOST, state: createLobbyState(HOST, [HOST, GUEST]) },
      HOST,
      20,
    ),
  );
  assert.equal(session.getSnapshot().revision, 3);
  assert.equal(session.isSynchronized(), true);
});