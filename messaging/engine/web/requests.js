const legacyChoices = {
  heartbeat: 'Approve — a heartbeat may do it',
  live: 'Approve — live session only',
  siblings: 'Discuss with siblings',
  deny: 'Deny',
};
const choices = { yes: 'Yes', no: 'No' };
const kinds = { fence: 'Crosses the house fence', folder: 'A person’s own folder', service: 'New service', system: 'Kernel update' };
export function mountRequests({ call, identity, opener, onChange = () => {} }) {
  const el = (tag, text, cls) => {
    const n = document.createElement(tag); if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls; return n;
  };
  const button = (text, fn) => { const b = el('button', text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  // A human signed in may open requests; the talk itself answers only the household's humans (requests.ts), so this page decides nothing.
  const allowed = () => identity()?.kind === 'human';
  const date = s => { const d = new Date(s); return Number.isNaN(+d) ? 'Unknown time' : d.toLocaleString(); };
  const dialog = el('dialog', undefined, 'fridge'); dialog.setAttribute('aria-labelledby', 'requests-title'); dialog.classList.add('requests-dialog');
  const head = el('header'), title = el('h2', 'Requests for you'); title.id = 'requests-title';
  head.append(title, button('Close', () => dialog.close()));
  const status = el('p', '', 'fridge-status'); status.setAttribute('role', 'status');
  const content = el('div'); dialog.append(head, status, content); document.body.append(dialog);
  let busy = false, generation = 0;
  let choiceLabels = { ...legacyChoices, ...choices }, kindLabels = { ...kinds }, availableChoices = ['yes', 'no'];
  const boundary = d => kindLabels[d.kind] || (d.kind ? `Boundary: ${d.kind}` : 'Older request — boundary not recorded');
  const message = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
  const lock = value => { busy = value; dialog.querySelectorAll('button, select, textarea').forEach(n => n.disabled = value || n.dataset.blocked === 'true'); };
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close', () => { generation++; content.replaceChildren(); opener.focus(); });
  const stateText = r => r.state === 'open' ? 'Waiting for your answer' :
    r.request.withdrawn ? `Withdrawn by ${r.request.from}` :
    r.state === 'closed' ? `Read by ${r.request.from}` : `Answered · not yet acknowledged by ${r.request.from}`;
  async function load(id = null) {
    if (busy || !allowed()) return;
    const gen = ++generation; content.replaceChildren(); lock(true); message('Reading requests…');
    try {
      const catalog = await call('list', {});
      choiceLabels = { ...legacyChoices, ...choices, ...catalog.labels };
      kindLabels = { ...kinds, ...catalog.kinds };
      availableChoices = (catalog.choices || ['yes', 'no']).filter(c => c === 'yes' || c === 'no');
      const data = id ? await call('get', { id }) : catalog;
      if (gen !== generation || !allowed()) return;
      message(`Read ${new Date().toLocaleTimeString()} · answers are saved here for the asker`);
      if (id) detail(data); else list(data);
    } catch (e) {
      if (gen !== generation) return;
      message(`Could not read requests: ${e.message}`, true);
      content.append(button('Try again', () => load(id)));
    } finally { lock(false); }
  }
  function card(r) {
    const b = button('', () => load(r.request.id)); b.className = 'fridge-card';
    b.append(el('strong', r.request.what), el('span', `${r.request.from} · ${boundary(r.request)} · ${date(r.request.at)} · ${stateText(r)}`)); return b;
  }
  function list(data) {
    const pending = data.requests.filter(r => r.state === 'open').sort((a,b) => a.request.at.localeCompare(b.request.at));
    opener.textContent = pending.length ? `Requests · ${pending.length}` : 'Requests';
    opener.classList.toggle('requests-waiting', pending.length > 0);
    opener.setAttribute('aria-label', pending.length ? `${pending.length} requests waiting for your answer` : 'Requests');
    content.append(button('Refresh requests', () => load()), el('h3', `Waiting for you · ${pending.length}`));
    if (data.unreadable) content.append(el('p', `${data.unreadable} record(s) could not be read. This list may be incomplete.`, 'fridge-status error'));
    if (!pending.length) content.append(el('p', 'No requests are waiting for your answer.', 'fridge-muted'));
    pending.forEach(r => content.append(card(r)));
    const history = data.requests.filter(r => r.state !== 'open');
    const archive = el('details'); archive.append(el('summary', `Answered · ${history.length}`)); history.forEach(r => archive.append(card(r))); content.append(archive);
  }
  function detail(r) {
    const d = r.request, nav = el('nav');
    nav.append(button('All requests', () => load()), button('Refresh request', () => load(d.id))); content.append(nav);
    content.append(el('h3', d.what), el('p', boundary(d), 'fridge-muted'), el('p', `${d.from} · asked ${date(d.at)}`, 'fridge-muted'), el('h4', 'Why'), el('p', d.why, 'fridge-prose'), el('p', stateText(r)));
    if (d.withdrawn) {
      content.append(el('h4', 'Withdrawn by the asker'), el('p', d.withdrawn.note || '', 'fridge-prose'), el('p', `Withdrawn ${date(d.withdrawn.at)} · nothing is waiting on you`, 'fridge-muted'));
      return;
    }
    if (r.state !== 'open') {
      const v = d.verdict || {};
      content.append(el('h4', 'Your answer'), el('p', legacyChoices[v.choice] || choiceLabels[v.choice] || v.choice || 'No answer recorded'), el('p', v.note || '', 'fridge-prose'));
      if (v.at) content.append(el('p', `Answered ${date(v.at)}`, 'fridge-muted'));
      if (d.acked_at) content.append(el('p', `Acknowledged ${date(d.acked_at)}`, 'fridge-muted'));
      return;
    }
    const form = el('form');
    const noteLabel = el('label', 'Note to the asker (optional)'); noteLabel.htmlFor = 'request-note';
    const note = el('textarea'); note.id = noteLabel.htmlFor; note.maxLength = 300; note.rows = 2;
    const actions = el('div', undefined, 'fridge-actions');
    for (const choice of availableChoices) {
      const answer = el('button', choiceLabels[choice]); answer.type = 'submit'; answer.value = choice; actions.append(answer);
    }
    form.append(noteLabel, note, el('p', 'Saved for the asker to read and acknowledge.', 'fridge-muted'), actions); content.append(form);
    form.addEventListener('submit', async e => {
      e.preventDefault(); const send = e.submitter; if (busy || !allowed() || !send || send.disabled || !choices[send.value]) return;
      lock(true); message('Saving your answer…'); const gen = generation;
      try {
        const saved = await call('answer', { id: d.id, version: r.version, choice: send.value, note: note.value.trim() });
        if (gen !== generation || !allowed()) return;
        content.replaceChildren(); detail(saved); message('Your answer is saved for the asker to read.');
        opener.textContent = 'Requests'; onChange();
      } catch (e) {
        if (gen !== generation) return;
        actions.querySelectorAll('button').forEach(b => b.dataset.blocked = 'true');
        message(`Stopped: ${e.message} Refresh this request to see what saved before trying again.`, true);
      } finally { lock(false); }
    });
  }
  return {
    open(id = null) { if (!allowed()) return; if (!dialog.open) dialog.showModal(); load(id); },
    reset() { generation++; if (dialog.open) dialog.close(); opener.textContent = 'Requests'; },
  };
}
