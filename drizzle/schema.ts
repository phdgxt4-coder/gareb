import { int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, varchar, index, uniqueIndex } from "drizzle-orm/mysql-core";

// A room is reachable only by its unguessable id (the secret in the link).
// Numbers are handed out in creation order and never reused: a row is appended
// for every room, and rows are never deleted from this table.
export const roomSequence = mysqlTable("room_sequence", {
  id: int("id").autoincrement().primaryKey(),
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
  editedAt: timestamp("edited_at"),
  replyToId: int("reply_to_id"),
  replyToNumber: int("reply_to_number"),
  replyPreview: text("reply_preview"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("chat_messages_room_id_idx").on(table.roomId, table.id)]);
