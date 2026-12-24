import type { Express } from "express";
import { roomOgPng } from "./ogImage";

/**
 * /api/og/12.png — the room's own preview picture. Public, no auth, no signed
 * URL, plain GET: a chat app fetches it with no cookies and expects a raster
 * image. A room's number never changes, so the bytes never change either.
 */
export function registerOgRoute(app: Express) {
  app.get(/^\/api\/og\/(\d{1,12})\.png$/, async (req, res) => {
    const roomNumber = Number((req.params as unknown as string[])[0]);
    try {
      const png = await roomOgPng(roomNumber);
      res
        .status(200)
        .set({
          "Content-Type": "image/png",
          "Content-Length": String(png.length),
          "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
          "Access-Control-Allow-Origin": "*",
        })
        .end(png);
    } catch (error) {
      console.error("og image failed", error);
      res.status(500).set("Cache-Control", "no-store").json({ error: "مش قادر أجهز الصورة دلوقتي." });
    }
  });
}
