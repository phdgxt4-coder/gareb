import type { Express, Request, Response } from "express";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { chatMessages, chatParticipants, chatRooms, mediaParts, roomCounter, roomEvents, uploadSessions } from "../drizzle/schema";
import { getDb } from "./db";
import { decryptMessage, encryptMessage } from "./messageCrypto";
import { LIMITS, clientIp, limit } from "./rateLimit";

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
// Any file type, same per-file ceiling as an image: the host refuses bodies over
// 4.5 MB, so one file per request keeps uploads inside that limit.
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
// A file sent in parts: each part stays under the host body limit, the whole file may be large.
const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_PART_BYTES = 2_500_000;
const MAX_PARTS = Math.ceil(MAX_FILE_BYTES / MAX_PART_BYTES);
const MAX_TEXT_CHARS = 4000;
// Per-room ceilings: they bound how much one shared link can cost the database.
const MAX_MESSAGES_PER_ROOM = 3000;
const MAX_ROOM_IMAGE_BYTES = 1024 * 1024 * 1024;
// A member counts as present while their tab is polling; the poll runs every ~3s.
const PRESENCE_WINDOW_MS = 90_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
// Anything else is stored and handed back as a download, never rendered in place.
const INLINE_TYPES = new Set([...IMAGE_TYPES, "video/mp4", "video/webm", "video/quicktime", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm", "audio/aac"]);
const cleanFileName = (value: unknown) => {
  const raw = typeof value === "string" ? value : "";
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 180);
  return cleaned || "ملف";
};

// A room where nothing has been said for an hour is deleted, so no room holds
// space for nothing. A room with no messages at all counts from its creation.
// The check is cheap and runs at most once every two minutes per instance, on
// whatever request happens to arrive, plus the daily sweep from the host.
const IDLE_ROOM_MS = 60 * 60_000;
let lastIdleSweep = 0;
async function sweepIdleRooms(db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  if (Date.now() - lastIdleSweep < 120_000) return 0;
  lastIdleSweep = Date.now();
  try {
    const rooms = await db.select({ id: chatRooms.id, createdAt: chatRooms.createdAt }).from(chatRooms);
    if (!rooms.length) return 0;
    const lastByRoom = new Map<string, number>();
    // Epoch seconds straight from the database: comparing formatted timestamps in
    // JavaScript shifts them by the server's timezone and deletes live rooms.
    const rows = await db.select({ roomId: chatMessages.roomId, last: sql<number>`unix_timestamp(max(${chatMessages.createdAt}))` })
      .from(chatMessages).groupBy(chatMessages.roomId);
    for (const row of rows) if (row.last) lastByRoom.set(row.roomId, Number(row.last) * 1000);
    const cutoff = Date.now() - IDLE_ROOM_MS;
    const idle = rooms.filter(room => (lastByRoom.get(room.id) ?? room.createdAt.getTime()) < cutoff).map(room => room.id);
    if (!idle.length) return 0;
    await db.delete(chatRooms).where(inArray(chatRooms.id, idle));
    return idle.length;
  } catch (error) {
    console.error("Idle sweep failed:", error instanceof Error ? error.message : "unknown");
    return 0;
  }
}

const newToken = (size = 24) => randomBytes(size).toString("base64url");
// A short suffix keeps the numbered link from being walked; plain numbers still
// resolve, so turning it off is one environment variable.
const SUFFIX_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
// Off by default: links are the plain room number. ROOM_LINK_SUFFIX=on adds a short suffix.
const suffixEnabled = () => process.env.ROOM_LINK_SUFFIX === "on";
const shortSuffix = () => Array.from(randomBytes(3)).map(byte => SUFFIX_ALPHABET[byte % SUFFIX_ALPHABET.length]).join("");

/** Rooms are keyed by their public slug; a bare number still finds its room. */
export async function resolveRoomId(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, param: string) {
  if (!/^\d{1,12}$/.test(param)) return param;
  const [room] = await db.select({ id: chatRooms.id }).from(chatRooms).where(eq(chatRooms.roomNumber, Number(param))).limit(1);
  return room?.id ?? param;
}

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

function tooMany(res: Response, retryAfterSeconds: number, error: string) {
  res.set("Retry-After", String(retryAfterSeconds));
  fail(res, 429, error);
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

async function eraseExpiredRoom(param: string) {
  const db = await getDb();
  if (!db) return false;
  const roomId = await resolveRoomId(db, param);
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
  if (await eraseExpiredRoom(req.params.roomId)) {
    fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
    return null;
  }
  const db = await dbOrFail(res);
  if (!db) return null;
  const roomId = await resolveRoomId(db, req.params.roomId);
  const token = req.get("x-chat-token") || (typeof req.query.token === "string" ? req.query.token : "");
  if (token.length < 24) {
    fail(res, 401, "انضم إلى الغرفة أولًا.");
    return null;
  }
  const [member] = await db.select({ guestNumber: chatParticipants.guestNumber, lastSeenAt: chatParticipants.lastSeenAt })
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

/** Marks presence without writing on every poll: at most one update per member per 20s. */
async function touchMember(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, token: string, lastSeenAt: Date) {
  if (Date.now() - lastSeenAt.getTime() < 20_000) return;
  await db.update(chatParticipants).set({ lastSeenAt: new Date() }).where(eq(chatParticipants.token, token));
}

function imageKind(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const messageColumns = {
  id: chatMessages.id,
  senderNumber: chatMessages.senderNumber,
  kind: chatMessages.kind,
  body: chatMessages.body,
  imageMime: chatMessages.imageMime,
  imageByteSize: chatMessages.imageByteSize,
  fileName: chatMessages.fileName,
  createdAt: chatMessages.createdAt,
  editedAt: chatMessages.editedAt,
  replyToId: chatMessages.replyToId,
  replyToNumber: chatMessages.replyToNumber,
  replyPreview: chatMessages.replyPreview,
};

export function registerChatRoutes(app: Express) {
  app.post("/api/chat", async (req, res) => {
    try {
      const creation = limit(`create:${clientIp(req)}`, LIMITS.createRoomPerIp.max, LIMITS.createRoomPerIp.windowMs);
      if (!creation.ok) return tooMany(res, creation.retryAfterSeconds, "عملت غرف كتير من نفس الجهاز. جرّب بعد شوية.");
      let credentials: ReturnType<typeof passwordParts>;
      try { credentials = passwordParts(req.body?.password); }
      catch (error) { return fail(res, 400, error instanceof Error ? error.message : "كلمة المرور غير صالحة."); }
      const db = await dbOrFail(res);
      if (!db) return;
      await sweepIdleRooms(db);
      const retentionMinutes = req.body?.retentionMinutes === null ? null : Number(req.body?.retentionMinutes ?? 420);
      if (retentionMinutes !== null && (!Number.isSafeInteger(retentionMinutes) || retentionMinutes < 1 || retentionMinutes > 3_000_000)) return fail(res, 400, "مدة الاحتفاظ لازم تكون من دقيقة إلى 3,000,000 دقيقة.");
      const token = newToken();
      // The counter row is locked, incremented and read in one transaction, so
      // consecutive numbers are guaranteed even when two people press at once.
      const roomNumber = await db.transaction(async tx => {
        await tx.insert(roomCounter).values({ id: 1, lastNumber: 0 }).onDuplicateKeyUpdate({ set: { lastNumber: sql`last_number` } });
        await tx.update(roomCounter).set({ lastNumber: sql`${roomCounter.lastNumber} + 1` }).where(eq(roomCounter.id, 1));
        const [row] = await tx.select({ lastNumber: roomCounter.lastNumber }).from(roomCounter).where(eq(roomCounter.id, 1)).limit(1).for("update");
        return row.lastNumber;
      });
      const roomId = suffixEnabled() ? `${roomNumber}-${shortSuffix()}` : String(roomNumber);
      await db.insert(chatRooms).values({
        id: roomId,
        roomNumber,
        creatorToken: token,
        passwordSalt: credentials?.salt ?? null,
        passwordHash: credentials?.hash ?? null,
        retentionMinutes,
        guestCount: 1,
      });
      await db.insert(chatParticipants).values({ roomId, token, guestNumber: 1 });
      res.status(201).json({ roomId, roomNumber, token, guestNumber: 1, isCreator: true });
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
      const [room] = await db.select({ passwordHash: chatRooms.passwordHash, expiresAt: chatRooms.expiresAt, retentionMinutes: chatRooms.retentionMinutes })
        .from(chatRooms).where(eq(chatRooms.id, roomId)).limit(1);
      if (!room) return fail(res, 404, "هذا الرابط غير موجود أو لم يعد صالحًا.");
      if (room.expiresAt && room.expiresAt.getTime() <= Date.now()) {
        await db.delete(chatRooms).where(eq(chatRooms.id, roomId));
        return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      }
      res.set("Cache-Control", "no-store").json({
        passwordRequired: Boolean(room.passwordHash),
        retentionMinutes: room.retentionMinutes,
      });
    } catch (error) {
      console.error("Read room info failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر التحقق من الغرفة.");
    }
  });

  app.post("/api/chat/:roomId/join", async (req, res) => {
    try {
      const roomId = req.params.roomId;
      const attempt = limit(`join:${clientIp(req)}:${roomId}`, LIMITS.joinPerRoom.max, LIMITS.joinPerRoom.windowMs);
      if (!attempt.ok) return tooMany(res, attempt.retryAfterSeconds, "محاولات دخول كتير على الغرفة دي. استنى شوية وجرّب تاني.");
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
        await tx.insert(roomEvents).values({ roomId, kind: "joined", guestNumber });
        return guestNumber;
      });
      if (!joined) {
        await eraseExpiredRoom(roomId);
        return fail(res, 410, "انتهى وقت هذه الغرفة، والرابط لم يعد صالحًا.");
      }
      res.json({ token, guestNumber: joined, isCreator: false });
    } catch (error) {
      console.error("Join chat failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر دخول الغرفة. حاول مرة أخرى.");
    }
  });

  app.get("/api/chat/:roomId/messages", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      await touchMember(access.db, access.token, access.member.lastSeenAt);
      void sweepIdleRooms(access.db);
      const after = Number(req.query.after || 0);
      const before = Number(req.query.before || 0);
      let messages;
      if (req.query.recent === "1") {
        const recent = await access.db.select(messageColumns)
          .from(chatMessages).where(eq(chatMessages.roomId, access.room.id)).orderBy(desc(chatMessages.id)).limit(81);
        messages = recent.reverse();
      } else if (Number.isSafeInteger(after) && after > 0) {
        messages = await access.db.select(messageColumns)
          .from(chatMessages).where(and(eq(chatMessages.roomId, access.room.id), gt(chatMessages.id, after)))
          .orderBy(asc(chatMessages.id)).limit(80);
      } else if (Number.isSafeInteger(before) && before > 0) {
        const older = await access.db.select(messageColumns)
          .from(chatMessages).where(and(eq(chatMessages.roomId, access.room.id), lt(chatMessages.id, before)))
          .orderBy(desc(chatMessages.id)).limit(81);
        messages = older.reverse();
      } else {
        const recent = await access.db.select(messageColumns)
          .from(chatMessages).where(eq(chatMessages.roomId, access.room.id))
          .orderBy(desc(chatMessages.id)).limit(81);
        messages = recent.reverse();
      }
      const hasMore = messages.length > 80;
      if (hasMore) messages = before > 0 ? messages.slice(1) : messages.slice(-80);
      // While someone is uploading, everyone else sees who it is. A session that
      // has not been touched for 45 seconds is treated as abandoned, so a phone
      // that died mid-upload cannot lock the room for anybody.
      const [activeUpload] = await access.db.select({ guestNumber: chatParticipants.guestNumber, createdAt: uploadSessions.createdAt })
        .from(uploadSessions)
        .innerJoin(chatParticipants, eq(chatParticipants.token, uploadSessions.token))
        .where(and(
          eq(uploadSessions.roomId, access.room.id),
          isNull(uploadSessions.completedAt),
          gt(uploadSessions.createdAt, new Date(Date.now() - 45_000)),
        ))
        .orderBy(desc(uploadSessions.createdAt)).limit(1);
      const [presence] = await access.db.select({
        online: sql<number>`count(*)`,
      }).from(chatParticipants).where(and(
        eq(chatParticipants.roomId, access.room.id),
        gte(chatParticipants.lastSeenAt, new Date(Date.now() - PRESENCE_WINDOW_MS)),
      ));
      res.set("Cache-Control", "no-store").json({
        room: {
          guestNumber: access.member.guestNumber,
          startedAt: access.room.startedAt,
          expiresAt: access.room.expiresAt,
          retentionMinutes: access.room.retentionMinutes,
          isCreator: Boolean(access.room.creatorToken) && access.room.creatorToken === access.token,
          mediaBytesUsed: access.room.imageBytesTotal,
          mediaLimitBytes: MAX_ROOM_IMAGE_BYTES,
          maxFileBytes: MAX_FILE_BYTES,
          uploading: activeUpload ? { guestNumber: activeUpload.guestNumber, at: activeUpload.createdAt } : null,
        },
        members: { online: Number(presence?.online ?? 0), total: access.room.guestCount },
        messages: messages.map(message => ({ ...message, body: decryptMessage(message.body), replyPreview: decryptMessage(message.replyPreview), media: message.kind === "text" ? null : `/api/chat/${access.room.id}/media/${message.id}` })),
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
      const onlineSince = new Date(Date.now() - PRESENCE_WINDOW_MS);
      const online = await access.db.select({ guestNumber: chatParticipants.guestNumber, joinedAt: chatParticipants.joinedAt, lastSeenAt: chatParticipants.lastSeenAt })
        .from(chatParticipants)
        .where(and(eq(chatParticipants.roomId, access.room.id), gte(chatParticipants.lastSeenAt, onlineSince)))
        .orderBy(asc(chatParticipants.guestNumber));
      res.set("Cache-Control", "no-store").json({
        online: online.length,
        total: access.room.guestCount,
        participants: online,
      });
    } catch (error) {
      console.error("Read participants failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تحميل قائمة الأعضاء.");
    }
  });

  app.post("/api/chat/:roomId/messages", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const kind = req.body?.kind;
      const isMedia = kind === "image" || kind === "file";
      const sendLimit = isMedia ? LIMITS.imagesPerToken : LIMITS.messagesPerToken;
      const send = limit(`send:${access.token}`, sendLimit.max, sendLimit.windowMs);
      if (!send.ok) return tooMany(res, send.retryAfterSeconds, isMedia ? "بعت ملفات كتير بسرعة. استنى شوية." : "بتبعت بسرعة زيادة. استنى شوية.");
      if (access.room.messageCount >= MAX_MESSAGES_PER_ROOM) return fail(res, 409, "الغرفة وصلت لحد الرسائل. اعمل غرفة جديدة.");
      const now = new Date();
      if (access.room.expiresAt && access.room.expiresAt.getTime() <= now.getTime()) {
        await access.db.delete(chatRooms).where(eq(chatRooms.id, access.room.id));
        return fail(res, 410, "انتهى وقت هذه الغرفة.");
      }
      if (kind === "text") {
        const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
        if (!body || body.length > MAX_TEXT_CHARS) return fail(res, 400, "اكتب رسالة من حرف إلى 4000 حرف.");
        await access.db.transaction(async tx => {
          const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
          if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
          const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
          await tx.update(chatRooms).set({ startedAt: locked.startedAt ?? now, expiresAt, messageCount: locked.messageCount + 1 }).where(eq(chatRooms.id, locked.id));
          let replyToId: number | null = null, replyToNumber: number | null = null, replyPreview: string | null = null;
          if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
            replyToId = Number(req.body.replyToId);
            if (!Number.isSafeInteger(replyToId) || replyToId < 1) throw new Error("INVALID_REPLY");
            const [parent] = await tx.select({ senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body }).from(chatMessages).where(and(eq(chatMessages.id, replyToId), eq(chatMessages.roomId, locked.id))).limit(1);
            if (!parent) throw new Error("INVALID_REPLY");
            replyToNumber = parent.senderNumber;
            replyPreview = parent.kind === "image" ? "صورة" : parent.kind === "file" ? "ملف" : (decryptMessage(parent.body) || "").slice(0, 240);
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
        // A .png that is not really a picture is still kept, as a plain file.
        const asImage = detectedMime !== null;
        const storedKind = asImage ? "image" as const : "file" as const;
        const storedMime = asImage ? detectedMime : "application/octet-stream";
        if (access.room.imageBytesTotal + bytes.length > MAX_ROOM_IMAGE_BYTES) return fail(res, 409, "الغرفة وصلت لحد مساحة الصور. اعمل غرفة جديدة.");
        await access.db.transaction(async tx => {
          const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
          if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
          if (locked.imageBytesTotal + bytes.length > MAX_ROOM_IMAGE_BYTES) throw new Error("ROOM_IMAGE_CAP");
          const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
          await tx.update(chatRooms).set({
            startedAt: locked.startedAt ?? now,
            expiresAt,
            messageCount: locked.messageCount + 1,
            imageBytesTotal: locked.imageBytesTotal + bytes.length,
          }).where(eq(chatRooms.id, locked.id));
          let replyToId: number | null = null, replyToNumber: number | null = null, replyPreview: string | null = null;
          if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
            replyToId = Number(req.body.replyToId);
            if (!Number.isSafeInteger(replyToId) || replyToId < 1) throw new Error("INVALID_REPLY");
            const [parent] = await tx.select({ senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body }).from(chatMessages).where(and(eq(chatMessages.id, replyToId), eq(chatMessages.roomId, locked.id))).limit(1);
            if (!parent) throw new Error("INVALID_REPLY");
            replyToNumber = parent.senderNumber;
            replyPreview = parent.kind === "image" ? "صورة" : parent.kind === "file" ? "ملف" : (decryptMessage(parent.body) || "").slice(0, 240);
          }
          await tx.insert(chatMessages).values({
            roomId: locked.id, senderNumber: access.member.guestNumber, kind: storedKind,
            imageMime: storedMime, imageBytes: encryptMessage(bytes.toString("base64")), imageByteSize: bytes.length,
            fileName: asImage ? null : cleanFileName(req.body?.fileName ?? "صورة"),
            replyToId, replyToNumber, replyPreview: replyPreview === null ? null : encryptMessage(replyPreview),
          });
        });
      } else if (kind === "file") {
        const base64 = req.body?.mediaBase64;
        // No allowlist: any file type is accepted. A type the browser cannot name
        // is stored as a plain download, which is how it is served anyway.
        const rawMime = typeof req.body?.mimeType === "string" ? req.body.mimeType.trim().toLowerCase().slice(0, 120) : "";
        const claimedMime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
        if (typeof base64 !== "string") return fail(res, 400, "الملف لم يوصل كاملًا.");
        const estimate = Math.floor(base64.length * 3 / 4);
        if (estimate < 1 || estimate > MAX_MEDIA_BYTES) return fail(res, 413, "أكبر حجم للملف 3 ميغابايت.");
        const bytes = Buffer.from(base64, "base64");
        if (bytes.length < 1 || bytes.length > MAX_MEDIA_BYTES) return fail(res, 413, "أكبر حجم للملف 3 ميغابايت.");
        if (access.room.imageBytesTotal + bytes.length > MAX_ROOM_IMAGE_BYTES) return fail(res, 409, "الغرفة وصلت لحد المساحة المسموح بها. اعمل غرفة جديدة.");
        // A picture keeps its picture type; everything else is handed back as a download.
        // Whatever the browser called it, real picture bytes are stored as a picture
        // so the other side always sees it inline instead of a download card.
        const sniffed = imageKind(bytes);
        const storedMime = sniffed ?? claimedMime;
        const fileName = cleanFileName(req.body?.fileName);
        await access.db.transaction(async tx => {
          const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
          if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
          if (locked.imageBytesTotal + bytes.length > MAX_ROOM_IMAGE_BYTES) throw new Error("ROOM_IMAGE_CAP");
          const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
          await tx.update(chatRooms).set({
            startedAt: locked.startedAt ?? now,
            expiresAt,
            messageCount: locked.messageCount + 1,
            imageBytesTotal: locked.imageBytesTotal + bytes.length,
          }).where(eq(chatRooms.id, locked.id));
          let replyToId: number | null = null, replyToNumber: number | null = null, replyPreview: string | null = null;
          if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
            replyToId = Number(req.body.replyToId);
            if (!Number.isSafeInteger(replyToId) || replyToId < 1) throw new Error("INVALID_REPLY");
            const [parent] = await tx.select({ senderNumber: chatMessages.senderNumber, kind: chatMessages.kind, body: chatMessages.body }).from(chatMessages).where(and(eq(chatMessages.id, replyToId), eq(chatMessages.roomId, locked.id))).limit(1);
            if (!parent) throw new Error("INVALID_REPLY");
            replyToNumber = parent.senderNumber;
            replyPreview = parent.kind === "image" ? "صورة" : parent.kind === "file" ? "ملف" : (decryptMessage(parent.body) || "").slice(0, 240);
          }
          await tx.insert(chatMessages).values({
            roomId: locked.id, senderNumber: access.member.guestNumber, kind: sniffed ? "image" : "file",
            imageMime: storedMime, imageBytes: encryptMessage(bytes.toString("base64")), imageByteSize: bytes.length,
            fileName, replyToId, replyToNumber, replyPreview: replyPreview === null ? null : encryptMessage(replyPreview),
          });
        });
      } else {
        return fail(res, 400, "المتاح في الغرفة هو النص والملفات فقط.");
      }
      res.status(201).json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === "ROOM_EXPIRED") {
        await (await getDb())?.delete(chatRooms).where(eq(chatRooms.id, req.params.roomId));
        return fail(res, 410, "انتهى وقت هذه الغرفة.");
      }
      if (error instanceof Error && error.message === "ROOM_IMAGE_CAP") return fail(res, 409, "الغرفة وصلت لحد مساحة الصور. اعمل غرفة جديدة.");
      if (error instanceof Error && error.message === "INVALID_REPLY") return fail(res, 400, "الرسالة المراد الرد عليها لم تعد موجودة.");
      console.error("Send chat message failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إرسال الرسالة.");
    }
  });

  app.put("/api/chat/:roomId/messages/:messageId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const edit = limit(`edit:${access.token}`, LIMITS.editsPerToken.max, LIMITS.editsPerToken.windowMs);
      if (!edit.ok) return tooMany(res, edit.retryAfterSeconds, "عدّلت كتير بسرعة. استنى شوية.");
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

  // The creator can end the room before its time: everything goes with it.
  app.delete("/api/chat/:roomId", async (req, res) => {
    try {
      // Ending a room that is already gone is a success, not an error.
      const preDb = await dbOrFail(res);
      if (!preDb) return;
      const [existing] = await preDb.select({ id: chatRooms.id }).from(chatRooms)
        .where(eq(chatRooms.id, await resolveRoomId(preDb, req.params.roomId))).limit(1);
      if (!existing) return res.status(200).json({ ok: true, alreadyEnded: true });
      const access = await roomAndMember(req, res);
      if (!access) {
        // Ending twice is not an error: the room is already gone, which is the
        // outcome asked for. (roomAndMember has already answered 401/410 itself.)
        if (!res.headersSent) res.status(200).json({ ok: true, alreadyEnded: true });
        return;
      }
      if (!access.room.creatorToken || access.room.creatorToken !== access.token) {
        return fail(res, 403, "صاحب الغرفة بس هو اللي يقدر ينهيها.");
      }
      await access.db.delete(chatRooms).where(eq(chatRooms.id, access.room.id));
      res.json({ ok: true });
    } catch (error) {
      console.error("End room failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إنهاء الغرفة.");
    }
  });

  // Live updates over one streaming connection, so a message reaches the other
  // side in milliseconds instead of on the next poll. The host caps a function
  // at 30 seconds, so the stream closes itself a little before that and the
  // client reconnects; the poll stays as the fallback when the stream fails.
  app.get("/api/chat/:roomId/stream", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      res.status(200).set({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders?.();
      let lastId = Number(req.query.after || 0);
      let lastEventId = Number(req.query.afterEvent || 0);
      let closed = false;
      req.on("close", () => { closed = true; });
      const started = Date.now();
      const send = (event: string, data: unknown) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
      await touchMember(access.db, access.token, access.member.lastSeenAt);
      send("ready", { at: Date.now() });
      let ticks = 0;
      while (!closed && Date.now() - started < 25_000) {
        const rows = await access.db.select(messageColumns)
          .from(chatMessages)
          .where(and(eq(chatMessages.roomId, access.room.id), gt(chatMessages.id, lastId)))
          .orderBy(asc(chatMessages.id)).limit(60);
        if (rows.length) {
          lastId = rows[rows.length - 1].id;
          send("messages", rows.map(m => ({ ...m, body: decryptMessage(m.body), replyPreview: decryptMessage(m.replyPreview), media: m.kind === "text" ? null : `/api/chat/${access.room.id}/media/${m.id}` })));
        }
        const events = await access.db.select({ id: roomEvents.id, kind: roomEvents.kind, guestNumber: roomEvents.guestNumber, createdAt: roomEvents.createdAt })
          .from(roomEvents).where(and(eq(roomEvents.roomId, access.room.id), gt(roomEvents.id, lastEventId))).orderBy(asc(roomEvents.id)).limit(30);
        if (events.length) {
          lastEventId = events[events.length - 1].id;
          send("events", events);
        }
        await touchMember(access.db, access.token, access.member.lastSeenAt);
        ticks += 1;
        if (ticks % 6 === 0) {
          const online = await access.db.select({ guestNumber: chatParticipants.guestNumber, joinedAt: chatParticipants.joinedAt, lastSeenAt: chatParticipants.lastSeenAt })
            .from(chatParticipants)
            .where(and(eq(chatParticipants.roomId, access.room.id), gte(chatParticipants.lastSeenAt, new Date(Date.now() - 8_000))))
            .orderBy(asc(chatParticipants.guestNumber));
          send("presence", { online: online.length, total: access.room.guestCount, participants: online });
        }
        send("ping", { t: Date.now() });
        await new Promise(r => setTimeout(r, 250));
      }
      send("bye", { at: Date.now() });
      if (!closed) res.end();
    } catch (error) {
      console.error("Stream failed:", error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) fail(res, 500, "تعذر فتح الاتصال المباشر.");
      else res.end();
    }
  });

  // A large file arrives in parts so no single request hits the host's body limit.
  app.post("/api/chat/:roomId/uploads", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const open = limit(`upload:${access.token}`, 120, 60_000);
      if (!open.ok) return tooMany(res, open.retryAfterSeconds, "بترفع ملفات كتير بسرعة. استنى شوية.");
      const size = Number(req.body?.size);
      const parts = Number(req.body?.parts);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) return fail(res, 413, "أكبر حجم للملف 250 ميغابايت.");
      if (!Number.isSafeInteger(parts) || parts < 1 || parts > MAX_PARTS) return fail(res, 400, "عدد الأجزاء غير صحيح.");
      if (access.room.imageBytesTotal + size > MAX_ROOM_IMAGE_BYTES) return fail(res, 409, "الغرفة وصلت لحد المساحة المسموح بها.");
      const rawMime = typeof req.body?.mimeType === "string" ? req.body.mimeType.trim().toLowerCase().slice(0, 120) : "";
      const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
      const uploadId = newToken(18);
      await access.db.insert(uploadSessions).values({ id: uploadId, roomId: access.room.id, token: access.token, fileName: cleanFileName(req.body?.fileName), mime, totalSize: size, partCount: parts });
      res.status(201).json({ uploadId, parts });
    } catch (error) {
      console.error("Open upload failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر بدء رفع الملف.");
    }
  });

  app.put("/api/chat/:roomId/uploads/:uploadId/:index", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const [session] = await access.db.select().from(uploadSessions)
        .where(and(eq(uploadSessions.id, req.params.uploadId), eq(uploadSessions.roomId, access.room.id), eq(uploadSessions.token, access.token))).limit(1);
      if (!session || session.completedAt) return fail(res, 404, "الرفع غير موجود.");
      const index = Number(req.params.index);
      if (!Number.isSafeInteger(index) || index < 0 || index >= session.partCount) return fail(res, 400, "رقم الجزء غير صحيح.");
      const data = req.body?.data;
      if (typeof data !== "string") return fail(res, 400, "الجزء لم يوصل كاملًا.");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length < 1 || bytes.length > MAX_PART_BYTES) return fail(res, 413, "حجم الجزء أكبر من المسموح.");
      await access.db.update(uploadSessions).set({ createdAt: new Date() }).where(eq(uploadSessions.id, session.id));
      await access.db.insert(mediaParts).values({ uploadId: session.id, idx: index, bytes: encryptMessage(bytes.toString("base64")), size: bytes.length })
        .onDuplicateKeyUpdate({ set: { bytes: encryptMessage(bytes.toString("base64")), size: bytes.length } });
      res.json({ ok: true, index });
    } catch (error) {
      console.error("Upload part failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر رفع الجزء.");
    }
  });

  app.post("/api/chat/:roomId/uploads/:uploadId/complete", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const [session] = await access.db.select().from(uploadSessions)
        .where(and(eq(uploadSessions.id, req.params.uploadId), eq(uploadSessions.roomId, access.room.id), eq(uploadSessions.token, access.token))).limit(1);
      if (!session || session.completedAt) return fail(res, 404, "الرفع غير موجود.");
      const stored = await access.db.select({ idx: mediaParts.idx, size: mediaParts.size }).from(mediaParts).where(eq(mediaParts.uploadId, session.id));
      if (stored.length !== session.partCount) return fail(res, 409, "في أجزاء ناقصة. ارفع الملف تاني.");
      const total = stored.reduce((sum, part) => sum + part.size, 0);
      if (total !== session.totalSize) return fail(res, 409, "حجم الملف مش مطابق. ارفع الملف تاني.");
      const isImage = session.mime.startsWith("image/") && !session.mime.includes("svg");
      const kind = isImage ? "image" as const : "file" as const;
      const now = new Date();
      const messageId = await access.db.transaction(async tx => {
        const [locked] = await tx.select().from(chatRooms).where(eq(chatRooms.id, access.room.id)).limit(1).for("update");
        if (!locked || (locked.expiresAt && locked.expiresAt.getTime() <= Date.now())) throw new Error("ROOM_EXPIRED");
        if (locked.imageBytesTotal + total > MAX_ROOM_IMAGE_BYTES) throw new Error("ROOM_IMAGE_CAP");
        if (locked.messageCount >= MAX_MESSAGES_PER_ROOM) throw new Error("ROOM_FULL");
        const expiresAt = locked.expiresAt ?? (locked.retentionMinutes === null ? null : new Date(Date.now() + locked.retentionMinutes * 60_000));
        await tx.update(chatRooms).set({ startedAt: locked.startedAt ?? now, expiresAt, messageCount: locked.messageCount + 1, imageBytesTotal: locked.imageBytesTotal + total }).where(eq(chatRooms.id, locked.id));
        const [inserted] = await tx.insert(chatMessages).values({
          roomId: locked.id, senderNumber: access.member.guestNumber, kind,
          imageMime: session.mime, imageByteSize: total, fileName: session.fileName, uploadId: session.id,
        });
        await tx.update(uploadSessions).set({ completedAt: now }).where(eq(uploadSessions.id, session.id));
        return Number((inserted as unknown as { insertId: number }).insertId);
      });
      res.status(201).json({ ok: true, messageId });
    } catch (error) {
      if (error instanceof Error && error.message === "ROOM_EXPIRED") return fail(res, 410, "انتهى وقت هذه الغرفة.");
      if (error instanceof Error && error.message === "ROOM_IMAGE_CAP") return fail(res, 409, "الغرفة وصلت لحد المساحة المسموح بها.");
      if (error instanceof Error && error.message === "ROOM_FULL") return fail(res, 409, "الغرفة وصلت لحد الرسائل. اعمل غرفة جديدة.");
      console.error("Complete upload failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إنهاء رفع الملف.");
    }
  });

  // An abandoned upload leaves nothing behind.
  app.delete("/api/chat/:roomId/uploads/:uploadId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      await access.db.delete(uploadSessions).where(and(eq(uploadSessions.id, req.params.uploadId), eq(uploadSessions.roomId, access.room.id), eq(uploadSessions.token, access.token)));
      res.json({ ok: true });
    } catch (error) {
      console.error("Abort upload failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر إلغاء الرفع.");
    }
  });

  app.get("/api/chat/:roomId/media/:messageId", async (req, res) => {
    try {
      const access = await roomAndMember(req, res);
      if (!access) return;
      const messageId = Number(req.params.messageId);
      if (!Number.isSafeInteger(messageId) || messageId < 1) return fail(res, 404, "الملف غير موجود.");
      const [message] = await access.db.select({
        imageBytes: chatMessages.imageBytes, imageMime: chatMessages.imageMime, fileName: chatMessages.fileName,
        uploadId: chatMessages.uploadId, imageByteSize: chatMessages.imageByteSize,
      }).from(chatMessages).where(and(eq(chatMessages.id, messageId), eq(chatMessages.roomId, access.room.id), inArray(chatMessages.kind, ["image", "file"]))).limit(1);
      if (!message?.imageMime) return fail(res, 404, "الملف غير موجود.");
      const inline = INLINE_TYPES.has(message.imageMime);
      // Nothing a stranger uploads is ever rendered as a page in our own origin.
      const disposition = inline ? "inline" : `attachment; filename="${encodeURIComponent(message.fileName ?? "file")}"`;
      res.set({
        "Content-Type": inline ? message.imageMime : "application/octet-stream",
        "Content-Disposition": disposition,
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      });
      if (message.uploadId) {
        // Sent in parts: hand back a slice at a time, because the host caps a
        // response body. The client asks for the next slice until it has it all.
        const total = message.imageByteSize ?? 0;
        // A client that asks for the whole file at once (an older page, a plain
        // <img>) still gets it, as long as it fits in one response.
        if (req.query.from === undefined && total <= 4_000_000) {
          const all = await access.db.select({ idx: mediaParts.idx, bytes: mediaParts.bytes }).from(mediaParts)
            .where(eq(mediaParts.uploadId, message.uploadId)).orderBy(asc(mediaParts.idx));
          const body = Buffer.concat(all.map(row => Buffer.from(decryptMessage(row.bytes) ?? "", "base64")));
          res.set("Content-Length", String(body.length));
          res.status(200).send(body);
          return;
        }
        const from = Math.max(0, Number(req.query.from) || 0);
        const limitBytes = 3_500_000;
        if (from >= total) return fail(res, 416, "انتهى الملف.");
        const rows = await access.db.select({ idx: mediaParts.idx, bytes: mediaParts.bytes, size: mediaParts.size })
          .from(mediaParts).where(eq(mediaParts.uploadId, message.uploadId)).orderBy(asc(mediaParts.idx));
        const chunks: Buffer[] = [];
        let cursor = 0;
        let served = 0;
        for (const row of rows) {
          const plaintext = decryptMessage(row.bytes);
          if (!plaintext) continue;
          const buffer = Buffer.from(plaintext, "base64");
          const partStart = cursor;
          const partEnd = cursor + buffer.length;
          cursor = partEnd;
          if (partEnd <= from) continue;
          const sliceStart = Math.max(0, from - partStart);
          const slice = buffer.subarray(sliceStart, sliceStart + (limitBytes - served));
          chunks.push(slice);
          served += slice.length;
          if (served >= limitBytes) break;
        }
        const body = Buffer.concat(chunks);
        res.set({ "Content-Range": `bytes ${from}-${from + body.length - 1}/${total}`, "Accept-Ranges": "bytes" });
        res.status(206).send(body);
        return;
      }
      const plaintext = message.imageBytes ? decryptMessage(message.imageBytes) : null;
      if (!plaintext) return fail(res, 404, "الملف غير موجود.");
      res.send(Buffer.from(plaintext, "base64"));
    } catch (error) {
      console.error("Read chat media failed:", error instanceof Error ? error.message : "unknown");
      fail(res, 500, "تعذر تحميل الملف.");
    }
  });

  // A daily sweep from the host, so an expired room is purged even if nobody
  // opens its link again. Only rooms past their own expiry are touched.
  app.get("/api/cron/cleanup", async (_req, res) => {
    try {
      const db = await getDb();
      if (!db) return res.status(503).json({ ok: false });
      await db.delete(uploadSessions).where(and(isNull(uploadSessions.completedAt), lt(uploadSessions.createdAt, new Date(Date.now() - 2 * 60 * 60_000))));
      await sweepIdleRooms(db);
      lastIdleSweep = 0;
      await sweepIdleRooms(db);
      const [gone] = await db.delete(chatRooms).where(lt(chatRooms.expiresAt, new Date()));
      res.set("Cache-Control", "no-store").json({ ok: true, removed: (gone as unknown as { affectedRows?: number }).affectedRows ?? 0 });
    } catch (error) {
      console.error("Scheduled cleanup failed:", error instanceof Error ? error.message : "unknown");
      res.status(500).json({ ok: false });
    }
  });

  // Best-effort purge while the service is running; every access path also enforces expiry.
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
