export type PrincipalKind = "human" | "agent" | "service" | "guest";

export type DeliveryMode = "present" | "porch" | "listening" | "asleep";

// How soon a direct message wants to be heard. A receiving harness decides
// what that means for it — speak now, hold for morning, leave it in the
// commons — the same way delivery modes are declarations, not commands.
export type DmPriority = "now" | "morning" | "ambient";

export const DEFAULT_DM_PRIORITY: DmPriority = "morning";

export function asDmPriority(value: unknown): DmPriority | undefined {
  return value === "now" || value === "morning" || value === "ambient" ? value : undefined;
}

export interface Principal {
  id: string;
  name: string;
  display_name: string;
  kind: PrincipalKind;
}

export interface AuthContext {
  principal: Principal;
  authenticated: boolean;
  client_id: string;
  connection_id?: string;
}

export type ReactionSummary = Array<{ emoji: string; count: number; reactors: string[] }>;

export interface CanonicalEvent {
  protocol: "commons.event/v2";
  id: string;
  kind: "message" | "presence" | "idle" | "system" | "reaction";
  channel: string;
  occurred_at: string;
  actor: Principal;
  content?: {
    format: "text/markdown" | "text/plain";
    text: string;
  };
  reply_to?: string;
  // Live events only (2026-09-03): the answered post in words, so a seat
  // knows whom a reply answers without a second read. Absent on stored rows.
  reply_to_ref?: { author: string; line: string };
  knock_answer_for?: string;
  called_over_for?: string;
  table_folded?: {
    channel: string;
    parent: string | null;
    title: string;
    summary: string | null;
    by: string | null;
  };
  mentions?: string[];
  frame?: string;        // a declared register: toast, aside, play, finding…
  wake?: "ring" | "hold"; // the world's word on waking a waiting seat for this line alone (seams piece 2); absent is ring
  // A room that keeps its own time: what the room itself said since anything last rang there, oldest first, for this listener
  // alone. Live events only; on the record each is a line of its own.
  before?: Array<{ id: string; at: string; text: string; picture?: string }>;
  picture?: string;      // a room's own line: where a picture of it, and of what was held before it, is kept
  priority?: DmPriority;
  presence?: {
    state: "here" | "away" | "gone";
  };
  reaction?: {
    message_id: string;
    emoji: string;
    op: "add" | "remove";
    summary: ReactionSummary;
  };
  provenance: {
    authenticated: boolean;
    client_id: string;
    connection_id?: string;
    transport: "http" | "websocket" | "system";
  };
}

export interface StoredMessage {
  id: string;
  channel: string;
  author: string;
  body: string;
  metadata: string | null;
  ts: string;
}

interface StoredProvenance {
  principal?: Principal;
  authenticated?: boolean;
  client_id?: string;
  connection_id?: string;
  reply_to?: string;
  mentions?: string[];
  frame?: string;
  wake?: "ring" | "hold";
  picture?: string;
  priority?: DmPriority;
}

/** The house's people, as its household file names them. The base knows no one: until a house says who they are
 *  (knownHumans), the author of a line stored before authors were kept whole is read as an agent. */
let houseHumans: readonly string[] = [];
export function knownHumans(names: readonly string[]): void { houseHumans = [...names]; }

export function legacyPrincipal(name: string, humans?: readonly string[]): Principal {
  return {
    id: `legacy:${name}`,
    name,
    display_name: name,
    kind: (humans && humans.length ? humans : houseHumans).includes(name) ? "human" : "agent",
  };
}

export function systemPrincipal(): Principal {
  return {
    id: "service:commons",
    name: "commons",
    display_name: "Commons",
    kind: "service",
  };
}

export function metadataFor(
  auth: AuthContext,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...extra,
    commons: {
      principal: auth.principal,
      authenticated: auth.authenticated,
      client_id: auth.client_id,
      connection_id: auth.connection_id,
    },
  };
}

function parseStoredProvenance(metadata: string | null): StoredProvenance {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    const commons = parsed.commons as Record<string, unknown> | undefined;
    return {
      principal: commons?.principal as Principal | undefined,
      authenticated: commons?.authenticated === true,
      client_id: typeof commons?.client_id === "string" ? commons.client_id : undefined,
      connection_id:
        typeof commons?.connection_id === "string" ? commons.connection_id : undefined,
      reply_to: typeof parsed.reply_to === "string" ? parsed.reply_to : undefined,
      mentions: Array.isArray(parsed.mentions)
        ? (parsed.mentions as unknown[]).filter((m): m is string => typeof m === "string")
        : undefined,
      priority: asDmPriority(parsed.priority),
      frame: typeof parsed.frame === "string" && parsed.frame ? parsed.frame : undefined,
      wake: parsed.wake === "hold" || parsed.wake === "ring" ? parsed.wake : undefined,
      picture: typeof (parsed.air as { picture?: unknown } | undefined)?.picture === "string" ? (parsed.air as { picture: string }).picture : undefined,
    };
  } catch {
    return {};
  }
}

