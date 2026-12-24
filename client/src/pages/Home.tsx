import { useState } from "react";
import { PRIMARY_ORIGIN, roomUrl } from "@/lib/host";
import { ArrowLeft, Check, Copy, LockKeyhole, MessageCircle, ShieldCheck, UnlockKeyhole } from "lucide-react";

export default function Home() {
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [forever, setForever] = useState(false);
  const [amount, setAmount] = useState("7");
  const [unit, setUnit] = useState("hour");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function createRoom() {
    setBusy(true); setError("");
    try {
      const minutes: number | null = forever ? null : Math.round(Number(amount) * (unit === "day" ? 1440 : unit === "hour" ? 60 : 1));
      if (!forever && (minutes === null || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 3_000_000)) throw new Error("اختار مدة صحيحة من دقيقة إلى 3,000,000 دقيقة.");
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: locked ? password : undefined, retentionMinutes: minutes }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "تعذر إنشاء الغرفة.");
      sessionStorage.setItem(`ghareeb:${data.roomId}`, data.token);
      setCreated(roomUrl(String(data.roomNumber ?? data.roomId)));
    } catch (e) { setError(e instanceof Error ? e.message : "حصلت مشكلة، جرّب تاني."); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!created) return;
    try { await navigator.clipboard.writeText(created); setCopied(true); }
    catch { setError("النسخ التلقائي مش متاح. انسخ الرابط يدويًا."); }
  }

  return <main className="new-home" dir="rtl">
    <header className="new-brand"><a href="/" aria-label="هحميك من المرشدين"><span>هحميك من المرشدين</span></a></header>
    <section className="new-room-card">
      <div className="new-card-head"><div className="new-card-icon"><MessageCircle size={25} /></div><span>غرفتك الجديدة</span></div>
      {!created ? <>
        <h1>ابدأ من هنا</h1><p className="new-subtitle">ضغطة واحدة، ورابطك يبقى جاهز.</p>
        <button className={`new-access ${locked ? "active" : ""}`} onClick={() => setLocked(!locked)} type="button" aria-pressed={locked}>
          <span className="new-access-icon">{locked ? <LockKeyhole size={23} /> : <UnlockKeyhole size={23} />}</span>
          <span className="new-access-label"><b>{locked ? "الغرفة بكلمة مرور" : "الرابط مفتوح"}</b><small>{locked ? "اللي معاه الرابط وكلمة السر يقدر يدخل" : "أي حد معاه الرابط يقدر يدخل"}</small></span>
          <span className={`new-switch ${locked ? "on" : ""}`}><i /></span>
        </button>
        {locked && <label className="new-password"><LockKeyhole size={15} /><input type="password" autoComplete="new-password" placeholder="اكتب كلمة مرور (4 أحرف أو أكثر)" value={password} onChange={e => setPassword(e.target.value)} maxLength={72} /></label>}
        <div className="retention-title"><span>مدة الاحتفاظ بالرسائل</span><span className="retention-hint">تبدأ مع أول رسالة</span></div>
        <div className="retention-row"><input aria-label="عدد المدة" type="number" min="1" max="3000000" value={amount} disabled={forever} onChange={e => setAmount(e.target.value)} /><select aria-label="وحدة المدة" value={unit} disabled={forever} onChange={e => setUnit(e.target.value)}><option value="minute">دقيقة</option><option value="hour">ساعة</option><option value="day">يوم</option></select><button className={`forever-choice ${forever ? "on" : ""}`} onClick={() => setForever(!forever)} type="button" aria-pressed={forever}><span className="new-checkbox">{forever && <Check size={12} />}</span> بدون حذف</button></div>
        {locked && password.length > 0 && password.length < 4 && <p className="new-error">كلمة المرور لازم تكون 4 أحرف على الأقل.</p>}
        {error && <p className="new-error" role="alert">{error}</p>}
        <button className="new-submit" onClick={createRoom} disabled={busy || (locked && password.length < 4)}>{busy ? <><span className="new-spinner" /> بنجهّز غرفتك…</> : <>ولّد رابط سري <ArrowLeft size={21} /></>}</button>
        <div className="new-privacy"><ShieldCheck size={17} /> من غير حساب، ومن غير بيانات شخصية</div>
      </> : <div className="new-created"><div className="new-created-check"><Check size={21} /></div><h1>رابطك جاهز</h1><p>ابعت الرابط للي عايزهم ينضموا.</p><div className="new-link" dir="ltr">{created}</div><button className="new-submit" onClick={copy}>{copied ? <>اتنسخ الرابط <Check size={18} /></> : <>انسخ الرابط <Copy size={17} /></>}</button><a href={created.startsWith(PRIMARY_ORIGIN) ? created.slice(PRIMARY_ORIGIN.length) : created} className="new-open">افتح الشات <ArrowLeft size={17} /></a><button className="new-again" onClick={() => { setCreated(null); setPassword(""); }}>إنشاء رابط تاني</button></div>}
      <footer className="new-card-foot"><LockKeyhole size={15} /><span>{forever ? "لا حذف تلقائي · يمكنك حذف رسائلك يدويًا" : "الرسائل والصور تُحذف عند انتهاء المدة"}</span></footer>
    </section>
    <p className="new-footnote">رسائل نصية وصور فقط · أسماء مستعارة</p>
  </main>;
}
