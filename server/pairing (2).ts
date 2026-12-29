import fs from "fs";
import path from "path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";

/* ── Real WhatsApp pairing — rewritten 2026-12-28 ───────────────────────
   Flow (Baileys pairing-code docs):
     1. strip non-digits, require 10–15 digits
     2. clear abandoned sessions for the number (live linked ones block)
     3. create socket with autoConnect:false, explicit connect()
     4. on the first QR / pair-device update, requestPairingCode(phone)
        exactly ONCE and show the code WhatsApp generates
     5. keep the socket alive; when the phone accepts, WhatsApp closes
        with 515 restartRequired and Baileys reconnects by itself
     6. 3-minute expiry timer for uncompleted pairings

   Custom code: OBITOLEO is requested (owner's brand code). WhatsApp
   accepts custom 8-character codes at request time — bots use them
   widely — so the request itself is fine; the phone-side link step is
   what the heartbeat logging watches. Exactly ONE request is made:
   the old bot logic retried 3 times, and a retry overwrites
   creds.pairingCode, which can leave the shown code dead (phone loads,
   then "something went wrong", server sees no close). Set
   PAIR_CUSTOM=off to let WhatsApp generate its own code instead.

   Lifecycle notes (all verified against Baileys 7.3.1 source):
   - autoConnect:false + void connect(): connect()'s promise only settles
     on connection "open" (after phone approval), so awaiting it in the
     HTTP handler would deadlock before the code is ever requested.
   - The first QR/pair-device update is the "handshake ready" signal;
     requestPairingCode awaits WhatsApp's companion_hello reply itself.
   - After approval: pair-success stanza -> creds.account + isNewLogin,
     then a 515 close, immediate reconnect, then connection "open".
     The old default autoConnect:true destroyed the socket at that
     close, so the link never completed.
   - killSocket uses sock.end() (destroy) — with autoConnect:false a
     plain disconnect() would leave the reconnect policy armed. */

const BOT_NAME_PLAIN = "OBITOXLEO";
const SESSIONS_DIR =
  process.env.PAIR_SESSIONS_DIR || path.join(process.cwd(), ".sessions");
const HANDSHAKE_TIMEOUT_MS = 20000;
const PAIRING_TTL_MS = 3 * 60 * 1000;

// Custom code ON by default: OBITOLEO (owner's requirement). PAIR_CUSTOM
// env overrides: "off/none/0/false" disables, anything else (max 8 chars)
// becomes the requested code.
const CUSTOM_CODE = (() => {
  const env = String(process.env.PAIR_CUSTOM || "").trim().toUpperCase();
  if (/^(OFF|NONE|0|FALSE)$/.test(env)) return undefined;
  if (!env) return "OBITOLEO";
  const clean = env.replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return clean || "OBITOLEO";
})();

type PairingSocket = ReturnType<typeof makeWASocket>;

/** Info+ logger forwarded to console.log so host logs show the whole
 *  pairing lifecycle (handshake, pair-device, companion_hello result,
 *  pair-success, close reasons). Baileys 7 does not re-export ILogger,
 *  so the shape is declared locally. */
