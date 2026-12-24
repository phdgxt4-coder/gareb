import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app";

// Entry for the serverless host. `pnpm build` bundles this file into api/index.js
// so the deployed function carries the whole Express app.
let appPromise: Promise<Awaited<ReturnType<typeof createApp>>> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = createApp({ production: true, distPath: path.resolve(process.cwd(), "dist", "public") });
  }
  const app = await appPromise;
  return app(req as never, res as never);
}
