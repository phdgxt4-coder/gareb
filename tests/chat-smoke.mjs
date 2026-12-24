import assert from "node:assert/strict";
import mysql from "mysql2/promise";

const base = process.env.MANUS_WEBDEV_TEST_BASE_URL;
assert.ok(base, "This smoke test must run against an isolated test server");
const request = async (path, options = {}) => fetch(`${base}${path}`, options);
const jsonPost = (path, body, token) => request(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-chat-token": token } : {}) }, body: JSON.stringify(body) });
const jsonAuth = (path, token, method = "GET", body) => request(path, { method, headers: { "content-type": "application/json", "x-chat-token": token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const createdRes = await jsonPost("/api/chat", { password: "test-pass-123", retentionMinutes: 90 });
assert.equal(createdRes.status, 201, "password room can be created");
const created = await createdRes.json();
assert.equal(created.guestNumber, 1, "creator is sequential guest 1");
assert.match(created.roomId, /^[A-Za-z0-9_-]{32}$/);
assert.equal((await request(`/api/chat/${created.roomId}/info`)).status, 200);
assert.equal((await (await request(`/api/chat/${created.roomId}/info`)).json()).passwordRequired, true, "protected-room metadata reveals only that a password is required");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/join`, {})).status, 403, "protected room rejects missing password");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/join`, { password: "wrong-pass" })).status, 403, "protected room rejects wrong password");
const joinedRes = await jsonPost(`/api/chat/${created.roomId}/join`, { password: "test-pass-123" });
assert.equal(joinedRes.status, 200);
const joined = await joinedRes.json();
assert.equal(joined.guestNumber, 2, "next entrant becomes guest 2");

const textRes = await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "text", body: "رسالة اختبار" }, created.token);
assert.equal(textRes.status, 201, "text message is accepted");
const ciphertextDb = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [stored] = await ciphertextDb.execute("SELECT body FROM chat_messages WHERE room_id = ?", [created.roomId]);
  assert.match(stored[0].body, /^gh1\./, "text is encrypted before it reaches database storage");
  assert.notEqual(stored[0].body, "رسالة اختبار");
} finally { await ciphertextDb.end(); }
const initial = await (await jsonAuth(`/api/chat/${created.roomId}/messages`, joined.token)).json();
assert.equal(initial.messages.length, 1);
assert.equal(initial.messages[0].body, "رسالة اختبار");
assert.ok(initial.room.expiresAt, "first message starts room expiry");
assert.equal(initial.room.retentionMinutes, 90, "custom retention is exposed");
const untilExpiry = new Date(initial.room.expiresAt).getTime() - Date.now();
assert.ok(untilExpiry > 89.99 * 60 * 1000 && untilExpiry < 90.01 * 60 * 1000, "room expiry follows its custom duration");

const replyRes = await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "text", body: "رد على البداية", replyToId: initial.messages[0].id }, joined.token);
assert.equal(replyRes.status, 201, "reply is accepted");
let timeline = await (await jsonAuth(`/api/chat/${created.roomId}/messages?recent=1`, created.token)).json();
assert.equal(timeline.messages[1].replyToNumber, 1);
assert.equal(timeline.messages[1].replyPreview, "رسالة اختبار");
const replyId = timeline.messages[1].id;
assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages/${initial.messages[0].id}`, joined.token, "PUT", { body: "ليس رسالتي" })).status, 404, "a participant cannot edit another guest's message");
assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages/${initial.messages[0].id}`, created.token, "PUT", { body: "رسالة معدلة" })).status, 200, "owner can edit own text");
timeline = await (await jsonAuth(`/api/chat/${created.roomId}/messages?recent=1`, joined.token)).json();
assert.equal(timeline.messages[0].body, "رسالة معدلة");
assert.ok(timeline.messages[0].editedAt);
assert.equal(timeline.messages[1].replyPreview, "رسالة اختبار", "reply keeps a snapshot after the original is edited");

