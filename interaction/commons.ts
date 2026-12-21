import { InteractionSession } from "./session";
import type { CanonicalEvent, JoinResponse, MessageDelivery, RoomContext } from "./protocol";

/** Implementations must authenticate, acknowledge subscriptions, and bound network waits. */
export interface CommonsTransport {
  request(action: "join" | "leave" | "post" | "reply", body: Record<string, unknown>): Promise<unknown>;
  subscribe(channels: string[]): Promise<void>;
}
export type Output = RoomContext | MessageDelivery;
export type MoveResult = "arrived" | "outside" | "superseded";

/**
 * Serializes room changes against the existing Commons v2 API. Connecting alone never joins.
 * One endpoint owns this presence in the prototype; v2 presence is principal-scoped.
 */
export class CommonsRoomClient {
  private tail: Promise<unknown> = Promise.resolve();
  private joined: string | null = null;
  private changing = false;
  private buffered: CanonicalEvent[] = [];
  private failed = false;

  constructor(
    readonly session: InteractionSession,
    private readonly transport: CommonsTransport,
    private readonly output: (item: Output) => void,
  ) {}

  move(roomId: string | null): Promise<MoveResult> {
    if (this.failed) return Promise.reject(new Error("The connection needs reconciliation before another move."));
    const arrival = this.session.selectRoom(roomId);
    this.changing = true;
    const operation = this.tail.then(async (): Promise<MoveResult> => {
      if (this.failed) throw new Error("The connection needs reconciliation before another move.");
      if (!this.session.isCurrent(arrival)) return "superseded";
      try {
        // Leave only presence owned by this endpoint; never clear the principal with presence.only.
        if (this.joined !== null) {
          await this.transport.request("leave", { channel: this.joined });
          this.joined = null;
        }
        if (!this.session.isCurrent(arrival)) return "superseded";
        await this.transport.subscribe([...new Set(["commons", ...(arrival.channel ? [arrival.channel] : [])])]);
        if (!this.session.isCurrent(arrival)) return "superseded";
        if (arrival.channel !== null) {
          // A lost join response can still have changed presence. Remember the attempted
          // channel before dispatch so shutdown/reconnect can reconcile it too.
          this.joined = arrival.channel;
          const response = await this.transport.request("join", { channel: arrival.channel }) as JoinResponse;
          if (!this.session.isCurrent(arrival)) return "superseded";
          const context = this.session.confirmArrival(arrival, response);
          if (context) this.output(context);
          if (!this.session.isCurrent(arrival)) return "superseded";
        }
        this.changing = false;
        const events = this.buffered.splice(0);
        for (const event of events) this.receive(event);
        return arrival.channel === null ? "outside" : "arrived";
      } catch (error) {
        this.disconnect();
        throw error;
      }
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  receive(event: CanonicalEvent): void {
    if (this.failed) return;
    if (this.changing) {
      // Never silently lose context under load. Stop and require an explicit new snapshot.
      if (this.buffered.length >= 256) {
        this.disconnect();
        throw new Error("Room transition overflow; reconnect and obtain fresh room context.");
      }
      this.buffered.push(structuredClone(event));
      return;
    }
    const delivery = this.session.receive(event);
    if (delivery) this.output(delivery);
  }

  send(inputId: string, text: string): Promise<{ id: string; ts: string }> {
    // Posts and departures share one order. An accepted post touches presence in v2, so
    // letting it land after leave would put the speaker back in the room they left.
    const operation = this.tail.then(async () => {
      if (this.failed) throw new Error("Disconnected; the input was not sent.");
      const { input, body } = this.session.finishInput(inputId, text);
      try {
        // v2 ignores arbitrary post metadata. Local input ids remain local until an engine
        // extension can persist them and deduplicate acceptance in the same transaction.
        const response = await this.transport.request(input.replyTo ? "reply" : "post", {
          channel: input.channel, body,
          ...(input.replyTo ? { reply_to: input.replyTo } : {}),
          ...(input.frame ? { frame: input.frame } : {}),
        }) as { id?: unknown; ts?: unknown };
        if (typeof response?.id !== "string" || typeof response?.ts !== "string") {
          throw new Error("Post outcome unknown. Do not automatically retry it.");
        }
        return { id: response.id, ts: response.ts }; // accepted, not necessarily seen or heard
      } catch (error) {
        this.disconnect(); // an ambiguous outcome needs reconciliation before moving or retrying
        throw error;
      }
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  get needsReconciliation(): boolean { return this.failed; }
  get ownedChannel(): string | null { return this.joined; }

  /** Settle accepted work, then leave only the room owned by this endpoint. */
  async shutdown(leave: (channel: string) => Promise<unknown>): Promise<void> {
    this.disconnect();
    await this.tail;
    if (this.joined !== null) { await leave(this.joined); this.joined = null; }
  }

  disconnect(): void {
    this.failed = true;
    this.changing = false;
    this.buffered = [];
    this.session.disconnect();
  }
}
