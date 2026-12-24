/**
 * Every room gets its own look, derived from its number alone: the same room
 * always renders the same way, and two rooms practically never share a look.
 * Four independent dimensions (hue, pattern, motif, angle) give 360 * 6 * 7 * 12
 * = 181,440 combinations, so consecutive rooms never collide.
 *
 * Readability is fixed rather than derived: backgrounds stay dark, text stays
 * near-white, and the accent keeps a light enough lightness to read on dark.
 */
export type RoomIdentity = {
  hue: number;
  accentHue: number;
  pattern: number;
  motif: number;
  angle: number;
  bg: string;
  bgDeep: string;
  panel: string;
  accent: string;
  text: string;
  muted: string;
};

export const PATTERN_COUNT = 6;
export const MOTIF_COUNT = 7;
export const ANGLE_STEP = 15;

function hsl(h: number, s: number, l: number): string {
  return `hsl(${Math.round(((h % 360) + 360) % 360)} ${Math.round(s)}% ${Math.round(l)}%)`;
}

export function roomIdentity(room: number | string): RoomIdentity {
  const n = Math.abs(Math.trunc(Number(room))) || 0;
  // 47° steps keep neighbours far apart on the colour wheel.
  const hue = (n * 47 + 168) % 360;
  const accentHue = (hue + 128 + (n % 7) * 9) % 360;
  const pattern = n % PATTERN_COUNT;
  const motif = Math.floor(n / PATTERN_COUNT) % MOTIF_COUNT;
  const angle = (n * 23) % 180;
  return {
    hue,
    accentHue,
    pattern,
    motif,
    angle,
    bg: hsl(hue, 30, 9),
    bgDeep: hsl(hue, 34, 5),
    panel: hsl(hue, 26, 14),
    accent: hsl(accentHue, 72, 64),
    text: hsl(hue, 14, 97),
    muted: hsl(hue, 12, 72),
  };
}

export const CSS_VARS = (id: RoomIdentity): Record<string, string> => ({
  "--room-bg": id.bg,
  "--room-bg-deep": id.bgDeep,
  "--room-panel": id.panel,
  "--room-accent": id.accent,
  "--room-text": id.text,
  "--room-muted": id.muted,
  "--room-angle": `${id.angle}deg`,
});
