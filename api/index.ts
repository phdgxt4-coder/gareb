import path from "node:path";
import { createApp } from "../server/app";

// Vercel runs this file as one Node function. The app object is built once per
// instance and reused across invocations; rewrites in vercel.json send /api/*,
// /c/* and the app shell here.
const appPromise = createApp({
  production: true,
  distPath: path.resolve(process.cwd(), "dist", "public"),
});

export default async function handler(req: any, res: any) {
  const app = await appPromise;
  return app(req, res);
}
