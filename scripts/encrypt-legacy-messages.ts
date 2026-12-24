import mysql from "mysql2/promise";
import { encryptMessage, isEncryptedMessage } from "../server/messageCrypto.ts";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
// Fail before opening the database when the protected key is unavailable or malformed.
encryptMessage("key-check");
const connection = await mysql.createConnection(process.env.DATABASE_URL);
let cursor = 0;
let updated = 0;
try {
  while (true) {
    const [rows] = await connection.execute(
      "SELECT id, body, reply_preview, image_bytes FROM chat_messages WHERE id > ? ORDER BY id LIMIT 100",
      [cursor],
    );
    if (!rows.length) break;
    for (const row of rows) {
      cursor = row.id;
      const body = row.body && !isEncryptedMessage(row.body) ? encryptMessage(row.body) : row.body;
      const replyPreview = row.reply_preview && !isEncryptedMessage(row.reply_preview) ? encryptMessage(row.reply_preview) : row.reply_preview;
      const imageBytes = row.image_bytes && !isEncryptedMessage(row.image_bytes) ? encryptMessage(row.image_bytes) : row.image_bytes;
      if (body !== row.body || replyPreview !== row.reply_preview || imageBytes !== row.image_bytes) {
        await connection.execute(
          "UPDATE chat_messages SET body = ?, reply_preview = ?, image_bytes = ? WHERE id = ?",
          [body, replyPreview, imageBytes, row.id],
        );
        updated += 1;
      }
    }
  }
  console.log(`Encrypted ${updated} legacy chat row(s).`);
} finally {
  await connection.end();
}
