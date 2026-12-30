export type PlayerId = string;

export interface GameEnvelope<TPayload = unknown> {
  readonly protocolVersion: 1;
  readonly sessionId: string;
  readonly messageId: string;
  readonly sequence: number;
  readonly senderId: PlayerId;
  readonly type: string;
  readonly payload: TPayload;
  readonly sentAt: number;
}

export interface GameTransport {
  sendReliable<T>(message: GameEnvelope<T>, to?: readonly PlayerId[]): boolean;
  sendEphemeral<T>(message: GameEnvelope<T>, to?: readonly PlayerId[]): boolean;
  subscribe(handler: (message: GameEnvelope) => void): () => void;
}

export interface SessionSnapshot<TState> {
  readonly sessionId: string;
  readonly revision: number;
  readonly ownerId: PlayerId;
  readonly state: TState;
}

interface SnapshotMessage<TState> {
  readonly revision: number;
  readonly ownerId: PlayerId;
  readonly state: TState;
}

export interface SessionDiagnostic {
  code: string;
  level: "warning" | "error";
  details?: Record<string, unknown>;
}

export interface SessionOptions<TState, TAction> {
  readonly localPlayerId: PlayerId;
  readonly transport: GameTransport;
  readonly initialSnapshot: SessionSnapshot<TState>;
  readonly isOwner: boolean;
  readonly isAction: (value: unknown) => value is TAction;
  readonly isState: (value: unknown) => value is TState;
  /** Owner-only: validate and apply one discrete action, returning null when rejected. */
  readonly applyAction: (
    state: TState,
    action: TAction,
    senderId: PlayerId,
    now: number,
  ) => TState | null;
  /** Owner-only: drain queued inputs and return the next state. */
  readonly stepInputs: (
    state: TState,
    items: readonly { action: TAction; senderId: PlayerId }[],
    now: number,
  ) => TState;
  readonly isInputAction: (action: TAction) => boolean;
  readonly shouldHeartbeat?: (state: TState) => boolean;
  readonly publishIntervalMs?: number;
  readonly heartbeatMs?: number;
  readonly now?: () => number;
  readonly onDiagnostic?: (diagnostic: SessionDiagnostic) => void;
}

const ACTION = "SESSION_ACTION";
const SNAPSHOT = "SESSION_SNAPSHOT";
const SNAPSHOT_REQUEST = "SESSION_SNAPSHOT_REQUEST";

