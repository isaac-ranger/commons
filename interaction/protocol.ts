/** The existing project engine remains the authority for authorship and messages. */
export type { CanonicalEvent, DeliveryMode, Principal } from "../engine/src/protocol";

export type Surface = "immersive" | "text" | "voice" | "agent";
export type Modality = "voice" | "text";
export interface Endpoint {
  /** Authenticated transport must be bound to this principal; this field grants no authority. */
  principalId: string;
  sessionId: string;
  surface: Surface;
  deliveryMode: import("./protocol").DeliveryMode;
}
export interface Arrival {
  readonly revision: number;
  readonly roomId: string | null;
  readonly channel: string | null;
}
export interface JoinResponse {
  room: Record<string, unknown> & { scene?: string };
  present: unknown[];
  messages: Array<{ id: string; [key: string]: unknown }>;
  skipped_older?: number;
  while_away?: unknown;
  note?: string;
}
export interface RoomContext {
  type: "room.context";
  sessionId: string;
  roomId: string;
  channel: string;
  revision: number;
  /** Preserve the engine's words; render them on demand in human interfaces. */
  scene: string;
  facts: JoinResponse["room"];
  present: unknown[];
  catchUp: {
    messages: JoinResponse["messages"];
    skippedOlder: number;
    whileAway?: unknown;
    note?: string;
  };
}
export interface Input {
  readonly id: string;
  readonly sessionId: string;
  readonly channel: string;
  readonly revision: number;
  readonly modality: Modality;
  readonly replyTo?: string;
  readonly frame?: string;
}
export interface MessageDelivery {
  type: "message";
  event: import("./protocol").CanonicalEvent;
  source: "live";
  sessionId: string;
  revision: number;
  audioRevision: number;
  /** Receipt of text, eligibility for playback and agent activation are distinct. */
  text: boolean;
  speak: boolean;
  harness: "activate" | "hold" | "notify" | "none";
}
