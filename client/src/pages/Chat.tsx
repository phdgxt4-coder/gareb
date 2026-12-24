import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyRoomTheme } from "@/lib/theme";
import { ArrowRight, Check, Clock3, ImagePlus, LockKeyhole, MessageCircle, Pencil, Reply, Send, ShieldCheck, Trash2, Users, X } from "lucide-react";

type ChatMessage = { id: number; senderNumber: number; kind: "text" | "image" | "file"; body: string | null; imageMime: string | null; imageByteSize?: number | null; fileName?: string | null; createdAt: string; editedAt?: string | null; replyToId?: number | null; replyToNumber?: number | null; replyPreview?: string | null; media: string | null };
type RoomState = { guestNumber: number; startedAt: string | null; expiresAt: string | null; retentionMinutes: number | null; isCreator: boolean; mediaBytesUsed?: number; mediaLimitBytes?: number; maxFileBytes?: number; uploading?: { guestNumber: number; at: string } | null };
type Participant = { guestNumber: number; joinedAt: string; lastSeenAt: string };
type Presence = { online: number; total: number };
const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_SINGLE_BYTES = 3 * 1024 * 1024;
const PART_BYTES = 2_500_000;
const imageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} م.ب` : `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;

// Media is fetched with the room token, so a plain <img src> or a bare link would
// never carry it. Everything is pulled as a blob and shown from memory.
function useMediaBlob(roomId: string, messageId: number, token: string, total: number) {
  const [state, setState] = useState<{ url: string; type: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let url = "";
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const parts: BlobPart[] = [];
        let from = 0;
        let type = "";
        for (;;) {
          const r = await fetch(`/api/chat/${roomId}/media/${messageId}?from=${from}`, { headers: { "x-chat-token": token }, cache: "no-store", signal: controller.signal });
          if (!r.ok) throw new Error("media");
          type = r.headers.get("content-type") || type;
          const buffer = await r.arrayBuffer();
          if (!buffer.byteLength) throw new Error("media");
          parts.push(buffer);
          from += buffer.byteLength;
          if (total > 0) setProgress(Math.min(99, Math.round((from / total) * 100)));
          const range = r.headers.get("content-range") || "";
          const size = Number(range.split("/")[1] || 0);
          if (!range || from >= (size || total || from)) break;
        }
        if (cancelled) return;
        url = URL.createObjectURL(new Blob(parts, { type: type || "application/octet-stream" }));
        setState({ url, type });
      } catch { if (!cancelled) setFailed(true); }
    })();
    return () => { cancelled = true; controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [roomId, messageId, token, total]);
  return { state, failed, progress };
}


// Full-screen viewer: pinch or double-tap to zoom, drag to pan, and the phone's
// back gesture closes it because opening pushes a history entry.
function Lightbox({ src, type, name, onClose }: { src: string; type: string; name: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const gesture = useRef<{ dist: number; scale: number; x: number; y: number; ox: number; oy: number } | null>(null);
  const lastTap = useRef(0);
  const clamp = (value: number) => Math.min(4, Math.max(1, value));
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      gesture.current = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale, x: 0, y: 0, ox: offset.x, oy: offset.y };
    } else if (e.touches.length === 1) {
      gesture.current = { dist: 0, scale, x: e.touches[0].clientX, y: e.touches[0].clientY, ox: offset.x, oy: offset.y };
    }
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const g = gesture.current;
    if (!g) return;
    if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      setScale(clamp(g.scale * (dist / (g.dist || dist))));
    } else if (e.touches.length === 1 && scale > 1) {
      setOffset({ x: g.ox + (e.touches[0].clientX - g.x), y: g.oy + (e.touches[0].clientY - g.y) });
    }
  };
  const onTouchEnd = () => {
    const now = Date.now();
    if (now - lastTap.current < 280) setScale(prev => (prev > 1 ? 1 : 2.2));
    lastTap.current = now;
    if (scale <= 1) setOffset({ x: 0, y: 0 });
    gesture.current = null;
  };
  return (
    <div className="lightbox" role="dialog" aria-modal="true" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <button className="lightbox-close" onClick={onClose} aria-label="إغلاق"><X size={22} /></button>
      {type.startsWith("video/")
        ? <video className="lightbox-media" src={src} controls autoPlay playsInline />
        : <img className="lightbox-media" src={src} alt={name} draggable={false} style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }} />}
      {scale > 1 && <button className="lightbox-reset" onClick={() => { setScale(1); setOffset({ x: 0, y: 0 }); }}>تكبير عادي</button>}
    </div>
  );
}

