import path from "node:path";
import serverless from "serverless-http";
import { createApp } from "./app";

// Netlify entry. The whole Express app runs inside one function; static files
// are served from the publish directory before the function is ever reached.
let wrapped: ReturnType<typeof serverless> | null = null;

export async function handler(event: any, context: any) {
  if (!wrapped) {
    const app = await createApp({ production: true, distPath: path.resolve(process.cwd(), "dist", "public") });
    wrapped = serverless(app, { binary: true });
  }
  return wrapped(event, context);
}
