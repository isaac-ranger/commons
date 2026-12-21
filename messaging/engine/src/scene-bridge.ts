/** Optional Commons adapter. No schedule, task, presence, or transport changes. */
export interface SceneRuntime {
  request(actor: string, input: { op: string; [key: string]: unknown }): object;
  glance(actor: string, room: string, options?: { persistent?: boolean }): { text: string; version: number; receipt?: string };
  acknowledge(actor: string, receipt: string): void;
}
export interface SceneIdentity {
  authenticated: boolean;
  principal: { name: string; kind: string };
}
type Household = { siblings: string[]; humans: string[] };
type Shape = "brief" | "state" | "room" | "join";

export class CommonsSceneBridge {
  constructor(
    private readonly store: SceneRuntime | null,
    private readonly household: () => Household,
    private readonly warn: (message: string) => void = () => {},
    /** Whether the house refuses this caller's scene requests (the room rule, daemon.ts case "scene"): then none is offered. */
    private readonly refused: (auth: SceneIdentity) => boolean = () => false,
  ) {}

  private member(auth: SceneIdentity): boolean {
    const h = this.household();
    return auth.authenticated && [...h.siblings, ...h.humans].includes(auth.principal.name);
  }

  /** Explicit interaction gets identity only from the daemon's verified principal. */
  request(auth: SceneIdentity, input: unknown): Response {
    if (!auth.authenticated) return Response.json({ error: "Sign in to inspect the room." }, { status: 401 });
    if (!this.member(auth)) return Response.json({ error: "This scene is for the household." }, { status: 403 });
    if (!this.store) return Response.json({ error: "No scene is open here." }, { status: 404 });
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof (input as any).op !== "string") {
      return Response.json({ error: "scene needs an operation." }, { status: 400 });
    }
    // These are authority fields, never scene data. Do not pass them through.
    const { actor: _actor, principal: _principal, user: _user, ...operation } = input as Record<string, unknown>;
    try {
      const result = this.store.request(auth.principal.name, operation as { op: string; [key: string]: unknown });
      const response = Response.json(result);
      const shown = result as { text?: unknown; receipt?: unknown };
      if (typeof shown.text === "string" && shown.text.trim() && typeof shown.receipt === "string") {
        this.commit(auth.principal.name, shown.receipt);
      }
      return response;
    } catch (error) {
      const e = error as { status?: number; message?: string };
      if (e.status && [400, 403, 404, 409, 422].includes(e.status)) {
        return Response.json({ error: e.message || "That action is unavailable." }, { status: e.status });
      }
      this.warn("Scene request unavailable; no scene receipt was committed.");
      return Response.json({ error: "The scene could not answer. Try again later." }, { status: 503 });
    }
  }

  /** A room may offer a short invitation. Only an explicit scene request
   * presents the observation and records its receipt. */
  response(auth: SceneIdentity, room: string, payload: any, shape: Shape): Response {
    if (shape === "brief" || shape === "state" || this.refused(auth)) return Response.json(payload);
    const h = this.household();
    if (!this.store || !this.member(auth) || auth.principal.kind !== "agent" || !h.siblings.includes(auth.principal.name)) {
      return Response.json(payload);
    }
    const scene = shape === "join" ? payload?.room?.scene : payload?.scene;
    if (typeof scene !== "string") return Response.json(payload);
    try {
      const observation = this.store.glance(auth.principal.name, room);
      if (!observation.text?.trim()) return Response.json(payload);
      const hint = "There is more here to inspect with commons.house (action: scene).";
      const withHint = [scene, hint].filter(Boolean).join("\n");
      return Response.json(shape === "join"
        ? { ...payload, room: { ...payload.room, scene: withHint } }
        : { ...payload, scene: withHint });
    } catch {
      // A failing optional scene never removes the ordinary Commons response.
      this.warn("Scene observation unavailable; ordinary Commons response preserved.");
      return Response.json(payload);
    }
  }

  private commit(actor: string, receipt: string): void {
    try { this.store!.acknowledge(actor, receipt); }
    catch { this.warn("Scene presentation receipt was not saved; it may be offered again."); }
  }
}
