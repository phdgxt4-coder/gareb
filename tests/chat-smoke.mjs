import assert from "node:assert/strict";
import mysql from "mysql2/promise";

const base = process.env.MANUS_WEBDEV_TEST_BASE_URL;
assert.ok(base, "This smoke test must run against an isolated test server");
const request = async (path, options = {}) => fetch(`${base}${path}`, options);
const jsonPost = (path, body, token) => request(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-chat-token": token } : {}) }, body: JSON.stringify(body) });
const createdRes = await jsonPost("/api/chat", { password: "test-pass-123" });
assert.equal(createdRes.status, 201, "password room can be created");
const created = await createdRes.json();
assert.equal(created.guestNumber, 1, "creator is sequential guest 1");
assert.match(created.roomId, /^[A-Za-z0-9_-]{32}$/);
assert.equal((await request(`/api/chat/${created.roomId}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) })).status, 403, "protected room rejects missing password");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/join`, { password: "wrong-pass" })).status, 403, "protected room rejects wrong password");
const joinedRes = await jsonPost(`/api/chat/${created.roomId}/join`, { password: "test-pass-123" });
assert.equal(joinedRes.status, 200);
const joined = await joinedRes.json();
assert.equal(joined.guestNumber, 2, "next entrant becomes guest 2");
const textRes = await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "text", body: "رسالة اختبار" }, created.token);
assert.equal(textRes.status, 201, "text message is accepted");
const initialRes = await request(`/api/chat/${created.roomId}/messages`, { headers: { "x-chat-token": joined.token } });
assert.equal(initialRes.status, 200);
const initial = await initialRes.json();
assert.equal(initial.messages.length, 1);
assert.equal(initial.messages[0].body, "رسالة اختبار");
assert.ok(initial.room.expiresAt, "first message starts room expiry");
const untilExpiry = new Date(initial.room.expiresAt).getTime() - Date.now();
assert.ok(untilExpiry > 6.99 * 60 * 60 * 1000 && untilExpiry < 7.01 * 60 * 60 * 1000, "room expiry is seven hours after start");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "file", body: "x" }, created.token)).status, 400, "other message types are rejected");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "image", mimeType: "image/svg+xml", imageBase64: "PHN2Zz4=" }, created.token)).status, 400, "non-raster images are rejected");
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2ioAAAAASUVORK5CYII=";
const imageRes = await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "image", mimeType: "image/png", imageBase64: png }, joined.token);
assert.equal(imageRes.status, 201, "valid PNG image is accepted");
const afterImage = await (await request(`/api/chat/${created.roomId}/messages`, { headers: { "x-chat-token": created.token } })).json();
const image = afterImage.messages.find(message => message.kind === "image");
assert.ok(image?.media, "image is listed with protected media endpoint");
const mediaResponse = await request(image.media, { headers: { "x-chat-token": joined.token } });
assert.equal(mediaResponse.status, 200);
assert.equal(mediaResponse.headers.get("content-type"), "image/png");
assert.deepEqual(Buffer.from(await mediaResponse.arrayBuffer()), Buffer.from(png, "base64"));
assert.equal((await request(image.media, { headers: { "x-chat-token": "invalid" } })).status, 401, "image endpoint requires a room member token");

const openRes = await jsonPost("/api/chat", {});
assert.equal(openRes.status, 201, "open room can be created");
const open = await openRes.json();
const secondJoin = await jsonPost(`/api/chat/${open.roomId}/join`, {});
assert.equal(secondJoin.status, 200, "open room can be joined without a password");
assert.equal((await secondJoin.json()).guestNumber, 2);

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  await connection.execute("UPDATE chat_rooms SET expires_at = UTC_TIMESTAMP() - INTERVAL 5 SECOND WHERE id = ?", [created.roomId]);
  assert.equal((await request(`/api/chat/${created.roomId}/messages`, { headers: { "x-chat-token": created.token } })).status, 410, "expired room link is disabled");
  const [rows] = await connection.execute("SELECT COUNT(*) AS n FROM chat_messages WHERE room_id = ?", [created.roomId]);
  assert.equal(Number(rows[0].n), 0, "expiry deletion cascades through text and image records");
} finally {
  await connection.end();
}
console.log("Chat smoke test passed: open/password rooms, sequential names, text-only constraints, image validation/protection, seven-hour expiry, and cascade deletion.");
