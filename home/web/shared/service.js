// Keep calls and streams under the same path as the page, where the browser
// carries its cookie. A static preview and a page served at the root stay as they are.
const root = new URL("../", import.meta.url).pathname;
const scoped = /^\/w\/[\w-]{24}$/;
const prefix = scoped.test(root.slice(0, -1)) ? root.slice(0, -1) : "";

// Remember just the path at this origin, never the link or cookie. Revisiting a
// bare bookmark can then send the cookie on the right path. The server checks it.
try {
  if (prefix) localStorage.setItem("home:window-path", prefix);
  else if (document.getElementById("resume-window")) {
    const saved = localStorage.getItem("home:window-path");
    if (scoped.test(saved)) location.replace(saved + location.pathname + location.search + location.hash);
  }
} catch {} // With storage off, a bookmark to the full address or a fresh link still works.

export function endpoint(url) {
  return prefix && typeof url === "string" && url.startsWith("/api/") ? prefix + url : url;
}
export const request = (url, opts) => globalThis.fetch(endpoint(url), opts);
