/**
 * One question to the world's keeper, from whoever runs this: `bun whereabouts-ask.ts <socket> '<json>'` prints the one-line
 * answer. The client uses it so the walker can stay synchronous; the kernel, not this script, says who is asking.
 */
import net from "node:net";
const [socket, req] = process.argv.slice(2);
if (!socket || !req) { console.error("usage: whereabouts-ask.ts <socket> '<json>'"); process.exit(2); }
const timer = setTimeout(() => { console.log(JSON.stringify({ ok: false, why: "the world didn't answer in time" })); process.exit(1); }, 5000);
let buf = "";
const c = net.connect(socket);
c.setEncoding("utf8");
c.on("connect", () => c.write(req.replace(/\n/g, " ") + "\n"));
c.on("data", (d: string) => { buf += d; });
c.on("end", () => { clearTimeout(timer); process.stdout.write(buf.endsWith("\n") ? buf : buf + "\n"); process.exit(0); });
c.on("error", (e: Error) => { clearTimeout(timer); console.log(JSON.stringify({ ok: false, why: `the world isn't answering: ${e.message}` })); process.exit(1); });
