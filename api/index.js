const path = require("node:path");

// `pnpm build` bundles the Express app into this file with esbuild, so the
// function carries its own copy of the server and only needs node_modules.
let appPromise = null;

module.exports = async function handler(req, res) {
  if (!appPromise) {
    const { createApp } = require("./_app.cjs");
    appPromise = createApp({ production: true, distPath: path.resolve(process.cwd(), "dist", "public") });
  }
  const app = await appPromise;
  return app(req, res);
};
