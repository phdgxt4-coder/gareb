import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, ImagePlus, LockKeyhole, MessageCircle, Send, ShieldCheck, X } from "lucide-react";

type ChatMessage = { id: number; senderNumber: number; kind: "text" | "image"; body: string | null; imageMime: string | null; createdAt: string; media: string | null };
type RoomState = { guestNumber: number; startedAt: string | null; expiresAt: string | null };
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const supported = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function ImageMessage({ roomId, messageId, token }: { roomId: string; messageId: number; token: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let objectUrl = "";
    const controller = new AbortController();
    fetch(`/api/chat/${roomId}/media/${messageId}`, { headers: { "x-chat-token": token }, cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.blob() : Promise.reject())
      .then(blob => { objectUrl = URL.createObjectURL(blob); setSrc(objectUrl); })
      .catch(() => {});
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [roomId, messageId, token]);
  return src ? <img className="chat-image" src={src} alt="صورة مرسلة في المحادثة" draggable={false} /> : <div className="image-loading">جاري تحميل الصورة…</div>;
}

export default function Chat({ roomId }: { roomId: string }) {
  const [token, setToken] = useState(() => sessionStorage.getItem(`ghareeb:${roomId}`) || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const [remaining, setRemaining] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastId = useMemo(() => messages.reduce((max, item) => Math.max(max, item.id), 0), [messages]);

  const refresh = useCallback(async (currentToken: string, initial = false) => {
    const query = !initial && lastId ? `?after=${lastId}` : "";
    const response = await fetch(`/api/chat/${roomId}/messages${query}`, { headers: { "x-chat-token": currentToken }, cache: "no-store" });
    if (response.status === 410 || response.status === 404) { setEnded(true); return; }
    if (!response.ok) throw new Error("تعذر الاتصال بالغرفة.");
    const data = await response.json() as { room: RoomState; messages: ChatMessage[] };
    setRoom(data.room);
    if (initial) setMessages(data.messages);
    else if (data.messages.length) setMessages(old => {
      const ids = new Set(old.map(item => item.id));
      return [...old, ...data.messages.filter(item => !ids.has(item.id))].slice(-160);
    });
  }, [roomId, lastId]);

  useEffect(() => {
    if (!token || ended) return;
    let alive = true;
    const load = () => refresh(token, messages.length === 0).catch(e => { if (alive) setError(e instanceof Error ? e.message : "تعذر الاتصال."); });
    void load();
    const interval = window.setInterval(() => void load(), 2500);
    return () => { alive = false; window.clearInterval(interval); };
  }, [token, ended, refresh]);

  useEffect(() => {
    const expiry = room?.expiresAt ? new Date(room.expiresAt).getTime() : 0;
    if (!expiry) { setRemaining("يبدأ مع أول رسالة"); return; }
    const update = () => {
      const left = expiry - Date.now();
      if (left <= 0) { setEnded(true); setRemaining("انتهت"); return; }
      const hours = Math.floor(left / 3600000); const mins = Math.floor(left % 3600000 / 60000); const secs = Math.floor(left % 60000 / 1000);
      setRemaining(`${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`);
    };
    update(); const interval = window.setInterval(update, 1000); return () => window.clearInterval(interval);
  }, [room?.expiresAt]);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [messages.length]);

  async function join(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch(`/api/chat/${roomId}/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      const data = await response.json();
      if (!response.ok) { if (response.status === 410 || response.status === 404) setEnded(true); throw new Error(data.error || "تعذر الدخول."); }
      sessionStorage.setItem(`ghareeb:${roomId}`, data.token); setToken(data.token);
    } catch (e) { setError(e instanceof Error ? e.message : "حصلت مشكلة."); }
    finally { setBusy(false); }
  }

  async function sendText(event: FormEvent) {
    event.preventDefault(); const body = draft.trim(); if (!body || !token || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/chat/${roomId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify({ kind: "text", body }) });
      const data = await response.json(); if (!response.ok) { if (response.status === 410) setEnded(true); throw new Error(data.error || "تعذر إرسال الرسالة."); }
      setDraft(""); await refresh(token, messages.length === 0);
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر إرسال الرسالة."); }
    finally { setBusy(false); }
  }

  async function sendImage(file?: File) {
    if (!file || !token) return;
    if (!supported.has(file.type)) { setError("اختار صورة JPG أو PNG أو GIF أو WebP."); return; }
    if (file.size > MAX_IMAGE_BYTES) { setError("حجم الصورة لازم يكون 4 ميغابايت أو أقل."); return; }
    setBusy(true); setError("");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(); reader.onerror = () => reject(); reader.readAsDataURL(file); });
      const response = await fetch(`/api/chat/${roomId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", "x-chat-token": token }, body: JSON.stringify({ kind: "image", imageBase64: dataUrl.split(",")[1], mimeType: file.type }) });
      const data = await response.json(); if (!response.ok) { if (response.status === 410) setEnded(true); throw new Error(data.error || "تعذر إرسال الصورة."); }
      await refresh(token, messages.length === 0);
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر إرسال الصورة."); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  const share = async () => { try { await navigator.clipboard.writeText(window.location.href); setError("اتنسخ رابط الغرفة."); window.setTimeout(() => setError(""), 1800); } catch { setError("انسخ الرابط من شريط العنوان."); } };

  useEffect(() => {
    const prevent = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && ["s", "u", "p"].includes(event.key.toLowerCase())) event.preventDefault(); };
    const context = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("keydown", prevent); document.addEventListener("contextmenu", context);
    return () => { document.removeEventListener("keydown", prevent); document.removeEventListener("contextmenu", context); };
  }, []);

  if (ended) return <main className="room-ended" dir="rtl"><a className="brand" href="/"><span className="brand-mark"><MessageCircle size={19} /><i /></span><span>غريب<span className="brand-dot">.</span></span></a><div className="ended-card"><div className="ended-icon"><Clock3 size={25} /></div><span className="eyebrow">المساحة انتهت</span><h1>الغرفة دي بقت ذكرى.</h1><p>عدّى وقتها، والرابط مبقاش يفتح. اعمل مساحة جديدة لو حابب تبدأ من تاني.</p><a className="primary-button button-link" href="/">اعمل رابط جديد <ArrowRight size={17} /></a></div><span className="ended-foot">غريب — مساحة عابرة، وذكرى حلوة.</span></main>;

  if (!token) return <main className="join-page" dir="rtl"><a className="brand" href="/"><span className="brand-mark"><MessageCircle size={19} /><i /></span><span>غريب<span className="brand-dot">.</span></span></a><form className="join-card" onSubmit={join}><div className="join-icon"><LockKeyhole size={23} /></div><span className="eyebrow">وصل لك رابط دعوة</span><h1>ادخل المساحة</h1><p>هتظهر باسم مستعار، من غير حساب.</p><label className="password-wrap join-password"><LockKeyhole size={15} /><input value={password} onChange={e => setPassword(e.target.value)} type="password" placeholder="كلمة المرور لو مطلوبة" autoComplete="current-password" /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy ? "بندخّلك…" : <>ادخل الشات <ArrowRight size={17} /></>}</button><small className="join-foot"><ShieldCheck size={13} /> لا أسماء حقيقية ولا حسابات</small></form></main>;

  return <main className="chat-shell" dir="rtl">
    <header className="chat-header"><a className="brand" href="/"><span className="brand-mark"><MessageCircle size={19} /><i /></span><span>غريب<span className="brand-dot">.</span></span></a><div className="room-title"><span className="live-indicator" /><div><b>مساحة سرية</b><small>رابط خاص بالمشاركين</small></div></div><button className="share-button" onClick={share}><span>نسخ الرابط</span><ArrowRight className="share-arrow" size={15} /></button></header>
    <div className="room-meta"><div className="meta-pill"><Clock3 size={14} /><span>{remaining}</span></div><span className="meta-separator" /><span className="meta-note">ينتهي بعد 7 ساعات من أول رسالة</span><span className="meta-lock"><LockKeyhole size={13} /> خاص</span></div>
    <section className="message-area" ref={scrollRef} aria-live="polite">
      <div className="day-divider"><span>بداية الحكاية</span></div>
      <div className="system-note"><span className="system-note-icon"><ShieldCheck size={15} /></span><p>أهلًا يا <b>غريب {room?.guestNumber || "…"}</b>. كل اللي هنا بأسماء مستعارة، والغرفة بتنتهي بعد 7 ساعات من أول رسالة.</p></div>
      {messages.map(message => <article className={`message-row ${message.senderNumber === room?.guestNumber ? "mine" : ""}`} key={message.id}><div className="message-avatar">غ</div><div className="message-content"><div className="message-byline"><b>غريب {message.senderNumber}</b><time>{new Date(message.createdAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</time></div><div className={`bubble ${message.kind === "image" ? "image-bubble" : ""}`}>{message.kind === "text" ? <p>{message.body}</p> : <ImageMessage roomId={roomId} messageId={message.id} token={token} />}</div></div></article>)}
      {messages.length === 0 && <div className="empty-chat"><div className="empty-bubble"><MessageCircle size={21} /></div><b>مستنيين أول كلمة</b><span>العدّ هيبدأ أول ما حد يبعت رسالة.</span></div>}
    </section>
    <div className="chat-bottom"><div className="privacy-reminder"><ShieldCheck size={14} /><span>النصوص والصور فقط · مفيش حسابات</span></div>{error && <div className="chat-flash" role="status">{error}<button onClick={() => setError("")} aria-label="إخفاء"><X size={14} /></button></div>}<form className="composer" onSubmit={sendText}><input ref={fileRef} className="file-input" type="file" accept="image/jpeg,image/png,image/gif,image/webp" onChange={e => void sendImage(e.target.files?.[0])} /><button className="attach-button" type="button" onClick={() => fileRef.current?.click()} disabled={busy} aria-label="إرسال صورة"><ImagePlus size={20} /></button><textarea value={draft} onChange={e => setDraft(e.target.value.slice(0, 4000))} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} placeholder="اكتب رسالتك هنا…" rows={1} maxLength={4000} aria-label="رسالة نصية" /><span className="char-count">{draft.length > 3800 ? `${draft.length}/4000` : ""}</span><button className="send-button" type="submit" disabled={busy || !draft.trim()} aria-label="إرسال الرسالة"><Send size={18} /></button></form><div className="composer-foot"><span>الصور حتى 4 ميغابايت</span><span>لا يمكن منع تصوير الشاشة على جهازك</span></div></div>
  </main>;
}