export function createSession<TState, TAction>(options: SessionOptions<TState, TAction>) {
  const now = options.now ?? Date.now;
  const publishIntervalMs = Math.max(16, options.publishIntervalMs ?? 33);
  const heartbeatMs = Math.max(250, options.heartbeatMs ?? 1000);

  let snapshot: SessionSnapshot<TState> = options.initialSnapshot;
  let awaitingSnapshot = false;
  let snapshotAttempts = 0;
  let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let hasReceivedOwnerSnapshot = options.isOwner;
  let lastPublish = now();
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  const pendingInputs: { action: TAction; senderId: PlayerId }[] = [];
  const lastSequenceBySender = new Map<PlayerId, number>();
  let outgoingSequence = 0;
  const listeners = new Set<(next: SessionSnapshot<TState>) => void>();
  const synchronizationListeners = new Set<(syncing: boolean) => void>();
  let syncing = !options.isOwner;

  const publishSynchronization = () => {
    synchronizationListeners.forEach((listener) => listener(syncing));
  };

  const diagnose = (code: string, level: "warning" | "error", details?: Record<string, unknown>) =>
    options.onDiagnostic?.({ code, level, details });

  const createEnvelope = <TPayload,>(type: string, payload: TPayload): GameEnvelope<TPayload> => {
    outgoingSequence += 1;
    return {
      protocolVersion: 1,
      sessionId: snapshot.sessionId,
      messageId: `${options.localPlayerId}:${outgoingSequence}`,
      sequence: outgoingSequence,
      senderId: options.localPlayerId,
      type,
      payload,
      sentAt: now(),
    };
  };

  const snapshotMessage = (): SnapshotMessage<TState> => ({
    revision: snapshot.revision,
    ownerId: snapshot.ownerId,
    state: snapshot.state,
  });

  const publish = (next: SessionSnapshot<TState>) => {
    snapshot = next;
    lastPublish = now();
    if (options.isOwner) {
      const sent = options.transport.sendReliable(
        createEnvelope(SNAPSHOT, snapshotMessage()),
        undefined,
      );
      if (!sent) diagnose("transport.send_failed", "warning", { reason: "snapshot_broadcast" });
    }
    listeners.forEach((listener) => listener(snapshot));
  };

  const replySnapshot = (target: PlayerId) => {
    options.transport.sendReliable(
      createEnvelope(SNAPSHOT, snapshotMessage()),
      [target],
    );
  };

  const applyDiscrete = (action: TAction, senderId: PlayerId): boolean => {
    if (!options.isOwner || snapshot.ownerId !== options.localPlayerId) return false;
    const next = options.applyAction(snapshot.state, action, senderId, now());
    if (next === null) {
      diagnose("session.action_rejected", "warning", { senderId });
      return false;
    }
    publish({
      sessionId: snapshot.sessionId,
      revision: snapshot.revision + 1,
      ownerId: snapshot.ownerId,
      state: next,
    });
    return true;
  };

  const receive = (message: GameEnvelope) => {
    if (disposed) return;
    if (message.sessionId !== snapshot.sessionId) {
      diagnose("session.snapshot_rejected", "warning", { reason: "session_mismatch" });
      return;
    }
    const lastSequence = lastSequenceBySender.get(message.senderId) ?? -1;
    const isRecovery = message.type === SNAPSHOT && awaitingSnapshot;
    if (message.type !== SNAPSHOT_REQUEST && !isRecovery && message.sequence <= lastSequence) {
      diagnose("session.message_rejected", "warning", { reason: "stale_sequence", type: message.type });
      return;
    }
    if (message.sequence > lastSequence) lastSequenceBySender.set(message.senderId, message.sequence);

    if (message.type === SNAPSHOT_REQUEST) {
      if (!options.isOwner || message.senderId === options.localPlayerId) return;
      replySnapshot(message.senderId);
      return;
    }

    if (message.type === ACTION) {
      if (!options.isOwner) return;
      if (!options.isAction(message.payload)) return;
      if (options.isInputAction(message.payload)) {
        pendingInputs.push({ action: message.payload, senderId: message.senderId });
        return;
      }
      applyDiscrete(message.payload, message.senderId);
      return;
    }

    if (message.type === SNAPSHOT) {
      if (options.isOwner) {
        diagnose("session.snapshot_rejected", "warning", { reason: "owner_cannot_apply_snapshot" });
        return;
      }
      if (message.senderId !== snapshot.ownerId) {
        diagnose("session.snapshot_rejected", "warning", { reason: "unauthorized_sender" });
        return;
      }
      const incoming = message.payload as SnapshotMessage<TState> | null;
      if (
        !incoming ||
        typeof incoming.revision !== "number" ||
        incoming.revision < 0 ||
        !options.isState(incoming.state)
      ) {
        diagnose("session.snapshot_rejected", "warning", { reason: "invalid_payload" });
        return;
      }
      if (incoming.ownerId !== snapshot.ownerId) {
        diagnose("session.snapshot_rejected", "warning", { reason: "owner_mismatch" });
        return;
      }
      if (incoming.revision <= snapshot.revision && !awaitingSnapshot) {
        diagnose("session.snapshot_rejected", "warning", { reason: "stale_revision" });
        return;
      }
      const next: SessionSnapshot<TState> = {
        sessionId: snapshot.sessionId,
        revision: incoming.revision,
        ownerId: snapshot.ownerId,
        state: incoming.state,
      };
      awaitingSnapshot = false;
      syncing = false;
      snapshotAttempts = 0;
      if (snapshotTimer !== null) clearTimeout(snapshotTimer);
      snapshotTimer = null;
      hasReceivedOwnerSnapshot = true;
      publish(next);
      publishSynchronization();
    }
  };

  const scheduleSnapshotRequest = () => {
    if (disposed || !awaitingSnapshot) return;
    snapshotTimer = setTimeout(() => {
      snapshotTimer = null;
      if (disposed || !awaitingSnapshot) return;
      if (snapshotAttempts >= 3) {
        awaitingSnapshot = false;
        syncing = false;
        publishSynchronization();
        diagnose("session.snapshot_timeout", "error", { attempts: snapshotAttempts });
        return;
      }
      const sent = options.transport.sendReliable(
        createEnvelope(SNAPSHOT_REQUEST, { knownRevision: snapshot.revision }),
        [snapshot.ownerId],
      );
      if (!sent) {
        awaitingSnapshot = false;
        syncing = false;
        publishSynchronization();
        diagnose("session.snapshot_retry", "error", { reason: "send_failed" });
        return;
      }
      snapshotAttempts += 1;
      scheduleSnapshotRequest();
    }, 3000);
  };

  const tick = () => {
    if (disposed || !options.isOwner) return;
    const current = now();
    if (pendingInputs.length === 0) {
      if ((options.shouldHeartbeat?.(snapshot.state) ?? false) && current - lastPublish >= heartbeatMs) {
        publish({ ...snapshot, revision: snapshot.revision + 1 });
      }
      return;
    }
    if (current - lastPublish < publishIntervalMs) return;
    const items = pendingInputs.splice(0);
    const next = options.stepInputs(snapshot.state, items, current);
    publish({
      sessionId: snapshot.sessionId,
      revision: snapshot.revision + 1,
      ownerId: snapshot.ownerId,
      state: next,
    });
  };

  const unsubscribe = options.transport.subscribe(receive);

  return {
    getSnapshot() {
      return snapshot;
    },
    dispatch(action: TAction) {
      if (disposed || !options.isAction(action)) return;
      if (options.isOwner) {
        if (options.isInputAction(action)) pendingInputs.push({ action, senderId: options.localPlayerId });
        else applyDiscrete(action, options.localPlayerId);
        return;
      }
      try {
        if (!options.transport.sendReliable(createEnvelope(ACTION, action), [snapshot.ownerId])) {
          diagnose("transport.send_failed", "warning", { reason: "action_dispatch" });
        }
      } catch {
        diagnose("transport.send_failed", "warning", { reason: "action_dispatch" });
      }
    },
    dispatchLocal(action: TAction) {
      if (!options.isOwner) return;
      applyDiscrete(action, options.localPlayerId);
    },
    requestSnapshot() {
      if (disposed) return false;
      if (snapshot.ownerId === options.localPlayerId) {
        hasReceivedOwnerSnapshot = true;
        return true;
      }
      if (awaitingSnapshot) return true;
      awaitingSnapshot = true;
      syncing = true;
      publishSynchronization();
      snapshotAttempts = 1;
      const sent = options.transport.sendReliable(
        createEnvelope(SNAPSHOT_REQUEST, { knownRevision: snapshot.revision }),
        [snapshot.ownerId],
      );
      if (!sent) {
        awaitingSnapshot = false;
        syncing = false;
        publishSynchronization();
        diagnose("session.snapshot_retry", "error", { reason: "initial_send_failed" });
        return false;
      }
      scheduleSnapshotRequest();
      return true;
    },
    isSynchronized() {
      return hasReceivedOwnerSnapshot;
    },
    isSynchronizing() {
      return syncing;
    },
    start() {
      if (disposed || tickTimer !== null) return;
      if (options.isOwner) tickTimer = setInterval(tick, 1000 / 60);
    },
    tick() {
      tick();
    },
    stop() {
      if (tickTimer !== null) clearInterval(tickTimer);
      tickTimer = null;
    },
    subscribe(listener: (next: SessionSnapshot<TState>) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeSynchronization(listener: (syncing: boolean) => void) {
      synchronizationListeners.add(listener);
      return () => synchronizationListeners.delete(listener);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      if (tickTimer !== null) clearInterval(tickTimer);
      if (snapshotTimer !== null) clearTimeout(snapshotTimer);
      tickTimer = null;
      snapshotTimer = null;
      awaitingSnapshot = false;
      syncing = false;
      pendingInputs.length = 0;
      lastSequenceBySender.clear();
      publishSynchronization();
      listeners.clear();
      synchronizationListeners.clear();
    },
  };
}

export type MultiplayerSession<TState, TAction> = ReturnType<typeof createSession<TState, TAction>>;