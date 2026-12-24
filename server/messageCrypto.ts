import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "gh1";

function getKey(): Buffer {
  const encoded = process.env.GHAREEB_MESSAGE_ENCRYPTION_KEY;
  if (!encoded) throw new Error("MESSAGE_ENCRYPTION_KEY_MISSING");
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) throw new Error("MESSAGE_ENCRYPTION_KEY_INVALID");
  return key;
}

export function encryptMessage(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptMessage(value: string | null): string | null {
  if (value === null || !value.startsWith(`${PREFIX}.`)) return value;
  const [, encodedIv, encodedTag, encodedCiphertext, extra] = value.split(".");
  if (!encodedIv || !encodedTag || !encodedCiphertext || extra !== undefined) throw new Error("MESSAGE_CIPHERTEXT_INVALID");
  const decipher = createDecipheriv("aes-256-gcm", getKey(), Buffer.from(encodedIv, "base64url"));
  decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encodedCiphertext, "base64url")), decipher.final()]).toString("utf8");
}

export function isEncryptedMessage(value: string | null): boolean {
  return value?.startsWith(`${PREFIX}.`) ?? false;
}

// A single key for the whole database: generate once, keep it in the host's
// environment, and never rotate it while old messages must stay readable.
export function generateKey(): string {
  return randomBytes(32).toString("base64");
}
