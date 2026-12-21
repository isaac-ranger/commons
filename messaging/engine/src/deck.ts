/** Only the bell is ephemeral. The crew's words take the ordinary room path. */
import type { CanonicalEvent } from "./protocol";
import { systemPrincipal } from "./protocol";
import { ulid } from "./ulid";
import { DECK, type StandingReader } from "./standing";

export type DeckSocket = {
  data: { user: string; deckBell?: string };
  send(text: string): number;
};

function line(text: string): CanonicalEvent {
  return {
    protocol: "commons.event/v2", kind: "message", id: ulid(), channel: DECK, occurred_at: new Date().toISOString(),
    actor: { ...systemPrincipal(), name: "room:" + DECK, display_name: "The Verdemere" },
    content: { format: "text/plain", text },
    provenance: { authenticated: true, client_id: "commons-daemon", transport: "system" },
  };
}

/** The only receipt remembered is the latest call per seat. A reconnect before the seat's ack gets
 * the same id so a receiver which already queued it can recognise it. Once acked, no more rings
 * for that stroke. No queue of old calls and no inference of a receipt from an open socket. */
export class DeckBells {
  private sent = new Map<string, { token: string; id: string; acked: boolean }>();

  ack(who: string, id: string) {
    const sent = this.sent.get(who);
    if (sent && sent.id === id) sent.acked = true;
  }

  ring(reader: StandingReader, listeners: DeckSocket[]) {
    if (!listeners.length) return;
    const names = [...new Set(listeners.map(s => s.data.user))];
    reader.deck(names, calls => {
      for (const s of listeners) {
        const who = s.data.user;
        const call = calls.get(who);
        if (!call || call.token === s.data.deckBell) continue;
        const last = this.sent.get(who);
        const previous = last?.token === call.token ? last : null;
        if (previous?.acked) continue;
        const words = call.stroke
          ? `Verdemere · Stroke ${call.stroke} of ${call.total} waits on your oar. Look aboard before you pull.`
          : "Verdemere · We've reached the end of the leg. You have the helm. Look aboard for the next move.";
        const event = line(words);
        if (previous) event.id = previous.id;
        if (s.send(JSON.stringify({ ...event, deckBell: call.token })) === 0) continue;
        s.data.deckBell = call.token;
        this.sent.set(who, { token: call.token, id: event.id, acked: false });
      }
    });
  }
}
