import { roomIdentity } from "@shared/identity";

/**
 * A room wears its own colour: the header, the join screen and the ended screen
 * all read from the same identity the preview picture is drawn from, so the
 * picture a person taps and the room they land in are the same room.
 */
const PATTERN_BACKDROP = [
  "radial-gradient(circle at 1px 1px, var(--room-line) 1px, transparent 0)", // dots
  "linear-gradient(var(--room-line) 1px, transparent 1px), linear-gradient(90deg, var(--room-line) 1px, transparent 1px)", // grid
  "repeating-linear-gradient(45deg, var(--room-line) 0 1px, transparent 1px 18px)", // diagonals
  "radial-gradient(circle, transparent 58%, var(--room-line) 59%, transparent 61%)", // rings
  "repeating-radial-gradient(circle at 0 0, transparent 0 22px, var(--room-line) 23px 24px)", // waves
  "repeating-linear-gradient(135deg, var(--room-line) 0 1px, transparent 1px 16px), repeating-linear-gradient(45deg, var(--room-line) 0 1px, transparent 1px 16px)" // diamonds
];
const PATTERN_SIZE = ["22px 22px", "34px 34px", "auto", "46px 46px", "auto", "auto"];

export function applyRoomTheme(roomId: string): () => void {
  const id = roomIdentity(roomId);
  const root = document.documentElement;
  const style = root.style;
  const previous = {
    accent: style.getPropertyValue("--room-accent"),
    bg: style.getPropertyValue("--room-bg"),
    panel: style.getPropertyValue("--room-panel"),
    line: style.getPropertyValue("--room-line"),
    glow: style.getPropertyValue("--room-glow"),
    backdrop: style.getPropertyValue("--room-backdrop"),
    backdropSize: style.getPropertyValue("--room-backdrop-size"),
  };
  style.setProperty("--room-accent", id.accent);
  style.setProperty("--room-bg", id.bg);
  style.setProperty("--room-panel", id.panel);
  style.setProperty("--room-text", id.text);
  style.setProperty("--room-muted", id.muted);
  style.setProperty("--room-line", `color-mix(in srgb, ${id.accent} 16%, transparent)`);
  style.setProperty("--room-glow", `color-mix(in srgb, ${id.accent} 12%, transparent)`);
  style.setProperty("--room-backdrop", PATTERN_BACKDROP[id.pattern] ?? PATTERN_BACKDROP[0]);
  style.setProperty("--room-backdrop-size", PATTERN_SIZE[id.pattern] ?? "22px 22px");
  root.dataset.roomTheme = "on";
  return () => {
    delete root.dataset.roomTheme;
    if (previous.accent) style.setProperty("--room-accent", previous.accent); else style.removeProperty("--room-accent");
    if (previous.bg) style.setProperty("--room-bg", previous.bg); else style.removeProperty("--room-bg");
    if (previous.panel) style.setProperty("--room-panel", previous.panel); else style.removeProperty("--room-panel");
    if (previous.line) style.setProperty("--room-line", previous.line); else style.removeProperty("--room-line");
    if (previous.glow) style.setProperty("--room-glow", previous.glow); else style.removeProperty("--room-glow");
    if (previous.backdrop) style.setProperty("--room-backdrop", previous.backdrop); else style.removeProperty("--room-backdrop");
    if (previous.backdropSize) style.setProperty("--room-backdrop-size", previous.backdropSize); else style.removeProperty("--room-backdrop-size");
  };
}
