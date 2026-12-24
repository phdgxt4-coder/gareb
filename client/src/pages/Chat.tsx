import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, ImagePlus, LockKeyhole, MessageCircle, Pencil, Reply, Send, ShieldCheck, Trash2, Users, X } from "lucide-react";

type ChatMessage = { id: number; senderNumber: number; kind: "text" | "image"; body: string | null; imageMime: string | null; createdAt: string; editedAt?: string | null; replyToId?: number | null; replyToNumber?: number | null; replyPreview?: string | null; media: string | null };
type RoomState = { guestNumber: number; startedAt: string | null; expiresAt: string | null; retentionMinutes: number | null; isCreator: boolean };
type Participant = { guestNumber: number; joinedAt: string; lastSeenAt: string };
type Presence = { online: number; total: number };
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const supported = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function ImageMessage({ roomId, messageId, token }: { roomId: string; messageId: number; token: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => { let url = ""; const c = new AbortController(); fetch(`/api/chat/${roomId}/media/${messageId}`, { headers: { "x-chat-token": token }, cache: "no-store", signal: c.signal }).then(r => r.ok ? r.blob() : Promise.reject()).then(blob => { url = URL.createObjectURL(blob); setSrc(url); }).catch(() => {}); return () => { c.abort(); if (url) URL.revokeObjectURL(url); }; }, [roomId, messageId, token]);
  return src ? <img className="chat-image" src={src} alt="صورة مرسلة في الدردشة" draggable={false} /> : <div className="image-loading">جاري تحميل الصورة…</div>;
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
  async function sendImage(file?: File) { if(!file||!token)return;if(!supported.has(file.type)){setError("اختار صورة JPG أو PNG أو GIF أو WebP.");return;}if(file.size>MAX_IMAGE_BYTES){setError("الصورة لازم تكون 3 ميغابايت أو أقل.");return;}setBusy(true);setError("");try{const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject();reader.onerror=()=>reject();reader.readAsDataURL(file);});const r=await fetch(`/api/chat/${roomId}/messages`,{method:"POST",headers:{"Content-Type":"application/json","x-chat-token":token},body:JSON.stringify({kind:"image",imageBase64:dataUrl.split(",")[1],mimeType:file.type,replyToId:replyTarget?.id})});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر إرسال الصورة.");setReplyTarget(null);await refresh(token,"recent");}catch(x){setError(friendlyError(x,"تعذر إرسال الصورة."));}finally{setBusy(false);if(fileRef.current)fileRef.current.value="";} }
  async function loadOlder(){if(!token||!messages.length)return;const el=scrollRef.current;const height=el?.scrollHeight||0;const r=await fetch(`/api/chat/${roomId}/messages?before=${messages[0].id}`,{headers:{"x-chat-token":token},cache:"no-store"});if(!r.ok)return;const d=await r.json();setMessages(old=>[...d.messages,...old]);setHasOlder(d.hasMore);requestAnimationFrame(()=>{if(el)el.scrollTop+=el.scrollHeight-height;});}
  async function deleteMessage(id:number){if(!token||!window.confirm("تحذف الرسالة؟"))return;const r=await fetch(`/api/chat/${roomId}/messages/${id}`,{method:"DELETE",headers:{"x-chat-token":token}});if(r.ok)setMessages(old=>old.filter(item=>item.id!==id));else setError("تعذر حذف الرسالة.");}
  useEffect(()=>{ if(!room) return; const label = room.retentionMinutes ? (room.retentionMinutes % 60 === 0 ? `${room.retentionMinutes/60} ساعة` : `${room.retentionMinutes} دقيقة`) : "بدون حذف"; document.title = `غريب — ${label}`; return () => { document.title = "غريب — دردشة مؤقتة"; }; },[room]);
  async function endRoom(){ if(!token||!window.confirm("هتقفل الغرفة لكل اللي فيها وتتمسح الرسائل. متأكد؟"))return; setBusy(true); try{ const r=await fetch(`/api/chat/${roomId}`,{method:"DELETE",headers:{"x-chat-token":token}}); if(r.ok||r.status===410){setEnded(true);} else { const d=await r.json().catch(()=>({})); setError(d.error||"تعذر إنهاء الغرفة."); } } catch { setError("تعذر إنهاء الغرفة."); } finally { setBusy(false); } }
  const share=async()=>{try{await navigator.clipboard.writeText(location.href);setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{setError("انسخ الرابط من شريط العنوان.");}};
  useEffect(()=>{const prevent=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&["s","u","p"].includes(e.key.toLowerCase()))e.preventDefault();};document.addEventListener("keydown",prevent);return()=>document.removeEventListener("keydown",prevent);},[]);

  if(ended)return <main className="room-ended" dir="rtl"><div className="ended-card"><div className="ended-icon"><Clock3 size={25}/></div><span className="eyebrow">المساحة انتهت</span><h1>الغرفة دي بقت ذكرى.</h1><p>انتهت مدة الغرفة والرابط مبقاش يفتح.</p><a className="primary-button button-link" href="/">اعمل رابط جديد <ArrowRight size={17}/></a></div></main>;
  if(!token)return <main className="join-page" dir="rtl"><a className="join-brand" href="/">غريب</a>{passwordRequired===null||busy?<div className="join-card"><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">نتحقق من الرابط</span><h1>{error?"تعذر فتح الغرفة":"لحظة واحدة…"}</h1>{error&&<p className="form-error" role="alert">{error}</p>}</div>:<form className="join-card" onSubmit={join}><div className="join-icon"><LockKeyhole size={23}/></div><span className="eyebrow">وصل لك رابط دعوة</span><h1>ادخل المساحة</h1><p>الغرفة محمية بكلمة مرور. اكتبها للمتابعة.</p><label className="password-wrap join-password"><LockKeyhole size={15}/><input value={password} onChange={e=>setPassword(e.target.value)} type="password" placeholder="كلمة المرور" autoComplete="current-password" required/></label>{error&&<p className="form-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy?"بندخّلك…":<>ادخل الشات <ArrowRight size={17}/></>}</button></form>}</main>;

  return <main className="chat-shell chat-v2" dir="rtl">
    <header className="chat-header"><a className="chat-brand" href="/">غريب</a><div className="room-title"><span className="live-indicator"/><div><b>غرفة سرية</b><small>أنت غريب {room?.guestNumber||"…"}</small></div></div><button className="members-button" onClick={()=>setMembersOpen(!membersOpen)}><Users size={16}/><span>{presence.online || 1}</span><span>متصل</span></button><button className="share-button" onClick={share}>{copied?<Check size={15}/>:<span>نسخ الرابط</span>}</button></header>
    {membersOpen&&<aside className="members-panel"><div className="members-head"><b>الموجودين دلوقتي</b><button onClick={()=>setMembersOpen(false)}><X size={17}/></button></div><div className="member-total">{presence.online} متصل · {presence.total} دخلوا الغرفة من الأول</div>{members.map(m=><div className="member-row" key={m.guestNumber}><span className="member-avatar">غ</span><b>غريب {m.guestNumber}</b><small>متصل</small></div>)}{room?.isCreator&&<button className="end-room-button" onClick={()=>void endRoom()} disabled={busy}>إنهاء الغرفة ومسح كل حاجة</button>}</aside>}
    <div className="room-meta"><div className="meta-pill"><Clock3 size={14}/><span>{remaining}</span></div><span className="meta-separator"/><span className="meta-note">{room?.retentionMinutes?"تنتهي الرسائل حسب المدة المختارة":"الاحتفاظ بدون حذف تلقائي"}</span><span className="meta-lock"><LockKeyhole size={13}/> خاص</span></div>
    <section className="message-area" ref={scrollRef} aria-live="polite">{offline&&<div className="offline-banner">الاتصال اتقطع… بنحاول نرجع تاني.</div>}{hasOlder&&<button className="older-button" onClick={loadOlder}>تحميل رسائل أقدم</button>}<div className="day-divider"><span>بداية الحكاية</span></div><div className="system-note"><ShieldCheck size={15}/><p>أهلًا يا <b>غريب {room?.guestNumber||"…"}</b>. الصور والنصوص فقط، والأعضاء ظاهرين لكل المشاركين.</p></div>
    {messages.map(m=><article className={`message-row ${m.senderNumber===room?.guestNumber?"mine":""}`} key={m.id}><div className="message-avatar">غ</div><div className="message-content"><div className="message-byline"><b>غريب {m.senderNumber}</b><time>{new Date(m.createdAt).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit"})}{m.editedAt?" · عُدّلت":""}</time></div><div className={`bubble ${m.kind==="image"?"image-bubble":""}`}>{m.replyPreview&&<div className="reply-quote"><b>رد على غريب {m.replyToNumber}</b><span>{m.replyPreview}</span></div>}{m.kind==="text"?<p>{m.body}</p>:<ImageMessage roomId={roomId} messageId={m.id} token={token}/>}</div><div className="message-actions"><button title="رد" onClick={()=>{setReplyTarget(m);setEditingId(null);}}><Reply size={14}/></button>{m.senderNumber===room?.guestNumber&&m.kind==="text"&&<button title="تعديل" onClick={()=>{setEditingId(m.id);setDraft(m.body||"");setReplyTarget(null);}}><Pencil size={13}/></button>}{m.senderNumber===room?.guestNumber&&<button title="حذف" onClick={()=>void deleteMessage(m.id)}><Trash2 size={13}/></button>}</div></div></article>)}
    {messages.length===0&&<div className="empty-chat"><div className="empty-bubble"><MessageCircle size={21}/></div><b>مستنيين أول كلمة</b><span>العد يبدأ مع أول رسالة.</span></div>}</section>
    <div className="chat-bottom"><div className="privacy-reminder"><ShieldCheck size={14}/><span>رسائل نصية وصور فقط · {members.length} مشارك</span></div>{error&&<div className="chat-flash" role="status">{error}<button onClick={()=>setError("")}><X size={14}/></button></div>}{(replyTarget||editingId!==null)&&<div className="compose-context"><span>{editingId!==null?"تعديل رسالتك":<>رد على غريب {replyTarget?.senderNumber}: {replyTarget?.kind==="image"?"صورة":replyTarget?.body}</>}</span><button onClick={()=>{setReplyTarget(null);setEditingId(null);setDraft("");}}><X size={15}/></button></div>}<form className="composer" onSubmit={submitText}><input ref={fileRef} className="file-input" type="file" accept="image/jpeg,image/png,image/gif,image/webp" onChange={e=>void sendImage(e.target.files?.[0])}/><button className="attach-button" type="button" onClick={()=>fileRef.current?.click()} disabled={busy} aria-label="إرسال صورة"><ImagePlus size={20}/></button><textarea value={draft} onChange={e=>setDraft(e.target.value.slice(0,4000))} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit();}}} placeholder={editingId!==null?"عدّل رسالتك…":"اكتب رسالتك هنا…"} rows={1} maxLength={4000}/><button className="send-button" type="submit" disabled={busy||!draft.trim()} aria-label={editingId!==null?"حفظ التعديل":"إرسال الرسالة"}>{editingId!==null?<Check size={17}/>:<Send size={18}/>}</button></form><div className="composer-foot"><span>الصور حتى 3 ميغابايت · {presence.total>0?`${presence.total} دخلوا`:""}</span><span>لقطات الشاشة لا يمكن منعها على جهازك</span></div></div>
  </main>;
}
