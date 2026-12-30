export const W = 420;
export const H = 640;
export const PW = 72;
export const PH = 14;

export const GRAVITY = 0.38;
export const JUMP_V = -11.6;
export const SPRING_V = -20.0;
export const MOVE_ACC = 0.55;
export const MAX_VX = 6.2;

/** Round cap in meters; one meter is ten pixels in this coordinate system. */
export const ROUND_CAP_M = 300;
export const ROUND_CAP_PX = ROUND_CAP_M * 10;

export type PlatformType = "normal" | "moving" | "fragile" | "spring";

export interface Platform {
  x: number;
  y: number;
  type: PlatformType;
  vx: number;
  dead: boolean;
  springT: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
}

export interface Camera {
  y: number;
  target: number;
}

export type Seat = 1 | 2;

export interface PlayerState {
  id: string;
  seat: Seat;
  x: number;
  y: number;
  vx: number;
  vy: number;
  maxHeight: number;
  alive: boolean;
  squash: number;
  facing: number;
}

export interface PlayerInput {
  left: boolean;
  right: boolean;
  touchX: number | null;
}

export interface FxEvent {
  type: "land" | "spring" | "crack";
  x: number;
  y: number;
}

export interface World {
  players: PlayerState[];
  platforms: Platform[];
  particles: Particle[];
  camera: Camera;
  frames: number;
  tick: number;
  maxHeight: number;
}

export function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

export function gapRange(maxHeight: number): [number, number] {
  const m = maxHeight / 100;
  return [58 + Math.min(34, m * 6), 88 + Math.min(46, m * 8)];
}

export function makePlatform(y: number): Platform {
  const roll = Math.random();
  let type: PlatformType = "normal";
  if (roll > 0.92) type = "spring";
  else if (roll > 0.8) type = "fragile";
  else if (roll > 0.6) type = "moving";
  return {
    x: rand(10, W - PW - 10),
    y,
    type,
    vx: type === "moving" ? (Math.random() < 0.5 ? -1.3 : 1.3) : 0,
    dead: false,
    springT: 0,
  };
}

export function fillPlatforms(
  platforms: Platform[],
  upToY: number,
  maxHeight = 0,
): void {
  let y = platforms.length ? platforms[platforms.length - 1].y : 0;
  while (y > upToY) {
    const g = gapRange(maxHeight);
    y -= rand(g[0], g[1]);
    platforms.push(makePlatform(y));
  }
}

export function createWorld(playerIds: readonly string[]): World {
  if (playerIds.length < 1 || playerIds.length > 2) {
    throw new Error("A world holds one or two players.");
  }
  const players: PlayerState[] = playerIds.map((id, index) => ({
    id,
    seat: (index + 1) as Seat,
    x: W / 2 + (index === 0 ? -45 : 45),
    y: 0,
    vx: 0,
    vy: JUMP_V,
    maxHeight: 0,
    alive: true,
    squash: 1,
    facing: 1,
  }));
  const platforms: Platform[] = [
    { x: W / 2 - PW / 2, y: 20, type: "normal", vx: 0, dead: false, springT: 0 },
  ];
  fillPlatforms(platforms, -H - 200);
  return {
    players,
    platforms,
    particles: [],
    camera: { y: 0, target: 0 },
    frames: 0,
    tick: 0,
    maxHeight: 0,
  };
}

export function meters(px: number): number {
  return Math.floor(px / 10);
}

export function medalFor(m: number): string {
  if (m >= 400) return "👑";
  if (m >= 200) return "🥇";
  if (m >= 100) return "🥈";
  if (m >= 40) return "🥉";
  return "🐛";
}

