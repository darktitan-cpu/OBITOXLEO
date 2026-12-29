/**
 * VaultKeypad — OBITO X LEO branded PIN vault.
 *
 * Integrated from the user's VaultKeypad.html upload (3D hexagon keypad,
 * erase key, glowing PIN display, scan-line screen) and restyled to the
 * site theme: dark-blue glassmorphism, pill/glass keys, cyan glow.
 *
 * Behaviour: 4-digit PIN pad. Default PIN is 9191 (from the upload) —
 * change VAULT_PIN below. On correct PIN it calls onUnlock(); on wrong
 * PIN it shakes and resets. Physical keyboard (0-9, Backspace) works too.
 * Rendered as a full-screen lock overlay until unlocked.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";

/** Change this to your own 4-digit PIN. */
const VAULT_PIN = "9191";

type Props = {
  onUnlock: () => void;
  brand?: string;
};

export default function VaultKeypad({ onUnlock, brand = "OBITO X LEO" }: Props) {
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<"idle" | "ok" | "no">("idle");
  const busyRef = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);

  const click = useCallback(() => {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioRef.current = audioRef.current || new AC();
      const ctx = audioRef.current;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime;
      o.type = "square";
      o.frequency.value = 1500;
      g.gain.setValueAtTime(0.03, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.025);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.03);
    } catch {
      /* audio unavailable — ignore */
    }
  }, []);

  const press = useCallback(
    (k: string) => {
      if (busyRef.current) return;
      const next = (typed + k).slice(0, 4);
      setTyped(next);
      click();
      if (next.length < 4) return;
      const ok = next === VAULT_PIN;
      busyRef.current = true;
      setState(ok ? "ok" : "no");
      window.setTimeout(() => {
        setTyped("");
        busyRef.current = false;
        setState("idle");
        if (ok) onUnlock();
      }, ok ? 900 : 1200);
    },
    [typed, click, onUnlock],
  );

  const erase = useCallback(() => {
    if (busyRef.current) return;
    setTyped((v) => v.slice(0, -1));
    click();
  }, [click]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Backspace") erase();
      else if (/^[0-9]$/.test(e.key)) press(e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, erase]);

  const msg =
    state === "ok" ? "Access granted" : state === "no" ? "Wrong PIN" : "Enter PIN";
  const glow =
    state === "ok" ? "#14b56a" : state === "no" ? "#e5484d" : "#35d6ff";
  const dots = "●".repeat(typed.length) + "○".repeat(4 - typed.length);

  const keys: { label: string; action: () => void; span?: boolean }[] = [
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => ({
      label: k,
      action: () => press(k),
    })),
    { label: "0", action: () => press("0"), span: true },
    { label: "⌫", action: erase },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#020617]/90 px-4 py-8 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="OBITO X LEO vault lock"
    >
      <style>{`
        @keyframes vault-shake { 25%{transform:translateX(-7px)} 75%{transform:translateX(7px)} }
        @keyframes vault-scan { to { top: 100%; } }
        .vault-hex {
          clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);
          background: linear-gradient(160deg, #2b6ea8, #0d2a4d 55%, #06162b);
          box-shadow: inset 0 0 22px rgba(53,214,255,0.18);
          filter: drop-shadow(0 7px 0 #04101f) drop-shadow(0 9px 8px rgba(0,0,0,0.6));
          transition: transform .08s, filter .08s;
        }
        .vault-hex:active { transform: translateY(6px); filter: drop-shadow(0 1px 0 #04101f); }
        .vault-screen::after {
          content:""; position:absolute; left:0; right:0; top:0; height:2px;
          animation: vault-scan 3s ease-in-out infinite alternate; opacity:.5;
        }
        .vault-shake { animation: vault-shake .35s 2; }
        @media (prefers-reduced-motion: reduce) {
          .vault-screen::after, .vault-shake { animation: none !important; }
        }
      `}</style>

      <main
        className={`w-full max-w-[380px] select-none text-center ${state === "no" ? "vault-shake" : ""}`}
        style={{ perspective: "800px" }}
      >
        {/* Brand header */}
        <div className="mb-5">
          <div className="flex items-center justify-center gap-2 text-sky-300">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span className="text-[13px] font-bold uppercase tracking-[0.35em]">
              {brand}
            </span>
          </div>
          <p className="mt-2 text-[11px] uppercase tracking-[0.25em] text-slate-500">
            Secure vault · Amaterasu chamber
          </p>
        </div>

        {/* PIN screen */}
        <div
          className="vault-screen relative overflow-hidden border bg-[rgba(30,120,210,0.14)] px-5 py-5 backdrop-blur-2xl"
          style={{
            borderColor: glow,
            boxShadow: `inset 0 0 34px ${glow}59, 0 0 34px ${glow}40`,
            clipPath:
              "polygon(22px 0,100% 0,100% calc(100% - 22px),calc(100% - 22px) 100%,0 100%,0 22px)",
            transform: "rotateX(8deg)",
          }}
        >
          <div
            role="status"
            className="text-[15px] font-semibold uppercase tracking-[0.24em]"
            style={{ color: glow, textShadow: `0 0 10px ${glow}` }}
          >
            {msg}
          </div>
          <div
            aria-label={`${typed.length} of 4 digits entered`}
            className="mt-3 text-[34px] leading-none tracking-[0.35em]"
            style={{ color: glow, textShadow: `0 0 12px ${glow}` }}
          >
            {dots}
          </div>
          <p className="mt-3 text-[12px] text-slate-400">
            {state === "ok"
              ? "Opening the chamber…"
              : state === "no"
                ? "Try again"
                : "Enter your 4-digit PIN to open"}
          </p>
        </div>

        {/* Keypad */}
        <div
          className="mt-6 grid grid-cols-3 justify-items-center gap-3"
          style={{ transform: "rotateX(12deg)", transformStyle: "preserve-3d" }}
        >
          {keys.map((key) => (
            <button
              key={key.label}
              type="button"
              onClick={key.action}
              aria-label={key.label === "⌫" ? "Erase" : `Digit ${key.label}`}
              className={`vault-hex flex h-[68px] w-[76px] items-center justify-center font-mono text-[26px] font-light text-slate-100 outline-none focus-visible:bg-sky-400 focus-visible:text-[#02101f] ${
                key.span ? "col-start-2" : ""
              }`}
            >
              {key.label}
            </button>
          ))}
        </div>

        <p className="mt-6 text-[12px] text-slate-500">
          @OBITO X LEO 2026
        </p>
      </main>
    </div>
  );
}
