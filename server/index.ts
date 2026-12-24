import "dotenv/config";
import { createServer } from "node:http";
import path from "node:path";
import { createApp } from "./app";

async function startServer() {
  const production = process.env.NODE_ENV === "production";
  const server = createServer();
  const app = await createApp({
    production,
    distPath: path.resolve(import.meta.dirname, "public"),
    withVite: !production,
    server,
  });
  server.on("request", app);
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
