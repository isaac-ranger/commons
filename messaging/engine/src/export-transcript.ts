/**
 * Commons Daily Transcript Export
 *
 * Exports yesterday's messages to a markdown file in the logs directory.
 * Run by systemd timer at 00:15 daily.
 */

import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// The talk's store and where its daily pages go: a house names its own; left unset they are the talk's defaults under ~/.commons/talk/.
const DB_PATH = process.env["COMMONS_DB"] ?? join(homedir(), ".commons", "talk", "commons.db");
const LOGS_DIR = process.env["COMMONS_LOGS"] ?? join(homedir(), ".commons", "talk", "logs");

function log(msg: string): void {
  const ts = new Date().toISOString();
  process.stderr.write(`[commons-transcript] ${ts} ${msg}\n`);
}

async function main(): Promise<void> {
  const db = new Database(DB_PATH, { readonly: true });

  // Export yesterday's messages
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const dateStr = yesterday.toISOString().split("T")[0]!;
  const since = `${dateStr}T00:00:00.000Z`;
  const before = `${dateStr}T23:59:59.999Z`;

  const rows = db
    .prepare(
      "SELECT id, channel, author, body, metadata, ts FROM messages WHERE ts >= ? AND ts <= ? ORDER BY id ASC"
    )
    .all(since, before) as Array<{
    id: string;
    channel: string;
    author: string;
    body: string;
    metadata: string | null;
    ts: string;
  }>;

  db.close();

  if (rows.length === 0) {
    log(`No messages for ${dateStr} — skipping export`);
    return;
  }

  await mkdir(LOGS_DIR, { recursive: true });

  const lines: string[] = [`# Commons — ${dateStr}`, ""];

  let lastChannel = "";
  for (const row of rows) {
    if (row.channel !== lastChannel) {
      if (lastChannel) lines.push("");
      lines.push(`## #${row.channel}`, "");
      lastChannel = row.channel;
    }

    const time = new Date(row.ts).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    let line = `**${row.author}** (${time}): ${row.body}`;

    if (row.metadata) {
      try {
        const meta = JSON.parse(row.metadata) as { reply_to?: string };
        if (meta.reply_to) {
          line = `**${row.author}** (${time}) ↩ ${meta.reply_to.slice(0, 8)}: ${row.body}`;
        }
      } catch {
        // ignore malformed metadata
      }
    }

    lines.push(line);
  }

  lines.push("");

  const outPath = `${LOGS_DIR}/${dateStr}.md`;
  await Bun.write(outPath, lines.join("\n"));
  log(`Exported ${rows.length} messages to ${outPath}`);
}

main().catch((err) => {
  process.stderr.write(`[commons-transcript] Fatal: ${err}\n`);
  process.exit(1);
});