const people = await (await jsonAuth(`/api/chat/${created.roomId}/participants`, joined.token)).json();
assert.equal(people.online, 2, "both members are present while they poll");
assert.equal(people.total, 2, "total counts everyone who ever joined");
assert.deepEqual(people.participants.map(person => person.guestNumber), [1, 2]);
const timelineForCreator = await (await jsonAuth(`/api/chat/${created.roomId}/messages?recent=1`, created.token)).json();
assert.equal(timelineForCreator.room.isCreator, true, "the creator sees that the room is theirs");
assert.equal(timelineForCreator.members.online, 2);
assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages?before=${initial.messages[0].id}`, joined.token)).status, 200, "older-message cursor is accepted");

assert.equal((await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "file", body: "x" }, created.token)).status, 400, "other message types are rejected");
assert.equal((await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "image", mimeType: "image/svg+xml", imageBase64: "PHN2Zz4=" }, created.token)).status, 400, "non-raster images are rejected");
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2ioAAAAASUVORK5CYII=";
const imageRes = await jsonPost(`/api/chat/${created.roomId}/messages`, { kind: "image", mimeType: "image/png", imageBase64: png, replyToId: replyId }, joined.token);
assert.equal(imageRes.status, 201, "valid PNG image reply is accepted");
const afterImage = await (await jsonAuth(`/api/chat/${created.roomId}/messages`, created.token)).json();
const image = afterImage.messages.find(message => message.kind === "image");
assert.ok(image?.media, "image is listed with protected media endpoint");
const imageDb = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [stored] = await imageDb.execute("SELECT image_bytes FROM chat_messages WHERE id = ?", [image.id]);
  assert.match(stored[0].image_bytes, /^gh1\./, "image bytes are encrypted before database storage");
} finally { await imageDb.end(); }
assert.equal(image.replyToNumber, 2, "image reply stores target participant");
assert.equal(image.replyPreview, "رد على البداية", "image reply stores target preview");
const mediaResponse = await request(image.media, { headers: { "x-chat-token": joined.token } });
assert.equal(mediaResponse.status, 200);
assert.equal(mediaResponse.headers.get("content-type"), "image/png");
assert.deepEqual(Buffer.from(await mediaResponse.arrayBuffer()), Buffer.from(png, "base64"));
assert.equal((await request(image.media, { headers: { "x-chat-token": "invalid" } })).status, 401, "image endpoint requires a room member token");
assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages/${image.id}`, created.token, "DELETE")).status, 404, "participant cannot delete another guest's image");
assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages/${image.id}`, joined.token, "DELETE")).status, 200, "owner can delete own image");

const openRes = await jsonPost("/api/chat", { retentionMinutes: null });
assert.equal(openRes.status, 201, "open room can be created without expiry");
const open = await openRes.json();
assert.equal((await (await request(`/api/chat/${open.roomId}/info`)).json()).passwordRequired, false, "open-room metadata does not require a password");
const secondJoin = await jsonPost(`/api/chat/${open.roomId}/join`, {});
assert.equal(secondJoin.status, 200, "open room can be joined without a password");
assert.equal((await secondJoin.json()).guestNumber, 2);
assert.equal((await jsonPost(`/api/chat/${open.roomId}/messages`, { kind: "text", body: "احتفاظ دائم" }, open.token)).status, 201);
const openTimeline = await (await jsonAuth(`/api/chat/${open.roomId}/messages`, open.token)).json();
assert.equal(openTimeline.room.retentionMinutes, null);
assert.equal(openTimeline.room.expiresAt, null, "forever room has no expiry timestamp");

const defaultRes = await jsonPost("/api/chat", {});
const defaultRoom = await defaultRes.json();
assert.equal(defaultRoom.guestNumber, 1);
const defaultJoin = await (await jsonPost(`/api/chat/${defaultRoom.roomId}/join`, {})).json();
assert.equal(defaultJoin.guestNumber, 2);

assert.equal((await jsonAuth(`/api/chat/${created.roomId}`, joined.token, "DELETE")).status, 403, "a guest cannot end the room");
assert.equal((await jsonAuth(`/api/chat/${open.roomId}`, open.token, "DELETE")).status, 200, "the creator can end the room early");
assert.equal((await jsonAuth(`/api/chat/${open.roomId}/messages`, open.token)).status, 404, "an ended room is gone");

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  await connection.execute("UPDATE chat_rooms SET expires_at = UTC_TIMESTAMP() - INTERVAL 5 SECOND WHERE id = ?", [created.roomId]);
  assert.equal((await jsonAuth(`/api/chat/${created.roomId}/messages`, created.token)).status, 410, "expired room link is disabled");
  const [rows] = await connection.execute("SELECT COUNT(*) AS n FROM chat_messages WHERE room_id = ?", [created.roomId]);
  assert.equal(Number(rows[0].n), 0, "expiry deletion cascades through text and image records");
} finally {
  await connection.end();
}
console.log("Chat smoke test passed: password/open rooms, sequential names, custom/forever retention, text/image constraints, presence list, reply/edit/delete permissions, creator-only room end, protected media, expiry, and cascade deletion.");
