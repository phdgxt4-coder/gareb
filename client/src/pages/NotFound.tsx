import { useEffect } from "react";
import { ArrowLeft } from "lucide-react";

export default function NotFound() {
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  return <main className="join-page" dir="rtl">
    <a className="join-brand" href="/">غريب</a>
    <div className="join-card">
      <span className="eyebrow">الرابط مش موجود</span>
      <h1>الصفحة دي مش هنا.</h1>
      <p>يمكن الرابط قديم، أو الغرفة انتهت واتمسحت.</p>
      <a className="primary-button button-link" href="/">اعمل غرفة جديدة <ArrowLeft size={17} /></a>
    </div>
  </main>;
}
