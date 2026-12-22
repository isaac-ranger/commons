import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AuthContext } from './protocol';
import { ASK_HELPER, helperSays, type Household } from './papers';

// Where the household keeps its requests. The program that keeps them ships with the house (tools/papers/ask_store.py); an
// installation may name its own folder (COMMONS_ASKS) and its own program (COMMONS_ASK_HELPER).
const STORE = process.env.COMMONS_ASKS?.trim() || join(homedir(), '.commons', 'asks');
/** A person reads every request and answers one. An agent asks one, and reads, files away or takes back its own. */
const PEOPLE = ['list', 'get', 'answer'], AGENTS = ['ask', 'mine', 'ack', 'withdraw'];

export async function requests(auth: AuthContext, body: Record<string, unknown>, house: Household): Promise<Response> {
  if (!auth.authenticated) return Response.json({ error: 'Sign in to read requests.' }, { status: 401 });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({ error: 'Request body must be an object.' }, { status: 400 });
  // Requests are for the household; with no household naming anyone, nobody is assumed to be in it.
  const { name, kind } = auth.principal, action = String(body.action ?? 'list');
  const may = kind === 'human' && house.humans.includes(name) ? PEOPLE : kind !== 'human' && house.siblings.includes(name) ? AGENTS : null;
  if (!may) return Response.json({ error: 'Requests are between this household’s agents and its people.' }, { status: 403 });
  if (!may.includes(action)) {
    const known = [...PEOPLE, ...AGENTS].includes(action);
    return Response.json({ error: !known ? 'Unknown request action.' : may === PEOPLE ? 'A person answers requests; an agent asks them.' : 'An agent asks; the answer is a person’s to give.' }, { status: known ? 403 : 400 });
  }
  // Who is asking is the name on the key, put last so nothing in the body can say otherwise.
  return helperSays(ASK_HELPER(), [STORE], { ...body, action, actor: name });
}
