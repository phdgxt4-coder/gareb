import { describe, expect, it, beforeEach } from "vitest";
import { limit, resetLimits } from "./rateLimit";
import { retentionLabel } from "./roomPage";
import { decryptMessage, encryptMessage } from "./messageCrypto";

describe("sliding-window limiter", () => {
  beforeEach(() => resetLimits());

  it("allows up to the limit then refuses with a retry hint", () => {
    const now = 1_000_000;
    expect(limit("k", 2, 60_000, now).ok).toBe(true);
    expect(limit("k", 2, 60_000, now + 10).ok).toBe(true);
    const third = limit("k", 2, 60_000, now + 20);
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("frees capacity once the window passes", () => {
    const now = 2_000_000;
    limit("k", 1, 60_000, now);
    expect(limit("k", 1, 60_000, now + 1).ok).toBe(false);
    expect(limit("k", 1, 60_000, now + 60_001).ok).toBe(true);
  });

  it("keeps separate buckets per key", () => {
    const now = 3_000_000;
    expect(limit("a", 1, 60_000, now).ok).toBe(true);
    expect(limit("b", 1, 60_000, now).ok).toBe(true);
    expect(limit("a", 1, 60_000, now).ok).toBe(false);
  });

  it("can be disabled for isolated test runs", () => {
    process.env.RATE_LIMIT_DISABLED = "1";
    try {
      for (let i = 0; i < 50; i += 1) expect(limit("k", 1, 60_000).ok).toBe(true);
    } finally {
      delete process.env.RATE_LIMIT_DISABLED;
    }
  });
});

describe("retention labels", () => {
  it("describes the room duration the way the UI does", () => {
    expect(retentionLabel(60)).toBe("1 ساعة");
    expect(retentionLabel(420)).toBe("7 ساعة");
    expect(retentionLabel(1440)).toBe("1 يوم");
    expect(retentionLabel(90)).toBe("90 دقيقة");
    expect(retentionLabel(null)).toBe("بدون حذف تلقائي");
  });
});

describe("message crypto", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  beforeEach(() => { process.env.GHAREEB_MESSAGE_ENCRYPTION_KEY = key; });

  it("round-trips text and never stores the plaintext", () => {
    const ciphertext = encryptMessage("رسالة سرية");
    expect(ciphertext.startsWith("gh1.")).toBe(true);
    expect(ciphertext).not.toContain("رسالة سرية");
    expect(decryptMessage(ciphertext)).toBe("رسالة سرية");
  });

  it("passes legacy plaintext through untouched", () => {
    expect(decryptMessage("نص قديم")).toBe("نص قديم");
    expect(decryptMessage(null)).toBeNull();
  });

  it("refuses to run without a key", () => {
    delete process.env.GHAREEB_MESSAGE_ENCRYPTION_KEY;
    expect(() => encryptMessage("x")).toThrow("MESSAGE_ENCRYPTION_KEY_MISSING");
  });
});