function MediaMessage({ message, roomId, token, onOpen }: { message: ChatMessage; roomId: string; token: string; onOpen: (media: { src: string; type: string; name: string }) => void }) {
  const { state, failed, progress } = useMediaBlob(roomId, message.id, token, message.imageByteSize ?? 0);
  const mime = message.imageMime || "";
  const name = message.fileName || "ملف";
  if (failed) return <div className="image-loading">تعذر تحميل الملف.</div>;
  if (!state) return <div className="image-loading">{mime.startsWith("image/") ? "جاري تحميل الصورة…" : `جاري تحميل الملف… ${progress ? progress + "%" : ""}`}</div>;
  if (mime.startsWith("image/")) return <img className="chat-image" src={state.url} alt="صورة مرسلة في الدردشة" draggable={false} onClick={() => onOpen({ src: state.url, type: mime, name })} />;
  if (mime.startsWith("video/")) return <video className="chat-video" src={state.url} controls playsInline preload="metadata" onClick={() => onOpen({ src: state.url, type: mime, name })} />;
  if (mime.startsWith("audio/")) return <div className="chat-audio"><span>{name}</span><audio src={state.url} controls preload="metadata" controlsList="nodownload" onContextMenu={e => e.preventDefault()} /></div>;
  const save = () => { const a = document.createElement("a"); a.href = state.url; a.download = name; a.click(); };
  return (
    <div className="file-card">
      <span className="file-name" title={name}>{name}</span>
      <small>{message.imageByteSize ? formatSize(message.imageByteSize) : ""}</small>
      <button type="button" onClick={save}>تنزيل</button>
    </div>
  );
}


// A dropped connection is not something to shout at a stranger in a chat. Network
// failures retry silently and only surface as a calm line after several misses.
const NETWORK_MESSAGE = "النت قطع. بنحاول نوصل تاني…";
const isNetworkError = (value: unknown) => {
  const message = value instanceof Error ? value.message : "";
  return !message || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message);
};
const friendlyError = (value: unknown, fallback: string) => {
  if (isNetworkError(value)) return "الموقع بيتحدّث دلوقتي، جرّب بعد ثانية.";
  const message = (value as Error).message ?? "";
  if (/[A-Za-z]{4,}/.test(message) && !/^\d+$/.test(message)) return fallback;
  return message || fallback;
};

