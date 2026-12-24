import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { registerChatRoutes } from "./chatApi";
import { registerRoomPage } from "./roomPage";
import { serveStatic, setupVite } from "./serve";
import { isDatabaseConfigured } from "./db";

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  // The platform terminates TLS in front of us; trust one hop so req.ip is the visitor.
  app.set("trust proxy", 1);
  const server = createServer(app);

  // Image uploads arrive as base64 JSON: 4 MiB of bytes is ~5.6 MB of payload.
  app.use(express.json({ limit: "8mb" }));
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

  const production = process.env.NODE_ENV === "production";
  if (production) {
    const distPath = path.resolve(import.meta.dirname, "public");
    registerRoomPage(app, distPath);
    serveStatic(app, distPath);
  } else {
    await setupVite(app, server);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () => console.log(`غريب listening on port ${port}`));
}

startServer().catch(error => {
  console.error(error);
  process.exit(1);
});
