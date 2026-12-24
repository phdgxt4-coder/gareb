import resvgWasmBase64 from "../assets/resvg.wasm";
import fontRegularBase64 from "../assets/fonts/NotoSansArabic-Regular.ttf";
import fontBoldBase64 from "../assets/fonts/NotoSansArabic-Bold.ttf";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { roomIdentity, type RoomIdentity } from "../shared/identity";

/**
 * One preview picture per room, drawn from the room's own identity so the
 * picture a chat app shows is the room a person lands in. Rendered here rather
 * than at an image service: no auth, no signed URL, no external call, and the
 * bytes are cacheable forever because a room's number never changes.
 */
const WIDTH = 1200;
const HEIGHT = 630;

let ready: Promise<void> | null = null;
let fonts: Uint8Array[] | null = null;

function boot(): Promise<void> {
  if (!ready) {
    ready = initWasm(Buffer.from(resvgWasmBase64, "base64")).then(() => {
      fonts = [
        Buffer.from(fontRegularBase64, "base64"),
        Buffer.from(fontBoldBase64, "base64"),
      ];
    });
  }
  return ready;
}

function patternTile(id: RoomIdentity): string {
  const c = id.accent;
  switch (id.pattern) {
    case 0: // dots
      return `<pattern id="p" width="44" height="44" patternUnits="userSpaceOnUse"><circle cx="11" cy="11" r="2.4" fill="${c}"/><circle cx="33" cy="33" r="2.4" fill="${c}"/></pattern>`;
    case 1: // grid
      return `<pattern id="p" width="56" height="56" patternUnits="userSpaceOnUse"><path d="M0 0H56M0 0V56" stroke="${c}" stroke-width="1.1" fill="none"/></pattern>`;
    case 2: // diagonals
      return `<pattern id="p" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V40" stroke="${c}" stroke-width="1.6" fill="none"/></pattern>`;
    case 3: // rings
      return `<pattern id="p" width="72" height="72" patternUnits="userSpaceOnUse"><circle cx="36" cy="36" r="22" stroke="${c}" stroke-width="1.3" fill="none"/><circle cx="36" cy="36" r="9" stroke="${c}" stroke-width="1.3" fill="none"/></pattern>`;
    case 4: // waves
      return `<pattern id="p" width="80" height="34" patternUnits="userSpaceOnUse"><path d="M0 24 Q20 4 40 24 T80 24" stroke="${c}" stroke-width="1.6" fill="none"/></pattern>`;
    default: // diamonds
      return `<pattern id="p" width="52" height="52" patternUnits="userSpaceOnUse"><path d="M26 6L46 26L26 46L6 26Z" stroke="${c}" stroke-width="1.3" fill="none"/></pattern>`;
  }
}

function motifShape(id: RoomIdentity): string {
  const c = id.accent;
  const stroke = `stroke="${c}" stroke-width="6" fill="none"`;
  const cx = 940;
  const cy = 315;
  const r = 190;
  const rot = `rotate(${id.angle} ${cx} ${cy})`;
  switch (id.motif) {
    case 0:
      return `<g transform="${rot}" opacity="0.34"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="6"/><circle cx="${cx}" cy="${cy}" r="${r * 0.62}" fill="none" stroke="${c}" stroke-width="3"/></g>`;
    case 1: {
      const h = r * 1.6;
      const pts = `${cx},${cy - h / 1.6} ${cx + h / 1.8},${cy + h / 3} ${cx - h / 1.8},${cy + h / 3}`;
      return `<g transform="${rot}" opacity="0.34"><polygon points="${pts}" ${stroke}/></g>`;
    }
    case 2: {
      const pts: string[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
      }
      return `<g transform="${rot}" opacity="0.34"><polygon points="${pts.join(" ")}" ${stroke}/></g>`;
    }
    case 3: {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 === 0 ? r : r * 0.45;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
      }
      return `<g transform="${rot}" opacity="0.32"><polygon points="${pts.join(" ")}" ${stroke}/></g>`;
    }
    case 4:
      return `<g transform="${rot}" opacity="0.34"><rect x="${cx - r * 0.72}" y="${cy - r * 0.72}" width="${r * 1.44}" height="${r * 1.44}" transform="rotate(45 ${cx} ${cy})" ${stroke}/></g>`;
    case 5: {
      const arcs: string[] = [];
      for (let i = 1; i <= 4; i++) {
        arcs.push(`<path d="M${cx - r} ${cy + r - i * 34} A ${r} ${r} 0 0 1 ${cx + r} ${cy + r - i * 34}" fill="none" stroke="${c}" stroke-width="${4 - i * 0.5}"/>`);
      }
      return `<g transform="${rot}" opacity="0.3">${arcs.join("")}</g>`;
    }
    default: {
      const bars: string[] = [];
      for (let i = 0; i < 5; i++) {
        const h = r * (0.5 + ((i * 37) % 60) / 100);
        bars.push(`<rect x="${cx - r + i * (r / 2.6)}" y="${cy + r * 0.55 - h}" width="${r / 5}" height="${h}" rx="8" fill="none" stroke="${c}" stroke-width="4"/>`);
      }
      return `<g transform="${rot}" opacity="0.3">${bars.join("")}</g>`;
    }
  }
}

export function roomOgSvg(roomNumber: number): string {
  const id = roomIdentity(roomNumber);
  const title = "هحميك من الإرشاد";
  const subtitle = `شات ${roomNumber}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg" gradientTransform="rotate(${id.angle} 0.5 0.5)">
      <stop offset="0" stop-color="${id.bgDeep}"/>
      <stop offset="1" stop-color="${id.bg}"/>
    </linearGradient>
    ${patternTile(id)}
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#p)" opacity="0.18"/>
  ${motifShape(id)}
  <rect x="0" y="0" width="${WIDTH}" height="${HEIGHT}" fill="none" stroke="${id.accent}" stroke-width="3" opacity="0.35"/>
  <g font-family="Noto Sans Arabic">
    <text x="620" y="286" text-anchor="middle" direction="rtl" font-size="88" font-weight="700" fill="${id.text}">${title}</text>
    <rect x="470" y="322" width="300" height="4" rx="2" fill="${id.accent}" opacity="0.85"/>
    <text x="620" y="420" text-anchor="middle" direction="rtl" font-size="62" font-weight="700" fill="${id.accent}">${subtitle}</text>
    <text x="620" y="492" text-anchor="middle" direction="rtl" font-size="27" font-weight="400" fill="${id.muted}">رابط واحد، بدون حساب، الرسائل تختفي لوحدها</text>
  </g>
</svg>`;
}

const cache = new Map<number, Buffer>();
const CACHE_LIMIT = 250;

export async function roomOgPng(roomNumber: number): Promise<Buffer> {
  const hit = cache.get(roomNumber);
  if (hit) return hit;
  await boot();
  const resvg = new Resvg(roomOgSvg(roomNumber), {
    font: { fontBuffers: fonts!, loadSystemFonts: false, defaultFontFamily: "Noto Sans Arabic" },
    fitTo: { mode: "width", value: WIDTH },
  });
  const png = Buffer.from(resvg.render().asPng());
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(roomNumber, png);
  return png;
}
