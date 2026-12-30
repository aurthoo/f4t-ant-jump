export const GAME_ID = "ant-jump";

export const ROOM_BOOTSTRAP_KIND = "FREE4TALK_ANT_JUMP_ROOM_BOOTSTRAP_V1";

export interface RoomBootstrap {
  readonly kind: string;
  readonly type: "REQUEST" | "RESPONSE";
  readonly requestId: string;
  readonly ownerId: string;
  readonly guestId: string;
  readonly sessionId?: string;
}

function randomToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function assertGameId(gameId: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(gameId)) {
    throw new Error("A room session requires a valid game ID.");
  }
}

function bootstrapKind(gameId: string, kind?: string): string {
  assertGameId(gameId);
  if (kind !== undefined) {
    if (!kind.trim()) throw new Error("A room bootstrap requires a message kind.");
    return kind;
  }
  return `FREE4TALK_${gameId.replaceAll("-", "_").toUpperCase()}_ROOM_BOOTSTRAP_V1`;
}

/** Owner-generated identity unique to this live room session. */
export function createRoomSessionId(gameId: string, ownerId: string): string {
  assertGameId(gameId);
  if (!ownerId.trim()) throw new Error("A room session requires an OWNER identity.");
  return `${gameId}:${encodeURIComponent(ownerId)}:${randomToken()}`;
}

export function createBootstrapRequest(
  requestId: string,
  ownerId: string,
  guestId: string,
  kind: string = ROOM_BOOTSTRAP_KIND,
): Omit<RoomBootstrap, "sessionId"> & { type: "REQUEST" } {
  return {
    kind: bootstrapKind(GAME_ID, kind),
    type: "REQUEST",
    requestId,
    ownerId,
    guestId,
  };
}

export function createBootstrapResponse(
  requestId: string,
  ownerId: string,
  guestId: string,
  sessionId: string,
  kind: string = ROOM_BOOTSTRAP_KIND,
): RoomBootstrap {
  return {
    kind: bootstrapKind(GAME_ID, kind),
    type: "RESPONSE",
    requestId,
    ownerId,
    guestId,
    sessionId,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBootstrapRequest(
  value: unknown,
  expectedOwnerId: string,
  expectedGuestId: string,
  kind: string = ROOM_BOOTSTRAP_KIND,
): Omit<RoomBootstrap, "sessionId"> & { type: "REQUEST" } | null {
  const expectedKind = bootstrapKind(GAME_ID, kind);
  if (!isRecord(value)) return null;
  if (
    value.kind !== expectedKind ||
    value.type !== "REQUEST" ||
    typeof value.requestId !== "string" ||
    value.ownerId !== expectedOwnerId ||
    value.guestId !== expectedGuestId
  ) {
    return null;
  }
  return {
    kind: expectedKind,
    type: "REQUEST",
    requestId: value.requestId,
    ownerId: expectedOwnerId,
    guestId: expectedGuestId,
  };
}

export function parseBootstrapResponse(
  value: unknown,
  expectedRequestId: string,
  expectedOwnerId: string,
  expectedGuestId: string,
  kind: string = ROOM_BOOTSTRAP_KIND,
): Omit<RoomBootstrap, "sessionId"> & { sessionId: string } | null {
  const expectedKind = bootstrapKind(GAME_ID, kind);
  if (!isRecord(value)) return null;
  if (
    value.kind !== expectedKind ||
    value.type !== "RESPONSE" ||
    value.requestId !== expectedRequestId ||
    value.ownerId !== expectedOwnerId ||
    value.guestId !== expectedGuestId ||
    typeof value.sessionId !== "string" ||
    !value.sessionId.startsWith(`${GAME_ID}:${encodeURIComponent(expectedOwnerId)}:`)
  ) {
    return null;
  }
  return {
    kind: expectedKind,
    type: "RESPONSE",
    requestId: expectedRequestId,
    ownerId: expectedOwnerId,
    guestId: expectedGuestId,
    sessionId: value.sessionId,
  };
}