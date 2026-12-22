"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createWindowScene, type WindowScene } from "../scene/windowScene";

type CanvasState = "loading" | "on" | "off";

export default function WindowPlayer({ src }: { src: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const sceneRef = useRef<WindowScene | null>(null);
  const tapRef = useRef({ x: 0.5, y: 0.5 });
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const [canvas, setCanvas] = useState<CanvasState>("loading");
  const [playing, setPlaying] = useState(false);

  // iPhones lock the screen after 30 s without a touch, even with audio on.
  const holdScreen = useCallback(async () => {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (audioRef.current?.paused) lock.release();
      else wakeLockRef.current = lock;
    } catch {
      // Refused (low battery, for instance): the music simply carries on.
    }
  }, []);

  const releaseScreen = useCallback(() => {
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
  }, []);

  useEffect(() => {
    const el = canvasRef.current;
    const audio = audioRef.current;
    if (!el || !audio) return;

    const scene = createWindowScene(el, () => audio.currentTime);
    sceneRef.current = scene;
    setCanvas(scene ? "on" : "off");

    const onVisible = () => {
      if (document.visibilityState === "visible" && !audio.paused) holdScreen();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      releaseScreen();
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [holdScreen, releaseScreen]);

  const start = (event: React.MouseEvent<HTMLButtonElement>) => {
    const audio = audioRef.current;
    if (!audio || !audio.paused) return;

    // Keyboard and assistive tech report a click at (0, 0).
    if (event.detail > 0) {
      tapRef.current = {
        x: event.clientX / window.innerWidth,
        y: event.clientY / window.innerHeight,
      };
    }

    // play() has to be called synchronously inside the tap or Safari blocks it.
    audio.play().catch(() => setPlaying(false));

    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: "Escucha" });
    }
  };

  // The scene follows the audio element, not the tap, so both start together
  // even if the first bytes take a moment to arrive.
  const onPlaying = () => {
    setPlaying(true);
    sceneRef.current?.start(tapRef.current);
    if (!wakeLockRef.current || wakeLockRef.current.released) holdScreen();
  };

  const onStopped = () => {
    setPlaying(false);
    sceneRef.current?.stop();
    releaseScreen();
  };

  const wipe = (event: React.PointerEvent, begin: boolean) => {
    if (!begin && event.buttons === 0) return;
    sceneRef.current?.wipe(event.clientX, event.clientY, event.pointerId, begin);
  };

  return (
    <main
      className="escucha-root"
      data-canvas={canvas}
      data-playing={playing}
      onContextMenu={(event) => event.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className="escucha-canvas"
        aria-hidden="true"
        onPointerDown={(event) => wipe(event, true)}
        onPointerMove={(event) => wipe(event, false)}
        onPointerUp={(event) => sceneRef.current?.lift(event.pointerId)}
        onPointerCancel={(event) => sceneRef.current?.lift(event.pointerId)}
      />
      <button type="button" className="escucha-play" aria-label="Reproducir" onClick={start}>
        <svg viewBox="0 0 104 104" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
          <circle cx="52" cy="52" r="48" />
          <path d="M43 34 L72 52 L43 70 Z" strokeLinejoin="round" />
        </svg>
      </button>
      <audio
        ref={audioRef}
        src={src}
        preload="auto"
        onPlaying={onPlaying}
        onPause={onStopped}
        onEnded={onStopped}
      />
    </main>
  );
}
