import fs from "node:fs";
import path from "node:path";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { chatRooms } from "../drizzle/schema";
import { getDb } from "./db";

const ROOM_ID = /^[A-Za-z0-9_-]{1,48}$/;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function retentionLabel(minutes: number | null): string {
  if (minutes === null) return "بدون حذف تلقائي";
  if (minutes % 1440 === 0) return `${minutes / 1440} يوم`;
  if (minutes % 60 === 0) return `${minutes / 60} ساعة`;
  return `${minutes} دقيقة`;
}

/**
 * Serves /c/:roomId as HTML carrying that room's link preview, then lets the
 * single-page app take over. Chat apps share links into WhatsApp and Telegram,
 * so the preview has to describe the room rather than the site.
 */
export function registerRoomPage(app: Express, distPath: string) {
  const indexPath = path.join(distPath, "index.html");
  let template: string | null = null;
  const loadTemplate = () => {
    if (template === null) template = fs.readFileSync(indexPath, "utf8");
    return template;
  };

  app.get("/c/:roomId", async (req, res, next) => {
    if (!req.accepts("html")) return next();
    const roomId = req.params.roomId;
    let title = "غريب — دردشة مؤقتة";
    let description = "غرفة دردشة برابط واحد، بدون حساب. الرسائل والصور تختفي بعد المدة اللي اختارها صاحب الغرفة.";
    try {
      const db = ROOM_ID.test(roomId) ? await getDb() : null;
      if (db) {
        const [room] = await db.select({
          passwordHash: chatRooms.passwordHash,
          retentionMinutes: chatRooms.retentionMinutes,
          expiresAt: chatRooms.expiresAt,
        }).from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
        if (room && !(room.expiresAt && room.expiresAt.getTime() <= Date.now())) {
          const retention = retentionLabel(room.retentionMinutes);
          title = room.passwordHash ? "غريب — غرفة محمية" : "غريب — غرفة سرية";
          description = room.passwordHash
            ? `غرفة دردشة محمية بكلمة مرور · ${retention}`
            : `ادخل الغرفة من الرابط · ${retention} · بدون حساب`;
        }
      }
    } catch {
      // A preview must never break the page: fall back to the generic card.
    }
    const origin = `${req.protocol}://${req.get("host") ?? ""}`;
    const meta = [
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="غريب" />`,
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:url" content="${escapeHtml(`${origin}/c/${roomId}`)}" />`,
      `<meta property="og:image" content="${escapeHtml(`${origin}/og.png`)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
      `<meta name="twitter:image" content="${escapeHtml(`${origin}/og.png`)}" />`,
      `<meta name="description" content="${escapeHtml(description)}" />`,
      `<title>${escapeHtml(title)}</title>`,
    ].join("\n    ");
    // The template carries a default title and description for every other page;
    // a room page replaces them so a link preview never shows two of each.
    const html = loadTemplate()
      .replace(/<title>[^<]*<\/title>/, "")
      .replace(/<meta name="description"[^>]*>/, "")
      .replace("<!--OG-->", meta);
    res.set({ "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" }).send(html);
  });
}
