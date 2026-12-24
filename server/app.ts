import express from "express";
import path from "node:path";
import { registerChatRoutes } from "./chatApi";
import { registerOgRoute } from "./ogRoute";
import { registerRoomPage } from "./roomPage";
import { serveStatic, setupVite } from "./serve";
import { isDatabaseConfigured } from "./db";

/** Builds the Express app. `listen` lives in index.ts so serverless hosts can import this. */
export async function createApp(options: { production: boolean; distPath: string; withVite?: boolean; server?: import("node:http").Server }) {
  const app = express();
  app.disable("x-powered-by");
  // The platform terminates TLS in front of us; trust one hop so req.ip is the visitor.
  app.set("trust proxy", 1);

  // Image uploads arrive as base64 JSON. Hosts cap request bodies (Vercel 4.5 MB),
  // so the route limit stays under that: 3 MiB of bytes is ~4 MB of payload.
  app.use(express.json({ limit: "4.2mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: false }));
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "SAMEORIGIN",
      "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    });
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ status: "ok", database: isDatabaseConfigured() ? "configured" : "missing" });
  });
  registerChatRoutes(app);
  registerOgRoute(app);

  // An unknown API path is a JSON 404, never the app shell: a missing route must
  // not look like a success to a client or to a test.
  app.all("/api/*", (_req, res) => {
    res.status(404).set("Cache-Control", "no-store").json({ error: "المسار غير موجود." });
  });

  if (options.production) {
    registerRoomPage(app, options.distPath);
    serveStatic(app, options.distPath);
  } else if (options.withVite && options.server) {
    await setupVite(app, options.server);
  }
  return app;
}
