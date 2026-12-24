// HTTP-only end-to-end check against a deployed instance (no database access needed).
import assert from "node:assert/strict";

const base = process.env.GHAREEB_BASE_URL;
assert.ok(base, "GHAREEB_BASE_URL must point at the running site");
const req = async (path, options = {}) => fetch(`${base}${path}`, options);
const post = (path, body, token) => req(path, {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { "x-chat-token": token } : {}) },
  body: JSON.stringify(body),
});
const auth = (path, token, method = "GET", body) => req(path, {
  method,
  headers: { "content-type": "application/json", ...(token ? { "x-chat-token": token } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const health = await (await req("/api/health")).json();
assert.equal(health.status, "ok");
assert.equal(health.database, "configured", "the deployed service must see a database");
console.log("health ok, database configured");

const created = await (await post("/api/chat", { password: "test-pass-123", retentionMinutes: 2 })).json();
assert.equal(created.guestNumber, 1);
assert.equal(created.isCreator, true);
assert.ok(Number.isSafeInteger(created.roomNumber) && created.roomNumber > 0, "every room gets a number");
assert.equal(created.roomId, String(created.roomNumber), "the link is the plain room number");
console.log("room created:", created.roomNumber, "link /" + created.roomId);

const info = await (await req(`/api/chat/${created.roomId}/info`)).json();
assert.equal(info.passwordRequired, true);
assert.equal(info.retentionMinutes, 2);

assert.equal((await post(`/api/chat/${created.roomId}/join`, { password: "nope" })).status, 403);
assert.equal((await post(`/api/chat/${created.roomId}/join`, {})).status, 403, "a guessed number still needs the password");
const joined = await (await post(`/api/chat/${created.roomId}/join`, { password: "test-pass-123" })).json();
assert.equal(joined.guestNumber, 2);
console.log("password gate works, guest is number", joined.guestNumber);

assert.equal((await post(`/api/chat/${created.roomId}/messages`, { kind: "text", body: "رسالة من الأول" }, created.token)).status, 201);
const firstRead = await (await auth(`/api/chat/${created.roomId}/messages?recent=1`, joined.token)).json();
const firstId = firstRead.messages[0].id;
assert.equal((await post(`/api/chat/${created.roomId}/messages`, { kind: "text", body: "رد من التاني", replyToId: firstId }, joined.token)).status, 201);
const timeline = await (await auth(`/api/chat/${created.roomId}/messages?recent=1`, joined.token)).json();
assert.equal(timeline.messages.length, 2);
assert.equal(timeline.messages[1].replyPreview, "رسالة من الأول");
assert.equal(timeline.messages[1].body, "رد من التاني");
assert.ok(timeline.room.expiresAt, "the first message started the retention clock");
const minutesLeft = (new Date(timeline.room.expiresAt) - Date.now()) / 60000;
assert.ok(minutesLeft > 1.9 && minutesLeft <= 2.01, `retention should be ~2 minutes, got ${minutesLeft}`);
assert.equal(timeline.members.online, 2);
console.log("text both ways, reply, retention clock and presence ok");

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2ioAAAAASUVORK5CYII=";
const imageRes = await post(`/api/chat/${created.roomId}/messages`, { kind: "image", mimeType: "image/png", imageBase64: png }, joined.token);
assert.equal(imageRes.status, 201);
const afterImage = await (await auth(`/api/chat/${created.roomId}/messages?recent=1`, created.token)).json();
const image = afterImage.messages.find(m => m.kind === "image");
assert.ok(image?.media);
const media = await req(image.media, { headers: { "x-chat-token": created.token } });
assert.equal(media.status, 200);
assert.equal(media.headers.get("content-type"), "image/png");
assert.equal((await req(image.media, { headers: { "x-chat-token": "x".repeat(30) } })).status, 401);
console.log("image upload, protected media and token check ok");

// The numbered link carries the room's own preview, and old /c/ links redirect to it.
const page = await req(`/${created.roomId}`, { headers: { accept: "text/html" } });
assert.equal(page.status, 200);
const html = await page.text();
assert.match(html, /og:title/);
assert.match(html, /og:image/);
assert.match(html, new RegExp(`og:url" content="[^"]*/${created.roomId}"`));
assert.equal((html.match(/<title>/g) || []).length, 1, "exactly one title tag");
const legacy = await req(`/c/${created.roomId}`, { headers: { accept: "text/html" }, redirect: "manual" });
assert.equal(legacy.status, 301);
assert.equal(legacy.headers.get("location"), `/${created.roomId}`);
console.log("numbered link preview and /c/ redirect ok");

assert.equal((await auth(`/api/chat/${created.roomId}`, joined.token, "DELETE")).status, 403, "guest cannot end the room");
assert.equal((await auth(`/api/chat/${created.roomId}`, created.token, "DELETE")).status, 200, "creator ends the room");
const afterEnd = (await auth(`/api/chat/${created.roomId}/messages`, created.token)).status;
assert.ok([404, 410].includes(afterEnd), `ended room is gone, got ${afterEnd}`);
console.log("creator-only room end ok");

// Rate limit: room creation from one address is capped.
let limited = false;
for (let i = 0; i < 12; i += 1) {
  const r = await post("/api/chat", { retentionMinutes: 1 });
  if (r.status === 429) { limited = true; break; }
}
assert.ok(limited, "creating rooms in a tight loop must eventually be limited");
console.log("room-creation rate limit ok");

console.log("Remote smoke test passed.");
