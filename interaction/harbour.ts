/** Bounded, authenticated project-house commands. No Commons posts or live-engine changes. */
export const harbourActions = ["state", "raise", "lower", "sail", "return"] as const;
export type HarbourAction = typeof harbourActions[number];
type Reply = { status: number; body: object };
type Request = { action: HarbourAction; promise: Promise<Reply>; finish: (reply: Reply) => void; timer: ReturnType<typeof setTimeout>; expiry?: ReturnType<typeof setTimeout>; pending: boolean };
export class HarbourRelay {
  private requests = new Map<string, Request>();
  constructor(private send: (message: object) => boolean, private timeoutMs = 4000) {}
  async command(id: string, action: string): Promise<Reply> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || !harbourActions.includes(action as HarbourAction)) return { status: 400, body: { error: "Use a request id and state, raise, lower, sail or return." } };
    const prior = this.requests.get(id);
    if (prior) return prior.action === action ? prior.promise : { status: 409, body: { error: "Request id already belongs to another command." } };
    if (this.requests.size >= 64) return { status: 429, body: { error: "Too many recent harbour requests." } };
    let finish!: (reply: Reply) => void;
    const promise = new Promise<Reply>(resolve => { finish = resolve; });
    const timer = setTimeout(() => this.complete(id, { status: 504, body: { error: "The house did not acknowledge this command. Query state before issuing another command." } }), this.timeoutMs);
    this.requests.set(id, { action: action as HarbourAction, promise, finish, timer, pending: true });
    if (!this.send({ type: "harbour.command", id, command: action })) this.complete(id, { status: 503, body: { error: "Open the project house first." } });
    return promise;
  }
  acknowledge(id: unknown, result: unknown): void {
    if (typeof id !== "string" || !result || typeof result !== "object") return;
    const value = result as { accepted?: unknown; state?: unknown; error?: unknown };
    if (typeof value.accepted !== "boolean" || !value.state || typeof value.state !== "object") return;
    this.complete(id, { status: value.accepted ? 200 : 409, body: value });
  }
  private complete(id: string, reply: Reply): void {
    const request = this.requests.get(id);
    if (!request?.pending) return;
    request.pending = false; clearTimeout(request.timer); request.finish(reply);
    // Retries with the same id get the original result and never execute a second voyage.
    request.expiry = setTimeout(() => this.requests.delete(id), 60_000);
  }
  disconnect(): void {
    for (const [id, request] of this.requests) if (request.pending) this.complete(id, { status: 503, body: { error: "House disconnected; query state after reconnecting." } });
  }
  stop(): void {
    this.disconnect();
    for (const request of this.requests.values()) { clearTimeout(request.timer); clearTimeout(request.expiry); }
    this.requests.clear();
  }
}
