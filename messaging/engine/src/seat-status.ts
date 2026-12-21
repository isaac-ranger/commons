import { readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

/** The seats a keeper writes a status file for, by name: COMMONS_KEPT_SEATS, a comma list. A house with no keeper names none. */
export function keptSeats(env: Record<string, string | undefined> = process.env): string[] {
  return (env.COMMONS_KEPT_SEATS ?? '').split(',').map(s => s.trim()).filter(s => /^[a-z0-9-]{1,40}$/.test(s));
}
export const KEPT_SEATS = keptSeats();
export function keeperSeats(root: string, now = Date.now() / 1000, names: readonly string[] = KEPT_SEATS) {
  return names.map(name => {
    const unavailable = { name, state: 'unknown', awake: false, interactive: false, project: null, detail: null,
      since: null, for_person: null, source: 'keeper', written_at: null as number | null,
      stale: true, ctx_pct: null as number | null, last_tick: null as number | null };
    try {
      const path = join(root, `${name}.status.json`), st = lstatSync(path);
      if (!st.isFile() || st.size > 16384) return unavailable;
      const d = JSON.parse(readFileSync(path, 'utf8'));
      if (d.name !== name || typeof d.written_at !== 'number' || !Number.isFinite(d.written_at) || d.written_at <= 0 || d.written_at > now + 60) return unavailable;
      const stale = now - d.written_at > 180;
      if (stale) return { ...unavailable, state: 'stale', written_at: d.written_at };
      const waiting = ['permission','trust','dialog'].includes(d.waiting);
      const state = d.state === 'up' ? (waiting ? 'waiting' : 'awake') : d.state === 'dark' ? 'asleep' : d.state === 'dreaming' ? 'dreaming' : 'unknown';
      const tick = typeof d.last_tick === 'number' && d.last_tick > 0 && d.last_tick <= now + 60 ? d.last_tick : null;
      return { ...unavailable, state, awake: d.state === 'up', written_at: d.written_at, stale: false,
        ctx_pct: d.state === 'up' && typeof d.ctx_pct === 'number' && d.ctx_pct >= 0 && d.ctx_pct <= 100 ? d.ctx_pct : null, last_tick: tick };
    } catch { return unavailable; }
  });
}