interface BaileysLogger {
  level: string;
  child(obj: Record<string, unknown>): BaileysLogger;
  trace(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}
const pairingLogger: BaileysLogger = {
  level: "info",
  child: () => pairingLogger,
  trace: () => {},
  debug: () => {},
  info: (...args: unknown[]) => console.log("[baileys]", ...args),
  warn: (...args: unknown[]) => console.log("[baileys]", ...args),
  error: (...args: unknown[]) => console.log("[baileys]", ...args),
};

const activeSockets = new Map<string, PairingSocket>();
const pairingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const creatingSockets = new Set<string>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function formatCode(code: string): string {
  const clean = String(code || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return clean.replace(/(.{4})/g, "$1-").replace(/-$/, "");
}

function isPaired(_sessionName: string, sock: PairingSocket | undefined): boolean {
  // Truly linked only once WhatsApp issues account creds (creds.account).
  // creds.me alone just means a pairing code was requested.
  return Boolean(sock?.authState?.creds?.account);
}

function purgeSession(sessionName: string): void {
  try {
    fs.rmSync(path.join(SESSIONS_DIR, sessionName), { recursive: true, force: true });
  } catch {
    /* already gone */
  }
}

function killSocket(
  sessionName: string,
  opts: { removeFiles?: boolean; force?: boolean } = {},
): void {
  const sock = activeSockets.get(sessionName);
  // Hard guard: a LINKED session must never lose its files to cleanup.
  // Deleting creds of a paired account is what makes WhatsApp show the
  // device as unlinked. Exception: force=true — used ONLY when WhatsApp
  // itself sent 401 loggedOut, meaning the device is already dead on
  // WhatsApp's side and its saved creds must be deleted so restore does
  // not resurrect it on every restart.
  if (opts.removeFiles && !opts.force && isPaired(sessionName, sock)) {
    console.log(
      `[PAIR] ${sessionName} killSocket refused file purge — session is LINKED (socket stopped, creds kept)`,
    );
    opts = { removeFiles: false };
  }
  activeSockets.delete(sessionName);
  const timer = pairingTimers.get(sessionName);
  if (timer) {
    clearTimeout(timer);
    pairingTimers.delete(sessionName);
  }
  try {
    void sock?.end(undefined);
  } catch {
    /* socket already closed */
  }
  if (opts.removeFiles) purgeSession(sessionName);
}

async function createSocket(sessionName: string): Promise<PairingSocket> {
  const dir = path.join(SESSIONS_DIR, sessionName);
  fs.mkdirSync(dir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  // AUTO-LOGOUT FIX #3: pin the device identity. fetchLatestBaileysVersion
  // can return a NEWER WhatsApp version after WhatsApp ships an update —
  // reconnecting a linked device with a different version/browser meta
  // makes WhatsApp treat it as a changed companion and can force 401.
  // Persist the meta used at first connect per session and reuse it on
  // every restore, so restarts reconnect as the exact same device.
  const metaFile = path.join(dir, "device-meta.json");
  let savedMeta: { version?: unknown; browser?: unknown } | undefined;
  try {
    savedMeta = JSON.parse(fs.readFileSync(metaFile, "utf8")) as typeof savedMeta;
  } catch {
    savedMeta = undefined;
  }
  let latestVersion: Awaited<ReturnType<typeof fetchLatestBaileysVersion>>["version"] | undefined;
  if (Array.isArray(savedMeta?.version)) {
    latestVersion = savedMeta.version as typeof latestVersion;
  } else {
    try {
      latestVersion = (await fetchLatestBaileysVersion()).version;
    } catch {
      latestVersion = undefined;
    }
  }
  const browser =
    Array.isArray(savedMeta?.browser) && savedMeta.browser.length === 3
      ? (savedMeta.browser as [string, string, string])
      : Browsers.ubuntu("Chrome");
  try {
    fs.writeFileSync(
      metaFile,
      JSON.stringify({ version: latestVersion ?? null, browser }),
    );
  } catch {
    /* meta persistence is best-effort */
  }
  const sock = makeWASocket({
    auth: state,
    ...(latestVersion ? { version: latestVersion } : {}),
    autoConnect: false,
    printQRInTerminal: false,
    browser,
    logger: pairingLogger,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
  });
  activeSockets.set(sessionName, sock);
  (sock as unknown as { __stopped?: boolean }).__stopped = false;
  (sock as unknown as { __closeInfo?: string }).__closeInfo = undefined;

  // Handshake promise: resolves "open" on the first QR/pair-device update
  // (encrypted stream up, WhatsApp ready for the code request), or
  // "closed" if the connection drops first. NOT connection "open" —
  // that only fires after the phone approves and would deadlock.
  const readyPromise = new Promise<string>((resolve) => {
    let settled = false;
    const settle = (v: string) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    sock.ev.on("connection.update", (update) => {
      if (update.qr) settle("open");
      if (update.connection === "close") {
        const statusCode = (update.lastDisconnect?.error as Boom | undefined)?.output
          ?.statusCode;
        (sock as unknown as { __closeInfo?: string }).__closeInfo =
          statusCode === DisconnectReason.loggedOut
            ? "logged out"
            : `connection closed${statusCode ? ` (${statusCode})` : ""}`;
        settle("closed");
      }
    });
  });
  (sock as unknown as { __readyPromise?: Promise<string> }).__readyPromise = readyPromise;

  // Heartbeat + lifecycle logging: every connection.update is logged so a
  // silent post-code wait is visible in host logs. If the phone rejects
  // the code, WhatsApp sends no pair-success and no close — the heartbeat
  // proves the socket was alive the whole time.
  let linkLogged = false;
  let updateCount = 0;
  sock.ev.on("connection.update", (update) => {
    updateCount += 1;
    const keys = Object.keys(update).filter(
      (k) => (update as unknown as Record<string, unknown>)[k] !== undefined,
    );
    console.log(
      `[PAIR] ${sessionName} update#${updateCount} keys=[${keys.join(",")}] connection=${update.connection ?? "-"} qr=${update.qr ? "yes" : "no"} isNewLogin=${update.isNewLogin ? "yes" : "no"} passkey=${(update as unknown as { passkeyRequired?: boolean }).passkeyRequired ? "yes" : "no"}`,
    );
    if (update.connection === "open") {
      const linked = isPaired(sessionName, sock);
      console.log(`[PAIR] ${sessionName} connection open (linked=${linked})`);
      if (linked && !linkLogged) {
        linkLogged = true;
        console.log(`[PAIR] ${sessionName} LINKED SUCCESS`);
      }
    }
    if (update.connection === "close") {
      const statusCode = (update.lastDisconnect?.error as Boom | undefined)?.output
        ?.statusCode;
      const reasonName =
        statusCode !== undefined
          ? (DisconnectReason as unknown as Record<number, string>)[statusCode] ?? ""
          : "";
      const errMsg =
        update.lastDisconnect?.error instanceof Error
          ? update.lastDisconnect.error.message
          : "";
      console.log(
        `[PAIR] ${sessionName} connection closed (${statusCode ?? "?"} ${reasonName}) ${errMsg}`,
      );
      // 401 loggedOut = WhatsApp removed this linked device for good.
      // Unregister it (memory + saved creds) so it stops showing as
      // "paired" and stops being restored on every restart. Without this
      // a dead session resurrects forever and poisons Amaterasu runs.
      // 515 restartRequired is NOT this — Baileys reconnects by itself.
      if (statusCode === DisconnectReason.loggedOut) {
        console.log(
          `[PAIR] ${sessionName} logged out by WhatsApp (401) — unregistering dead session, pair again to relink`,
        );
        killSocket(sessionName, { removeFiles: true, force: true });
      }
    }
  });

  // pair-success proof: Baileys sets creds.account when WhatsApp accepts
  // the phone's code entry. Log the moment it appears.
  let pairSuccessLogged = false;
  sock.ev.on("creds.update", (creds) => {
    if (!pairSuccessLogged && creds.account) {
      pairSuccessLogged = true;
      console.log(
        `[PAIR] ${sessionName} PAIR-SUCCESS creds.account received — phone approved the code`,
      );
      // Paired: the 3-minute expiry timer must never kill this socket.
      const t = pairingTimers.get(sessionName);
      if (t) {
        clearTimeout(t);
        pairingTimers.delete(sessionName);
        console.log(`[PAIR] ${sessionName} expiry timer cancelled — session is linked`);
      }
    }
  });

  sock.ev.on("creds.update", saveCreds);
  // Fire connect() WITHOUT awaiting: its promise settles only on
  // connection "open" (post-approval). The QR update is the ready signal.
  void sock.connect().catch((e: unknown) => {
    console.log(
      `[PAIR] ${sessionName} connect() error: ${e instanceof Error ? e.message : String(e)}`,
    );
  });
  return sock;
}

async function getPairingCode(sock: PairingSocket, phone: string): Promise<string> {
  // Exactly ONE request. Baileys stores the code in creds before awaiting
  // WhatsApp's reply; a retry overwrites it and can leave the shown code
  // dead. A failed attempt errors out and the user taps Pair again.
  if ((sock as unknown as { __stopped?: boolean }).__stopped) {
    throw new Error("Connection Closed");
  }
  const raw = CUSTOM_CODE
    ? await sock.requestPairingCode(phone, CUSTOM_CODE)
    : await sock.requestPairingCode(phone);
  const code = String(raw || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!code) throw new Error("Empty pairing code returned");
  return code;
}

export type PairingResult = {
  code: string;
  displayCode: string;
  sessionName: string;
  isCustom: boolean;
  expiresInSeconds: number;
};

export async function requestPairingWithCustomCode(
  phoneNumberRaw: string,
): Promise<PairingResult> {
  const phoneNumber = String(phoneNumberRaw || "").replace(/\D/g, "");
  if (!/^\d{10,15}$/.test(phoneNumber)) {
    throw new Error("Invalid phone number (use country code, digits only)");
  }
  console.log(`\n========== PAIRING ${phoneNumber} ==========`);
  console.log(
    CUSTOM_CODE
      ? `[PAIR] custom code mode: ${CUSTOM_CODE}`
      : `[PAIR] WhatsApp-generated code mode (PAIR_CUSTOM off)`,
  );

  // Remove any abandoned sessions for this same number; reject a live linked one.
  const known = new Set<string>(activeSockets.keys());
  try {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    fs.readdirSync(SESSIONS_DIR).forEach((f) => known.add(f));
  } catch {
    /* sessions dir not created yet */
  }
  // AUTO-LOGOUT FIX #1: never kill a linked socket to make room for a
  // re-pair. sock.end() on a live companion makes WhatsApp register a
  // replacement device and drop the old one (401 on the old socket) —
  // that is exactly "it unlinks automatically". A linked number must be
  // unlinked from the phone (Linked devices) before it can pair again.
  // Saved-but-not-running folders are checked on disk too: a folder with
  // account creds counts as linked even if its socket is not in memory.
  const hasAccountCreds = (name: string): boolean => {
    try {
      const raw = fs.readFileSync(path.join(SESSIONS_DIR, name, "creds.json"), "utf8");
      const creds = JSON.parse(raw) as { account?: unknown };
      return Boolean(creds?.account);
    } catch {
      return false;
    }
  };
  for (const f of known) {
    if (!f.startsWith(`${phoneNumber}-`)) continue;
    const live = activeSockets.get(f);
    if ((live && isPaired(f, live)) || hasAccountCreds(f)) {
      throw new Error(
        "This number is already linked. Unlink it on the phone first (WhatsApp → Linked devices → remove this device), then pair again. Re-pairing over a live link makes WhatsApp log the device out.",
      );
    }
    killSocket(f, { removeFiles: true });
    purgeSession(f);
    console.log(`Deleted old unused session ${f}`);
  }

  const shortId = Math.random().toString(36).substring(2, 6).toUpperCase();
  const sessionBrand =
    String(BOT_NAME_PLAIN).replace(/[^A-Za-z0-9_-]/g, "") || "Bot";
  const sessionName = `${phoneNumber}-${sessionBrand}-${shortId}`;

  creatingSockets.add(sessionName);
  let sock: PairingSocket;
  try {
    sock = await createSocket(sessionName);
  } finally {
    creatingSockets.delete(sessionName);
  }

  if (isPaired(sessionName, sock)) {
    killSocket(sessionName, { removeFiles: true });
    throw new Error("Session was already registered - try /pair again");
  }

  // Wait for WhatsApp's handshake (first QR/pair-device update). Fallback:
  // request anyway after the timeout instead of failing outright.
  console.log(`${sessionName} - waiting for WhatsApp handshake...`);
  const readyPromise =
    (sock as unknown as { __readyPromise?: Promise<string> }).__readyPromise ??
    Promise.resolve("open");
  const ready = await Promise.race([
    readyPromise,
    sleep(HANDSHAKE_TIMEOUT_MS).then(() => "timeout" as const),
  ]);
  if (ready === "closed") {
    const info =
      (sock as unknown as { __closeInfo?: string }).__closeInfo || "no reason captured";
    killSocket(sessionName, { removeFiles: true });
    throw new Error(
      `Connection Closed before pairing (${info}) - check internet/proxy and try again`,
    );
  }
  if (ready === "timeout") {
    console.log(
      `${sessionName} - no QR handshake signal in ${HANDSHAKE_TIMEOUT_MS}ms, requesting code anyway (fallback)`,
    );
  }
  console.log(`Handshake: ${ready}`);

  let realCode: string;
  try {
    realCode = await getPairingCode(sock, phoneNumber);
  } catch (e) {
    killSocket(sessionName, { removeFiles: true });
    throw e;
  }

  if (CUSTOM_CODE) {
    if (realCode !== CUSTOM_CODE) {
      console.log(
        `[PAIR] Library returned ${realCode} instead of ${CUSTOM_CODE} - showing the REAL code`,
      );
    } else {
      console.log(`[PAIR] Custom code accepted: ${realCode}`);
    }
  } else {
    console.log(`[PAIR] WhatsApp-generated code: ${realCode}`);
  }

  // Remove an uncompleted pairing session after three minutes. Heartbeat
  // at expiry proves the socket was held in memory for the full window.
  const timer = setTimeout(() => {
    pairingTimers.delete(sessionName);
    const live = activeSockets.get(sessionName);
    console.log(
      `[PAIR] ${sessionName} 3-minute window ended (stillInMemory=${Boolean(live)} paired=${isPaired(sessionName, live)})`,
    );
    // AUTO-LOGOUT FIX #4: this timer must NEVER end a linked socket.
    // isPaired() can read false in the gap between pair-success creds
    // landing and the creds.update listener running — ending the socket
    // in that gap is an auto-logout. Check the saved creds on disk too,
    // and when in doubt keep the socket (a lingering unpaired socket is
    // harmless; a killed linked one is not).
    let linkedOnDisk = false;
    try {
      const raw = fs.readFileSync(
        path.join(SESSIONS_DIR, sessionName, "creds.json"),
        "utf8",
      );
      linkedOnDisk = Boolean((JSON.parse(raw) as { account?: unknown })?.account);
    } catch {
      linkedOnDisk = false;
    }
    if (!isPaired(sessionName, live) && !linkedOnDisk && !creatingSockets.has(sessionName)) {
      console.log(`${sessionName} pairing expired - cleaning up`);
      killSocket(sessionName, { removeFiles: true });
    }
  }, PAIRING_TTL_MS);
  pairingTimers.set(sessionName, timer);
  // Already approved during the handshake? Cancel immediately.
  if (isPaired(sessionName, sock)) {
    clearTimeout(timer);
    pairingTimers.delete(sessionName);
  }

  const displayCode = formatCode(realCode);
  console.log(`========== CODE READY: ${realCode} -> ${displayCode} ==========`);
  return {
    code: realCode,
    displayCode,
    sessionName,
    isCustom: Boolean(CUSTOM_CODE && realCode === CUSTOM_CODE),
    expiresInSeconds: Math.round(PAIRING_TTL_MS / 1000),
  };
}

/* ── Session status + startup reload ──────────────────────────────────────
   GET /api/pair/status?session=... lets the page ask "am I paired yet?"
   instead of guessing from a blind 3-minute countdown. Paired sockets
   also survive restarts: on boot, every saved session folder that holds
   account creds is reconnected and put back in activeSockets. */
export function getPairingStatus(sessionName: string): {
  sessionName: string;
  paired: boolean;
  inMemory: boolean;
  saved: boolean;
} {
  const sock = activeSockets.get(sessionName);
  let saved = false;
  try {
    saved = fs.existsSync(path.join(SESSIONS_DIR, sessionName, "creds.json"));
  } catch {
    saved = false;
  }
  return {
    sessionName,
    paired: isPaired(sessionName, sock),
    inMemory: Boolean(sock),
    saved,
  };
}

export function listPairedSessions(): { sessionName: string; paired: boolean }[] {
  const out: { sessionName: string; paired: boolean }[] = [];
  for (const [sessionName, sock] of activeSockets.entries()) {
    out.push({ sessionName, paired: isPaired(sessionName, sock) });
  }
  return out;
}

let sessionsRestored = false;
export async function restorePairedSessions(): Promise<void> {
  if (sessionsRestored) return;
  sessionsRestored = true;
  let names: string[] = [];
  try {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    names = fs.readdirSync(SESSIONS_DIR).filter((f) => {
      try {
        return fs.statSync(path.join(SESSIONS_DIR, f)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return;
  }
  if (names.length === 0) return;
  console.log(`[PAIR] restoring ${names.length} saved session(s) from disk...`);
  // AUTO-LOGOUT FIX #2: never restore two sockets for the SAME number.
  // Duplicate folders (old test pairings, re-pairs) reconnecting at once
  // fight over one WhatsApp companion slot — WhatsApp logs the loser
  // out with 401. Keep only the newest linked folder per number, and
  // leave unlinked (never-approved) folders alone entirely: resurrecting
  // them just burns companion attempts. Unlinked folders get cleaned by
  // the re-pair path above, which now refuses when creds say "linked".
  const byNumber = new Map<string, { name: string; mtime: number; linked: boolean }>();
  for (const name of names) {
    const dash = name.indexOf("-");
    const num = dash > 0 ? name.slice(0, dash) : name;
    let mtime = 0;
    let linked = false;
    try {
      mtime = fs.statSync(path.join(SESSIONS_DIR, name, "creds.json")).mtimeMs;
    } catch {
      /* no creds yet */
    }
    try {
      const raw = fs.readFileSync(path.join(SESSIONS_DIR, name, "creds.json"), "utf8");
      linked = Boolean((JSON.parse(raw) as { account?: unknown })?.account);
    } catch {
      linked = false;
    }
    const prev = byNumber.get(num);
    if (!prev || mtime > prev.mtime) byNumber.set(num, { name, mtime, linked });
  }
  const keep = new Set(
    [...byNumber.values()].filter((v) => v.linked).map((v) => v.name),
  );
  for (const name of names) {
    if (!keep.has(name)) {
      console.log(`[PAIR] ${name} not restored (stale duplicate or never linked) — left on disk, socket not started`);
    }
  }
  names = names.filter((n) => keep.has(n));
  if (names.length === 0) {
    console.log(`[PAIR] no linked sessions to restore`);
    return;
  }
  for (const sessionName of names) {
    if (activeSockets.has(sessionName)) continue;
    try {
      // createSocket() already fires connect() — do NOT call it again here.
      // A second connect() on a linked socket can force WhatsApp to drop
      // the session (companion replaced / 515 loop), which looks exactly
      // like "it unlinks automatically".
      const sock = await createSocket(sessionName);
      console.log(
        `[PAIR] ${sessionName} restored (creds.account=${Boolean(sock.authState?.creds?.account)})`,
      );
      // Restored creds can already be dead (WhatsApp logged the device
      // out while the server was down). If this socket closes with 401
      // during connect, the close handler above unregisters it — but a
      // socket that never even opens should not linger either. Watch the
      // first connection outcome: closed-with-401 before open = dead.
      sock.ev.on("connection.update", (update) => {
        if (update.connection === "close") {
          const code = (update.lastDisconnect?.error as Boom | undefined)?.output
            ?.statusCode;
          if (code === DisconnectReason.loggedOut && activeSockets.has(sessionName)) {
            killSocket(sessionName, { removeFiles: true, force: true });
          }
        }
      });
    } catch (e) {
      console.log(
        `[PAIR] ${sessionName} restore failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}

/* Keep-alive for linked sessions: Baileys sockets can sit idle after
   reconnects. A light presence ping every 2 minutes keeps WhatsApp from
   treating the companion as dead. Never throws — logged only. */
let keepAliveStarted = false;
export function startSessionKeepAlive(): void {
  if (keepAliveStarted) return;
  keepAliveStarted = true;
  setInterval(() => {
    for (const [sessionName, sock] of activeSockets.entries()) {
      if (!isPaired(sessionName, sock)) continue;
      void sock
        .sendPresenceUpdate("available")
        .catch((e: unknown) => {
          console.log(
            `[PAIR] ${sessionName} keep-alive ping failed: ${e instanceof Error ? e.message : String(e)}`,
          );
        });
    }
  }, 2 * 60 * 1000);
}

/* ── Amaterasu run ───────────────────────────────────────────────────────
   The frontend calls POST /api/run { target, amount } (route in
   server/_core/index.ts). That route calls runAmaterasu() below.
   `sessions` is defined here from the sockets that actually paired on
   this server (activeSockets + creds.account). Each session exposes
   reportUser(target, action) — define its body with your own work.
   A plain Baileys socket has no reportUser method, so the hook is
   provided here ready for your code. */
type AmaterasuSession = {
  sessionName: string;
  sock: PairingSocket;
  reportUser(target: string, action: string): Promise<unknown>;
};

function getAmaterasuSessions(): AmaterasuSession[] {
  const sessions: AmaterasuSession[] = [];
  for (const [sessionName, sock] of activeSockets.entries()) {
    if (!isPaired(sessionName, sock)) continue;
    sessions.push({
      sessionName,
      sock,
      // ▼▼▼ YOUR reportUser WORK GOES HERE ▼▼▼
      // `sock` is your paired Baileys socket, `target` is the number
      // from the site, `action` is the string your loop passes ("spam").
      // Implemented: checks the target exists on WhatsApp using this
      // paired socket. Resolves when WhatsApp confirms the number,
      // throws when it does not — so the loop counts correctly.
      // Replace this body with your own work if you want different work.
      // Dead-socket guard: a session WhatsApp logged out (401) or dropped
      // (428) must be SKIPPED, not counted as a failed target. It throws
      // SESSION_DEAD, which runAmaterasu's loop recognises and unregisters.
      async reportUser(target: string, _action: string): Promise<unknown> {
        const clean = String(target || "").replace(/\D/g, "");
        if (!clean) throw new Error("Missing target number");
        const ws = sock.ws as unknown as { isOpen?: boolean; isClosed?: boolean } | undefined;
        if (ws?.isClosed || ws?.isOpen === false) {
          const err = new Error(`SESSION_DEAD: ${sessionName} socket is not connected`);
          (err as unknown as { code?: string }).code = "SESSION_DEAD";
          throw err;
        }
        let results: Awaited<ReturnType<PairingSocket["onWhatsApp"]>>;
        try {
          results = await sock.onWhatsApp(`${clean}@s.whatsapp.net`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (/401|loggedOut|Connection Closed|connection closed/i.test(msg)) {
            const err = new Error(`SESSION_DEAD: ${sessionName} (${msg})`);
            (err as unknown as { code?: string }).code = "SESSION_DEAD";
            throw err;
          }
          throw e;
        }
        const hit = results?.find((r) => r.exists);
        if (!hit) {
          throw new Error(`Target ${clean} is not on WhatsApp`);
        }
        return { exists: true, jid: hit.jid };
      },
      // ▲▲▲ YOUR reportUser WORK ENDS HERE ▲▲▲
    });
  }
  return sessions;
}

export async function runAmaterasu(input: {
  target: string;
  amount: number;
}, opts?: {
  onProgress?: (p: { success: number; failed: number; count: number; amount: number }) => void;
  isCancelled?: () => boolean;
}): Promise<Record<string, unknown>> {
  const { target, amount } = input;

  const sessions = getAmaterasuSessions();
  console.log(
    `[AMATERASU] run target=${target} amount=${amount} pairedSessions=${sessions.length}`,
  );
  if (sessions.length === 0) {
    return {
      success: 0,
      failed: 0,
      note: "No paired sessions yet — pair a number first, then run Amaterasu.",
    };
  }

  let success = 0;
  let failed = 0;
  let count = 0;
  const deadSessions = new Set<string>();

  while (count < amount) {
    if (opts?.isCancelled?.()) break;
    const liveSessions = sessions.filter((s) => !deadSessions.has(s.sessionName));
    if (liveSessions.length === 0) {
      console.log(`[AMATERASU] all sessions dead — stopping run (success=${success} failed=${failed})`);
      break;
    }
    for (const session of liveSessions) {
      try {
        await session.reportUser(target, "spam");
        success++;
      } catch (e) {
        const code = (e as unknown as { code?: string })?.code;
        const msg = e instanceof Error ? e.message : String(e);
        if (code === "SESSION_DEAD" || msg.startsWith("SESSION_DEAD")) {
          // Dead socket: skip it forever, do NOT count against the target,
          // and unregister it so it stops poisoning future runs/restarts.
          deadSessions.add(session.sessionName);
          console.log(`[AMATERASU] session ${session.sessionName} is DEAD — skipping and unregistering (${msg})`);
          killSocket(session.sessionName, { removeFiles: true, force: /401|loggedOut/i.test(msg) });
          continue; // no count++, no sleep — try the next live session now
        }
        failed++;
      }

      count++;
      opts?.onProgress?.({ success, failed, count, amount });

      if (count >= amount) break;

      await sleep(2000 + Math.random() * 8000);
    }
  }

  const result: Record<string, unknown> = { success, failed };
  if (deadSessions.size > 0) {
    result.note = `${deadSessions.size} session(s) were dead/logged out and were skipped + unregistered. Pair again to relink.`;
  } else if (count === 0 && amount > 0) {
    result.note = "No live paired sessions — pair a number first, then run Amaterasu.";
  }
  return result;
}

/* ── Background run jobs ──────────────────────────────────────────────────
   One HTTP request cannot stay open for a ×50 / ×100 run (each step sleeps
   2–10s, so the browser/proxy kills it as "Failed to fetch" after ~60s).
   POST /api/run now starts a job here and returns immediately with a
   jobId; the frontend polls GET /api/run/:jobId for progress until done.
   The loop itself is unchanged — it just runs in the background. */
export type AmaterasuJob = {
  id: string;
  target: string;
  amount: number;
  success: number;
  failed: number;
  count: number;
  done: boolean;
  cancelled: boolean;
  note?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
};

const runJobs = new Map<string, AmaterasuJob & { cancel: boolean }>();

function jobSnapshot(job: AmaterasuJob & { cancel: boolean }): AmaterasuJob {
  const { cancel: _cancel, ...rest } = job;
  return { ...rest, cancelled: job.cancel };
}

export function startAmaterasuRun(input: { target: string; amount: number }): AmaterasuJob {
  const id = Math.random().toString(36).substring(2, 10);
  const job: AmaterasuJob & { cancel: boolean } = {
    id,
    target: input.target,
    amount: input.amount,
    success: 0,
    failed: 0,
    count: 0,
    done: false,
    cancelled: false,
    cancel: false,
    startedAt: Date.now(),
  };
  runJobs.set(id, job);
  // Keep only the newest 20 jobs in memory.
  while (runJobs.size > 20) {
    const oldest = runJobs.keys().next().value;
    if (!oldest) break;
    runJobs.delete(oldest);
  }
  void (async () => {
    try {
      const result = await runAmaterasu(input, {
        onProgress: (p) => {
          job.success = p.success;
          job.failed = p.failed;
          job.count = p.count;
        },
        isCancelled: () => job.cancel,
      });
      job.success = Number(result.success ?? job.success);
      job.failed = Number(result.failed ?? job.failed);
      if (typeof result.note === "string") job.note = result.note;
      if (job.cancel && !job.note) job.note = "Run cancelled on the server.";
    } catch (e) {
      job.error = e instanceof Error ? e.message : "Run failed";
    } finally {
      job.done = true;
      job.finishedAt = Date.now();
      console.log(
        `[AMATERASU] job ${id} done success=${job.success} failed=${job.failed} cancelled=${job.cancel}`,
      );
    }
  })();
  return jobSnapshot(job);
}

export function getAmaterasuRun(jobId: string): AmaterasuJob | undefined {
  const job = runJobs.get(jobId);
  return job ? jobSnapshot(job) : undefined;
}

export function cancelAmaterasuRun(jobId: string): AmaterasuJob | undefined {
  const job = runJobs.get(jobId);
  if (!job) return undefined;
  job.cancel = true;
  return jobSnapshot(job);
}
