import { useState } from "react";
import { ArrowLeft, Check, Copy, Image, LockKeyhole, MessageCircle, ShieldCheck, Sparkles, Timer, UnlockKeyhole } from "lucide-react";

export default function Home() {
  const [passwordProtected, setPasswordProtected] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function createRoom() {
    setBusy(true); setError(""); setCopied(false);
    try {
      const response = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwordProtected ? password : undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر إنشاء الغرفة.");
      sessionStorage.setItem(`ghareeb:${data.roomId}`, data.token);
      const link = `${window.location.origin}/c/${data.roomId}`;
      setCreated(link);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حصلت مشكلة. جرّب تاني.");
    } finally { setBusy(false); }
  }

  async function copyLink() {
    if (!created) return;
    try { await navigator.clipboard.writeText(created); setCopied(true); }
    catch { setError("النسخ التلقائي مش متاح في المتصفح. انسخ الرابط يدويًا."); }
  }

  return (
    <main className="landing" dir="rtl">
      <div className="landing-glow glow-one" /><div className="landing-glow glow-two" />
      <nav className="topbar">
        <a className="brand" href="/" aria-label="غريب — الرئيسية"><span className="brand-mark"><MessageCircle size={19} strokeWidth={2.4} /><i /></span><span>غريب<span className="brand-dot">.</span></span></a>
        <div className="topbar-note"><span className="pulse-dot" /> مساحة مؤقتة، من غير حساب</div>
      </nav>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={14} /> لحظاتكم ليكم</div>
          <h1>كلامكم هنا،<br /><span>وبعدين يختفي.</span></h1>
          <p className="hero-lede">افتح مساحة صغيرة ليك وللي تحب. ابعتوا كلام وصور، من غير ما حد يحتاج يعمل حساب أو يقول اسمه الحقيقي.</p>
          <div className="feature-row">
            <div className="feature-icon"><Timer size={17} /></div><div><b>سبع ساعات وبس</b><small>العد يبدأ مع أول رسالة</small></div>
            <div className="feature-divider" />
            <div className="feature-icon"><ShieldCheck size={17} /></div><div><b>أسماء مستعارة</b><small>غريب 1، غريب 2…</small></div>
          </div>
        </div>

        <div className="create-card">
          <div className="card-topline"><span className="card-kicker">غرفتك الجديدة</span><span className="card-symbol"><MessageCircle size={20} /></span></div>
          {!created ? <>
            <h2>ابدأ من هنا</h2>
            <p className="card-subtitle">ضغطة واحدة، ورابطك يبقى جاهز.</p>
            <div className={`access-choice ${passwordProtected ? "selected" : ""}`}>
              <button type="button" className="access-toggle" onClick={() => { setPasswordProtected(!passwordProtected); setError(""); }} aria-pressed={passwordProtected}>
                <span className="choice-icon">{passwordProtected ? <LockKeyhole size={17} /> : <UnlockKeyhole size={17} />}</span>
                <span className="choice-copy"><b>{passwordProtected ? "الغرفة بكلمة مرور" : "الرابط مفتوح"}</b><small>{passwordProtected ? "اللي معاه الرابط وكلمة السر يدخل" : "أي حد معاه الرابط يقدر يدخل"}</small></span>
                <span className={`switch ${passwordProtected ? "on" : ""}`}><i /></span>
              </button>
              {passwordProtected && <label className="password-wrap"><LockKeyhole size={15} /><input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="new-password" placeholder="اختار كلمة مرور (4 أحرف على الأقل)" maxLength={72} dir="auto" /></label>}
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" onClick={createRoom} disabled={busy || (passwordProtected && password.length < 4)}>
              {busy ? <><span className="button-spinner" /> بنجهّز مساحتك…</> : <>ولّد رابط سري <ArrowLeft size={18} /></>}
            </button>
            <div className="privacy-line"><ShieldCheck size={14} /> من غير حساب، ومن غير بيانات شخصية</div>
          </> : <>
            <div className="success-stamp"><Check size={21} /></div>
            <h2>مساحتك جاهزة</h2>
            <p className="card-subtitle">ابعت الرابط للي عايزهم ينضموا.</p>
            <div className="share-link" dir="ltr"><span>{created}</span></div>
            <button className="primary-button" onClick={copyLink}>{copied ? <>اتنسخ الرابط <Check size={18} /></> : <>انسخ الرابط <Copy size={17} /> </>}</button>
            <a className="enter-link" href={created.replace(window.location.origin, "")}>افتح الشات <ArrowLeft size={16} /></a>
            <button className="quiet-button" onClick={() => { setCreated(null); setPassword(""); }}>إنشاء رابط تاني</button>
          </>}
          <div className="card-foot"><span className="tiny-lock"><LockKeyhole size={12} /></span> الرسائل والصور تنتهي مع الغرفة</div>
        </div>
      </section>

      <section className="how-strip" aria-label="كيف تعمل غريب">
        <div className="how-item"><span className="step-no">01</span><div><b>اعمل رابطك</b><small>مفتوح أو بكلمة مرور</small></div></div><div className="how-line" />
        <div className="how-item"><span className="step-no">02</span><div><b>شاركه معاهم</b><small>كل شخص باسم مستعار</small></div></div><div className="how-line" />
        <div className="how-item"><span className="step-no">03</span><div><b>اتكلموا براحتكم</b><small>نصوص وصور فقط</small></div></div>
      </section>
      <footer className="landing-footer"><div className="footer-brand">غريب<span className="brand-dot">.</span></div><p>مساحة عابرة… وذكرى حلوة.</p><span className="footer-note"><Image size={13} /> رسائل نصية وصور — لا شيء آخر</span></footer>
    </main>
  );
}
