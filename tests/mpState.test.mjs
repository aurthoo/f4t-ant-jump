import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyMPAction,
  createLobbyState,
  isMPAction,
  isMPState,
  isInputAction,
  stepMPInputs,
} from "../src/game/mpState.ts";

const host = "host-1";
const guest = "guest-2";

function lobby() {
  return createLobbyState(host, [host, guest]);
}

function joined() {
  const state = lobby();
  return applyMPAction(state, { type: "JOIN" }, guest) ?? state;
}

function ready() {
  let state = joined();
  state = applyMPAction(state, { type: "READY" }, host) ?? state;
  state = applyMPAction(state, { type: "READY" }, guest) ?? state;
  return state;
}

function playing() {
  const state = ready();
  const started = applyMPAction(state, { type: "START" }, host);
  assert.ok(started, "start should succeed");
  return started;
}

test("lobby has the host in seat 1 and no world", () => {
  const state = lobby();
  assert.equal(state.phase, "lobby");
  assert.equal(state.seats.length, 1);
  assert.equal(state.seats[0].seat, 1);
  assert.equal(state.world, null);
});

test("a guest joins seat 2 and a third guest is rejected", () => {
  let state = lobby();
  state = applyMPAction(state, { type: "JOIN" }, guest) ?? state;
  assert.equal(state.seats.length, 2);
  assert.equal(state.seats.find((entry) => entry.id === guest)?.seat, 2);
  assert.equal(applyMPAction(state, { type: "JOIN" }, "guest-3"), null);
});

test("start is rejected until both players are ready", () => {
  const hostReady = applyMPAction(joined(), { type: "READY" }, host);
  assert.ok(hostReady);
  assert.equal(applyMPAction(hostReady, { type: "START" }, host), null, "guest not ready");
  const both = ready();
  assert.equal(both.seats.every((entry) => entry.ready), true);
  assert.ok(applyMPAction(both, { type: "START" }, host));
});

test("owner starts a round and guests cannot", () => {
  const state = playing();
  assert.equal(state.phase, "playing");
  assert.equal(state.world?.players.length, 2);
  assert.equal(applyMPAction(state, { type: "START" }, guest), null);
});

test("seated inputs move the matching player and stranger inputs are ignored", () => {
  const state = playing();
  const before = state.world.players[0].x;
  const after = stepMPInputs(state, [
    { action: { type: "INPUT", seat: 1, left: true, right: false, touchX: null }, senderId: host },
    { action: { type: "INPUT", seat: 1, left: false, right: true, touchX: null }, senderId: guest },
  ], 0);
  assert.ok(after.world);
  assert.ok(after.world.players[0].x !== before || after.world.players[0].alive === false);

  const base = playing();
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const originalRandom = Math.random;
  Math.random = () => 0.5;
  let withStranger;
  let hostOnly;
  try {
    withStranger = stepMPInputs(clone(base), [
      { action: { type: "INPUT", seat: 1, left: true, right: false, touchX: null }, senderId: "stranger" },
      { action: { type: "INPUT", seat: 2, left: true, right: false, touchX: null }, senderId: guest },
    ], 0);
    hostOnly = stepMPInputs(clone(base), [
      { action: { type: "INPUT", seat: 2, left: true, right: false, touchX: null }, senderId: guest },
    ], 0);
  } finally {
    Math.random = originalRandom;
  }
  assert.deepEqual(withStranger.world, hostOnly.world);
});

test("rematch increments epoch and round and rebuilds the world", () => {
  const state = playing();
  const ended = endRound(state);
  assert.equal(ended.phase, "over");
  assert.ok(ended.result);
  const rematched = applyMPAction(ended, { type: "REMATCH" }, host);
  assert.ok(rematched);
  assert.equal(rematched?.phase, "playing");
  assert.equal(rematched?.epoch, ended.epoch + 1);
  assert.equal(rematched?.round, ended.round + 1);
  assert.notEqual(rematched?.world, ended.world);
});

test("back to lobby releases the guest seat", () => {
  const ended = endRound(playing());
  const lobby = applyMPAction(ended, { type: "LOBBY" }, host);
  assert.ok(lobby);
  assert.equal(lobby?.phase, "lobby");
  assert.equal(lobby?.world, null);
  assert.equal(lobby?.seats.length, 1);
  assert.equal(lobby?.seats[0].seat, 1);
});

test("actions are validated", () => {
  const state = playing();
  assert.equal(applyMPAction(state, { type: "READY" }, host), null, "ready only in lobby");
  assert.equal(applyMPAction(state, { type: "JOIN" }, guest), null, "no joining mid-round");
  assert.equal(applyMPAction(state, { type: "LOBBY" }, guest), null, "only host");
  assert.equal(applyMPAction(state, { type: "START" }, guest), null, "only host starts");
});

test("action and state validators reject malformed values", () => {
  assert.equal(isMPAction({ type: "INPUT", seat: 3, left: true, right: false, touchX: null }), false);
  assert.equal(isMPAction({ type: "READY", extra: 1 }), false);
  assert.equal(isInputAction({ type: "START" }), false);
  assert.equal(isInputAction({ type: "INPUT", seat: 1, left: false, right: false, touchX: null }), true);

  const base = playing();
  assert.equal(isMPState(base), true);
  const broken = JSON.parse(JSON.stringify(base));
  broken.world.players[0].x = Number.NaN;
  assert.equal(isMPState(broken), false, "non-finite numbers must be rejected");
  const duplicate = JSON.parse(JSON.stringify(base));
  duplicate.seats.push({ id: "extra", seat: 2, ready: false });
  assert.equal(isMPState(duplicate), false, "duplicate seat must be rejected");
  const noWorld = JSON.parse(JSON.stringify(base));
  noWorld.world = null;
  assert.equal(isMPState(noWorld), false, "playing without a world must be rejected");
});

function endRound(state) {
  let next = state;
  for (let i = 0; i < 5; i++) {
    next = stepMPInputs(next, [
      { action: { type: "INPUT", seat: 1, left: false, right: false, touchX: null }, senderId: host },
      { action: { type: "INPUT", seat: 2, left: false, right: false, touchX: null }, senderId: guest },
    ], 0);
    if (next.phase === "over") return next;
    if (next.world) for (const player of next.world.players) player.y = 100000;
  }
  assert.equal(next.phase, "over");
  return next;
}