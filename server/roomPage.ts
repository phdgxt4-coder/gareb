import fs from "node:fs";
import path from "node:path";
import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { chatRooms } from "../drizzle/schema";
import { getDb } from "./db";
import { resolveRoomId } from "./chatApi";

const PRIMARY_ORIGIN = "https://kosom-elmorshdeen.vercel.app";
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
 * Serves /12 (a room's number) as HTML carrying that room's link preview, then
 * lets the single-page app take over. Chat apps share links into WhatsApp and
 * Telegram, so the preview has to describe the room rather than the site.
 * /c/12 and the old suffixed form /c/12-a7f redirect here.
 */
export function registerRoomPage(app: Express, distPath: string) {
  const indexPath = path.join(distPath, "index.html");
  let template: string | null = null;
  const loadTemplate = () => {
    if (template === null) template = fs.readFileSync(indexPath, "utf8");
    return template;
  };
  // On a serverless host the shell is bundled beside the function; if it is ever
  // missing the preview still has to answer instead of hanging the request.
  const loadTemplateOrFallback = () => {
    try {
      return loadTemplate();
    } catch {
      return '<!doctype html><html lang="ar" dir="rtl"><head><!--OG--></head><body></body></html>';
    }
  };

  async function sendRoomPage(req: Request, res: Response, param: string) {
    let title = "هحميك من المرشدين";
    let description = "غرفة دردشة برابط واحد، بدون حساب. الرسائل والصور تختفي بعد المدة اللي اختارها صاحب الغرفة.";
    let canonical = param;
    let imageRoom: number | null = null;
    try {
      const db = ROOM_ID.test(param) ? await getDb() : null;
      if (db) {
        const roomId = await resolveRoomId(db, param);
        const [room] = await db.select({
          roomNumber: chatRooms.roomNumber,
          passwordHash: chatRooms.passwordHash,
          retentionMinutes: chatRooms.retentionMinutes,
          expiresAt: chatRooms.expiresAt,
        }).from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
        if (room && !(room.expiresAt && room.expiresAt.getTime() <= Date.now())) {
          const retention = retentionLabel(room.retentionMinutes);
          canonical = String(room.roomNumber);
          imageRoom = room.roomNumber;
          title = room.passwordHash ? "هحميك من المرشدين — غرفة محمية" : "هحميك من المرشدين — غرفة سرية";
          description = room.passwordHash
            ? `غرفة دردشة محمية بكلمة مرور · ${retention}`
            : `ادخل الغرفة من الرابط · ${retention} · بدون حساب`;
        }
      }
    } catch {
      // A preview must never break the page: fall back to the generic card.
    }
    // The address the app hands out, whatever host the request came in on: a
    // preview fetched through an old domain must still point at the live one.
import path from "node:path";
import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { chatRooms } from "../drizzle/schema";
import { getDb } from "./db";
import { resolveRoomId } from "./chatApi";

const PRIMARY_ORIGIN = "https://kosom-elmorshdeen.vercel.app";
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
 * Serves /12 (a room's number) as HTML carrying that room's link preview, then
 * lets the single-page app take over. Chat apps share links into WhatsApp and
 * Telegram, so the preview has to describe the room rather than the site.
 * /c/12 and the old suffixed form /c/12-a7f redirect here.
 */
export function registerRoomPage(app: Express, distPath: string) {
  const indexPath = path.join(distPath, "index.html");
  let template: string | null = null;
  const loadTemplate = () => {
    if (template === null) template = fs.readFileSync(indexPath, "utf8");
    return template;
  };
  // On a serverless host the shell is bundled beside the function; if it is ever
  // missing the preview still has to answer instead of hanging the request.
  const loadTemplateOrFallback = () => {
    try {
      return loadTemplate();
    } catch {
      return '<!doctype html><html lang="ar" dir="rtl"><head><!--OG--></head><body></body></html>';
    }
  };

  async function sendRoomPage(req: Request, res: Response, param: string) {
    let title = "هحميك من المرشدين";
    let description = "غرفة دردشة برابط واحد، بدون حساب. الرسائل والصور تختفي بعد المدة اللي اختارها صاحب الغرفة.";
    let canonical = param;
    let imageRoom: number | null = null;
    try {
      const db = ROOM_ID.test(param) ? await getDb() : null;
      if (db) {
        const roomId = await resolveRoomId(db, param);
        const [room] = await db.select({
          roomNumber: chatRooms.roomNumber,
          passwordHash: chatRooms.passwordHash,
          retentionMinutes: chatRooms.retentionMinutes,
          expiresAt: chatRooms.expiresAt,
        }).from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
        if (room && !(room.expiresAt && room.expiresAt.getTime() <= Date.now())) {
          const retention = retentionLabel(room.retentionMinutes);
          canonical = String(room.roomNumber);
          imageRoom = room.roomNumber;
          title = room.passwordHash ? "هحميك من المرشدين — غرفة محمية" : "هحميك من المرشدين — غرفة سرية";
          description = room.passwordHash
            ? `غرفة دردشة محمية بكلمة مرور · ${retention}`
            : `ادخل الغرفة من الرابط · ${retention} · بدون حساب`;
        }
      }
    } catch {
      // A preview must never break the page: fall back to the generic card.
    }
    // The address the app hands out, whatever host the request came in on: a
    // preview fetched through an old domain must still point at the live one.
    const origin = PRIMARY_ORIGIN;
    // A real room shows its own picture; anything else keeps the site image.
    const image = imageRoom !== null ? `${origin}/api/og/${imageRoom}.png` : `${origin}/og.jpg`;
    const meta = [
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="هحميك من المرشدين" />`,
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:url" content="${escapeHtml(`${origin}/${canonical}`)}" />`,
      `<meta property="og:image" content="${escapeHtml(image)}" />`,
      `<meta property="og:image:type" content="${image.endsWith(".png") ? "image/png" : "image/jpeg"}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
      `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
      `<meta name="description" content="${escapeHtml(description)}" />`,
      `<title>${escapeHtml(title)}</title>`,
    ].join("\n    ");
    // The template carries a default title and description for every other page;
    // a room page replaces them so a link preview never shows two of each.
    const html = loadTemplateOrFallback()
      .replace(/<title>[^<]*<\/title>/, "")
      .replace(/<meta name="description"[^>]*>/, "")
      // The shell carries site-level preview tags; a room page supplies its own.
      .replace(/\n?\s*<meta (?:property="og:|name="twitter:)[^>]*>/g, "")
      .replace("<!--OG-->", meta);
    res.set({ "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" }).send(html);
  }

  // The canonical room link: /12.
  app.get("/:roomNumber", (req, res, next) => {
    if (!/^\d{1,12}$/.test(req.params.roomNumber)) return next();
    if (!req.accepts("html")) return next();
    void sendRoomPage(req, res, req.params.roomNumber).catch(next);
  });

  // Anything shared earlier keeps working: /c/12 and /c/12-a7f redirect to /12.
  app.get("/c/:roomId", async (req, res, next) => {
    if (!req.accepts("html")) return next();
    const roomId = req.params.roomId;
    if (/^\d{1,12}$/.test(roomId)) return res.redirect(301, `/${roomId}`);
    try {
      const db = ROOM_ID.test(roomId) ? await getDb() : null;
      if (db) {
        const [room] = await db.select({ roomNumber: chatRooms.roomNumber })
          .from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
        if (room) return res.redirect(301, `/${room.roomNumber}`);
      }
    } catch {
      // Fall through and render the page for the id as given.
    }
    void sendRoomPage(req, res, roomId).catch(next);
  });
}
