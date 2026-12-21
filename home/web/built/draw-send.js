import { request as fetch } from "../shared/service.js";
// Send the drawing report to the house, when the person says so. The report itself is the page's own (window.__drawReport,
// kept by the drawing code and announced with a "drawreport" event); this only shows the person the exact words and, if they press
// the button, says those words in the commons as them, through their own window (POST /api/chat). It stands alone, so it works when
// app.js never starts. The exact words are available to read before sending.

const MAX = 900;
const trim = (x) => String(x).replace(/[.\s]+$/, "");   // a detail's own full stop, so a bracket doesn't end in two
/** How long a send may wait. A browser holds six connections to one address, and a second tab of the house can hold all of them. */
const WAIT_MS = 10_000;

/** The report as a few plain lines: how far the drawing got, the graphics it had, the window, and what went wrong. */
export function reportText(r) {
  if (!r || typeof r !== "object") return "Drawing report: nothing was measured.";
  const secs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : "?");
  const steps = Array.isArray(r.stages) ? r.stages : [];
  const reached = [...steps].reverse().find((s) => s && s.ok);
  const last = steps.at(-1);
  const stuck = !r.done && last && !last.ok ? last : null;
  const lines = [];
  const outcome = last?.step === "unchecked" ? "the browser did not allow a picture check"
    : r.done ? "the browser returned a picture" : "the browser has not returned a picture";
  lines.push(`Drawing report: ${outcome}${reached ? `; it got as far as ${reached.step}${reached.detail ? ` (${trim(reached.detail)})` : ""} at ${secs(reached.at_ms)}` : ""}${stuck ? `; stopped at ${stuck.step}${stuck.detail ? ` (${trim(stuck.detail)})` : ""}` : ""}.`);
  const gl = r.gl ?? {};
  const g = [gl.renderer, gl.version, Number.isFinite(gl.maxTexture) ? `largest texture ${gl.maxTexture}` : null].filter(Boolean).join(", ");
  if (g) lines.push(`Graphics: ${g}.`);
  if (Array.isArray(r.size) || Number.isFinite(r.dpr)) lines.push(`Window: ${Array.isArray(r.size) ? r.size.join(" × ") : "?"}${Number.isFinite(r.dpr) ? ` at scale ${r.dpr}` : ""}.`);
  if (steps.length) lines.push(`Steps: ${steps.map((s) => `${s.step} ${s.ok ? secs(s.at_ms) : "no"}`).join(" · ")}.`);
  const errs = (Array.isArray(r.errors) ? r.errors : []).filter((e) => typeof e === "string" && e);
  if (errs.length) lines.push(`Problems: ${[...new Set(errs)].join(", ")}.`);
  const text = lines.join("\n");
  return text.length > MAX ? text.slice(0, MAX - 1) + "…" : text;
}

/** Put the words and the button into #draw-actions. Exported for its test. */
export function mount(doc = document, win = window, send = fetch, waitMs = WAIT_MS) {
  const where = doc.getElementById("draw-actions");
  if (!where || where.dataset.mounted) return;
  where.dataset.mounted = "1";
  const shown = doc.createElement("pre"), btn = doc.createElement("button"), copy = doc.createElement("button"), said = doc.createElement("p");
  const details = doc.createElement("details"), summary = doc.createElement("summary"), audience = doc.createElement("p");
  summary.textContent = "What will be sent";
  details.append(summary, shown);
  audience.textContent = "Send in your name to everyone in the Commons?";
  said.setAttribute("role", "status");
  shown.className = "draw-words"; btn.type = "button"; btn.textContent = "Send this to the Commons"; said.className = "draw-said";
  copy.type = "button"; copy.textContent = "Copy report";
  copy.addEventListener("click", async () => {
    try { await win.navigator.clipboard.writeText(shown.textContent); said.textContent = "Copied."; }
    catch { said.textContent = "This browser won't copy from here: select the words above instead."; }
  });
  btn.title = "Says these words in the Commons, as you, where everyone in this house can read them.";
  const paint = () => { shown.textContent = reportText(win.__drawReport); };
  btn.addEventListener("click", async () => {
    const words = reportText(win.__drawReport);   // what is sent is what is shown, read again at the moment of sending
    shown.textContent = words; btn.disabled = true; said.textContent = "Sending…";
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), waitMs);
    try {
      const res = await send("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel: "commons", body: words }), signal: stop.signal });
      const j = await res.json().catch(() => ({}));
      said.textContent = res.ok && j.ok ? "Sent to the Commons, in your name." : `Not sent: ${j.why ?? `the house answered ${res.status}`}.`;
    } catch (e) {
      said.textContent = stop.signal.aborted
        ? `The house didn't answer within ${Math.round(waitMs / 1000)} seconds. Another tab of this house may be holding the connection. Check the Commons before sending again, or copy the report.`
        : "The house didn't confirm delivery. Check the Commons before sending again.";
    } finally {
      clearTimeout(late);
    }
    btn.disabled = false;
  });
  where.append(details, audience, btn, copy, said);
  paint();
  doc.addEventListener("drawreport", paint);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mount()); else mount();
}
