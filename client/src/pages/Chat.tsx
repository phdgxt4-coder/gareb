import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, ImagePlus, LockKeyhole, MessageCircle, Pencil, Reply, Send, ShieldCheck, Trash2, Users, X } from "lucide-react";

type ChatMessage = { id: number; senderNumber: number; kind: "text" | "image" | "file"; body: string | null; imageMime: string | null; imageByteSize?: number | null; fileName?: string | null; createdAt: string; editedAt?: string | null; replyToId?: number | null; replyToNumber?: number | null; replyPreview?: string | null; media: string | null };
type RoomState = { guestNumber: number; startedAt: string | null; expiresAt: string | null; retentionMinutes: number | null; isCreator: boolean };
type Participant = { guestNumber: number; joinedAt: string; lastSeenAt: string };
type Presence = { online: number; total: number };
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_FILES_PER_SEND = 20;
const imageTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} م.ب` : `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;

// Media is fetched with the room token, so a plain <img src> or a bare link would
// never carry it. Everything is pulled as a blob and shown from memory.
function useMediaBlob(roomId: string, messageId: number, token: string) {
  const [state, setState] = useState<{ url: string; type: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url = "";
    const c = new AbortController();
    fetch(`/api/chat/${roomId}/media/${messageId}`, { headers: { "x-chat-token": token }, cache: "no-store", signal: c.signal })
      .then(r => (r.ok ? r.blob().then(blob => ({ blob, type: r.headers.get("content-type") || "" })) : Promise.reject(new Error("media"))))
      .then(({ blob, type }) => { url = URL.createObjectURL(blob); setState({ url, type }); })
      .catch(() => { if (!c.signal.aborted) setFailed(true); });
    return () => { c.abort(); if (url) URL.revokeObjectURL(url); };
  }, [roomId, messageId, token]);
  return { state, failed };
}