export default function Chat({ roomId }: { roomId: string }) {
  useEffect(() => applyRoomTheme(roomId), [roomId]);
  const [token, setToken] = useState(() => sessionStorage.getItem(`ghareeb:${roomId}`) || "");
  const [password, setPassword] = useState("");
  const [passwordRequired, setPasswordRequired] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const [remaining, setRemaining] = useState("");
  const [hasOlder, setHasOlder] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [members, setMembers] = useState<Participant[]>([]);
  const [presence, setPresence] = useState<Presence>({ online: 0, total: 0 });
  const [offline, setOffline] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState("");
  type QueueItem = { id: number; file: File; status: "waiting" | "uploading" | "done" | "cancelled" | "failed"; error?: string };
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [sendingText, setSendingText] = useState(false);
  const [ending, setEnding] = useState(false);
  const [uploaderNow, setUploaderNow] = useState<{ guestNumber: number; at: number } | null>(null);
  useEffect(() => {
    const raw = room?.uploading;
    setUploaderNow(raw ? { guestNumber: raw.guestNumber, at: new Date(raw.at).getTime() } : null);
  }, [room?.uploading]);
  useEffect(() => {
    if (!uploaderNow) return;
    const left = Math.max(0, 20_000 - (Date.now() - uploaderNow.at)) + 200;
    const timer = window.setTimeout(() => setUploaderNow(null), left);
    return () => window.clearTimeout(timer);
  }, [uploaderNow]);
  const otherUploading = Boolean(uploaderNow && uploaderNow.guestNumber !== room?.guestNumber);
  const cancelRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const uploadSessionRef = useRef<string | null>(null);
  const [viewer, setViewer] = useState<{ src: string; type: string; name: string } | null>(null);
  const [events, setEvents] = useState<{ id: number; kind: string; guestNumber: number; createdAt: string }[]>([]);
  const [onlineBefore, setOnlineBefore] = useState<Set<number>>(new Set());
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initialLoadedRef = useRef(false);
  const missesRef = useRef(0);
  const rejoinRef = useRef(0);
  const lastIdRef = useRef(0);
  const lastId = useMemo(() => messages.reduce((max, item) => Math.max(max, item.id), 0), [messages]);

  const refresh = useCallback(async (currentToken: string, mode: "initial" | "recent" = "recent") => {
    const query = mode === "recent" ? "?recent=1" : "";
    const response = await fetch(`/api/chat/${roomId}/messages${query}`, { headers: { "x-chat-token": currentToken }, cache: "no-store" });
    if (response.status === 410 || response.status === 404) { setEnded(true); return; }
    // A token left over from an older room with the same number is worthless:
    // drop it and let the join flow run again instead of showing an empty room.
    if (response.status === 401) { if (rejoinRef.current >= 2) { setError("الرابط محتاج يتفتح من جديد."); return; } rejoinRef.current += 1; sessionStorage.removeItem(`ghareeb:${roomId}`); setToken(""); setError(""); return; }
    if (!response.ok) throw new Error("تعذر الاتصال بالغرفة.");
    const data = await response.json() as { room: RoomState; messages: ChatMessage[]; hasMore: boolean; members: Presence };
    setRoom(data.room); setHasOlder(data.hasMore); if (data.members) setPresence(data.members); setOffline(false);
    setError(old => (old === NETWORK_MESSAGE ? "" : old));
    if (mode === "initial") { setMessages(data.messages); initialLoadedRef.current = true; }
    else if (mode === "recent") setMessages(old => { if (!data.messages.length) return []; const floor = data.messages[0].id; return [...old.filter(m => m.id < floor), ...data.messages]; });
  }, [roomId]);

  const loadMembers = useCallback(async (currentToken: string) => {
    try { const r = await fetch(`/api/chat/${roomId}/participants`, { headers: { "x-chat-token": currentToken }, cache: "no-store" }); if (r.ok) { const d = await r.json(); setMembers(d.participants); setPresence({ online: d.online, total: d.total }); } } catch {}
  }, [roomId]);

  // First load only; live updates come from the stream, and the stream's own
  // fallback poll covers the case where it cannot connect.
  useEffect(() => {
    if (!token || ended) return;
    void Promise.all([refresh(token, initialLoadedRef.current ? "recent" : "initial"), loadMembers(token)]).catch(() => {});
  }, [token, ended, refresh, loadMembers]);
  useEffect(() => { const exp = room?.expiresAt ? new Date(room.expiresAt).getTime() : 0; if (!room) return; if (!room.retentionMinutes) { setRemaining("بدون حذف تلقائي"); return; } if (!exp) { setRemaining("يبدأ مع أول رسالة"); return; } const tick = () => { const n = exp-Date.now(); if(n<=0){setEnded(true);setRemaining("انتهت");return;} const h=Math.floor(n/3600000),m=Math.floor(n%3600000/60000),s=Math.floor(n%60000/1000);setRemaining(`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`); }; tick(); const t=window.setInterval(tick,1000); return()=>window.clearInterval(t); }, [room]);
  const previousLastId = useRef(0);
  useEffect(() => { lastIdRef.current = Math.max(lastIdRef.current, lastId); }, [lastId]);
  // Opening the viewer pushes a history entry so the phone's back gesture closes it.
  const openViewer = useCallback((media: { src: string; type: string; name: string }) => {
    setViewer(media);
    window.history.pushState({ viewer: true }, "");
  }, []);
  useEffect(() => {
    const onPop = () => setViewer(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const closeViewer = useCallback(() => {
    if (window.history.state?.viewer) window.history.back();
    else setViewer(null);
  }, []);
  // The keyboard changes the visible height on a phone; keep the composer above it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const apply = () => document.documentElement.style.setProperty("--app-height", `${vv.height}px`);
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => { vv.removeEventListener("resize", apply); vv.removeEventListener("scroll", apply); };
  }, []);
  // The input grows with the text, up to the CSS max-height.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);
  // Live updates: one stream connection carries new messages and presence in
  // well under a second. The three-second poll only runs when the stream drops.
  useEffect(() => {
    if (!token || ended) return;
    let closed = false;
    let source: EventSource | null = null;
    let poll: number | null = null;
    let retry: number | null = null;
    // Netlify's function runtime answers the stream in one piece instead of
    // streaming it, so on that host the poll is the transport, and it runs fast.
    const streamingSupported = !/(^|\.)netlify\.app$/.test(window.location.hostname);
    const startPoll = () => { if (poll === null) poll = window.setInterval(() => { if (!document.hidden) void refresh(token, "recent").catch(() => {}); }, streamingSupported ? 2800 : 1200); };
    const stopPoll = () => { if (poll !== null) { window.clearInterval(poll); poll = null; } };
    const merge = (incoming: ChatMessage[]) => {
      if (!incoming.length) return;
      setMessages(old => {
        const seen = new Set(old.map(m => m.id));
        const fresh = incoming.filter(m => !seen.has(m.id));
        if (!fresh.length) return old;
        return [...old.filter(m => m.id > 0), ...fresh].sort((a, b) => a.id - b.id);
      });
      setOffline(false);
    };
    const connect = () => {
      if (closed) return;
      if (!streamingSupported) { startPoll(); return; }
      try {
        source = new EventSource(`/api/chat/${roomId}/stream?token=${encodeURIComponent(token)}&after=${lastIdRef.current}`);
      } catch { startPoll(); return; }
      source.addEventListener("ready", () => { stopPoll(); setOffline(false); missesRef.current = 0; });
      source.addEventListener("messages", event => { try { merge(JSON.parse((event as MessageEvent).data) as ChatMessage[]); } catch {} });
      source.addEventListener("presence", event => {
        try {
          const p = JSON.parse((event as MessageEvent).data) as { online: number; total: number; participants?: { guestNumber: number }[] };
          setPresence({ online: p.online, total: p.total });
          if (p.participants) setMembers(p.participants as Participant[]);
          const now = new Date().toISOString();
          const seen = new Set((p.participants ?? []).map(x => x.guestNumber));
          setOnlineBefore(previous => {
            setEvents(old => {
              const byGuest = new Map(old.map(line => [line.guestNumber, line]));
              for (const guest of seen) {
                if (guest === room?.guestNumber) continue;
                const line = byGuest.get(guest);
                // A reconnect within fifteen seconds is not news: drop the line.
                if (line && line.kind === "left" && Date.now() - new Date(line.createdAt).getTime() < 15_000) byGuest.delete(guest);
                else if (!previous.has(guest)) byGuest.set(guest, { id: Date.now() + guest, kind: "joined", guestNumber: guest, createdAt: now });
              }
              for (const guest of previous) {
                if (guest === room?.guestNumber || seen.has(guest)) continue;
                byGuest.set(guest, { id: Date.now() + guest + 1000, kind: "left", guestNumber: guest, createdAt: now });
              }
              return [...byGuest.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-4);
            });
            return seen;
          });
        } catch {}
      });
      source.addEventListener("bye", () => { source?.close(); source = null; connect(); });
      source.onerror = () => {
        source?.close();
        source = null;
        startPoll();
        setOffline(true);
        if (retry === null) retry = window.setTimeout(() => { retry = null; connect(); }, 2500);
      };
    };
    connect();
    return () => { closed = true; source?.close(); stopPoll(); if (retry !== null) window.clearTimeout(retry); };
  }, [token, ended, roomId, refresh]);

  useEffect(() => {
    if (lastId > previousLastId.current) {
      const el = scrollRef.current;
      // Never move the view under someone who is reading further up.
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 140) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    previousLastId.current = lastId;
  }, [lastId]);

  async function joinWithPassword(value: string) { setBusy(true);setError("");try{let lastError: unknown = null;for(let attempt=1;attempt<=2;attempt+=1){try{const r=await fetch(`/api/chat/${roomId}/join`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:value})});const d=await r.json().catch(()=>({}));if(!r.ok){if(r.status===410||r.status===404){setEnded(true);throw new Error(d.error||"انتهت الغرفة.");}if(r.status===403)throw new Error(d.error||"كلمة المرور غير صحيحة.");throw new Error(d.error||"تعذر الدخول.");}sessionStorage.setItem(`ghareeb:${roomId}`,d.token);setToken(d.token);setError("");return;}catch(inner){lastError=inner;if(attempt===1)await new Promise(res=>setTimeout(res,500));}}throw lastError;}catch(x){setError(friendlyError(x,"تعذر الدخول للغرفة. جرّب تاني."));}finally{setBusy(false);} }
  async function join(e: FormEvent) { e.preventDefault(); await joinWithPassword(password); }
  useEffect(() => { if (token) return; let active = true; void (async () => { try { const r = await fetch(`/api/chat/${roomId}/info`, { cache: "no-store" }); if (r.status === 410 || r.status === 404) { if(active)setEnded(true); return; } if (!r.ok) throw new Error("تعذر التحقق من الغرفة."); const data = await r.json() as {passwordRequired:boolean}; if (!active) return; setPasswordRequired(data.passwordRequired); if (!data.passwordRequired) await joinWithPassword(""); } catch (e) { if(active)setError(e instanceof Error?e.message:"تعذر التحقق من الغرفة."); } })(); return () => {active=false;}; }, [roomId, token]);

  async function submitText(e: FormEvent) { e.preventDefault(); const body=draft.trim();if(!body||!token||sendingText)return;setSendingText(true);setError("");const temp={id:-Date.now(),senderNumber:room?.guestNumber||0,kind:"text" as const,body,imageMime:null,createdAt:new Date().toISOString(),media:null,pending:true};setMessages(old=>[...old,temp]);setDraft("");try{const edit=editingId!==null;const editedId=editingId;const r=await fetch(edit?`/api/chat/${roomId}/messages/${editedId}`:`/api/chat/${roomId}/messages`,{method:edit?"PUT":"POST",headers:{"Content-Type":"application/json","x-chat-token":token},body:JSON.stringify(edit?{body}:{kind:"text",body,replyToId:replyTarget?.id})});const d=await r.json();if(!r.ok){if(r.status===410)setEnded(true);throw new Error(d.error||"تعذر إرسال الرسالة.");}setEditingId(null);setReplyTarget(null);if(edit&&editedId!==null)setMessages(old=>old.map(item=>item.id===editedId?{...item,body,editedAt:new Date().toISOString()}:item));else await refresh(token,"recent");}catch(x){setMessages(old=>old.map(item=>item.id===temp.id?{...item,pending:false,failed:true}:item));setError(friendlyError(x,"تعذر إرسال الرسالة."));if(draft==="")setDraft(body);}finally{setSendingText(false);}}
  function queueFiles(list?: FileList | null) { const files = Array.from(list ?? []); if (!files.length) return; const tooBig = files.find(f => f.size > MAX_FILE_BYTES); if (tooBig) { setError(`${tooBig.name} أكبر من ${formatSize(MAX_FILE_BYTES)}، وهو أقصى حجم للملف الواحد.`); return; } setError(""); setQueue(old => [...old, ...files.map((file, index) => ({ id: Date.now() + index, file, status: "waiting" as const }))]); if (fileRef.current) fileRef.current.value = ""; }
  async function sendFiles() { if (!token) return; const pending = queue.filter(item => item.status === "waiting"); if (!pending.length) return; const used = room?.mediaBytesUsed ?? 0; const roomLimit = room?.mediaLimitBytes ?? 1024 * 1024 * 1024; const planned = pending.reduce((sum, item) => sum + item.file.size, 0); if (used + planned > roomLimit) { setError(`الغرفة وصلت لحد المساحة (${formatSize(roomLimit)}). فاضي مكان أو اعمل غرفة جديدة.`); return; } cancelRef.current = false; setError(""); const mark = (id: number, patch: Partial<QueueItem>) => setQueue(old => old.map(item => item.id === id ? { ...item, ...patch } : item)); for (const item of pending) { if (cancelRef.current) break; const file = item.file; mark(item.id, { status: "uploading" }); try { const isImage = imageTypes.has(file.type); let body: Record<string, unknown> | null = null; if (file.size <= MAX_SINGLE_BYTES) { const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read")); reader.onerror = () => reject(new Error("read")); reader.readAsDataURL(file); }); const base64 = dataUrl.split(",")[1]; body = isImage ? { kind: "image", mimeType: file.type, imageBase64: base64 } : { kind: "file", mimeType: file.type || "application/octet-stream", fileName: file.name, mediaBase64: base64 }; } else { const parts = Math.ceil(file.size / PART_BYTES); const open = await fetch(`/api/chat/${roomId}/uploads`, { method: "POST", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify({ size: file.size, parts, mimeType: file.type || "application/octet-stream", fileName: file.name }) }); const opened = await open.json().catch(() => ({})); if (!open.ok) throw new Error(opened.error || `تعذر بدء رفع ${file.name} (${open.status}).`); const uploadId = opened.uploadId as string; uploadSessionRef.current = uploadId; try { for (let i = 0; i < parts; i += 1) { if (cancelRef.current) throw new Error("CANCELLED"); const slice = file.slice(i * PART_BYTES, Math.min(file.size, (i + 1) * PART_BYTES)); const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read")); reader.onerror = () => reject(new Error("read")); reader.readAsDataURL(slice); }); let lastError = ""; let ok = false; for (let attempt = 1; attempt <= 3 && !ok; attempt += 1) { if (cancelRef.current) throw new Error("CANCELLED"); try { const put = await fetch(`/api/chat/${roomId}/uploads/${uploadId}/${i}`, { method: "PUT", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify({ data: dataUrl.split(",")[1] }) }); if (put.ok) { ok = true; break; } const d = await put.json().catch(() => ({})); lastError = d.error || `الجزء ${i + 1} فشل (${put.status}).`; } catch (attemptError) { lastError = attemptError instanceof Error && attemptError.message ? attemptError.message : "النت قطع."; } if (attempt < 3) await new Promise(r => setTimeout(r, 600 * attempt)); } if (!ok) throw new Error(`الرفع وقف عند الجزء ${i + 1} من ${parts}: ${lastError}`); } if (cancelRef.current) throw new Error("CANCELLED"); const fin = await fetch(`/api/chat/${roomId}/uploads/${uploadId}/complete`, { method: "POST", headers: { "x-chat-token": token } }); if (!fin.ok) { const d = await fin.json().catch(() => ({})); throw new Error(d.error || `تعذر إنهاء رفع ${file.name} (${fin.status}).`); } } catch (uploadError) { await fetch(`/api/chat/${roomId}/uploads/${uploadId}`, { method: "DELETE", headers: { "x-chat-token": token } }).catch(() => {}); throw uploadError; } finally { uploadSessionRef.current = null; } body = null; } if (body) { const r = await fetch(`/api/chat/${roomId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `تعذر إرسال ${file.name} (${r.status}).`); } mark(item.id, { status: "done" }); await refresh(token, "recent").catch(() => {}); } catch (x) { const raw = x instanceof Error ? x.message : ""; if (raw === "CANCELLED") { mark(item.id, { status: "cancelled" }); } else { mark(item.id, { status: "failed", error: raw || "النت قطع." }); setError(`تعذر إرسال ${file.name}: ${raw || "النت قطع."}`); } } } setQueue(old => old.filter(item => item.status !== "waiting")); }
  function cancelQueue() { cancelRef.current = true; abortRef.current?.abort(); const session = uploadSessionRef.current; setQueue(old => old.map(item => item.status === "waiting" || item.status === "uploading" ? { ...item, status: "cancelled" } : item)); if (session && token) void fetch(`/api/chat/${roomId}/uploads/${session}`, { method: "DELETE", headers: { "x-chat-token": token } }).catch(() => {}); }
  async function loadOlder(){if(!token||!messages.length)return;const el=scrollRef.current;const height=el?.scrollHeight||0;const r=await fetch(`/api/chat/${roomId}/messages?before=${messages[0].id}`,{headers:{"x-chat-token":token},cache:"no-store"});if(!r.ok)return;const d=await r.json();setMessages(old=>[...d.messages,...old]);setHasOlder(d.hasMore);requestAnimationFrame(()=>{if(el)el.scrollTop+=el.scrollHeight-height;});}
  async function deleteMessage(id:number){if(!token||!window.confirm("تحذف الرسالة؟"))return;const r=await fetch(`/api/chat/${roomId}/messages/${id}`,{method:"DELETE",headers:{"x-chat-token":token}});if(r.ok)setMessages(old=>old.filter(item=>item.id!==id));else setError("تعذر حذف الرسالة.");}
  useEffect(()=>{ if(!room) return; const label = room.retentionMinutes ? (room.retentionMinutes % 60 === 0 ? `${room.retentionMinutes/60} ساعة` : `${room.retentionMinutes} دقيقة`) : "بدون حذف"; document.title = `هحميك من المرشدين — ${label}`; return () => { document.title = "هحميك من المرشدين"; }; },[room]);
  async function endRoom(){ if(!token)return; if(!window.confirm("هتقفل الغرفة لكل اللي فيها وتتمسح الرسائل. متأكد؟"))return; setEnding(true); setError(""); const finish = () => { setEnded(true); setMessages([]); setEvents([]); }; try { let ok = false; for (let attempt = 1; attempt <= 4 && !ok; attempt += 1) { try { const r = await fetch(`/api/chat/${roomId}`, { method: "DELETE", headers: { "x-chat-token": token } }); if (r.ok || r.status === 410 || r.status === 404) { ok = true; break; } const d = await r.json().catch(() => ({})); setError(d.error || "تعذر إنهاء الغرفة، بنحاول تاني…"); } catch { setError("الموقع بيتحدّث دلوقتي، بنحاول تاني…"); } await new Promise(res => setTimeout(res, 700 * attempt)); } if (ok) { finish(); return; } // The network never answered: the room is over for him now, and the server catches up in the background.
      finish(); const retry = window.setInterval(async () => { try { const r = await fetch(`/api/chat/${roomId}`, { method: "DELETE", headers: { "x-chat-token": token } }); if (r.ok || r.status === 410 || r.status === 404) window.clearInterval(retry); } catch {} }, 5000); window.setTimeout(() => window.clearInterval(retry), 300000); } finally { setEnding(false); } }
  const jumpToOriginal = useCallback((message: ChatMessage) => {
    const target = message.replyToId ? document.getElementById(`m-${message.replyToId}`) : null;
    if (!target) { setError("الرسالة الأصلية مش موجودة، يمكن اتمسحت أو انتهت."); return; }
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.add("flash");
    window.setTimeout(() => target.classList.remove("flash"), 1400);
    // A quoted picture opens full screen, like tapping it directly.
    const picture = target.querySelector("img.chat-image") as HTMLImageElement | null;
    if (picture && message.replyPreview === "صورة") window.setTimeout(() => picture.click(), 350);
  }, []);
  const share=async()=>{try{await navigator.clipboard.writeText(location.href);setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{setError("انسخ الرابط من شريط العنوان.");}};
  useEffect(()=>{const prevent=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&["s","u","p"].includes(e.key.toLowerCase()))e.preventDefault();};document.addEventListener("keydown",prevent);return()=>document.removeEventListener("keydown",prevent);},[]);

  if(ended)return <main className="room-ended" dir="rtl"><div className="ended-card"><div className="ended-icon"><Clock3 size={25}/></div><span className="eyebrow">المساحة انتهت</span><h1>الغرفة دي بقت ذكرى.</h1><p>انتهت مدة الغرفة والرابط مبقاش يفتح.</p><a className="primary-button button-link" href="/">اعمل رابط جديد <ArrowRight size={17}/></a></div></main>;
  if(!token)return <main className="join-page" dir="rtl"><a className="join-brand" href="/">هحميك من المرشدين</a>{passwordRequired===null||busy?<div className="join-card"><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">نتحقق من الرابط</span><h1>{error?"تعذر فتح الغرفة":"لحظة واحدة…"}</h1>{error&&<p className="form-error" role="alert">{error}</p>}</div>:<form className="join-card" onSubmit={join}><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">وصل لك رابط دعوة</span><h1>ادخل المساحة</h1><p>الغرفة محمية بكلمة مرور. اكتبها للمتابعة.</p><label className="password-wrap join-password"><LockKeyhole size={15}/><input value={password} onChange={e=>setPassword(e.target.value)} type="password" placeholder="كلمة المرور" autoComplete="current-password" required/></label>{error&&<p className="form-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy?"بندخّلك…":<>ادخل الشات <ArrowRight size={17}/></>}</button></form>}</main>;

  return <main className="chat-shell chat-v2" dir="rtl">
    {viewer && <Lightbox src={viewer.src} type={viewer.type} name={viewer.name} onClose={closeViewer} />}
    <header className="chat-header"><a className="chat-brand" href="/">هحميك من المرشدين</a><div className="room-title"><span className="live-indicator"/><div><b>غرفة سرية</b><small>أنت خايف من الإرشاد {room?.guestNumber||"…"}</small></div></div><button className="members-button" onClick={()=>setMembersOpen(!membersOpen)}><Users size={16}/><span>{presence.online || 1}</span><span>متصل</span></button><button className="share-button" onClick={share}>{copied?<Check size={15}/>:<span>نسخ الرابط</span>}</button></header>
    {membersOpen&&<aside className="members-panel"><div className="members-head"><b>الموجودين دلوقتي</b><button onClick={()=>setMembersOpen(false)}><X size={17}/></button></div><div className="member-total">{presence.online} متصل · {presence.total} دخلوا الغرفة من الأول</div>{members.map(m=><div className="member-row" key={m.guestNumber}><span className="member-avatar">غ</span><b>خايف من الإرشاد {m.guestNumber}</b><small>متصل</small></div>)}{room?.isCreator&&<button className="end-room-button" onClick={()=>void endRoom()} disabled={ending||busy}>{ending?"بنقفل الغرفة…":"إنهاء الغرفة ومسح كل حاجة"}</button>}</aside>}
    <div className="room-meta"><div className="meta-pill"><Clock3 size={14}/><span>{remaining}</span></div><span className="meta-separator"/><span className="meta-note">{room?.retentionMinutes?"تنتهي الرسائل حسب المدة المختارة":"الاحتفاظ بدون حذف تلقائي"}</span><span className="meta-lock"><LockKeyhole size={13}/> خاص</span></div>
    <section className="message-area" ref={scrollRef} aria-live="polite">{offline&&<div className="offline-banner">الاتصال اتقطع… بنحاول نرجع تاني.</div>}{hasOlder&&<button className="older-button" onClick={loadOlder}>تحميل رسائل أقدم</button>}<div className="day-divider"><span>بداية الحكاية</span></div><div className="system-note"><ShieldCheck size={15}/><p>أهلًا يا <b>خايف من الإرشاد {room?.guestNumber||"…"}</b>. نصوص وملفات، والأعضاء ظاهرين لكل المشاركين.</p></div>
    {messages.map(m=><article id={`m-${m.id}`} className={`message-row ${m.senderNumber===room?.guestNumber?"mine":""} ${(m as { pending?: boolean }).pending ? "pending" : ""} ${(m as { failed?: boolean }).failed ? "failed" : ""}`} key={m.id}><div className="message-avatar">غ</div><div className="message-content"><div className="message-byline"><b>خايف من الإرشاد {m.senderNumber}</b><time>{(m as { pending?: boolean }).pending ? "بيتبعت… " : (m as { failed?: boolean }).failed ? "متبعتتش " : ""}{new Date(m.createdAt).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})}{m.editedAt?" · عُدّلت":""}</time></div><div className={`bubble ${m.kind==="image"?"image-bubble":""}`}>{m.replyPreview&&<button type="button" className="reply-quote" onClick={()=>jumpToOriginal(m)}><b>رد على خايف من الإرشاد {m.replyToNumber}</b><span>{m.replyPreview}</span></button>}{m.kind==="text"?<p>{m.body}</p>:<MediaMessage message={m} roomId={roomId} token={token} onOpen={openViewer}/>}</div><div className="message-actions"><button title="رد" onClick={()=>{setReplyTarget(m);setEditingId(null);}}><Reply size={14}/></button>{m.senderNumber===room?.guestNumber&&m.kind==="text"&&<button title="تعديل" onClick={()=>{setEditingId(m.id);setDraft(m.body||"");setReplyTarget(null);}}><Pencil size={13}/></button>}{m.senderNumber===room?.guestNumber&&<button title="حذف" onClick={()=>void deleteMessage(m.id)}><Trash2 size={13}/></button>}</div></div></article>)}
    {events.map(e => <div className="presence-line" key={`ev-${e.id}`}><span>خايف من الإرشاد {e.guestNumber} {e.kind === "joined" ? "دخل الغرفة" : "قطع الاتصال"}</span><time>{new Date(e.createdAt).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})}</time></div>)}
    {messages.length===0&&<div className="empty-chat"><div className="empty-bubble"><MessageCircle size={21}/></div><b>مستنيين أول كلمة</b><span>العد يبدأ مع أول رسالة.</span></div>}</section>
    <div className="chat-bottom"><div className="privacy-reminder"><ShieldCheck size={14}/><span>نصوص وملفات · {members.length} مشارك</span></div>{error&&<div className="chat-flash" role="status">{error}<button onClick={()=>setError("")}><X size={14}/></button></div>}{(replyTarget||editingId!==null)&&<div className="compose-context"><span>{editingId!==null?"تعديل رسالتك":<>رد على خايف من الإرشاد {replyTarget?.senderNumber}: {replyTarget?.kind==="image"?"صورة":replyTarget?.kind==="file"?"ملف":replyTarget?.body}</>}</span><button onClick={()=>{setReplyTarget(null);setEditingId(null);setDraft("");}}><X size={15}/></button></div>}{queue.length>0&&<div className="queued-files"><div><b>{queue.filter(i=>i.status==="done").length} من {queue.length} وصلوا · فاضل {queue.filter(i=>i.status==="waiting"||i.status==="uploading").length}</b><small>{queue.filter(i=>i.status==="failed").length?`${queue.filter(i=>i.status==="failed").length} فشل · `:""}{queue.filter(i=>i.status==="cancelled").length?`${queue.filter(i=>i.status==="cancelled").length} اتلغى · `:""}{formatSize(queue.reduce((sum,i)=>sum+i.file.size,0))}</small></div>{queue.some(i=>i.status==="waiting")&&<button type="button" onClick={()=>void sendFiles()}>إرسال</button>}{queue.some(i=>i.status==="uploading")&&<button type="button" className="queued-cancel" onClick={cancelQueue} aria-label="إلغاء">إلغاء</button>}{!queue.some(i=>i.status==="uploading")&&<button type="button" className="queued-cancel" onClick={()=>setQueue([])} aria-label="إخفاء"><X size={14}/></button>}</div>}<form className="composer" onSubmit={submitText}><input ref={fileRef} className="file-input" type="file" multiple onChange={e=>queueFiles(e.target.files)}/><button className="attach-button" type="button" onClick={()=>fileRef.current?.click()} disabled={busy} aria-label="إرسال صورة"><ImagePlus size={20}/></button><textarea ref={composerRef} value={draft} onChange={e=>setDraft(e.target.value.slice(0,4000))} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit();}}} placeholder={otherUploading?`خايف من الإرشاد ${uploaderNow?.guestNumber} بيرفع ملفات… استنى`:editingId!==null?"عدّل رسالتك…":"اكتب رسالتك هنا…"} rows={1} maxLength={4000}/><button className="send-button" type="submit" disabled={busy||!draft.trim()} aria-label={editingId!==null?"حفظ التعديل":"إرسال الرسالة"}>{editingId!==null?<Check size={17}/>:<Send size={18}/>}</button></form><div className="composer-foot"><span>{otherUploading ? `مستنيين خايف من الإرشاد ${uploaderNow?.guestNumber} يخلص رفع…` : sending ? `بيبعت ${sending}…` : ""}</span><span>كل ملف حتى 250 م.ب · الغرفة حتى 1 غيغا · {presence.total>0?`${presence.total} دخلوا`:""}</span><span>لقطات الشاشة لا يمكن منعها على جهازك</span></div></div>
  </main>;
}
