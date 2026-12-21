#!/usr/bin/env bun

import { createInterface } from "node:readline";
import { formatFriendly, type CanonicalEvent, type DeliveryMode } from "../src/protocol";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : undefined;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function deliveryMode(value: string | undefined): DeliveryMode {
  return value === "present" || value === "listening" || value === "asleep" ? value : "porch";
}

const base = (process.env.COMMONS_DAEMON ?? arg("base") ?? "http://127.0.0.1:18812").replace(/\/$/, "");
const clientId = process.env.COMMONS_CLIENT_ID ?? arg("client") ?? "commons-porch";
const channel = process.env.COMMONS_CHANNEL ?? arg("channel") ?? "commons";
const mode = deliveryMode(process.env.COMMONS_DELIVERY_MODE ?? arg("mode"));
const format = arg("format") === "json" ? "json" : "friendly";
const tokenFile = process.env.COMMONS_TOKEN_FILE ?? arg("token-file");
const token = process.env.COMMONS_TOKEN ?? (tokenFile ? (await Bun.file(tokenFile).text()).trim() : "");

if (!token) {
  process.stderr.write("Set COMMONS_TOKEN or pass --token-file. Tokens are never accepted on the command line.\n");
  process.exit(2);
}

const headers = {
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  "x-commons-client": clientId,
};

async function api(tool: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`${base}/v2/api/${tool}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${tool} failed (${response.status}): ${await response.text()}`);
  return response.json();
}

const ticketResponse = await fetch(`${base}/v2/auth/ticket`, {
  method: "POST",
  headers,
  body: JSON.stringify({ client_id: clientId, delivery_mode: mode, channels: [channel] }),
});
if (!ticketResponse.ok) {
  throw new Error(`ticket failed (${ticketResponse.status}): ${await ticketResponse.text()}`);
}
const ticketBody = await ticketResponse.json() as { ticket: string; principal: { display_name: string } };

if (flag("join")) await api("join", { channel });

const wsBase = base.replace(/^http/, "ws");
const ws = new WebSocket(`${wsBase}/v2/ws?ticket=${encodeURIComponent(ticketBody.ticket)}`);

ws.onopen = () => {
  process.stderr.write(
    `[commons-porch] connected as ${ticketBody.principal.display_name}; mode=${mode}; channel=${channel}; no polling\n`,
  );
};

ws.onmessage = (message) => {
  const event = JSON.parse(String(message.data)) as CanonicalEvent;
  process.stdout.write(format === "json" ? `${JSON.stringify(event)}\n` : `${formatFriendly(event)}\n`);
};

ws.onerror = () => process.stderr.write("[commons-porch] websocket error\n");
ws.onclose = () => process.exit(0);

if (flag("stdin")) {
  const input = createInterface({ input: process.stdin, terminal: false });
  input.on("line", (line) => {
    const text = line.trim();
    if (text) void api("post", { channel, body: text });
  });
}

async function shutdown(): Promise<void> {
  if (flag("leave-on-exit")) {
    try {
      await api("leave", { channel, summary: "porch client disconnected" });
    } catch {
      // The transport can still close even if the room is unavailable.
    }
  }
  ws.close();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
