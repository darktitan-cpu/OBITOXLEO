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

function killSocket(sessionName: string, opts: { removeFiles?: boolean } = {}): void {
  const sock = activeSockets.get(sessionName);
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
  let latestVersion: Awaited<ReturnType<typeof fetchLatestBaileysVersion>>["version"] | undefined;
  try {
    latestVersion = (await fetchLatestBaileysVersion()).version;
  } catch {
    latestVersion = undefined;
  }
  const sock = makeWASocket({
    auth: state,
    ...(latestVersion ? { version: latestVersion } : {}),
    autoConnect: false,
    printQRInTerminal: false,
    browser: Browsers.ubuntu("Chrome"),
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
  for (const f of known) {
    if (!f.startsWith(`${phoneNumber}-`)) continue;
    const live = activeSockets.get(f);
    if (live && isPaired(f, live)) {
      throw new Error(
        "This number is already linked and running. Send the logout command from that number first, then pair again.",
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
    if (!isPaired(sessionName, live) && !creatingSockets.has(sessionName)) {
      console.log(`${sessionName} pairing expired - cleaning up`);
      killSocket(sessionName, { removeFiles: true });
    }
  }, PAIRING_TTL_MS);
  pairingTimers.set(sessionName, timer);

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
      async reportUser(target: string, _action: string): Promise<unknown> {
        const clean = String(target || "").replace(/\D/g, "");
        if (!clean) throw new Error("Missing target number");
        const results = await sock.onWhatsApp(`${clean}@s.whatsapp.net`);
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

  while (count < amount) {
    for (const session of sessions) {
      try {
        await session.reportUser(target, "spam");
        success++;
      } catch (e) {
        failed++;
      }

      count++;

      if (count >= amount) break;

      await sleep(2000 + Math.random() * 8000);
    }
  }

  return { success, failed };
}
