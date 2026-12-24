import { int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, varchar, index, uniqueIndex } from "drizzle-orm/mysql-core";

// A room is reachable only by its unguessable id (the secret in the link).
// Numbers are handed out in creation order and never reused: a row is appended
// for every room, and rows are never deleted from this table.
// Retired: kept so the schema diff does not read as a rename. Nothing writes here.
export const roomSequence = mysqlTable("room_sequence", {
  id: int("id").autoincrement().primaryKey(),
});

// One row holds the last room number handed out. It is incremented and read in
// the same transaction, so numbers are consecutive and two rooms created at the
// same moment can never share one. Auto-increment is unusable here: the store
// hands out ids in blocks, so the numbers jump.
export const roomCounter = mysqlTable("room_counter", {
  id: int("id").primaryKey(),
  lastNumber: int("last_number").notNull().default(0),
});

export const chatRooms = mysqlTable("chat_rooms", {
  // The public identifier: "12" by default, or "12-a7f" when ROOM_LINK_SUFFIX=on.
  // The link is /12; older /c/... links redirect to it.
  id: varchar("id", { length: 48 }).primaryKey(),
  roomNumber: int("room_number").notNull(),
  // Only the browser that created the room may end it early.
  creatorToken: varchar("creator_token", { length: 64 }),
  passwordSalt: varchar("password_salt", { length: 32 }),
  passwordHash: varchar("password_hash", { length: 128 }),
  guestCount: int("guest_count").default(0).notNull(),
  retentionMinutes: int("retention_minutes").default(420),
  // Counters keep the per-room caps cheap: no SUM() over message rows on every send.
  messageCount: int("message_count").default(0).notNull(),
  imageBytesTotal: int("image_bytes_total").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  startedAt: timestamp("started_at"),
  expiresAt: timestamp("expires_at"),
}, table => [uniqueIndex("chat_rooms_number_unique").on(table.roomNumber)]);

export const chatParticipants = mysqlTable("chat_participants", {
  token: varchar("token", { length: 64 }).primaryKey(),
  roomId: varchar("room_id", { length: 48 }).notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
  guestNumber: int("guest_number").notNull(),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
}, table => [index("chat_participants_room_idx").on(table.roomId)]);

// A large file arrives in parts: one session row, one row per part, and the
// finished message points at the session. Parts cascade away with the room.
export const uploadSessions = mysqlTable("upload_sessions", {
  id: varchar("id", { length: 40 }).primaryKey(),
  roomId: varchar("room_id", { length: 48 }).notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull(),
  fileName: varchar("file_name", { length: 180 }).notNull(),
  mime: varchar("mime", { length: 120 }).notNull(),
  totalSize: int("total_size").notNull(),
  partCount: int("part_count").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, table => [index("upload_sessions_room_idx").on(table.roomId)]);

export const mediaParts = mysqlTable("media_parts", {
  id: int("id").autoincrement().primaryKey(),
  uploadId: varchar("upload_id", { length: 40 }).notNull().references(() => uploadSessions.id, { onDelete: "cascade" }),
  idx: int("idx").notNull(),
  bytes: mediumtext("bytes").notNull(),
  size: int("size").notNull(),
}, table => [uniqueIndex("media_parts_upload_idx_unique").on(table.uploadId, table.idx)]);

// A text-only copy of every message, kept outside the rooms table so deleting a
// room cannot destroy the words. Written by the daily backup job and restorable.
export const backupMessages = mysqlTable("backup_messages", {
  id: int("id").autoincrement().primaryKey(),
  roomNumber: int("room_number").notNull(),
  senderNumber: int("sender_number").notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  body: text("body"),
  fileName: varchar("file_name", { length: 180 }),
  sentAt: timestamp("sent_at").notNull(),
  backedUpAt: timestamp("backed_up_at").defaultNow().notNull(),
}, table => [index("backup_messages_room_idx").on(table.roomNumber)]);

export const chatMessages = mysqlTable("chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  roomId: varchar("room_id", { length: 48 }).notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
  senderNumber: int("sender_number").notNull(),
  kind: mysqlEnum("kind", ["text", "image", "file"]).notNull(),
  body: text("body"),
  imageMime: varchar("image_mime", { length: 120 }),
  imageBytes: mediumtext("image_bytes"),
  imageByteSize: int("image_byte_size"),
  // Original name of an uploaded file; the payload itself lives in the columns above.
  fileName: varchar("file_name", { length: 180 }),
  // Set when the file was uploaded in parts; the bytes live in media_parts.
  uploadId: varchar("upload_id", { length: 40 }),
  editedAt: timestamp("edited_at"),
  replyToId: int("reply_to_id"),
  replyToNumber: int("reply_to_number"),
  replyPreview: text("reply_preview"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("chat_messages_room_id_idx").on(table.roomId, table.id)]);