function stepPlayer(
  player: PlayerState,
  input: PlayerInput,
  world: World,
  dt: number,
  events: FxEvent[],
): void {
  if (input.left) player.vx -= MOVE_ACC * dt;
  if (input.right) player.vx += MOVE_ACC * dt;
  if (input.touchX !== null) {
    const diff = input.touchX - player.x;
    if (Math.abs(diff) > 12)
      player.vx += Math.sign(diff) * MOVE_ACC * 0.9 * dt;
  }
  if (player.vx > 0) player.facing = 1;
  else if (player.vx < 0) player.facing = -1;
  player.vx *= Math.pow(0.92, dt);
  player.vx = Math.max(-MAX_VX, Math.min(MAX_VX, player.vx));

  player.x += player.vx * dt;
  if (player.x < -14) player.x = W + 14;
  if (player.x > W + 14) player.x = -14;

  player.vy += GRAVITY * dt;
  player.y += player.vy * dt;
  player.squash +=
    ((player.vy < 0 ? 1.12 : 0.9) - player.squash) * Math.min(1, 0.14 * dt);

  if (player.vy > 0) {
    for (const platform of world.platforms) {
      if (platform.dead) continue;
      const withinX =
        player.x > platform.x - 8 && player.x < platform.x + PW + 8;
      const crossed =
        player.y + 12 >= platform.y &&
        player.y + 12 <= platform.y + PH + 14 &&
        player.y + 12 - player.vy * dt <= platform.y + 4;
      if (!withinX || !crossed) continue;

      if (platform.type === "fragile") {
        platform.dead = true;
        events.push({ type: "crack", x: platform.x, y: platform.y });
        for (let k = 0; k < 8; k++)
          world.particles.push({
            x: platform.x + rand(0, PW),
            y: platform.y,
            vx: rand(-1.5, 1.5),
            vy: rand(0.5, 2.5),
            life: 1,
            color: "#8a6d3b",
            size: 3,
          });
        break;
      }

      player.y = platform.y - 12;
      if (platform.type === "spring") {
        player.vy = SPRING_V;
        platform.springT = 1;
        events.push({ type: "spring", x: platform.x, y: platform.y });
        for (let s = 0; s < 6; s++)
          world.particles.push({
            x: platform.x + PW / 2,
            y: platform.y,
            vx: rand(-1, 1),
            vy: rand(-3, -1),
            life: 1,
            color: "#ffd76e",
            size: 3,
          });
      } else {
        player.vy = JUMP_V;
        events.push({ type: "land", x: player.x, y: platform.y });
      }
      player.squash = 0.82;
      break;
    }
  }

  player.maxHeight = Math.max(player.maxHeight, -player.y);
}

export function stepWorld(
  world: World,
  inputs: Partial<Record<Seat, PlayerInput>>,
  dt: number,
): FxEvent[] {
  const events: FxEvent[] = [];
  world.frames++;
  world.tick++;

  for (const player of world.players) {
    if (!player.alive) continue;
    stepPlayer(
      player,
      inputs[player.seat] ?? { left: false, right: false, touchX: null },
      world,
      dt,
      events,
    );
  }

  const leader = world.players
    .filter((player) => player.alive)
    .sort((a, b) => a.y - b.y)[0];
  if (leader) {
    if (leader.y < world.camera.y + H * 0.42)
      world.camera.target = leader.y - H * 0.42;
  }
  world.camera.y +=
    (world.camera.target - world.camera.y) * Math.min(1, 0.12 * dt);

  world.maxHeight = Math.max(
    world.maxHeight,
    ...world.players.map((player) => player.maxHeight),
  );

  fillPlatforms(
    world.platforms,
    world.camera.y - H - 200,
    world.maxHeight,
  );
  world.platforms = world.platforms.filter(
    (platform) => platform.y < world.camera.y + H + 240,
  );

  for (const platform of world.platforms) {
    if (platform.type === "moving" && !platform.dead) {
      platform.x += platform.vx * dt;
      if (platform.x < 6) {
        platform.x = 6;
        platform.vx = -platform.vx;
      }
      if (platform.x + PW > W - 6) {
        platform.x = W - 6 - PW;
        platform.vx = -platform.vx;
      }
    }
    if (platform.springT > 0)
      platform.springT = Math.max(0, platform.springT - 0.08 * dt);
  }

  for (let i = world.particles.length - 1; i >= 0; i--) {
    const particle = world.particles[i];
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vy += 0.12 * dt;
    particle.life -= 0.03 * dt;
    if (particle.life <= 0) world.particles.splice(i, 1);
  }

  for (const player of world.players) {
    if (!player.alive) continue;
    if (player.y - world.camera.y > H + 30) {
      player.alive = false;
      player.vy = 0;
      player.vx = 0;
    }
  }

  return events;
}

export function worldRoundOver(
  world: World,
  capPx: number = ROUND_CAP_PX,
): boolean {
  if (world.players.some((player) => player.maxHeight >= capPx)) return true;
  return world.players.every((player) => !player.alive);
}

export function playerHeights(world: World): Record<string, number> {
  const heights: Record<string, number> = {};
  for (const player of world.players) heights[player.id] = meters(player.maxHeight);
  return heights;
}