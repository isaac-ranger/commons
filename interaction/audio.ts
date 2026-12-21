import { InteractionSession } from "./session";
import type { Input, MessageDelivery } from "./protocol";

export type Activation = "push-to-talk" | "conversation" | "wake-word";
export type VoiceTrigger = "press" | "speech" | "wake-word";
export interface AudioSelection {
  microphone: string | null;
  speaker: string | null;
  activation: Activation;
}
export interface AudioLease extends Readonly<AudioSelection> {
  readonly id: string;
}
export interface AudioPreparation {
  leaseId: string;
  capture: boolean;
  playback: boolean;
  activation: Activation;
}
export interface AudioPort {
  id: string;
  label: string;
  inputModes: readonly Activation[];
  output: boolean;
  /** Must acknowledge actual capture/playback stop, not merely receipt of a command. */
  stop(): Promise<void>;
  /** Prepare the requested roles. Capture still requires a valid trigger/listening gate. */
  prepare(selection: AudioPreparation): Promise<void>;
}
export interface PlaybackTicket {
  readonly lease: AudioLease;
  readonly speaker: string;
  readonly delivery: MessageDelivery;
}

/**
 * One audio owner for a logical interaction session. Device drivers are injected;
 * this coordinator never changes room, principal, Commons presence or system audio defaults.
 * Ports must bound their I/O and stop locally if their coordinator lease is lost.
 */
export class AudioRouter {
  private readonly ports: ReadonlyMap<string, AudioPort>;
  private active: AudioLease | null = null;
  private requested = 0;
  private tail: Promise<unknown> = Promise.resolve();
  private engaged = new Set<string>();
  private listening = false;

  constructor(private readonly session: InteractionSession, ports: readonly AudioPort[]) {
    if (session.endpoint.surface === "agent") throw new Error("Choose a human session for audio routing.");
    if (ports.some(p => !p.id) || new Set(ports.map(p => p.id)).size !== ports.length) {
      throw new Error("Audio ports require unique nonempty ids.");
    }
    this.ports = new Map(ports.map(p => [p.id, p]));
    this.session.setAudioEnabled(false);
  }

  /** Null microphone/speaker supports output-only, input-only, or a silent route. */
  select(selection: AudioSelection): Promise<AudioLease | null> {
    const next = { ...selection };
    if (!["push-to-talk", "conversation", "wake-word"].includes(next.activation)) {
      return Promise.reject(new Error("Unknown activation mode."));
    }
    if (next.microphone !== null && !this.ports.get(next.microphone)?.inputModes.includes(next.activation)) {
      return Promise.reject(new Error("That microphone does not support the selected activation mode."));
    }
    if (next.speaker !== null && !this.ports.get(next.speaker)?.output) {
      return Promise.reject(new Error("That output is not available."));
    }
    const request = ++this.requested;
    this.revoke(); // late transcripts and prepared audio are ineligible immediately
    const operation = this.tail.then(async () => {
      if (request !== this.requested) return null;
      // Keep failed stops engaged so a later explicit retry must stop them again.
      for (const id of [...this.engaged]) {
        await this.ports.get(id)!.stop();
        this.engaged.delete(id);
      }
      if (request !== this.requested) return null;
      const lease = Object.freeze({ ...next, id: crypto.randomUUID() });
      try {
        for (const id of new Set([next.microphone, next.speaker].filter((id): id is string => id !== null))) {
          if (request !== this.requested) return null;
          this.engaged.add(id); // prepare may partially succeed before failing
          await this.ports.get(id)!.prepare({
            leaseId: lease.id, capture: id === next.microphone, playback: id === next.speaker,
            activation: next.activation,
          });
        }
        if (request !== this.requested) return null;
        this.active = lease;
        this.session.setAudioEnabled(lease.speaker !== null);
        return lease;
      } catch (error) {
        // No fallback to a room speaker. A failed partial prepare must be quiesced too.
        for (const id of [...this.engaged]) {
          try { await this.ports.get(id)!.stop(); this.engaged.delete(id); } catch { /* explicit retry required */ }
        }
        throw error;
      }
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  /** A button/menu opens hands-free conversation on an already selected mic; no wake word. */
  openConversation(lease: AudioLease): void {
    this.requireActive(lease);
    if (!lease.microphone || lease.activation === "push-to-talk") throw new Error("This route uses explicit presses.");
    this.listening = true;
  }

  closeConversation(lease: AudioLease): void {
    this.requireActive(lease);
    this.listening = false;
    this.session.cancelVoiceInputs();
  }

  canCapture(lease: AudioLease, microphone: string, trigger: VoiceTrigger): boolean {
    if (lease !== this.active || microphone !== lease.microphone) return false;
    if (lease.activation === "push-to-talk") return trigger === "press";
    if (lease.activation === "conversation") return trigger === "speech" && this.listening;
    return trigger === "wake-word" || (trigger === "speech" && this.listening);
  }

  beginVoiceInput(lease: AudioLease, microphone: string, trigger: VoiceTrigger): Input {
    if (!this.canCapture(lease, microphone, trigger)) throw new Error("That microphone does not own this voice turn.");
    const input = this.session.beginInput("voice");
    if (trigger === "wake-word") this.listening = true;
    return input;
  }

  playback(delivery: MessageDelivery): PlaybackTicket | null {
    if (!this.active?.speaker || !this.session.canPlay(delivery)) return null;
    return Object.freeze({ lease: this.active, speaker: this.active.speaker, delivery: structuredClone(delivery) });
  }

  /** Check after synthesis, before playback, and on route/room/mute changes. */
  canPlay(ticket: PlaybackTicket): boolean {
    return ticket.lease === this.active && ticket.speaker === this.active?.speaker && this.session.canPlay(ticket.delivery);
  }

  /** Disconnect/unplug ends audio ownership. Restoring a device never selects it implicitly. */
  release(): Promise<AudioLease | null> {
    return this.select({ microphone: null, speaker: null, activation: "push-to-talk" });
  }

  private revoke(): void {
    this.active = null;
    this.listening = false;
    this.session.cancelVoiceInputs();
    this.session.setAudioEnabled(false);
  }

  private requireActive(lease: AudioLease): void {
    if (lease !== this.active) throw new Error("That audio selection is no longer active.");
  }
}
