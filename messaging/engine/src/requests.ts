import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AuthContext } from './protocol';
import { findPython } from '../../../interaction/python.ts';

// Where the household keeps its requests, and the program that reads them. The folder has a default of its own under
// ~/.commons/; the program is the installation's to name (COMMONS_ASK_HELPER), since none ships with the house. Unset,
// the house says it can't read requests, and why, instead of guessing. An installation's units name its own paths.
const STORE = process.env.COMMONS_ASKS?.trim() || join(homedir(), '.commons', 'asks');
const HELPER = process.env.COMMONS_ASK_HELPER?.trim() || null;

export async function requests(auth: AuthContext, body: Record<string, unknown>, humans?: string[]): Promise<Response> {
  if (!auth.authenticated) return Response.json({ error: 'Sign in to read requests.' }, { status: 401 });
  // Requests are for the household's humans; with no household naming any, nobody is assumed to be one.
  const allowed = !!humans?.length && humans.includes(auth.principal.name);
  if (!allowed || auth.principal.kind !== 'human') {
    return Response.json({ error: 'Requests and answers here are for the household’s humans.' }, { status: 403 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({ error: 'Request body must be an object.' }, { status: 400 });
  if (!['list', 'get', 'answer'].includes(String(body.action ?? 'list'))) {
    return Response.json({ error: 'Unknown request action.' }, { status: 400 });
  }
  if (!HELPER) {
    return Response.json({ error: 'This house can’t read requests: no request program is named (COMMONS_ASK_HELPER).', unknown: true }, { status: 503 });
  }
  // The machine's own Python and the named helper; only data goes through stdin. Caller identity
  // is checked above and never accepted from the request body.
  const python = findPython();
  if (!python) return Response.json({ error: 'This house can’t read requests: this machine has no Python 3 to run the request program with.', unknown: true }, { status: 503 });
  const proc = Bun.spawn([...python, HELPER, STORE], {
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  });
  proc.stdin.write(JSON.stringify(body)); proc.stdin.end();
  const [stdout, , code] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
  ]);
  if (code !== 0) return Response.json({ error: 'The request store is unavailable. Refresh before retrying.' }, { status: 503 });
  try {
    const result = JSON.parse(stdout);
    return Response.json(result, { status: result.error ? result.status || 503 : 200 });
  } catch {
    return Response.json({ error: 'The request store returned an unreadable reply. Refresh before retrying.' }, { status: 503 });
  }
}
