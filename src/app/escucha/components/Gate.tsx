"use client";

import { useEffect, useRef, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { unlock } from "../actions";

const two = (n: number) => String(n).padStart(2, "0");

function clock(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return { days, time: `${two(hours)}:${two(minutes)}:${two(seconds % 60)}` };
}

export default function Gate({ until }: { until: string }) {
  // Unknown until mounted: the server's clock would not match the phone's.
  const [left, setLeft] = useState<number | null>(null);
  const [failed, submit] = useFormState(unlock, 0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const end = Date.parse(until);
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const ms = end - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      // Wake just after each second changes.
      if (ms > 0) timer = setTimeout(tick, (ms % 1000) + 5);
    };
    const refresh = () => {
      clearTimeout(timer);
      tick();
    };
    tick();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [until]);

  useEffect(() => {
    if (failed && input.current) input.current.value = "";
  }, [failed]);

  const { days, time } = clock(left ?? 0);

  return (
    <main className="escucha-root escucha-gate" data-ready={left !== null}>
      {left === 0 ? (
        <>
          <h1 className="escucha-birthday">Feliz cumpleaños</h1>
          {/* The key restarts the shake on every failed attempt. */}
          <form action={submit} className="escucha-form" key={failed} data-failed={failed > 0}>
            <input
              ref={input}
              name="password"
              type="text"
              required
              placeholder={failed ? "prueba otra vez" : "contraseña"}
              aria-label="Contraseña"
              aria-invalid={failed > 0}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
            />
            <Enter />
          </form>
        </>
      ) : (
        <div className="escucha-countdown" role="timer" aria-label="Cuenta atrás">
          {days > 0 && <span className="escucha-days">{days === 1 ? "1 día" : `${days} días`}</span>}
          <span className="escucha-clock">
            {time.split("").map((character, i) => (
              <span key={i} data-colon={character === ":"}>
                {character}
              </span>
            ))}
          </span>
        </div>
      )}
    </main>
  );
}

function Enter() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" aria-label="Entrar" disabled={pending}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4.5 12.4 C9 11.7 14 12 19 12.1 M13.4 6.2 C15.4 8.3 17 10 19.3 12.1 C17.3 13.8 15.2 15.9 13.6 18" />
      </svg>
    </button>
  );
}