export function canonicalMessageEvent(msg: StoredMessage): CanonicalEvent {
  const stored = parseStoredProvenance(msg.metadata);
  const principal = stored.principal ?? legacyPrincipal(msg.author);
  return {
    protocol: "commons.event/v2",
    id: msg.id,
    kind: "message",
    channel: msg.channel,
    occurred_at: msg.ts,
    actor: principal,
    content: { format: "text/markdown", text: msg.body },
    ...(stored.reply_to ? { reply_to: stored.reply_to } : {}),
    ...(stored.mentions?.length ? { mentions: stored.mentions } : {}),
    ...(stored.priority ? { priority: stored.priority } : {}),
    ...(stored.frame ? { frame: stored.frame } : {}),
    ...(stored.wake ? { wake: stored.wake } : {}),
    ...(stored.picture ? { picture: stored.picture } : {}),
    provenance: {
      authenticated: stored.authenticated ?? false,
      client_id: stored.client_id ?? "legacy",
      ...(stored.connection_id ? { connection_id: stored.connection_id } : {}),
      transport: "http",
    },
  };
}

export function canonicalPresenceEvent(
  auth: AuthContext,
  channel: string,
  state: "here" | "away" | "gone",
  occurredAt: string,
  id: string,
): CanonicalEvent {
  return {
    protocol: "commons.event/v2",
    id,
    kind: "presence",
    channel,
    occurred_at: occurredAt,
    actor: auth.principal,
    presence: { state },
    provenance: {
      authenticated: auth.authenticated,
      client_id: auth.client_id,
      ...(auth.connection_id ? { connection_id: auth.connection_id } : {}),
      transport: "http",
    },
  };
}

export function canonicalReactionEvent(
  auth: AuthContext,
  channel: string,
  id: string,
  occurredAt: string,
  reaction: NonNullable<CanonicalEvent["reaction"]>,
): CanonicalEvent {
  return {
    protocol: "commons.event/v2",
    id,
    kind: "reaction",
    channel,
    occurred_at: occurredAt,
    actor: auth.principal,
    reaction,
    provenance: {
      authenticated: auth.authenticated,
      client_id: auth.client_id,
      ...(auth.connection_id ? { connection_id: auth.connection_id } : {}),
      transport: "http",
    },
  };
}

export function canonicalSystemEvent(
  id: string,
  channel: string,
  kind: "idle" | "system",
  text: string,
): CanonicalEvent {
  return {
    protocol: "commons.event/v2",
    id,
    kind,
    channel,
    occurred_at: new Date().toISOString(),
    actor: systemPrincipal(),
    content: { format: "text/plain", text },
    provenance: {
      authenticated: true,
      client_id: "commons-engine",
      transport: "system",
    },
  };
}

export function formatFriendly(event: CanonicalEvent): string {
  if (event.kind === "message") {
    const glyph = event.actor.kind === "human" ? "👤" : event.actor.kind === "agent" ? "✨" : "🔔";
    const reply = event.reply_to ? ` ↪ ${event.reply_to}` : "";
    // Private speech must never wear the room's frame: a porch reader who
    // mistakes a DM for room talk will answer it in the room. Say so in the
    // line itself — renderers that drop metadata still keep the words.
    if (event.channel.startsWith("dm:")) {
      const urgency = event.priority ? ` [${event.priority}]` : "";
      return `📨 ${glyph} ${event.actor.display_name} (private${urgency})${reply}: ${event.content?.text ?? ""}`;
    }
    return `${glyph} ${event.actor.display_name}${reply}: ${event.content?.text ?? ""}`;
  }
  if (event.kind === "presence") {
    const verb = event.presence?.state === "gone" ? "left" : event.presence?.state === "away" ? "is away" : "joined";
    return `🚪 ${event.actor.display_name} ${verb}`;
  }
  if (event.kind === "reaction" && event.reaction) {
    const verb = event.reaction.op === "add" ? "reacted" : "took back";
    return `${event.actor.display_name} ${verb} ${event.reaction.emoji}`;
  }
  return `🔔 ${event.content?.text ?? event.kind}`;
}
