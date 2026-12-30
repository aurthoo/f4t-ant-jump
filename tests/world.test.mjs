import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWorld,
  stepWorld,
  worldRoundOver,
  H,
  ROUND_CAP_PX,
} from "../src/utils/world.ts";

const idle = { left: false, right: false, touchX: null };

test("creates a world with one player per id in seat order", () => {
  const world = createWorld(["owner", "guest"]);
  assert.equal(world.players.length, 2);
  assert.deepEqual(
    world.players.map((player) => player.seat),
    [1, 2],
  );
  assert.deepEqual(
    world.players.map((player) => player.id),
    ["owner", "guest"],
  );
  assert.ok(world.players.every((player) => player.alive));
  assert.ok(world.platforms.length > 0);
});

test("two players steer independently on one platform set", () => {
  const world = createWorld(["owner", "guest"]);
  const before = world.players.map((player) => player.x);
  for (let i = 0; i < 20; i++)
    stepWorld(world, { 1: { left: true, right: false, touchX: null }, 2: { left: false, right: true, touchX: null } }, 1);
  assert.ok(world.players[0].x < before[0], "seat 1 should move left");
  assert.ok(world.players[1].x > before[1], "seat 2 should move right");
});

test("falling marks one player out and stops its input", () => {
  const world = createWorld(["owner", "guest"]);
  world.camera.y = 0;
  world.players[0].y = H + 100;
  stepWorld(world, { 1: { left: true, right: false, touchX: null } }, 1);
  assert.equal(world.players[0].alive, false);
  const frozenX = world.players[0].x;
  stepWorld(world, { 1: { left: true, right: false, touchX: null } }, 1);
  assert.equal(world.players[0].x, frozenX, "an out player must not keep moving");
});

test("a player reaching the round cap ends the round", () => {
  const world = createWorld(["owner", "guest"]);
  world.players[0].maxHeight = ROUND_CAP_PX;
  assert.equal(worldRoundOver(world), true);
});

test("both players out ends the round", () => {
  const world = createWorld(["owner", "guest"]);
  world.players.forEach((player) => {
    player.y = world.camera.y + H + 100;
  });
  stepWorld(world, {}, 1);
  assert.equal(world.players.every((player) => !player.alive), true);
  assert.equal(worldRoundOver(world), true);
});

test("camera follows the higher player upward", () => {
  const world = createWorld(["owner", "guest"]);
  world.players[0].y = -2000;
  stepWorld(world, {}, 1);
  assert.ok(world.camera.y < -100, "camera should rise with the leader");
});