function MediaMessage({ message, roomId, token }: { message: ChatMessage; roomId: string; token: string }) {
  const { state, failed } = useMediaBlob(roomId, message.id, token);
  const mime = message.imageMime || "";
  const name = message.fileName || "ملف";
  if (failed) return <div className="image-loading">تعذر تحميل الملف.</div>;
  if (!state) return <div className="image-loading">{mime.startsWith("image/") ? "جاري تحميل الصورة…" : "جاري تحميل الملف…"}</div>;
  if (mime.startsWith("image/")) return <img className="chat-image" src={state.url} alt="صورة مرسلة في الدردشة" draggable={false} />;
  if (mime.startsWith("video/")) return <video className="chat-video" src={state.url} controls playsInline preload="metadata" controlsList="nodownload" onContextMenu={e => e.preventDefault()} />;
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
const friendlyError = (value: unknown, fallback: string) => (isNetworkError(value) ? fallback : (value as Error).message);

export default function Chat({ roomId }: { roomId: string }) {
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
  const [veiled, setVeiled] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initialLoadedRef = useRef(false);
  const missesRef = useRef(0);
  const lastId = useMemo(() => messages.reduce((max, item) => Math.max(max, item.id), 0), [messages]);

  const refresh = useCallback(async (currentToken: string, mode: "initial" | "recent" = "recent") => {
    const query = mode === "recent" ? "?recent=1" : "";
    const response = await fetch(`/api/chat/${roomId}/messages${query}`, { headers: { "x-chat-token": currentToken }, cache: "no-store" });
    if (response.status === 410 || response.status === 404) { setEnded(true); return; }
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

  useEffect(() => {
    if (!token || ended) return;
    let alive = true;
    let running = false;
    const run = () => {
      if (running || document.hidden) return;
      running = true;
      void Promise.all([refresh(token, initialLoadedRef.current ? "recent" : "initial"), loadMembers(token)])
        .then(() => { if (alive) missesRef.current = 0; })
        .catch(() => {
          if (!alive) return;
          setOffline(true);
          missesRef.current += 1;
          // One missed poll is normal on a phone; only speak up when it keeps failing.
          if (missesRef.current >= 3) setError(NETWORK_MESSAGE);
        })
        .finally(() => { running = false; });
    };
    const onVisible = () => { if (!document.hidden) run(); };
    run();
    const t = window.setInterval(run, 2800);
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; window.clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [token, ended, refresh, loadMembers]);
  useEffect(() => { const exp = room?.expiresAt ? new Date(room.expiresAt).getTime() : 0; if (!room) return; if (!room.retentionMinutes) { setRemaining("بدون حذف تلقائي"); return; } if (!exp) { setRemaining("يبدأ مع أول رسالة"); return; } const tick = () => { const n = exp-Date.now(); if(n<=0){setEnded(true);setRemaining("انتهت");return;} const h=Math.floor(n/3600000),m=Math.floor(n%3600000/60000),s=Math.floor(n%60000/1000);setRemaining(`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`); }; tick(); const t=window.setInterval(tick,1000); return()=>window.clearInterval(t); }, [room]);
  const previousLastId = useRef(0);
  useEffect(() => { if (lastId > previousLastId.current) { const el=scrollRef.current; if(el) el.scrollTo({top:el.scrollHeight,behavior:"smooth"}); } previousLastId.current = lastId; }, [lastId]);

  async function joinWithPassword(value: string) { setBusy(true);setError("");try{const r=await fetch(`/api/chat/${roomId}/join`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:value})});const d=await r.json();if(!r.ok){if(r.status===410||r.status===404)setEnded(true);throw new Error(d.error||"تعذر الدخول.");}sessionStorage.setItem(`ghareeb:${roomId}`,d.token);setToken(d.token);}catch(x){setError(friendlyError(x,"حصلت مشكلة."));}finally{setBusy(false);} }
  async function join(e: FormEvent) { e.preventDefault(); await joinWithPassword(password); }
  useEffect(() => { if (token) return; let active = true; void (async () => { try { const r = await fetch(`/api/chat/${roomId}/info`, { cache: "no-store" }); if (r.status === 410 || r.status === 404) { if(active)setEnded(true); return; } if (!r.ok) throw new Error("تعذر التحقق من الغرفة."); const data = await r.json() as {passwordRequired:boolean}; if (!active) return; setPasswordRequired(data.passwordRequired); if (!data.passwordRequired) await joinWithPassword(""); } catch (e) { if(active)setError(e instanceof Error?e.message:"تعذر التحقق من الغرفة."); } })(); return () => {active=false;}; }, [roomId, token]);

  async function submitText(e: FormEvent) { e.preventDefault(); const body=draft.trim();if(!body||!token||busy)return;setBusy(true);setError("");try{const edit=editingId!==null;const editedId=editingId;const r=await fetch(edit?`/api/chat/${roomId}/messages/${editingId}`:`/api/chat/${roomId}/messages`,{method:edit?"PUT":"POST",headers:{"Content-Type":"application/json","x-chat-token":token},body:JSON.stringify(edit?{body}:{kind:"text",body,replyToId:replyTarget?.id})});const d=await r.json();if(!r.ok){if(r.status===410)setEnded(true);throw new Error(d.error||"تعذر إرسال الرسالة.");}setDraft("");setEditingId(null);setReplyTarget(null);if(edit&&editedId!==null)setMessages(old=>old.map(item=>item.id===editedId?{...item,body,editedAt:new Date().toISOString()}:item));else await refresh(token,"recent");}catch(x){setError(friendlyError(x,"تعذر إرسال الرسالة."));}finally{setBusy(false);} }
  async function sendFiles(list?: FileList | null) { const files = Array.from(list ?? []); if (!files.length || !token) return; if (files.length > MAX_FILES_PER_SEND) { setError(`أقصى عدد ${MAX_FILES_PER_SEND} ملف في المرة.`); return; } for (const file of files) { if (file.size > MAX_FILE_BYTES) { setError(`${file.name}: أكبر حجم للملف 3 ميغابايت.`); return; } } setBusy(true); setError(""); let done = 0; try { for (const file of files) { setSending(done ? `${done} من ${files.length}` : ""); const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read")); reader.onerror = () => reject(new Error("read")); reader.readAsDataURL(file); }); const isImage = imageTypes.has(file.type); const body = isImage ? { kind: "image", mimeType: file.type, imageBase64: dataUrl.split(",")[1], replyToId: done === 0 ? replyTarget?.id : undefined } : { kind: "file", mimeType: file.type || "application/octet-stream", fileName: file.name, mediaBase64: dataUrl.split(",")[1], replyToId: done === 0 ? replyTarget?.id : undefined }; const r = await fetch(`/api/chat/${roomId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `تعذر إرسال ${file.name}.`); done += 1; } setReplyTarget(null); await refresh(token, "recent"); } catch (x) { setError(friendlyError(x, "تعذر إرسال الملف.")); if (done) await refresh(token, "recent").catch(() => {}); } finally { setBusy(false); setSending(""); if (fileRef.current) fileRef.current.value = ""; } }
  async function loadOlder(){if(!token||!messages.length)return;const el=scrollRef.current;const height=el?.scrollHeight||0;const r=await fetch(`/api/chat/${roomId}/messages?before=${messages[0].id}`,{headers:{"x-chat-token":token},cache:"no-store"});if(!r.ok)return;const d=await r.json();setMessages(old=>[...d.messages,...old]);setHasOlder(d.hasMore);requestAnimationFrame(()=>{if(el)el.scrollTop+=el.scrollHeight-height;});}
  async function deleteMessage(id:number){if(!token||!window.confirm("تحذف الرسالة؟"))return;const r=await fetch(`/api/chat/${roomId}/messages/${id}`,{method:"DELETE",headers:{"x-chat-token":token}});if(r.ok)setMessages(old=>old.filter(item=>item.id!==id));else setError("تعذر حذف الرسالة.");}
  useEffect(()=>{ if(!room) return; const label = room.retentionMinutes ? (room.retentionMinutes % 60 === 0 ? `${room.retentionMinutes/60} ساعة` : `${room.retentionMinutes} دقيقة`) : "بدون حذف"; document.title = `غريب — ${label}`; return () => { document.title = "غريب — دردشة مؤقتة"; }; },[room]);
  async function endRoom(){ if(!token||!window.confirm("هتقفل الغرفة لكل اللي فيها وتتمسح الرسائل. متأكد؟"))return; setBusy(true); try{ const r=await fetch(`/api/chat/${roomId}`,{method:"DELETE",headers:{"x-chat-token":token}}); if(r.ok||r.status===410){setEnded(true);} else { const d=await r.json().catch(()=>({})); setError(d.error||"تعذر إنهاء الغرفة."); } } catch { setError("تعذر إنهاء الغرفة."); } finally { setBusy(false); } }
  const share=async()=>{try{await navigator.clipboard.writeText(location.href);setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{setError("انسخ الرابط من شريط العنوان.");}};
  // Screenshot protection. Honest limits: a phone screenshot or a second camera
  // cannot be stopped by a web page. What this does is (a) hide the conversation
  // the moment the tab is not the focused, visible one, (b) make print produce
  // nothing, (c) stop copy, selection, right-click, drag and long-press save, and
  // (d) stamp a watermark of who is in the room so any capture identifies them.
  useEffect(() => {
    const veil = () => setVeiled(true);
    const unveil = () => setVeiled(false);
    const onVisible = () => { if (document.hidden) veil(); else unveil(); };
    const block = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "printscreen" || ((e.ctrlKey || e.metaKey) && ["s", "u", "p"].includes(key))) { e.preventDefault(); setVeiled(true); window.setTimeout(() => setVeiled(false), 400); }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("blur", veil);
    window.addEventListener("focus", unveil);
    window.addEventListener("beforeprint", veil);
    window.addEventListener("afterprint", unveil);
    document.addEventListener("keydown", onKey);
    document.addEventListener("contextmenu", block);
    document.addEventListener("dragstart", block);
    document.addEventListener("copy", block);
    document.addEventListener("cut", block);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("blur", veil);
      window.removeEventListener("focus", unveil);
      window.removeEventListener("beforeprint", veil);
      window.removeEventListener("afterprint", unveil);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("dragstart", block);
      document.removeEventListener("copy", block);
      document.removeEventListener("cut", block);
    };
  }, []);
  const watermark = useMemo(() => {
    const label = `غريب ${room?.guestNumber ?? "?"} · غرفة #${roomId}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><text x="120" y="64" font-family="system-ui,sans-serif" font-size="13" fill="rgba(233,245,237,.5)" text-anchor="middle" transform="rotate(-18 120 64)">${label}</text></svg>`;
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  }, [room?.guestNumber, roomId]);

  if(ended)return <main className="room-ended" dir="rtl"><div className="ended-card"><div className="ended-icon"><Clock3 size={25}/></div><span className="eyebrow">المساحة انتهت</span><h1>الغرفة دي بقت ذكرى.</h1><p>انتهت مدة الغرفة والرابط مبقاش يفتح.</p><a className="primary-button button-link" href="/">اعمل رابط جديد <ArrowRight size={17}/></a></div></main>;
  if(!token)return <main className="join-page" dir="rtl"><a className="join-brand" href="/">غريب</a>{passwordRequired===null||busy?<div className="join-card"><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">نتحقق من الرابط</span><h1>{error?"تعذر فتح الغرفة":"لحظة واحدة…"}</h1>{error&&<p className="form-error" role="alert">{error}</p>}</div>:<form className="join-card" onSubmit={join}><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">وصل لك رابط دعوة</span><h1>ادخل المساحة</h1><p>الغرفة محمية بكلمة مرور. اكتبها للمتابعة.</p><label className="password-wrap join-password"><LockKeyhole size={15}/><input value={password} onChange={e=>setPassword(e.target.value)} type="password" placeholder="كلمة المرور" autoComplete="current-password" required/></label>{error&&<p className="form-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy?"بندخّلك…":<>ادخل الشات <ArrowRight size={17}/></>}</button></form>}</main>;

  return <main className="chat-shell chat-v2" dir="rtl">
    {veiled && <div className="veil" role="status"><div><LockKeyhole size={26} /><b>المحتوى متخفي</b><span>ارجع للتاب عشان تشوف الشات.</span></div></div>}
    <header className="chat-header"><a className="chat-brand" href="/">غريب</a><div className="room-title"><span className="live-indicator"/><div><b>غرفة سرية</b><small>أنت غريب {room?.guestNumber||"…"}</small></div></div><button className="members-button" onClick={()=>setMembersOpen(!membersOpen)}><Users size={16}/><span>{presence.online || 1}</span><span>متصل</span></button><button className="share-button" onClick={share}>{copied?<Check size={15}/>:<span>نسخ الرابط</span>}</button></header>
    {membersOpen&&<aside className="members-panel"><div className="members-head"><b>الموجودين دلوقتي</b><button onClick={()=>setMembersOpen(false)}><X size={17}/></button></div><div className="member-total">{presence.online} متصل · {presence.total} دخلوا الغرفة من الأول</div>{members.map(m=><div className="member-row" key={m.guestNumber}><span className="member-avatar">غ</span><b>غريب {m.guestNumber}</b><small>متصل</small></div>)}{room?.isCreator&&<button className="end-room-button" onClick={()=>void endRoom()} disabled={busy}>إنهاء الغرفة ومسح كل حاجة</button>}</aside>}
    <div className="room-meta"><div className="meta-pill"><Clock3 size={14}/><span>{remaining}</span></div><span className="meta-separator"/><span className="meta-note">{room?.retentionMinutes?"تنتهي الرسائل حسب المدة المختارة":"الاحتفاظ بدون حذف تلقائي"}</span><span className="meta-lock"><LockKeyhole size={13}/> خاص</span></div>
    <section className="message-area" ref={scrollRef} aria-live="polite"><div className="watermark" aria-hidden="true" style={{ backgroundImage: watermark }} />{offline&&<div className="offline-banner">الاتصال اتقطع… بنحاول نرجع تاني.</div>}{hasOlder&&<button className="older-button" onClick={loadOlder}>تحميل رسائل أقدم</button>}<div className="day-divider"><span>بداية الحكاية</span></div><div className="system-note"><ShieldCheck size={15}/><p>أهلًا يا <b>غريب {room?.guestNumber||"…"}</b>. نصوص وملفات، والأعضاء ظاهرين لكل المشاركين.</p></div>
    {messages.map(m=><article className={`message-row ${m.senderNumber===room?.guestNumber?"mine":""}`} key={m.id}><div className="message-avatar">غ</div><div className="message-content"><div className="message-byline"><b>غريب {m.senderNumber}</b><time>{new Date(m.createdAt).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})}{m.editedAt?" · عُدّلت":""}</time></div><div className={`bubble ${m.kind==="image"?"image-bubble":""}`}>{m.replyPreview&&<div className="reply-quote"><b>رد على غريب {m.replyToNumber}</b><span>{m.replyPreview}</span></div>}{m.kind==="text"?<p>{m.body}</p>:<MediaMessage message={m} roomId={roomId} token={token}/>}</div><div className="message-actions"><button title="رد" onClick={()=>{setReplyTarget(m);setEditingId(null);}}><Reply size={14}/></button>{m.senderNumber===room?.guestNumber&&m.kind==="text"&&<button title="تعديل" onClick={()=>{setEditingId(m.id);setDraft(m.body||"");setReplyTarget(null);}}><Pencil size={13}/></button>}{m.senderNumber===room?.guestNumber&&<button title="حذف" onClick={()=>void deleteMessage(m.id)}><Trash2 size={13}/></button>}</div></div></article>)}
    {messages.length===0&&<div className="empty-chat"><div className="empty-bubble"><MessageCircle size={21}/></div><b>مستنيين أول كلمة</b><span>العد يبدأ مع أول رسالة.</span></div>}</section>
    <div className="chat-bottom"><div className="privacy-reminder"><ShieldCheck size={14}/><span>نصوص وملفات · {members.length} مشارك</span></div>{error&&<div className="chat-flash" role="status">{error}<button onClick={()=>setError("")}><X size={14}/></button></div>}{(replyTarget||editingId!==null)&&<div className="compose-context"><span>{editingId!==null?"تعديل رسالتك":<>رد على غريب {replyTarget?.senderNumber}: {replyTarget?.kind==="image"?"صورة":replyTarget?.kind==="file"?"ملف":replyTarget?.body}</>}</span><button onClick={()=>{setReplyTarget(null);setEditingId(null);setDraft("");}}><X size={15}/></button></div>}<form className="composer" onSubmit={submitText}><input ref={fileRef} className="file-input" type="file" multiple onChange={e=>void sendFiles(e.target.files)}/><button className="attach-button" type="button" onClick={()=>fileRef.current?.click()} disabled={busy} aria-label="إرسال صورة"><ImagePlus size={20}/></button><textarea value={draft} onChange={e=>setDraft(e.target.value.slice(0,4000))} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit();}}} placeholder={editingId!==null?"عدّل رسالتك…":"اكتب رسالتك هنا…"} rows={1} maxLength={4000}/><button className="send-button" type="submit" disabled={busy||!draft.trim()} aria-label={editingId!==null?"حفظ التعديل":"إرسال الرسالة"}>{editingId!==null?<Check size={17}/>:<Send size={18}/>}</button></form><div className="composer-foot"><span>{sending ? `بيبعت ${sending}…` : ""}</span><span>كل ملف حتى 3 م.ب · 20 ملف في المرة · {presence.total>0?`${presence.total} دخلوا`:""}</span><span>لقطات الشاشة لا يمكن منعها على جهازك</span></div></div>
  </main>;
}
