import type {
  Arrival, CanonicalEvent, Endpoint, Input, JoinResponse, MessageDelivery, Modality, RoomContext,
} from "./protocol";

const ROOM = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MODES = ["present", "porch", "listening", "asleep"];

/** Local interaction policy. No network, audio, model, durable memory, or scene geometry. */
export class InteractionSession {
  readonly endpoint: Readonly<Endpoint>;
  private readonly rooms: ReadonlyMap<string, string>;
  private revision = 0;
  private selected: Arrival = { revision: 0, roomId: null, channel: null };
  private ready = false;
  private inputs = new Map<string, Input>();
  private seen = new Set<string>();
  private muted = false;
  private audioEnabled = false;
  private audioRevision = 0;

  constructor(endpoint: Endpoint, roomChannels: Record<string, string>) {
    if (!endpoint.sessionId || !endpoint.principalId || !MODES.includes(endpoint.deliveryMode)) {
      throw new Error("An endpoint needs a session, principal and declared delivery mode.");
    }
    for (const [room, channel] of Object.entries(roomChannels)) {
      if (!ROOM.test(room) || !ROOM.test(channel)) throw new Error("Room mappings require ordinary room addresses.");
    }
    this.endpoint = Object.freeze({ ...endpoint });
    this.audioEnabled = endpoint.surface === "immersive" || endpoint.surface === "voice";
    this.rooms = new Map(Object.entries(roomChannels));
  }

  /** Geometry, a text command or a voice command chooses a place; the server confirms arrival. */
  selectRoom(roomId: string | null): Arrival {
    const channel = roomId === null ? null : this.rooms.get(roomId);
    if (channel === undefined) throw new Error(`Unknown room: ${roomId}`);
    this.ready = false;
    this.inputs.clear(); // unfinished speech may never follow the listener into a different room
    this.selected = Object.freeze({ revision: ++this.revision, roomId, channel });
    return this.selected;
  }

  isCurrent(arrival: Arrival): boolean {
    return arrival === this.selected;
  }

  confirmArrival(arrival: Arrival, response: JoinResponse): RoomContext | null {
    if (!this.isCurrent(arrival) || arrival.roomId === null || arrival.channel === null) return null;
    if (!response || typeof response.room !== "object" || response.room === null ||
        Array.isArray(response.room) || !Array.isArray(response.messages) || !Array.isArray(response.present)) {
      throw new Error("The room did not return a usable context.");
    }
    const copy = structuredClone(response);
    // A message in this snapshot must not be replayed as live speech by a buffered WS event.
    for (const message of copy.messages) {
      if (typeof message.id === "string") this.remember(message.id);
    }
    this.ready = true;
    return {
      type: "room.context", sessionId: this.endpoint.sessionId,
      roomId: arrival.roomId, channel: arrival.channel, revision: arrival.revision,
      scene: typeof copy.room.scene === "string" ? copy.room.scene : "",
      facts: copy.room, present: copy.present,
      catchUp: {
        messages: copy.messages, skippedOlder: copy.skipped_older ?? 0,
        ...(copy.while_away !== undefined ? { whileAway: copy.while_away } : {}),
        ...(copy.note !== undefined ? { note: copy.note } : {}),
      },
    };
  }

  disconnect(): void {
    this.ready = false;
    this.inputs.clear();
    this.selected = Object.freeze({ ...this.selected, revision: ++this.revision });
  }

  setMuted(muted: boolean): void { this.muted = muted; }

  /** Route selection can add audio to any human surface without changing the room session. */
  setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled;
    this.audioRevision++;
  }

  beginInput(modality: Modality, options: { replyTo?: string; frame?: string } = {}): Input {
    if (!this.ready || !this.selected.channel) throw new Error("Enter a room before speaking.");
    if (this.endpoint.deliveryMode === "asleep") throw new Error("This endpoint is asleep.");
    if (modality !== "voice" && modality !== "text") throw new Error("Unknown input modality.");
    if (options.frame !== undefined && !/^[a-z][a-z-]{0,23}$/.test(options.frame)) {
      throw new Error("A frame must be one short lowercase word.");
    }
    if (options.replyTo !== undefined && !options.replyTo) throw new Error("A reply needs a message id.");
    const input = Object.freeze({
      id: crypto.randomUUID(), sessionId: this.endpoint.sessionId,
      channel: this.selected.channel, revision: this.revision, modality, ...options,
    });
    this.inputs.set(input.id, input);
    return input;
  }

  cancelInput(id: string): void { this.inputs.delete(id); }

  /** An audio handoff cancels capture/transcription, while typed drafts and room context remain. */
  cancelVoiceInputs(): void {
    for (const [id, input] of this.inputs) {
      if (input.modality === "voice") this.inputs.delete(id);
    }
  }


  /** The handle must come from this session. Finalization is one-shot, even if posting later fails. */
  finishInput(id: string, text: string): { input: Input; body: string } {
    const input = this.inputs.get(id);
    if (!input || !this.ready || input.revision !== this.revision) {
      throw new Error("That input is no longer active; it was not sent.");
    }
    this.inputs.delete(id);
    const body = text.trim();
    if (!body) throw new Error("There are no words to send.");
    return { input, body };
  }

  /** Transport authentication is the adapter's responsibility. Never infer identity from a voice. */
  receive(event: CanonicalEvent): MessageDelivery | null {
    if (!event || typeof event.channel !== "string" || event.protocol !== "commons.event/v2" || event.kind !== "message" || !event.id ||
        !event.actor || typeof event.actor.id !== "string" || typeof event.content?.text !== "string") return null;
    // DMs have their own membership and rendering rules. They never become room speech.
    if (event.channel.startsWith("dm:")) return null;
    const audible = event.channel === "commons" || (this.ready && event.channel === this.selected.channel);
    if (!audible || this.endpoint.deliveryMode === "asleep" || this.seen.has(event.id)) return null;
    this.remember(event.id);
    const agent = this.endpoint.surface === "agent";
    const mode = this.endpoint.deliveryMode;
    const self = event.actor.id === this.endpoint.principalId;
    return {
      type: "message", event: structuredClone(event), source: "live",
      sessionId: this.endpoint.sessionId, revision: this.revision, audioRevision: this.audioRevision,
      text: !agent,
      speak: !agent && !self && !this.muted && mode === "present" && this.audioEnabled,
      harness: !agent || self ? "none" : mode === "present" ? "activate" : mode === "porch" ? "hold" : "notify",
    };
  }

  /** Recheck after asynchronous synthesis and immediately before/throughout playback. */
  canPlay(delivery: MessageDelivery): boolean {
    return delivery.speak && this.audioEnabled && delivery.audioRevision === this.audioRevision &&
      !this.muted && delivery.sessionId === this.endpoint.sessionId &&
      delivery.revision === this.revision &&
      (delivery.event.channel === "commons" || (this.ready && delivery.event.channel === this.selected.channel));
  }

  private remember(id: string): void {
    this.seen.add(id);
    if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value!);
  }
}
