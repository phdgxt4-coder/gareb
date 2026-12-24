import { int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, varchar, index } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  teamRole: varchar("teamRole", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const chatRooms = mysqlTable("chat_rooms", {
  id: varchar("id", { length: 48 }).primaryKey(),
  passwordSalt: varchar("password_salt", { length: 32 }),
  passwordHash: varchar("password_hash", { length: 128 }),
  guestCount: int("guest_count").default(0).notNull(),
  retentionMinutes: int("retention_minutes").default(420),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  startedAt: timestamp("started_at"),
  expiresAt: timestamp("expires_at"),
});

export const chatParticipants = mysqlTable("chat_participants", {
  token: varchar("token", { length: 64 }).primaryKey(),
  roomId: varchar("room_id", { length: 48 }).notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
  guestNumber: int("guest_number").notNull(),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
}, table => [index("chat_participants_room_idx").on(table.roomId)]);

export const chatMessages = mysqlTable("chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  roomId: varchar("room_id", { length: 48 }).notNull().references(() => chatRooms.id, { onDelete: "cascade" }),
  senderNumber: int("sender_number").notNull(),
  kind: mysqlEnum("kind", ["text", "image"]).notNull(),
  body: text("body"),
  imageMime: varchar("image_mime", { length: 32 }),
  imageBytes: mediumtext("image_bytes"),
  editedAt: timestamp("edited_at"),
  replyToId: int("reply_to_id"),
  replyToNumber: int("reply_to_number"),
  replyPreview: text("reply_preview"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("chat_messages_room_id_idx").on(table.roomId, table.id)]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
