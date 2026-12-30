/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createBootstrapRequest,
  createBootstrapResponse,
  createRoomSessionId,
  GAME_ID,
  parseBootstrapResponse,
} from "../multiplayer/bootstrap";
import { createFree4TalkTransport } from "../multiplayer/transport";
import { createSession, type GameTransport, type MultiplayerSession } from "../multiplayer/session";
import {
  applyMPAction,
  createLobbyState,
  isMPAction,
  isMPState,
  isInputAction,
  stepMPInputs,
  type MPAction,
  type MPState,
} from "../game/mpState";

export interface RosterEntry {
  id: string;
  role: "OWNER" | "GUEST";
}

export type ConnectionState = "connecting" | "connected" | "host-lost" | "standalone";

export interface MultiplayerApi {
  snapshot: MPState | null;
  self: RosterEntry | null;
  roster: RosterEntry[];
  connection: ConnectionState;
  synchronized: boolean;
  syncing: boolean;
  isOwner: boolean;
  localSeat: number | null;
  dispatch: (action: MPAction) => void;
  setInput: (input: { left: boolean; right: boolean; touchX: number | null }) => void;
}

interface EnvelopeLike {
  type: string;
  payload: any;
  senderId: string;
}

const INPUT_INTERVAL_MS = 50;

export function useMultiplayerGame(): MultiplayerApi {
  const [self, setSelf] = useState<RosterEntry | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [snapshot, setSnapshot] = useState<MPState | null>(null);
  const [synchronized, setSynchronized] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [connection, setConnection] = useState<ConnectionState>("connecting");

  const selfRef = useRef<RosterEntry | null>(null);
  const rosterRef = useRef<RosterEntry[]>([]);
  const sessionRef = useRef<MultiplayerSession<MPState, MPAction> | null>(null);
  const transportRef = useRef<GameTransport | null>(null);
  const lastSnapshotRef = useRef(0);
  const inputRef = useRef<{ left: boolean; right: boolean; touchX: number | null }>({
    left: false,
    right: false,
    touchX: null,
  });

  useEffect(() => {
    const onMe = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; data: RosterEntry }>).detail;
      if (detail?.data) {
        selfRef.current = detail.data;
        setSelf(detail.data);
      }
    };
    const onRoster = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; data: RosterEntry[] }>).detail;
      if (!detail?.data) return;
      const merged = new Map<string, RosterEntry>();
      if (selfRef.current) merged.set(selfRef.current.id, selfRef.current);
      for (const entry of detail.data) merged.set(entry.id, entry);
      const next = Array.from(merged.values());
      rosterRef.current = next;
      setRoster(next);
    };
    window.addEventListener("free4talk:me", onMe);
    window.addEventListener("free4talk:participant-list", onRoster);
    return () => {
      window.removeEventListener("free4talk:me", onMe);
      window.removeEventListener("free4talk:participant-list", onRoster);
    };
  }, []);

  useEffect(() => {
    if (!self?.id) return;
    const client = window.Free4Talk();
    const transport = createFree4TalkTransport({
      bridge: {
        sendTcpMessage: (to, data) => {
          client.sendTcpMessage(Array.isArray(to) ? to.join("|") : (to as string), data as any);
          return true;
        },
        subscribe: (handler) => {
          const onMessage = (event: Event) => {
            const detail = (event as CustomEvent<{ from: string; data: unknown }>).detail;
            if (detail && detail.from && detail.data !== undefined) {
              handler({ from: detail.from, data: detail.data });
            }
          };
          window.addEventListener("free4talk:message", onMessage);
          return () => window.removeEventListener("free4talk:message", onMessage);
        },
      },
      localPlayerId: selfRef.current!.id,
      getRecipients: () => rosterRef.current.map((entry) => entry.id).filter((id) => id !== selfRef.current!.id),
    });
    transportRef.current = transport;

    const isOwner = selfRef.current!.role === "OWNER";
    let bootstrap: { requestId: string; ownerId: string; attempt: number } | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;
    const unsubs: Array<() => void> = [];

    const handleMessage = (message: EnvelopeLike) => {
      const payload = message.payload;
      if (message.type !== "SESSION_ACTION" || !payload) return;
      if (isOwner) {
        if (payload.type !== "REQUEST") return;
        if (payload.ownerId !== selfRef.current!.id || payload.guestId === selfRef.current!.id) return;
        if (typeof payload.requestId !== "string" || typeof payload.guestId !== "string") return;
        const current = sessionRef.current;
        if (!current) return;
        transport.sendReliable(
          {
            protocolVersion: 1,
            sessionId: "bootstrap",
            messageId: `${selfRef.current!.id}:bootstrap`,
            sequence: 1,
            senderId: selfRef.current!.id,
            type: "SESSION_ACTION",
            payload: createBootstrapResponse(
              payload.requestId,
              selfRef.current!.id,
              payload.guestId,
              current.getSnapshot().sessionId,
            ),
            sentAt: Date.now(),
          },
          [payload.guestId],
        );
        return;
      }
      if (payload.type !== "RESPONSE" || !bootstrap) return;
      if (payload.requestId !== bootstrap.requestId) return;
      const parsed = parseBootstrapResponse(
        payload,
        bootstrap.requestId,
        bootstrap.ownerId,
        selfRef.current!.id,
      );
      if (!parsed) return;
      if (sessionRef.current) return;
      const provisional = createLobbyState(parsed.ownerId, [parsed.ownerId, selfRef.current!.id]);
      const guestSession = createSession({
        localPlayerId: selfRef.current!.id,
        transport,
        initialSnapshot: { sessionId: parsed.sessionId, revision: 0, ownerId: parsed.ownerId, state: provisional },
        isOwner: false,
        isAction: isMPAction,
        isState: isMPState,
        applyAction: () => null,
        stepInputs: (state) => state,
        isInputAction,
        shouldHeartbeat: () => false,
        publishIntervalMs: 33,
        onDiagnostic: (diagnostic) => {
          if (diagnostic.level === "error") setConnection("host-lost");
        },
      });
      sessionRef.current = guestSession;
      guestSession.subscribe((next) => {
        setSnapshot(next.state);
        lastSnapshotRef.current = Date.now();
        setSynchronized(true);
        setSyncing(false);
        setConnection("connected");
      });
      guestSession.subscribeSynchronization((syncingNow) => setSyncing(syncingNow));
      guestSession.requestSnapshot();
      guestSession.dispatch({ type: "JOIN" });
      if (interval !== null) clearInterval(interval);
      interval = null;
    };
    unsubs.push(transport.subscribe(handleMessage));

    if (isOwner) {
      const sessionId = createRoomSessionId(GAME_ID, selfRef.current!.id);
      const ownerSession = createSession({
        localPlayerId: selfRef.current!.id,
        transport,
        initialSnapshot: {
          sessionId,
          revision: 0,
          ownerId: selfRef.current!.id,
          state: createLobbyState(selfRef.current!.id, rosterRef.current.map((entry) => entry.id)),
        },
        isOwner: true,
        isAction: isMPAction,
        isState: isMPState,
        applyAction: (state, action, senderId) => applyMPAction(state, action, senderId),
        stepInputs: (state, items) => stepMPInputs(state, items),
        isInputAction,
        shouldHeartbeat: (state) => state.phase === "lobby",
        publishIntervalMs: 16,
        onDiagnostic: (diagnostic) => {
          if (diagnostic.level === "error") setConnection("host-lost");
        },
      });
      sessionRef.current = ownerSession;
      ownerSession.subscribe((next) => {
        setSnapshot(next.state);
        lastSnapshotRef.current = Date.now();
        setSynchronized(true);
        setConnection("connected");
      });
      ownerSession.subscribeSynchronization((syncingNow) => setSyncing(syncingNow));
      ownerSession.start();
    } else {
      interval = setInterval(() => {
        if (sessionRef.current) return;
        const owner = rosterRef.current.find(
          (entry) => entry.role === "OWNER" && entry.id !== selfRef.current!.id,
        );
        if (!owner) return;
        if (bootstrap && Date.now() - bootstrap.attempt < 4000) return;
        const requestId = `${selfRef.current!.id}:${Date.now()}`;
        bootstrap = { requestId, ownerId: owner.id, attempt: Date.now() };
        transport.sendReliable(
          {
            protocolVersion: 1,
            sessionId: "bootstrap",
            messageId: `${selfRef.current!.id}:${requestId}`,
            sequence: 1,
            senderId: selfRef.current!.id,
            type: "SESSION_ACTION",
            payload: createBootstrapRequest(requestId, owner.id, selfRef.current!.id),
            sentAt: Date.now(),
          },
          [owner.id],
        );
      }, 500);
    }

    return () => {
      if (interval !== null) clearInterval(interval);
      unsubs.forEach((unsubscribe) => unsubscribe());
      sessionRef.current?.dispose();
      sessionRef.current = null;
      transportRef.current = null;
    };
    // Identity only: roster changes are applied through the participant action below.
      }, [self?.id, self?.role]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session || selfRef.current?.role !== "OWNER") return;
    session.dispatchLocal({ type: "PARTICIPANTS", ids: rosterRef.current.map((entry) => entry.id) });
  }, [roster, self?.id]);

  useEffect(() => {
    const interval = setInterval(() => {
      const current = sessionRef.current;
      if (!current) return;
      const snapshotNow = current.getSnapshot().state;
      if (snapshotNow.phase !== "playing") return;
      const seat = snapshotNow.seats.find((entry) => entry.id === selfRef.current?.id);
      if (!seat) return;
      current.dispatch({
        type: "INPUT",
        seat: seat.seat,
        left: inputRef.current.left,
        right: inputRef.current.right,
        touchX: inputRef.current.touchX,
      });
    }, INPUT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const onDisplayMode = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; data: "NORMAL" | "MINIMIZED" }>).detail;
      const mode = detail?.data;
      const session = sessionRef.current;
      if (!session || selfRef.current?.role !== "OWNER") return;
      const phase = session.getSnapshot().state.phase;
      if (mode === "MINIMIZED" && phase === "playing") session.dispatch({ type: "PAUSE" });
      else if (mode === "NORMAL" && phase === "paused") session.dispatch({ type: "RESUME" });
    };
    window.addEventListener("free4talk:display-mode", onDisplayMode);
    return () => window.removeEventListener("free4talk:display-mode", onDisplayMode);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const current = selfRef.current;
      if (!current) return;
      const session = sessionRef.current;
      if (current.role === "OWNER") {
        setConnection(session ? "connected" : "connecting");
        return;
      }
      if (!session) {
        setConnection("connecting");
        return;
      }
      if (!synchronized) {
        setConnection(Date.now() - lastSnapshotRef.current > 8000 ? "host-lost" : "connecting");
        return;
      }
      setConnection(Date.now() - lastSnapshotRef.current > 6000 ? "host-lost" : "connected");
    }, 1000);
    return () => clearInterval(interval);
  }, [synchronized]);

  const dispatch = useCallback((action: MPAction) => {
    sessionRef.current?.dispatch(action);
  }, []);

  const setInput = useCallback((input: { left: boolean; right: boolean; touchX: number | null }) => {
    inputRef.current = input;
  }, []);

  const localSeat = snapshot?.seats.find((entry) => entry.id === self?.id)?.seat ?? null;

  return {
    snapshot,
    self,
    roster,
    connection,
    synchronized,
    syncing,
    isOwner: self?.role === "OWNER",
    localSeat,
    dispatch,
    setInput,
  };
}