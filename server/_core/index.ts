import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import {
  requestPairingWithCustomCode,
  getPairingStatus,
  listPairedSessions,
  restorePairedSessions,
  startSessionKeepAlive,
  runAmaterasu,
  startAmaterasuRun,
  getAmaterasuRun,
  cancelAmaterasuRun,
} from "../pairing";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  // Real WhatsApp pairing: creates a live socket and returns the code
  // WhatsApp issues for the number (custom code OBITOLEO requested).
  app.post("/api/pair", async (req, res) => {
    try {
      const phoneNumber = String(req.body?.phoneNumber ?? "");
      const result = await requestPairingWithCustomCode(phoneNumber);
      res.json({ ok: true, ...result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Pairing failed";
      console.error("[pair] failed:", message);
      res.status(400).json({ ok: false, error: message });
    }
  });
  // Pairing status: ?session=<sessionName> for one session, or all sessions
  // when omitted. The page uses this instead of a blind countdown, so a
  // linked number is never reported as "expired".
  app.get("/api/pair/status", (req, res) => {
    const session = String(req.query.session ?? "");
    if (session) {
      return res.json({ ok: true, ...getPairingStatus(session) });
    }
    res.json({ ok: true, sessions: listPairedSessions() });
  });
  // Amaterasu run: frontend posts { target, amount }; the main function
  // lives in runAmaterasu() in server/pairing.ts. Runs are long (2-10s per
  // step), so POST starts a background job and returns a jobId at once;
  // the frontend polls GET /api/run/:jobId until done. A single held-open
  // request gets killed by the browser/proxy as "Failed to fetch".
  app.post("/api/run", async (req, res) => {
    try {
      const target = String(req.body?.target ?? "").replace(/\D/g, "");
      const amount = Number(req.body?.amount);
      if (!target) {
        return res.status(400).json({ ok: false, error: "Missing target number." });
      }
      if (!Number.isInteger(amount) || amount < 1) {
        return res.status(400).json({ ok: false, error: "Pick how many first (1 or more)." });
      }
      const job = startAmaterasuRun({ target, amount });
      res.json({ ok: true, jobId: job.id, ...job });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Run failed";
      console.error("[run] failed:", message);
      res.status(400).json({ ok: false, error: message });
    }
  });
  app.get("/api/run/:jobId", (req, res) => {
    const job = getAmaterasuRun(String(req.params.jobId ?? ""));
    if (!job) {
      return res.status(404).json({ ok: false, error: "Run not found — it may have finished and been cleared, or the server restarted." });
    }
    res.json({ ok: true, jobId: job.id, ...job });
  });
  app.post("/api/run/:jobId/cancel", (req, res) => {
    const job = cancelAmaterasuRun(String(req.params.jobId ?? ""));
    if (!job) {
      return res.status(404).json({ ok: false, error: "Run not found." });
    }
    res.json({ ok: true, jobId: job.id, ...job });
  });
  // Direct synchronous run (kept for testing/tools): waits for the full
  // loop. Not used by the website button anymore.
  app.post("/api/run-sync", async (req, res) => {
    try {
      const target = String(req.body?.target ?? "").replace(/\D/g, "");
      const amount = Number(req.body?.amount);
      if (!target) {
        return res.status(400).json({ ok: false, error: "Missing target number." });
      }
      if (!Number.isInteger(amount) || amount < 1) {
        return res.status(400).json({ ok: false, error: "Pick how many first (1 or more)." });
      }
      const result = await runAmaterasu({ target, amount });
      res.json({ ok: true, ...result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Run failed";
      console.error("[run-sync] failed:", message);
      res.status(400).json({ ok: false, error: message });
    }
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
  // Reconnect saved, already-paired sessions so they survive restarts.
  void restorePairedSessions().catch((e) => {
    console.error("[pair] session restore failed:", e instanceof Error ? e.message : String(e));
  });
  startSessionKeepAlive();
}

startServer().catch(error => { console.error(error); process.exit(1); });
