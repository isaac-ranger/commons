import type { AuthContext, DeliveryMode, Principal } from "./protocol";

export interface ChannelPolicy {
  /** false: this principal is kept out of rooms entirely — DMs only. */
  rooms?: boolean;
}

export interface PrincipalRecord extends Principal {
  token_sha256: string;
  allowed_clients?: string[];
  /** Largest message body, in bytes, this principal wants delivered to it. */
  inbound_cap?: number;
  channel_policy?: ChannelPolicy;
  /** A room's air run as a service (12-09): the room ids whose air this principal speaks. Honoured only for kind "service", and a
   *  record that carries it does nothing else in the talk, whatever its kind (daemon.ts, airRoomsOf). */
  air_for?: string[];
}

export interface PrincipalRegistry {
  principals: PrincipalRecord[];
}

export interface TicketClaims extends AuthContext {
  delivery_mode: DeliveryMode;
  channels: string[];
  carries?: boolean;
  expires_at: number;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function loadPrincipalRegistry(path: string | undefined): Promise<PrincipalRegistry> {
  if (!path) return { principals: [] };
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`principal registry not found: ${path}`);
  const parsed = (await file.json()) as PrincipalRegistry;
  if (!parsed || !Array.isArray(parsed.principals)) {
    throw new Error("principal registry must contain a principals array");
  }
  return parsed;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

export async function authenticate(
  req: Request,
  registry: PrincipalRegistry,
  clientId: string,
): Promise<AuthContext | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const digest = await sha256Hex(token);
  const record = registry.principals.find((candidate) => candidate.token_sha256 === digest);
  if (!record) return null;
  if (record.allowed_clients?.length && !record.allowed_clients.includes(clientId)) return null;
  // Registry hints are server-side policy, not identity: they must not ride
  // along in the actor block of every event this principal speaks.
  const {
    token_sha256: _secretVerifier,
    allowed_clients: _allowedClients,
    inbound_cap: _inboundCap,
    channel_policy: _channelPolicy,
    air_for: _airFor,
    ...principal
  } = record;
  return {
    principal,
    authenticated: true,
    client_id: clientId,
  };
}

export class TicketStore {
  private tickets = new Map<string, TicketClaims>();

  issue(
    auth: AuthContext,
    options: { delivery_mode: DeliveryMode; channels: string[]; carries?: boolean; ttl_ms?: number },
  ): { ticket: string; expires_at: string } {
    this.sweep();
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const ticket = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const expiresAt = Date.now() + (options.ttl_ms ?? 30_000);
    this.tickets.set(ticket, {
      ...auth,
      delivery_mode: options.delivery_mode,
      channels: options.channels,
      carries: options.carries === true,
      expires_at: expiresAt,
    });
    return { ticket, expires_at: new Date(expiresAt).toISOString() };
  }

  consume(ticket: string): TicketClaims | null {
    const claims = this.tickets.get(ticket) ?? null;
    this.tickets.delete(ticket);
    if (!claims || claims.expires_at <= Date.now()) return null;
    return claims;
  }

  sweep(): void {
    const now = Date.now();
    for (const [ticket, claims] of this.tickets) {
      if (claims.expires_at <= now) this.tickets.delete(ticket);
    }
  }
}
