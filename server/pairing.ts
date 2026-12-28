import fs from "fs";
import path from "path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";

/* ── Real WhatsApp pairing (from pairinglogic.txt) ──────────────────────
   requestPairingWithCustomCode(phoneNumber):
     1. strip non-digits, require 10–15 digits
     2. clear abandoned sessions for the number (live linked ones block)
     3. create socket, wait for the WhatsApp handshake
     4. requestPairingCode with CUSTOM_CODE (3 attempts, backoff)
     5. 3-minute expiry timer for uncompleted pairings
   The site always requests the custom code OBITOLEO; if WhatsApp ignores
   it, the real code it returns is shown instead (exactly like the bot).

   Baileys 7 note: `connection: "open"` only fires AFTER the phone approves
   the link (successful login). For an unregistered socket the handshake
   completing means WhatsApp sends the pair-device stanza, which Baileys
   surfaces as a QR `connection.update`. That QR update is therefore the
   "handshake ready" signal — requestPairingCode() sends the
   companion_hello IQ over the already-encrypted socket and waits for
   WhatsApp's reply itself. Waiting for "open" here deadlocks (verified:
   20s timeout), while requesting on the QR update returned the code in
   ~1s. A timed fallback covers servers that never emit a QR.

   Post-code link completion (Baileys pairing docs): sockets are created
   with autoConnect:false + explicit connect() and the latest WhatsApp
   version, using Browsers.ubuntu("Chrome"). When the phone accepts the
   code WhatsApp closes with 515 restartRequired and Baileys reconnects
   with the new credentials by itself. The old default autoConnect:true
   destroyed the socket at that close, so the phone loaded forever then
   failed with "something went wrong" even though the code was correct. */

const CUSTOM_CODE = "OBITOLEO";
const BOT_NAME_PLAIN = "OBITOXLEO";
const SESSIONS_DIR =
  process.env.PAIR_SESSIONS_DIR || path.join(process.cwd(), ".sessions");
const HANDSHAKE_TIMEOUT_MS = 20000;
const PAIRING_TTL_MS = 3 * 60 * 1000;

type PairingSocket = ReturnType<typeof makeWASocket>;

/** Silent pino-shaped logger — Baileys requires child/trace/debug/info/warn/error.
 *  Baileys 7 does not re-export ILogger from its main entry, so the shape
 *  is declared locally (structurally identical to Utils/logger.d.ts). */
interface BaileysLogger {
  level: string;
  child(obj: Record<string, unknown>): BaileysLogger;
  trace(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}
// Warn/error level logger forwarded to console.log so Render/host logs show
// WHY a socket closed (408 timeout, 515 restart, 401 loggedOut, ...).
// A fully silent logger made post-code link failures invisible.
const pairingLogger: BaileysLogger = {
  level: "warn",
  child: () => pairingLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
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
  // A session is only truly linked once WhatsApp issues account creds
  // (creds.account). creds.me alone just means a pairing code was
  // requested — requestPairingCode sets it before the phone approves.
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
  // Latest WhatsApp Web version (Baileys docs pairing flow). Falls back to
  // Baileys' built-in version if the fetch fails.
  let latestVersion: Awaited<ReturnType<typeof fetchLatestBaileysVersion>>["version"] | undefined;
  try {
    latestVersion = (await fetchLatestBaileysVersion()).version;
  } catch {
    latestVersion = undefined;
  }
  // autoConnect:false + explicit connect() is the documented pairing flow:
  // Baileys then manages reconnection itself — critically the 515
  // restartRequired close WhatsApp sends right after the phone accepts the
  // code. With the default autoConnect:true that socket is destroyed and
  // the link never completes (phone loads, then "something went wrong").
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

  // Handshake promise: resolves "open" once WhatsApp has the encrypted
  // stream up and starts pairing (first QR / pair-device update), or
  // "closed" if the connection drops before that (mirrors __readyPromise).
  // NOTE: this is NOT Baileys' `connection: "open"` — that only fires after
  // the phone approves the link, which would deadlock code requests.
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

  // Log every post-code transition so host logs show the link completing
  // (515 restart -> reconnect -> open with creds.account) or failing (408).
  let linkLogged = false;
  sock.ev.on("connection.update", (update) => {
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
      console.log(
        `[PAIR] ${sessionName} connection closed (${statusCode ?? "?"} ${reasonName})`,
      );
    }
  });

  sock.ev.on("creds.update", saveCreds);
  // Fire connect() WITHOUT awaiting it: with autoConnect:false its promise
  // only settles on connection "open" — which for pairing only happens
  // AFTER the phone approves. Awaiting it here deadlocks before the code
  // is ever requested (verified live). The QR/pair-device update above is
  // the ready signal; failures surface via connection.update. Baileys then
  // owns reconnection, including the 515 restartRequired close that
  // WhatsApp sends the moment the phone accepts the code.
  void sock.connect().catch((e: unknown) => {
    console.log(
      `[PAIR] ${sessionName} connect() error: ${e instanceof Error ? e.message : String(e)}`,
    );
  });
  return sock;
}

async function getPairingCode(sock: PairingSocket, phone: string): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if ((sock as unknown as { __stopped?: boolean }).__stopped) {
        throw new Error("Connection Closed");
      }
      // Do not call this twice: a second request can invalidate the first code.
      const raw = await sock.requestPairingCode(phone, CUSTOM_CODE);
      const code = String(raw || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (!code) throw new Error("Empty pairing code returned");
      return code;
    } catch (e) {
      lastErr = e;
      console.log(
        `[PAIR] attempt ${attempt} failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      if (attempt < 3) await sleep(2000 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Pairing code request failed");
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

  // Wait for WhatsApp's handshake before requesting the pairing code.
  // The QR/pair-device update means the encrypted stream is up; if the
  // server never sends one, fall back to requesting after a short delay
  // (the classic Baileys flow) instead of failing outright.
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

  if (realCode !== CUSTOM_CODE) {
    console.log(
      `[PAIR] Library returned ${realCode} instead of ${CUSTOM_CODE} - custom code not supported by this package; showing the REAL code`,
    );
  } else {
    console.log(`[PAIR] Custom code accepted: ${realCode}`);
  }

  // Remove an uncompleted pairing session after three minutes.
  const timer = setTimeout(() => {
    pairingTimers.delete(sessionName);
    const live = activeSockets.get(sessionName);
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
    isCustom: realCode === CUSTOM_CODE,
    expiresInSeconds: Math.round(PAIRING_TTL_MS / 1000),
  };
}

/* ── Amaterasu run (YOUR main function goes here) ───────────────────────
   The frontend already calls this: POST /api/run { target, amount }.
   Paste/replace the body of runAmaterasu() with your main function.
   Whatever it returns is sent back to the page as JSON and logged in
   the console. Keep the signature: ({ target, amount }) => result. */
export async function runAmaterasu(input: {
  target: string;
  amount: number;
}): Promise<Record<string, unknown>> {
  const { target, amount } = input;

  // ▼▼▼ YOUR MAIN FUNCTION START ▼▼▼
  // Example placeholder — delete this and put your code here.
  // You get: target (full number, digits only), amount (how-many picker).
  // Return anything JSON-serializable, e.g. { success, failed }.
  console.log(`[AMATERASU] run target=${target} amount=${amount}`);
  return { success: 0, failed: 0, note: "runAmaterasu placeholder — add your main function in server/pairing.ts" };
  // ▲▲▲ YOUR MAIN FUNCTION END ▲▲▲
}
