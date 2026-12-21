/**
 * One intent to the world in the engine (world server, piece 1 step 4), from whoever runs this: reads {url, token, body} as JSON
 * on stdin (never argv: a token there is on every `ps`), posts the body to <url>/v3/world/intent with the token as bearer, and
 * prints the engine's one answer. Exit 0 when the engine answered, whatever it said; 1 when it didn't answer, so the client can
 * tell a refusal from not knowing. The client uses it so a walker can stay synchronous, as whereabouts-ask.ts does for the keeper.
 */
const input = await new Response(Bun.stdin.stream()).text();
let ask: { url?: string; token?: string; body?: unknown };
try { ask = JSON.parse(input); } catch { console.error("usage: echo '{\"url\":…,\"token\":…,\"body\":…}' | bun world-ask.ts"); process.exit(2); }
if (!ask.url || !ask.token) { console.error("world-ask: url and token, please"); process.exit(2); }
const timer = setTimeout(() => { console.log(JSON.stringify({ ok: false, why: "the world didn't answer in time" })); process.exit(1); }, 5000);
try {
  const r = await fetch(`${ask.url}/v3/world/intent`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ask.token}`, "x-commons-client": "world-ask" }, body: JSON.stringify(ask.body ?? {}) });
  const text = await r.text();
  clearTimeout(timer);
  let reply: unknown;
  try { reply = JSON.parse(text); } catch { console.log(JSON.stringify({ ok: false, why: `the world gave no answer it could read (${r.status})` })); process.exit(1); }
  console.log(JSON.stringify(reply));
  process.exit(0);
} catch (e) {
  clearTimeout(timer);
  console.log(JSON.stringify({ ok: false, why: `the world isn't answering: ${(e as Error).message}` }));
  process.exit(1);
}
