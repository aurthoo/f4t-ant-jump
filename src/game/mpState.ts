import {
  createWorld,
  playerHeights,
  stepWorld,
  worldRoundOver,
  type World,
} from "../utils/world.ts";

export type Seat = 1 | 2;

export type Phase = "lobby" | "playing" | "paused" | "over";

export interface SeatEntry {
  id: string;
  seat: Seat;
  ready: boolean;
}

export interface MPResult {
  winner: string | null;
  reason: "both-dead" | "cap";
  heights: Record<string, number>;
}

export interface MPState {
  version: 1;
  phase: Phase;
  epoch: number;
  round: number;
  hostId: string;
  participants: string[];
  seats: SeatEntry[];
  world: World | null;
  result: MPResult | null;
}

export type MPAction =
  | { type: "JOIN" }
  | { type: "READY" }
  | { type: "START" }
  | { type: "REMATCH" }
  | { type: "LOBBY" }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "REJOIN"; seat: Seat }
  | { type: "PARTICIPANTS"; ids: string[] }
  | {
      type: "INPUT";
      seat: Seat;
      left: boolean;
      right: boolean;
      touchX: number | null;
    };

export function createLobbyState(
  hostId: string,
  participants: readonly string[] = [hostId],
): MPState {
  return {
    version: 1,
    phase: "lobby",
    epoch: 0,
    round: 0,
    hostId,
    participants: Array.from(new Set([hostId, ...participants])),
    seats: [{ id: hostId, seat: 1, ready: false }],
    world: null,
    result: null,
  };
}

function beginRound(state: MPState, ids: string[]): MPState {
  if (ids.length < 2) return state;
  return {
    ...state,
    phase: "playing",
    epoch: state.epoch + 1,
    round: state.round + 1,
    world: createWorld(ids),
    result: null,
  };
}

function seatOfPlayer(state: MPState, id: string): Seat | null {
  const seat = state.seats.find((entry) => entry.id === id);
  return seat ? seat.seat : null;
}

export function applyMPAction(
  state: MPState,
  action: MPAction,
  senderId: string,
): MPState | null {
  switch (action.type) {
    case "PARTICIPANTS": {
      if (senderId !== state.hostId) return null;
      return { ...state, participants: Array.from(new Set(action.ids)) };
    }
    case "JOIN": {
      if (state.phase !== "lobby") return null;
      if (senderId === state.hostId) return state;
      if (state.seats.some((entry) => entry.id === senderId)) return state;
      if (state.seats.length >= 2) return null;
      const seat: Seat = state.seats.some((entry) => entry.seat === 1)
        ? 2
        : 1;
      return {
        ...state,
        seats: [...state.seats, { id: senderId, seat, ready: false }],
      };
    }
    case "READY": {
      if (state.phase !== "lobby") return null;
      const index = state.seats.findIndex((entry) => entry.id === senderId);
      if (index < 0) return null;
      const seats = state.seats.map((entry, i) =>
        i === index ? { ...entry, ready: !entry.ready } : entry,
      );
      return { ...state, seats };
    }
    case "START": {
      if (senderId !== state.hostId || state.phase !== "lobby") return null;
      if (state.seats.length < 2) return null;
      if (!state.seats.every((entry) => entry.ready)) return null;
      return beginRound(state, state.seats.map((entry) => entry.id));
    }
    case "REMATCH": {
      if (senderId !== state.hostId || state.phase !== "over") return null;
      return beginRound(state, state.seats.map((entry) => entry.id));
    }
    case "LOBBY": {
      if (senderId !== state.hostId || state.phase === "lobby") return null;
      const host = state.seats.find((entry) => entry.seat === 1);
      return {
        ...state,
        phase: "lobby",
        world: null,
        result: null,
        seats: host ? [{ ...host, ready: false }] : [],
      };
    }
    case "PAUSE": {
      if (senderId !== state.hostId || state.phase !== "playing") return null;
      return { ...state, phase: "paused" };
    }
    case "RESUME": {
      if (senderId !== state.hostId || state.phase !== "paused") return null;
      return { ...state, phase: "playing" };
    }
    case "REJOIN": {
      if (state.phase !== "lobby" && state.phase !== "paused") return null;
      if (state.seats.some((entry) => entry.id === senderId)) return state;
      const seat: Seat | null =
        action.seat === 1 && !state.seats.some((entry) => entry.seat === 1)
          ? 1
          : action.seat === 2 && !state.seats.some((entry) => entry.seat === 2)
            ? 2
            : null;
      if (seat === null) return null;
      return {
        ...state,
        seats: [...state.seats, { id: senderId, seat, ready: false }],
      };
    }
    default:
      return null;
  }
}

export function isMPAction(value: unknown): value is MPAction {
  if (typeof value !== "object" || value === null) return false;
  const action = value as Record<string, unknown>;
  if (action.type === "JOIN" || action.type === "READY" || action.type === "START" ||
      action.type === "REMATCH" || action.type === "LOBBY" || action.type === "PAUSE" ||
      action.type === "RESUME") {
    return Object.keys(action).length === 1;
  }
  if (action.type === "PARTICIPANTS") {
    return Array.isArray(action.ids) && action.ids.every((id) => typeof id === "string");
  }
  if (action.type === "REJOIN") {
    return (action.seat === 1 || action.seat === 2) && Object.keys(action).length === 2;
  }
  if (action.type === "INPUT") {
    return (
      (action.seat === 1 || action.seat === 2) &&
      typeof action.left === "boolean" &&
      typeof action.right === "boolean" &&
      (action.touchX === null || typeof action.touchX === "number") &&
      Object.keys(action).length === 5
    );
  }
  return false;
}

