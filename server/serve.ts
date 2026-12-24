import express, { type Express } from "express";
import fs from "node:fs";
import { type Server } from "node:http";
import path from "node:path";

export async function setupVite(app: Express, server: Server) {
  // Imported lazily: vite is a dev dependency and must never be pulled into a
  // production bundle (a serverless host would fail to load the module).
  const [{ createServer: createViteServer }, { default: viteConfig }] = await Promise.all([
    import("vite"),
    import("../vite.config"),
  ]);
  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: { ...viteConfig.server, middlewareMode: true, hmr: { server }, allowedHosts: true as const },
    appType: "custom",
  });
  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    try {
      const template = await fs.promises.readFile(path.resolve(import.meta.dirname, "..", "client", "index.html"), "utf-8");
      const page = await vite.transformIndexHtml(req.originalUrl, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (error) {
      vite.ssrFixStacktrace(error as Error);
      next(error);
    }
  });
}

export function serveStatic(app: Express, distPath: string) {
  if (!fs.existsSync(distPath)) {
    console.error(`Could not find the build directory: ${distPath}. Run the client build first.`);
  }
  app.use(express.static(distPath, { index: false, maxAge: "1h" }));
  app.get("/404", (_req, res) => {
    res.status(404).sendFile(path.resolve(distPath, "index.html"));
  });
  // Client-side routes (/12, /) fall through to the app shell. The shell is never
  // cached, so a phone cannot keep running an old bundle after a deploy.
  app.use("*", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
