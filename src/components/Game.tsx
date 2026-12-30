/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef } from "react";
import {
  H,
  PW,
  W,
  meters,
  type Camera,
  type PlayerState,
  type World,
} from "../utils/world";
import { useMultiplayerGame } from "../hooks/useMultiplayer";
import { useGameStore } from "../store/gameStore";

interface MPStateLike {
  phase: "lobby" | "playing" | "paused" | "over";
  world: World | null;
  seats: { id: string; seat: number; ready: boolean }[];
  result: { winner: string | null; reason: string; heights: Record<string, number> } | null;
  epoch: number;
}

interface DrawPlayer {
  player: PlayerState;
  color: string;
  accent: string;
  label: string;
  isYou: boolean;
}

function interpolatePlayers(from: World | null, to: World | null, alpha: number): PlayerState[] {
  if (!from || !to) return to?.players ?? from?.players ?? [];
  const result: PlayerState[] = [];
  for (const toPlayer of to.players) {
    const fromPlayer = from.players.find((entry) => entry.seat === toPlayer.seat);
    if (!fromPlayer) {
      result.push(toPlayer);
      continue;
    }
    result.push({
      ...toPlayer,
      x: fromPlayer.x + (toPlayer.x - fromPlayer.x) * alpha,
      y: fromPlayer.y + (toPlayer.y - fromPlayer.y) * alpha,
      maxHeight: Math.max(fromPlayer.maxHeight, toPlayer.maxHeight),
    });
  }
  return result;
}

