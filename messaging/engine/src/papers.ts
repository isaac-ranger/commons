/**
 * The household's papers: what a resident can put in front of a person besides talk. Three things, each kept in a folder the
 * person's page reads (interaction/house-state.ts, interaction/cards.ts):
 *
 *   requests   a question that waits for a yes or a no
 *   tell       one line, kept under "While you were out" until the person has seen it
 *   card       a title, some words and a picture, drawn in the page wherever a post says [card: name]
 *
 * Who is asking is always the name on the key, never a name in the body. Only the household's own may do any of it: a visitor
 * can talk to the house, but doesn't leave papers on its desk.
 */
import { existsSync } from "node:fs";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { MAX_CARD_BYTES } from "../../../interaction/cards.ts";
import { findPython } from "../../../interaction/python.ts";
import type { AuthContext } from "./protocol";

export type Household = { siblings: string[]; humans: string[] };
const PAPERS = join(import.meta.dir, "..", "..", "..", "tools", "papers");
const shipped = (file: string) => { const p = join(PAPERS, file); return existsSync(p) ? p : null; };
/** The programs that keep them ship with the house; an installation may name its own. */
export const ASK_HELPER = () => process.env.COMMONS_ASK_HELPER?.trim() || shipped("ask_store.py");
export const WHILE_OUT_HELPER = () => process.env.COMMONS_WHILE_OUT_HELPER?.trim() || shipped("while_out.py");
const WHILE_OUT = () => process.env.COMMONS_WHILE_OUT?.trim() || join(homedir(), ".commons", "while-you-were-out");
const CARDS = () => process.env.COMMONS_CARDS_DIR?.trim() || join(homedir(), ".commons", "cards");

const no = (error: string, status: number) => Response.json({ error }, { status });

/** The one asking, when the household knows them; else the refusal to send back. */
function resident(auth: AuthContext, house: Household): { name: string } | Response {
  if (!auth.authenticated) return no("Sign in first: this needs your own key.", 401);
  const name = auth.principal.name;
  return [...house.siblings, ...house.humans].includes(name) ? { name } : no("Only the household leaves things here for its people.", 403);
}

/** One helper, once: its answer read as JSON, or the reason there was none. */
export async function helperSays(helper: string | null, args: string[], said: unknown): Promise<Response> {
  const python = helper && findPython();
  if (!helper || !python) return no(helper ? "This machine has no Python 3, which keeps the house's papers." : "The program that keeps these isn't here.", 503);
  const proc = Bun.spawn([...python, "-I", helper, ...args], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  proc.stdin.write(JSON.stringify(said)); proc.stdin.end();
  const [out] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  try {
    const got = JSON.parse(out);
    return Response.json(got, { status: got?.error ? got.status || 503 : 200 });
  } catch { return no("The house's papers didn't answer. Look before trying again: it may have been kept.", 503); }
}

/** One line for the person to find when they come back. */
export async function tell(auth: AuthContext, body: Record<string, unknown>, house: Household): Promise<Response> {
  const who = resident(auth, house);
  if (who instanceof Response) return who;
  return helperSays(WHILE_OUT_HELPER(), [WHILE_OUT(), "write"], { actor: who.name, line: body.line, link: body.link ?? null });
}

const PICTURES: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  "image/svg+xml": (b) => /<svg[\s>]/i.test(b.subarray(0, 4096).toString("utf8")),
};
const text = (v: unknown, most: number) => (typeof v === "string" && v.trim() && v.trim().length <= most ? v.trim() : null);

/** A card, drawn in the page wherever a post names it. The same name again redraws it, for the one who made it. */
export async function card(auth: AuthContext, body: Record<string, unknown>, house: Household): Promise<Response> {
  const who = resident(auth, house);
  if (who instanceof Response) return who;
  const name = typeof body.name === "string" ? body.name : "";
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) return no("A card's name is lowercase letters, digits and dashes, like garden-plan.", 400);
  const title = text(body.title, 120);
  if (!title) return no("A card needs a title, at most 120 characters.", 400);
  if (body.text !== undefined && body.text !== "" && !text(body.text, 4000)) return no("A card's words are at most 4,000 characters.", 400);
  const comps: Record<string, unknown>[] = [{ id: "title", component: "Text", text: `## ${title}` }], kids = ["title"];
  const add = (id: string, c: Record<string, unknown>) => { comps.push({ id, ...c }); kids.push(id); };
  if (body.text) add("text", { component: "Text", text: text(body.text, 4000) });
  if (body.image !== undefined) {
    const img = body.image as { type?: unknown; data?: unknown } | null, type = String(img?.type ?? "");
    const caption = text(body.caption, 600);
    if (!caption) return no("A picture needs a caption that says what it shows, at most 600 characters: it's what someone reads who can't see it.", 400);
    const bytes = typeof img?.data === "string" ? Buffer.from(img.data, "base64") : Buffer.alloc(0);
    if (!PICTURES[type]?.(bytes)) return no("A card's picture is a PNG, a JPEG, a WebP or an SVG.", 400);
    add("picture", { component: "Image", url: `data:${type};base64,${bytes.toString("base64")}`, description: caption });
    add("caption", { component: "Text", variant: "caption", text: caption });
  }
  const file = JSON.stringify([{ version: "1.0", createSurface: { surfaceId: name, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    components: [{ id: "root", component: "Card", child: "col" }, { id: "col", component: "Column", children: kids }, ...comps] } }]);
  if (Buffer.byteLength(file) > MAX_CARD_BYTES) return no(`That card would be ${(Buffer.byteLength(file) / 1048576).toFixed(1)} MB, and a page draws one up to ${MAX_CARD_BYTES / 1048576} MB. Make the picture smaller.`, 413);
  const dir = CARDS(), to = join(dir, `${name}.json`), byline = join(dir, `.${name}.by`), part = `${to}.${process.pid}.part`;
  try {
    await mkdir(dir, { recursive: true });
    const maker = (await Bun.file(byline).text().catch(() => "")).trim();
    if (existsSync(to) && maker !== who.name) return no(`There's already a card called ${name}${maker ? `, and it's ${maker}'s` : ""}. Give yours another name.`, 409);
    await writeFile(byline, who.name);
    await writeFile(part, file);
    await rename(part, to);
  } catch { await unlink(part).catch(() => {}); return no("The card couldn't be kept just now.", 503); }
  return Response.json({ ok: true, name, say: `[card: ${name}]` });
}
