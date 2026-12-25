// The one address the app hands out. Rooms live on the server, not on a
// hostname, so switching domains never moves or breaks an existing room.
export const PRIMARY_HOST = "kosom-elmorshdeen.vercel.app";
export const PRIMARY_ORIGIN = `https://${PRIMARY_HOST}`;

// Every address this app has been handed out on before. On these the app shows
// the "the link changed" page instead of a room, carrying the path across.
const OLD_HOSTS = new Set([
  "ghareb.vercel.app",
  "www.ghareb.vercel.app",
  "harmik-app.vercel.app",
  "gareb-app.vercel.app",
  "www.gareb-app.vercel.app",
  "gareb-eta.vercel.app",
  "kosom-elmorshdeen-xcl.vercel.app",
  "kosom-elmorshdeen-xcl.netlify.app",
  "elmorshdeen.netlify.app",
  "no-for-elmorshdeen.netlify.app",
]);

export function isOldHost(host: string = window.location.hostname): boolean {
  return OLD_HOSTS.has(host.toLowerCase());
}

export function movedUrl(pathname: string = window.location.pathname, search: string = window.location.search): string {
  const path = pathname && pathname !== "/" ? pathname : "";
  return `${PRIMARY_ORIGIN}${path}${search}`;
}

export function roomUrl(room: string): string {
  return `${PRIMARY_ORIGIN}/${room}`;
}
