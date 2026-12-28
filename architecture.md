# Architecture — Kamran Personal Site

## Design (user-confirmed theme)
- **Theme:** Dark blue glassmorphism, pill-styled buttons, Apple-inspired design. REMEMBER for all future pages.
- **Design Movement:** Apple / iOS glass — translucent frosted panels over deep navy, soft glows, generous spacing, SF-like clean typography.
- **Core Principles:** 1) Deep dark-blue base with luminous blue/cyan glows. 2) Frosted glass cards (backdrop-blur, white/10 borders). 3) Everything interactive is a pill (rounded-full). 4) Calm, premium, uncluttered.
- **Color Philosophy:** Midnight navy `#020617 → #0a1628` background; electric blue `#3b82f6` + cyan `#22d3ee` accents; white text. Signature brand color: electric blue glow.
- **Layout Paradigm:** Single centered column, large hero type, stacked glass sections. No harsh grids.
- **Signature Elements:** Glass pill buttons/inputs, gradient glow orbs behind glass, subtle 0/1 ASCII field texture at low opacity.
- **Wordmark:** Particle title "OBITO X LEO" — OBITO/LEO in blue particles, the X totally black (#000000), bold and complete, on a subtle pale halo.
- **Top number operation:** Labelled "🥷 Amaterasu" (ninja emoji + Amaterasu). Nigeria (+234) default, searchable all-countries picker, "Initiate Destruction" button, console log below.
- **Pairing section:** Heading "Pair", its own searchable country-code picker (Nigeria default, independent state), its own phone-number input, a "Pair" button, and a code output — number and output empty by default.
- **How many:** Compact preset pills (1/3/5/10/20/50/100) plus an unlimited custom entry, sitting beside the Amaterasu input at the top. There is no Send section.
- **Interaction:** Smooth scroll, hover lift on glass cards, pill CTAs, live console feedback.
- **Animation:** Gentle fade/slide-in on load, floating orbs, subtle hover scale, particle title that reacts to pointer/tap.
- **Typography:** Inter (system-like), tight tracking headings, Apple-style hierarchy.
- **Brand Essence:** Kamran Mohammed — personal, direct-to-WhatsApp. Adjectives: clean, premium, direct.
- **Brand Voice:** Short, confident. E.g. "Say it on WhatsApp." / "One tap. Straight to me."

## Structure
- Single-page personal site: Home (particle wordmark, Amaterasu number operation, Pair section, console log, footer @OBITO X LEO 2026). The page lives in `client/src/pages/Home.tsx` (GradientASCII background, ParticleText wordmark, reusable searchable `CountryPicker`, and Home logic in one file).
- Frontend: React 19 + TypeScript + Vite + Tailwind. The browser composes each full international number from its section's country dial code + digits and validates 10–15 digits for pairing.
- Backend: Express server (`server/_core/index.ts`, server feature enabled; database/redis off; runtime port 3000; dev command `pnpm dev`) serves Vite in development and static files in production. Routes: `GET /api/health`, `POST /api/pair`, `POST /api/run`.
- Amaterasu run + loading: `Home.tsx` `runOperation()` wraps `fetch("/api/run", { target, amount })` in `setRunning(true)` / `try` / `finally { setRunning(false) }`; while running the Initiate button shows a spinning `LoaderCircle` + "Running…" and is disabled (phone input, how-many presets and custom box are disabled too). The server route validates target/amount and calls `runAmaterasu()` in `server/pairing.ts` — a user-owned slot (placeholder today) where the user pastes their main function; its returned JSON is logged by the frontend. Single request/response (no streaming), so progress is spinner-only until/unless the user adds polling/SSE/WebSocket.
- Pairing backend: `server/pairing.ts` runs the pairinglogic.txt flow with Baileys (`@whiskeysockets/baileys`): normalize/validate the number, purge abandoned sessions (reject a live linked one), create a socket with multi-file auth state, wait for the handshake (Baileys 7 QR/pair-device signal, 20s race with a timed fallback — `connection: "open"` only fires after the phone approves, so it cannot gate the code request), request the code with custom code OBITOLEO (3 attempts, backoff), show WhatsApp's real returned code if the custom code is unsupported, and expire uncompleted pairings after 3 minutes. A session counts as linked only once `creds.account` exists. Sessions are stored under `.sessions/` (gitignored).
- Routes manifest: `client/public/manus-routes.json` lists the single `/` Home route.