export function isInputAction(action: MPAction): action is Extract<MPAction, { type: "INPUT" }> {
  return action.type === "INPUT";
}

export function stepMPInputs(
  state: MPState,
  items: readonly { action: MPAction; senderId: string }[],
): MPState {
  if (state.phase !== "playing" || !state.world) return state;

  const inputs: Partial<Record<Seat, { left: boolean; right: boolean; touchX: number | null }>> = {};
  for (const { action, senderId } of items) {
    if (action.type !== "INPUT") continue;
    const seat = seatOfPlayer(state, senderId);
    if (seat === null || seat !== action.seat) continue;
    const player = state.world.players.find((entry) => entry.seat === seat);
    if (!player || !player.alive) continue;
    inputs[seat] = {
      left: action.left,
      right: action.right,
      touchX: action.touchX,
    };
  }

  stepWorld(state.world, inputs, 1);

  if (worldRoundOver(state.world)) {
    const heights = playerHeights(state.world);
    const ranked = [...state.world.players].sort((a, b) => b.maxHeight - a.maxHeight);
    const top = ranked[0];
    const runnerUp = ranked[1];
    const tie = !runnerUp || top.maxHeight === runnerUp.maxHeight;
    const reason = state.world.players.some((player) => player.maxHeight >= 3000)
      ? "cap"
      : "both-dead";
    return {
      ...state,
      phase: "over",
      result: {
        winner: tie ? null : top.id,
        reason,
        heights,
      },
    };
  }

  return state;
}

export function isMPState(value: unknown): value is MPState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  if (state.version !== 1) return false;
  if (state.phase !== "lobby" && state.phase !== "playing" && state.phase !== "paused" && state.phase !== "over")
    return false;
  if (!Number.isSafeInteger(state.epoch) || !Number.isSafeInteger(state.round)) return false;
  if (typeof state.hostId !== "string" || !state.hostId) return false;
  if (!Array.isArray(state.participants) || !state.participants.every((id) => typeof id === "string"))
    return false;
  if (!Array.isArray(state.seats)) return false;
  if (state.seats.length > 2) return false;
  const seatNumbers = new Set<number>();
  for (const entry of state.seats) {
    if (typeof entry !== "object" || entry === null) return false;
    const seat = entry as Record<string, unknown>;
    if (typeof seat.id !== "string" || !seat.id) return false;
    if (seat.seat !== 1 && seat.seat !== 2) return false;
    if (seatNumbers.has(seat.seat)) return false;
    seatNumbers.add(seat.seat);
    if (typeof seat.ready !== "boolean") return false;
  }
  if (state.world !== null) {
    if (!isWorld(state.world)) return false;
    const worldSeats = state.world.players
      .map((player) => `${player.seat}:${player.id}`)
      .sort();
    const stateSeats = state.seats
      .map((entry) => `${entry.seat}:${entry.id}`)
      .sort();
    if (worldSeats.join("|") !== stateSeats.join("|")) return false;
  } else if (state.phase === "playing" || state.phase === "over") {
    return false;
  }
  if (state.result !== null) {
    if (typeof state.result !== "object") return false;
    const result = state.result as Record<string, unknown>;
    if (result.winner !== null && typeof result.winner !== "string") return false;
    if (result.reason !== "both-dead" && result.reason !== "cap") return false;
    if (typeof result.heights !== "object" || result.heights === null) return false;
  }
  return true;
}

function isWorld(value: unknown): value is World {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const world = value as Record<string, unknown>;
  if (!Array.isArray(world.players) || !Array.isArray(world.platforms) || !Array.isArray(world.particles))
    return false;
  if (typeof world.frames !== "number" || typeof world.tick !== "number") return false;
  if (typeof world.maxHeight !== "number" || !Number.isFinite(world.maxHeight)) return false;
  const camera = world.camera as Record<string, unknown> | undefined;
  if (!camera || typeof camera.y !== "number" || typeof camera.target !== "number") return false;
  if (world.players.length < 1 || world.players.length > 2) return false;
  const seats = new Set<number>();
  for (const player of world.players) {
    if (typeof player !== "object" || player === null) return false;
    const entry = player as Record<string, unknown>;
    if (typeof entry.id !== "string" || !entry.id) return false;
    if (entry.seat !== 1 && entry.seat !== 2) return false;
    seats.add(entry.seat);
    for (const key of ["x", "y", "vx", "vy", "maxHeight", "squash", "facing"]) {
      if (typeof entry[key] !== "number" || !Number.isFinite(entry[key] as number)) return false;
    }
    if (typeof entry.alive !== "boolean") return false;
  }
  if (seats.size !== world.players.length) return false;
  for (const platform of world.platforms) {
    if (typeof platform !== "object" || platform === null) return false;
    const entry = platform as Record<string, unknown>;
    if (typeof entry.x !== "number" || typeof entry.y !== "number") return false;
    if (!["normal", "moving", "fragile", "spring"].includes(entry.type as string)) return false;
    if (typeof entry.dead !== "boolean" || typeof entry.vx !== "number" || typeof entry.springT !== "number")
      return false;
  }
  for (const particle of world.particles) {
    if (typeof particle !== "object" || particle === null) return false;
    const entry = particle as Record<string, unknown>;
    for (const key of ["x", "y", "vx", "vy", "life", "size"]) {
      if (typeof entry[key] !== "number" || !Number.isFinite(entry[key] as number)) return false;
    }
    if (typeof entry.color !== "string") return false;
  }
  return true;
}