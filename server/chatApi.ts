import type { Express, Request, Response } from "express";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import { chatMessages, chatParticipants, chatRooms } from "../drizzle/schema";
import { getDb } from "./db";
import { decryptMessage, encryptMessage } from "./messageCrypto";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_CHARS = 4000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const newToken = (size = 24) => randomBytes(size).toString("base64url");

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

function passwordParts(password?: unknown) {
  if (typeof password !== "string" || password.length === 0) return null;
  if (password.length < 4 || password.length > 72) throw new Error("كلمة المرور يجب أن تكون بين 4 و72 حرفًا.");
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function validPassword(password: unknown, salt: string | null, hash: string | null) {
  if (!salt || !hash) return true;
  if (typeof password !== "string" || password.length > 72) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

async function dbOrFail(res: Response) {
  const db = await getDb();
  if (!db) fail(res, 503, "الخدمة غير متاحة الآن. حاول مرة أخرى.");
  return db;
}

async function eraseExpiredRoom(roomId: string) {
  const db = await getDb();
  if (!db) return false;
  const [room] = await db.select({ id: chatRooms.id, expiresAt: chatRooms.expiresAt })
    .from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
  if (!room) return true;
  if (room.expiresAt && room.expiresAt.getTime() <= Date.now()) {
    await db.delete(chatRooms).where(eq(chatRooms.id, roomId));
    return true;
  }
  return false;
}

async function roomAndMember(req: Request, res: Response) {
  const roomId = req.params.roomId;
  if (await eraseExpiredRoom(roomId)) {
    fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
    return null;
  }
  const db = await dbOrFail(res);
  if (!db) return null;
  const token = req.get("x-chat-token") || "";
  if (token.length < 24) {
    fail(res, 401, "انضم إلى الغرفة أولًا.");
    return null;
  }
  const [member] = await db.select({ guestNumber: chatParticipants.guestNumber })
    .from(chatParticipants)
    .where(and(eq(chatParticipants.roomId, roomId), eq(chatParticipants.token, token)))
    .limit(1);
  if (!member) {
    fail(res, 401, "تعذر التحقق من مشاركتك. أعد الانضمام إلى الغرفة.");
    return null;
  }
  const [room] = await db.select().from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
  if (!room) {
    fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
    return null;
  }
  return { db, room, member, token };
}

function imageKind(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export function registerChatRoutes(app: Express) {
  app.post("/api/chat", async (req, res) => {
    try {
      let credentials: ReturnType<typeof passwordParts>;
      try { credentials = passwordParts(req.body?.password); }
      catch (error) { return fail(res, 400, error instanceof Error ? error.message : "كلمة المرور غير صالحة."); }
      const db = await dbOrFail(res);
      if (!db) return;
      const retentionMinutes = req.body?.retentionMinutes === null ? null : Number(req.body?.retentionMinutes ?? 420);
      if (retentionMinutes !== null && (!Number.isSafeInteger(retentionMinutes) || retentionMinutes < 1 || retentionMinutes > 3_000_000)) return fail(res, 400, "مدة الاحتفاظ لازم تكون من دقيقة إلى 3,000,000 دقيقة.");
      const roomId = newToken(24);
      await db.insert(chatRooms).values({
        id: roomId,
        passwordSalt: credentials?.salt ?? null,
        passwordHash: credentials?.hash ?? null,
        retentionMinutes,
      });
      const token = newToken();
      await db.update(chatRooms).set({ guestCount: 1 }).where(eq(chatRooms.id, roomId));
      await db.insert(chatParticipants).values({ roomId, token, guestNumber: 1 });
      res.status(201).json({ roomId, token, guestNumber: 1 });
    } catch (error) {
      console.error("Create chat failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إنشاء الغرفة. حاول مرة أخرى.");
    }
  });

  app.get("/api/chat/:roomId/info", async (req, res) => {
    try {
      const roomId = req.params.roomId;
      if (await eraseExpiredRoom(roomId)) return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      const db = await dbOrFail(res);
      if (!db) return;
      const [room] = await db.select({ passwordHash: chatRooms.passwordHash, expiresAt: chatRooms.expiresAt })
        .from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
      if (!room) return fail(res, 404, "هذا الرابط غير موجود أو لم يعد صالحًا.");
      if (room.expiresAt && room.expiresAt.getTime() <= Date.now()) {
        await db.delete(chatRooms).where(eq(chatRooms.id, roomId));
        return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      }
      res.set("Cache-Control", "no-store").json({ passwordRequired: Boolean(room.passwordHash) });
    } catch (error) {
      console.error("Read room info failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر التحقق من الغرفة.");
    }
  });

  app.post("/api/chat/:roomId/join", async (req, res) => {
    try {
      const roomId = req.params.roomId;
      if (await eraseExpiredRoom(roomId)) return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      const db = await dbOrFail(res);
      if (!db) return;
      const [room] = await db.select().from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
      if (!room) return fail(res, 404, "هذا الرابط غير موجود أو لم يعد صالحًا.");
      if (!validPassword(req.body?.password, room.passwordSalt, room.passwordHash)) {
        return fail(res, 403, "كلمة المرور غير صحيحة.");
      }
      const token = newToken();
      const joined = await db.transaction(async tx => {
        const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1).for("update");
        if (!locked) return null;
        if (locked.expiresAt && locked.expiresAt.getTime() <= Date.now()) return null;
        const guestNumber = locked.guestCount + 1;
        await tx.update(chatRooms).set({ guestCount: guestNumber }).where(eq(chatRooms.id, roomId));
        await tx.insert(chatParticipants).values({ roomId, token, guestNumber });
        return guestNumber;
      });
      if (!joined) {
        await eraseExpiredRoom(roomId);
        return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      }
      res.json({ token, guestNumber: joined });
    } catch (error) {
      console.error("Join chat failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر دخول الغرفة. حاول مرة أخرى.");
    }
  });

  app.get("/api/chat/:roomId/messages", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const after = Number(req.query.after || 0);
      const before = Number(req.query.before || 0);
      let messages;
      if (req.query.recent === "1") {
        const recent = await access.db.select({ id: chatMessages.id, senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body, imageMime: chatMessages.imageMime, createdAt: chatMessages.createdAt, editedAt: chatMessages.editedAt, replyToId: chatMessages.replyToId, replyToNumber: chatMessages.replyToNumber, replyPreview: chatMessages.replyPreview })
          .from(chatMessages).where(eq(chatMessages.roomId, access.room.id)).orderBy(desc(chatMessages.id)).limit(81);
        messages = recent.reverse();
      } else if (Number.isSafeInteger(after) && after > 0) {
        messages = await access.db.select({ id: chatMessages.id, senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body, imageMime: chatMessages.imageMime, createdAt: chatMessages.createdAt, editedAt: chatMessages.editedAt, replyToId: chatMessages.replyToId, replyToNumber: chatMessages.replyToNumber, replyPreview: chatMessages.replyPreview })
          .from(chatMessages).where(and(eq(chatMessages.roomId, access.room.id), gt(chatMessages.id, after)))
          .orderBy(asc(chatMessages.id)).limit(80);
      } else if (Number.isSafeInteger(before) && before > 0) {
        const older = await access.db.select({ id: chatMessages.id, senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body, imageMime: chatMessages.imageMime, createdAt: chatMessages.createdAt, editedAt: chatMessages.editedAt, replyToId: chatMessages.replyToId, replyToNumber: chatMessages.replyToNumber, replyPreview: chatMessages.replyPreview })
          .from(chatMessages).where(and(eq(chatMessages.roomId, access.room.id), lt(chatMessages.id, before)))
          .orderBy(desc(chatMessages.id)).limit(81);
        messages = older.reverse();
      } else {
        const recent = await access.db.select({ id: chatMessages.id, senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body, imageMime: chatMessages.imageMime, createdAt: chatMessages.createdAt, editedAt: chatMessages.editedAt, replyToId: chatMessages.replyToId, replyToNumber: chatMessages.replyToNumber, replyPreview: chatMessages.replyPreview })
          .from(chatMessages).where(eq(chatMessages.roomId, access.room.id))
          .orderBy(desc(chatMessages.id)).limit(81);
        messages = recent.reverse();
      }
      const hasMore = messages.length > 80;
      if (hasMore) messages = before > 0 ? messages.slice(1) : messages.slice(-80);
      res.set("Cache-Control", "no-store").json({
        room: { guestNumber: access.member.guestNumber, startedAt: access.room.startedAt, expiresAt: access.room.expiresAt, retentionMinutes: access.room.retentionMinutes },
        messages: messages.map(message => ({ ...message, body: decryptMessage(message.body), replyPreview: decryptMessage(message.replyPreview), media: message.kind === "image" ? `/api/chat/${access.room.id}/media/${message.id}` : null })),
        hasMore,
      });
    } catch (error) {
      console.error("Read chat failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تحميل الرسائل.");
    }
  });

  app.get("/api/chat/:roomId/participants", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const participants = await access.db.select({ guestNumber: chatParticipants.guestNumber, joinedAt: chatParticipants.joinedAt })
        .from(chatParticipants).where(eq(chatParticipants.roomId, access.room.id)).orderBy(asc(chatParticipants.guestNumber));
      res.set("Cache-Control", "no-store").json({ count: participants.length, participants });
    } catch (error) {
      console.error("Read participants failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تحميل قائمة الأعضاء.");
    }
  });

  app.post("/api/chat/:roomId/messages", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const now = new Date();
      if (access.room.expiresAt && access.room.expiresAt.getTime() <= now.getTime()) {
        await access.db.delete(chatRooms).where(eq(chatRooms.id, access.room.id));
        return fail(res, 410, "انتهى وقت هذه الغرفة.");
      }
      const kind = req.body?.kind;
      if (kind === "text") {
        const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
        if (!body || body.length > MAX_TEXT_CHARS) return fail(res, 400, "اكتب رسالة من حرف إلى 4000 حرف.");
        await access.db.transaction(async tx => {
          const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
          if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
          const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
          await tx.update(chatRooms).set({ startedAt: locked.startedAt ?? now, expiresAt }).where(eq(chatRooms.id, locked.id));
          let replyToId: number | null = null, replyToNumber: number | null = null, replyPreview: string | null = null;
          if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
            replyToId = Number(req.body.replyToId);
            if (!Number.isSafeInteger(replyToId) || replyToId < 1) throw new Error("INVALID_REPLY");
            const [parent] = await tx.select({ senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body }).from(chatMessages).where(and(eq(chatMessages.id, replyToId), eq(chatMessages.roomId, locked.id))).limit(1);
            if (!parent) throw new Error("INVALID_REPLY");
            replyToNumber = parent.senderNumber;
            replyPreview = parent.kind === "image" ? "صورة" : (decryptMessage(parent.body) || "").slice(0, 240);
          }
          await tx.insert(chatMessages).values({ roomId: locked.id, senderNumber: access.member.guestNumber, kind: "text", body: encryptMessage(body), replyToId, replyToNumber, replyPreview: replyPreview === null ? null : encryptMessage(replyPreview) });
        });
      } else if (kind === "image") {
        const base64 = req.body?.imageBase64;
        const claimedMime = req.body?.mimeType;
        if (typeof base64 !== "string" || !IMAGE_TYPES.has(claimedMime)) return fail(res, 400, "نوع الصورة غير مدعوم.");
        const estimate = Math.floor(base64.length * 3 / 4);
        if (estimate < 1 || estimate > MAX_IMAGE_BYTES) return fail(res, 413, "حجم الصورة أكبر من 4 ميغابايت.");
        const bytes = Buffer.from(base64, "base64");
        const detectedMime = imageKind(bytes);
        if (bytes.length > MAX_IMAGE_BYTES || detectedMime !== claimedMime) return fail(res, 400, "محتوى الملف لا يطابق نوع صورة مدعوم.");
        await access.db.transaction(async tx => {
          const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
          if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
          const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
          await tx.update(chatRooms).set({ startedAt: locked.startedAt ?? now, expiresAt }).where(eq(chatRooms.id, locked.id));
          let replyToId: number | null = null, replyToNumber: number | null = null, replyPreview: string | null = null;
          if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
            replyToId = Number(req.body.replyToId);
            if (!Number.isSafeInteger(replyToId) || replyToId < 1) throw new Error("INVALID_REPLY");
            const [parent] = await tx.select({ senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body }).from(chatMessages).where(and(eq(chatMessages.id, replyToId), eq(chatMessages.roomId, locked.id))).limit(1);
            if (!parent) throw new Error("INVALID_REPLY");
            replyToNumber = parent.senderNumber;
            replyPreview = parent.kind === "image" ? "صورة" : (decryptMessage(parent.body) || "").slice(0, 240);
          }
          await tx.insert(chatMessages).values({ roomId: locked.id, senderNumber: access.member.guestNumber, kind: "image", imageMime: detectedMime, imageBytes: encryptMessage(bytes.toString("base64")), replyToId, replyToNumber, replyPreview: replyPreview === null ? null : encryptMessage(replyPreview) });
        });
      } else {
        return fail(res, 400, "المتاح في الغرفة هو النص والصور فقط.");
      }
      res.status(201).json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === "ROOM_EXPIRED") {
        await (await getDb())?.delete(chatRooms).where(eq(chatRooms.id, req.params.roomId));
        return fail(res, 410, "انتهى وقت هذه الغرفة.");
      }
      if (error instanceof Error && error.message === "INVALID_REPLY") return fail(res, 400, "الرسالة المراد الرد عليها لم تعد موجودة.");
      console.error("Send chat message failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إرسال الرسالة.");
    }
  });

  app.put("/api/chat/:roomId/messages/:messageId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const messageId = Number(req.params.messageId);
      const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
      if (!Number.isSafeInteger(messageId) || messageId < 1 || !body || body.length > MAX_TEXT_CHARS) return fail(res, 400, "الرسالة المعدّلة لازم تكون من حرف إلى 4000 حرف.");
      const [result] = await access.db.update(chatMessages).set({ body: encryptMessage(body), editedAt: new Date() })
        .where(and(eq(chatMessages.id, messageId), eq(chatMessages.roomId, access.room.id), eq(chatMessages.senderNumber, access.member.guestNumber), eq(chatMessages.kind, "text")));
      if ((result as unknown as { affectedRows?: number }).affectedRows === 0) return fail(res, 404, "تقدر تعدّل رسائلك النصية فقط.");
      res.json({ ok: true });
    } catch (error) {
      console.error("Edit message failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تعديل الرسالة.");
    }
  });

  app.delete("/api/chat/:roomId/messages/:messageId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const messageId = Number(req.params.messageId);
      if (!Number.isSafeInteger(messageId) || messageId < 1) return fail(res, 400, "رقم الرسالة غير صالح.");
      const [result] = await access.db.delete(chatMessages).where(and(eq(chatMessages.id, messageId), eq(chatMessages.roomId, access.room.id), eq(chatMessages.senderNumber, access.member.guestNumber)));
      if ((result as unknown as { affectedRows?: number }).affectedRows === 0) return fail(res, 404, "تقدر تحذف رسائلك فقط.");
      res.json({ ok: true });
    } catch (error) {
      console.error("Delete message failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر حذف الرسالة.");
    }
  });

  app.get("/api/chat/:roomId/media/:messageId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const messageId = Number(req.params.messageId);
      if (!Number.isSafeInteger(messageId) || messageId < 1) return fail(res, 404, "الصورة غير موجودة.");
      const [message] = await access.db.select({ imageBytes: chatMessages.imageBytes, imageMime: chatMessages.imageMime })
        .from(chatMessages).where(and(eq(chatMessages.id, messageId), eq(chatMessages.roomId, access.room.id), eq(chatMessages.kind, "image"))).limit(1);
      if (!message?.imageBytes || !message.imageMime) return fail(res, 404, "الصورة غير موجودة.");
      res.set({ "Content-Type": message.imageMime, "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" });
      const plaintext = decryptMessage(message.imageBytes);
      if (!plaintext) return fail(res, 404, "الصورة غير موجودة.");
      res.send(Buffer.from(plaintext, "base64"));
    } catch (error) {
      console.error("Read chat image failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تحميل الصورة.");
    }
  });

  // Best-effort purge while the service is running; all access paths also enforce expiry.
  const cleanup = async () => {
    try {
      const db = await getDb();
      if (!db) return;
      await db.delete(chatRooms).where(lt(chatRooms.expiresAt, new Date()));
    } catch (error) {
      console.error("Chat expiry sweep failed:", error instanceof Error ? error.message : "unknown");
    }
  };
  const timer = setInterval(() => void cleanup(), 60_000);
  timer.unref();
  void cleanup();
}