function shortName(id: string): string {
  const match = id.match(/-(\d+)$/);
  return match ? `Guest ${match[1]}` : id.slice(0, 6);
}

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<MPStateLike | null>(null);
  const prevRef = useRef<{ state: MPStateLike; t: number } | null>(null);
  const lastSnapshotTimeRef = useRef(0);
  const namesRef = useRef<Map<string, string>>(new Map());
  const inputRef = useRef({ left: false, right: false, touchX: null as number | null });
  const mutedRef = useRef(false);

  const {
    snapshot,
    self,
    roster,
    connection,
    synchronized,
    syncing,
    isOwner,
    dispatch,
    setInput,
  } = useMultiplayerGame();

  const muted = useGameStore((state) => state.muted);
  const toggleMuted = useGameStore((state) => state.toggleMuted);

  const names = new Map<string, string>();
  if (self) names.set(self.id, "You");
  for (const entry of roster) if (!names.has(entry.id)) names.set(entry.id, shortName(entry.id));

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    const names = new Map<string, string>();
    if (self) names.set(self.id, "You");
    for (const entry of roster) if (!names.has(entry.id)) names.set(entry.id, shortName(entry.id));
    namesRef.current = names;
  }, [self, roster]);

  useEffect(() => {
    if (!snapshot) return;
    prevRef.current = snapshotRef.current
      ? { state: snapshotRef.current, t: lastSnapshotTimeRef.current }
      : null;
    lastSnapshotTimeRef.current = performance.now();
    snapshotRef.current = snapshot as unknown as MPStateLike;
  }, [snapshot]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const fitDPR = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fitDPR();
    window.addEventListener("resize", fitDPR);

    if (!ctx.roundRect) {
      (CanvasRenderingContext2D.prototype as any).roundRect = function (
        x: number,
        y: number,
        w: number,
        h: number,
        r: number,
      ) {
        r = Math.min(r, w / 2, h / 2);
        this.moveTo(x + r, y);
        this.arcTo(x + w, y, x + w, y + h, r);
        this.arcTo(x + w, y + h, x, y + h, r);
        this.arcTo(x, y + h, x, y, r);
        this.closePath();
        return this;
      };
    }

    const blip = (frequency: number, duration = 0.06, volume = 0.06) => {
      if (mutedRef.current) return;
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        const ac = (window as any).__ac || ((window as any).__ac = new AC());
        if (ac.state === "suspended") ac.resume();
        const oscillator = ac.createOscillator();
        const gain = ac.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(volume, ac.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
        oscillator.connect(gain);
        gain.connect(ac.destination);
        oscillator.start();
        oscillator.stop(ac.currentTime + duration);
      } catch {
        // Audio is optional.
      }
    };

    const drawBackground = (world: World | null) => {
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#2d4a5e");
      sky.addColorStop(1, "#16222c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      if (!world) return;
      const t = Math.min(1, world.maxHeight / 3000);
      const sky2 = ctx.createLinearGradient(0, 0, 0, H);
      sky2.addColorStop(0, `hsl(${205 - t * 25}, ${72 - t * 20}%, ${72 - t * 26}%)`);
      sky2.addColorStop(1, `hsl(${195 - t * 30}, ${58 - t * 18}%, ${88 - t * 34}%)`);
      ctx.fillStyle = sky2;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(255,255,255,.28)";
      for (let i = 0; i < 26; i++) {
        const px = (i * 173) % W;
        let py = (i * 97 - world.camera.y * 0.35) % (H + 40);
        if (py < 0) py += H + 40;
        ctx.beginPath();
        ctx.arc(px, py, 1.6 + (i % 3) * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawPlatforms = (world: World) => {
      for (const platform of world.platforms) {
        if (platform.dead) continue;
        const sy = platform.y - world.camera.y;
        if (sy < -40 || sy > H + 40) continue;
        let base = "#7cb342";
        let top = "#aed581";
        if (platform.type === "moving") {
          base = "#4db6ac";
          top = "#80cbc4";
        }
        if (platform.type === "fragile") {
          base = "#c9a86a";
          top = "#e0c894";
        }
        if (platform.type === "spring") {
          base = "#8d6e63";
          top = "#bcaaa4";
        }
        if (platform.type === "spring") {
          const coil = 6 + (1 - platform.springT) * 4;
          ctx.strokeStyle = "#ffd76e";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(platform.x + PW / 2 - 8, sy);
          ctx.lineTo(platform.x + PW / 2 + 8, sy - coil);
          ctx.stroke();
        }
        ctx.fillStyle = base;
        ctx.beginPath();
        (ctx as any).roundRect(platform.x, sy, PW, 14, 7);
        ctx.fill();
        ctx.fillStyle = top;
        ctx.beginPath();
        (ctx as any).roundRect(platform.x + 3, sy + 2, PW - 6, 4, 2);
        ctx.fill();
        if (platform.type === "fragile") {
          ctx.strokeStyle = "rgba(90,60,20,.75)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(platform.x + PW * 0.3, sy + 2);
          ctx.lineTo(platform.x + PW * 0.4, sy + 12);
          ctx.moveTo(platform.x + PW * 0.66, sy + 3);
          ctx.lineTo(platform.x + PW * 0.58, sy + 12);
          ctx.stroke();
        }
        if (platform.type === "moving") {
          ctx.fillStyle = "rgba(255,255,255,.7)";
          ctx.font = "9px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("◀ ▶", platform.x + PW / 2, sy + 11);
        }
      }
    };

    const drawAnt = (entry: DrawPlayer, camera: Camera) => {
      const { player } = entry;
      const sy = player.y - camera.y;
      ctx.save();
      ctx.translate(player.x, sy);
      ctx.scale(2 - player.squash, player.squash);
      ctx.scale(player.facing, 1);
      ctx.strokeStyle = "#3a2a1e";
      ctx.lineWidth = 1.8;
      const wob = Math.sin(performance.now() / 3) * 1.6;
      ctx.beginPath();
      ctx.moveTo(2, 5);
      ctx.lineTo(7, 9 + wob);
      ctx.moveTo(-2, 6);
      ctx.lineTo(-3, 10 - wob);
      ctx.moveTo(-6, 6);
      ctx.lineTo(-10, 9 + wob);
      ctx.stroke();
      ctx.fillStyle = entry.color;
      ctx.beginPath();
      ctx.ellipse(-8, 1, 8, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#3a2a1e";
      ctx.lineWidth = 1.8;
      for (let s = -1; s <= 1; s++) {
        ctx.beginPath();
        ctx.moveTo(-8 + s * 3.6, -5);
        ctx.lineTo(-8 + s * 3.6, 7);
        ctx.stroke();
      }
      ctx.fillStyle = entry.accent;
      ctx.beginPath();
      ctx.ellipse(3, 0, 6, 5.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3a2a1e";
      ctx.beginPath();
      ctx.arc(11, -1, 5.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(13, -6);
      ctx.quadraticCurveTo(17, -12, 21, -10);
      ctx.moveTo(11, -7);
      ctx.quadraticCurveTo(12, -14, 16, -15);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(13, -2, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(13.8, -2, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const labelY = sy - 34;
      if (labelY > -20 && labelY < H + 20) {
        ctx.font = "700 11px -apple-system, sans-serif";
        ctx.textAlign = "center";
        const text = `${entry.label}${entry.isYou ? " (you)" : ""}`;
        const width = ctx.measureText(text).width + 12;
        ctx.fillStyle = "rgba(15,30,40,.75)";
        ctx.beginPath();
        (ctx as any).roundRect(player.x - width / 2, labelY - 11, width, 16, 8);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(text, player.x, labelY);
      }
    };

    const draw = () => {
      const current = snapshotRef.current;
      if (!current) return;
      const world = current?.world ?? null;
      drawBackground(world);
      if (!world) {
        ctx.fillStyle = "rgba(15,30,40,.45)";
        ctx.fillRect(0, 0, W, H);
        return;
      }
      drawPlatforms(world);
      for (const particle of world.particles) {
        ctx.globalAlpha = Math.max(0, particle.life);
        ctx.fillStyle = particle.color;
        ctx.fillRect(particle.x, particle.y - world.camera.y, particle.size, particle.size);
      }
      ctx.globalAlpha = 1;

      let players = world.players;
      if (prevRef.current && prevRef.current.state.epoch === current.epoch) {
        const alpha = Math.min(1, (performance.now() - prevRef.current.t) / 33);
        if (alpha > 0 && alpha < 1) {
          players = interpolatePlayers(prevRef.current.state.world, world, alpha);
        }
      }
      const drawn: DrawPlayer[] = players.map((player) => ({
        player,
        color: player.seat === 1 ? "#ffd76e" : "#7cc7ff",
        accent: player.seat === 1 ? "#c9a227" : "#2f7fb5",
        label: namesRef.current.get(player.id) ?? shortName(player.id),
        isYou: player.id === self?.id,
      }));
      for (const entry of drawn) drawAnt(entry, world.camera);
    };

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      try {
        draw();
      } catch (error) {
        console.error(error);
      }
    };
    raf = requestAnimationFrame(loop);

    const sendInput = () => {
      setInput({ ...inputRef.current });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "ArrowLeft" || event.code === "KeyA") {
        inputRef.current = { ...inputRef.current, left: true };
        sendInput();
        event.preventDefault();
      }
      if (event.code === "ArrowRight" || event.code === "KeyD") {
        inputRef.current = { ...inputRef.current, right: true };
        sendInput();
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "ArrowLeft" || event.code === "KeyA") {
        inputRef.current = { ...inputRef.current, left: false };
        sendInput();
        event.preventDefault();
      }
      if (event.code === "ArrowRight" || event.code === "KeyD") {
        inputRef.current = { ...inputRef.current, right: false };
        sendInput();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const pointerX = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return ((event.clientX - rect.left) / rect.width) * W;
    };
    const canControl = () => {
      const current = snapshotRef.current;
      return (
        !!current &&
        current.phase === "playing" &&
        current.seats.some((entry) => entry.id === self?.id)
      );
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!canControl()) return;
      inputRef.current = { ...inputRef.current, touchX: pointerX(event) };
      sendInput();
      blip(660, 0.04, 0.04);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!canControl()) return;
      inputRef.current = { ...inputRef.current, touchX: pointerX(event) };
      sendInput();
    };
    const onPointerUp = () => {
      inputRef.current = { ...inputRef.current, touchX: null };
      sendInput();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fitDPR);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
      }, [self?.id, setInput]);

  const players = snapshot?.world?.players ?? [];
  const heights = players.map((player) => ({ id: player.id, meters: meters(player.maxHeight) }));
  const leader = [...heights].sort((a, b) => b.meters - a.meters)[0];
  const phase = snapshot?.phase ?? "lobby";
  const mySeat = snapshot?.seats.find((entry) => entry.id === self?.id) ?? null;
  const bothReady = snapshot?.seats.length === 2 && snapshot.seats.every((entry) => entry.ready);
  const startReason =
    phase !== "lobby"
      ? "Game in progress"
      : !snapshot
        ? "Connecting"
        : snapshot.seats.length < 2
          ? "Waiting for opponent"
          : snapshot.seats.some((entry) => !entry.ready)
            ? "Waiting for both to ready"
            : null;

  return (
    <div
      className="wrap"
      id="wrap"
      ref={wrapRef}
      style={{
        width: "min(520px, 100%, max(200px, calc((100svh - 32px) * .656)))",
      }}
    >
      <canvas ref={canvasRef} width={W} height={H} />
      <div className="hud">
        <div className="hud-item">
          <small>YOU</small>
          <span>{mySeat && snapshot?.world ? meters(snapshot.world.players.find((player) => player.seat === mySeat.seat)?.maxHeight ?? 0) : 0}</span> m
        </div>
        <div className="hud-item accent">
          <small>LEADER</small>
          <span>{leader ? leader.meters : 0}</span> m
        </div>
      </div>
      <button id="mute-btn" title="Toggle sound" onClick={toggleMuted}>
        {muted ? "🔇" : "🔊"}
      </button>

      {!self ? (
        <div className="overlay">
          <div className="title">
            <span>ANT JUMP</span>
            <span className="sub">MUST RUN INSIDE FREETALK</span>
          </div>
          <div className="tip">Open this app from a Free4Talk room to play.</div>
        </div>
      ) : connection === "host-lost" ? (
        <div className="overlay">
          <div className="icon-big">⚠️</div>
          <div className="title">
            <span>HOST LOST</span>
            <span className="sub">THE OWNER LEFT THE ROOM</span>
          </div>
          <div className="tip">This round cannot continue. Ask the owner to reopen the room.</div>
        </div>
      ) : !synchronized ? (
        <div className="overlay">
          <div className="icon-big">🐜</div>
          <div className="title">
            <span>{syncing ? "CONNECTING" : "JOINING"}</span>
            <span className="sub">{isOwner ? "STARTING THE ROOM" : "WAITING FOR THE OWNER"}</span>
          </div>
        </div>
      ) : phase === "lobby" ? (
        <div className="overlay">
          <div className="title">
            <span>ANT JUMP</span>
            <span className="sub">LOBBY</span>
          </div>
          <div className="roster">
            {roster.map((entry) => {
              const seat = snapshot?.seats.find((item) => item.id === entry.id);
              return (
                <div key={entry.id} className="roster-row">
                  <span>{names.get(entry.id) ?? shortName(entry.id)}</span>
                  <span className="badge">
                    {seat ? `Seat ${seat.seat}` : entry.role === "OWNER" ? "Host" : "Spectator"}
                    {entry.id === self?.id ? " · you" : ""}
                    {seat && seat.ready ? " · ready" : ""}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="btn-row">
            {mySeat ? (
              <button className="btn-primary" onClick={() => dispatch({ type: "READY" })}>
                {mySeat.ready ? "CANCEL READY" : "READY"}
              </button>
            ) : null}
            {isOwner && mySeat ? (
              <button
                className="btn-primary"
                disabled={!bothReady || !mySeat.ready}
                title={startReason ?? ""}
                onClick={() => dispatch({ type: "START" })}
              >
                START
              </button>
            ) : null}
          </div>
          <div className="tip">
            {mySeat
              ? bothReady
                ? "The owner can start."
                : "Both players must ready up."
              : "You are spectating until a seat opens."}
          </div>
        </div>
      ) : phase === "paused" ? (
        <div className="overlay">
          <div className="icon-big">⏸</div>
          <div className="title">
            <span>PAUSED</span>
            <span className="sub">{isOwner ? "RESUME WHEN READY" : "THE OWNER PAUSED THE ROUND"}</span>
          </div>
          {isOwner ? (
            <div className="btn-row">
              <button className="btn-primary" onClick={() => dispatch({ type: "RESUME" })}>
                RESUME
              </button>
            </div>
          ) : null}
        </div>
      ) : phase === "over" && snapshot?.result ? (
        <div className="overlay">
          <div className="medal">{snapshot.result.winner ? "🏆" : "🤝"}</div>
          <div className="score-final">
            {snapshot.result.winner
              ? names.get(snapshot.result.winner) ?? shortName(snapshot.result.winner)
              : "DRAW"}
          </div>
          <div className="roster">
            {snapshot.world?.players.map((player) => (
              <div key={player.id} className="roster-row">
                <span>{names.get(player.id) ?? shortName(player.id)}</span>
                <span>{meters(player.maxHeight)} m</span>
              </div>
            ))}
          </div>
          <div className="tip">
            Reason: {snapshot.result.reason === "cap" ? "round cap reached" : "both players fell"}
          </div>
          {isOwner ? (
            <div className="btn-row">
              <button className="btn-primary" onClick={() => dispatch({ type: "REMATCH" })}>
                REMATCH
              </button>
              <button className="btn-ghost" onClick={() => dispatch({ type: "LOBBY" })}>
                BACK TO LOBBY
              </button>
            </div>
          ) : (
            <div className="tip">Waiting for the host to start the next round.</div>
          )}
        </div>
      ) : null}

      <div className="phase-badge">
        {phase === "playing" ? "PLAYING" : phase === "paused" ? "PAUSED" : phase === "over" ? "RESULTS" : "LOBBY"}
        {isOwner ? " · HOST" : ""}
      </div>
    </div>
  );
}