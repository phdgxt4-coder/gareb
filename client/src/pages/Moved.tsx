import { ArrowLeft, Link2 } from "lucide-react";
import { PRIMARY_HOST, movedUrl } from "@/lib/host";

/**
 * The old addresses still get visitors: links already sent, saved tabs, room
 * links from before the move. None of them may dead-end, so this page says the
 * link changed, shows the new one, and carries the same path (room included)
 * across in one tap.
 */
export default function Moved() {
  const target = movedUrl();
  return (
    <main className="new-home" dir="rtl">
      <header className="new-brand"><a href={target} aria-label={PRIMARY_HOST}><span>هحميك من المرشدين</span></a></header>
      <section className="new-room-card">
        <div className="new-card-head"><div className="new-card-icon"><Link2 size={25} /></div><span>الرابط اتغير</span></div>
        <h1>الرابط اتغير</h1>
        <p className="new-subtitle">بقى لينا عنوان جديد. الغرف والرسائل زي ما هي، اضغط الزرار وهتوصل لنفس المكان.</p>
        <div className="new-link" dir="ltr">{PRIMARY_HOST}</div>
        <a className="new-submit" href={target} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, textDecoration: "none" }}>
          افتح الرابط الجديد <ArrowLeft size={18} />
        </a>
        <p className="new-subtitle" style={{ marginTop: 14, fontSize: 13 }}>لو عندك لينك قديم، افتحه من هنا وهنوديك لنفس الغرفة.</p>
      </section>
    </main>
  );
}
