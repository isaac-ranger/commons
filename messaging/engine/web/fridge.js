// The authenticated host supplies call + identity. No fixture store or identity picker.
export async function finishNote(call, task, evidence, progress = () => {}) {
  const note = evidence.trim();
  if (!note || note.length > 900) throw new Error('Leave 1–900 characters saying how you know it is finished.');
  if (task.check_not_before && task.check_not_before > Date.now() / 1000) {
    throw new Error('This note is waiting for its scheduled check.');
  }
  const change = async (action, extra = {}) => {
    task = await call(action, { id: task.id, version: task.version, note, ...extra });
    progress(task);
  };
  if (task.quick && task.state === 'taken') {
    await change('close');
  } else {
    if (task.state !== 'checking') await change('checking', { next_check: Date.now() / 1000 + 60 });
    // This is the holder's explicit evidence, recorded as self-checked by the server.
    await change('verify');
    await change('done');
  }
  return task;
}

// The writer's own word closes the note in one step, held or not, fence or not. The server records it as the writer's.
export async function closeOwnNote(call, task, words) {
  const note = words.trim();
  if (!note || note.length > 900) throw new Error('Leave 1–900 characters saying what happened.');
  return call('done', { id: task.id, version: task.version, note });
}

// Send only the note fields; the authenticated server supplies author and state.
export async function createNote(call, draft) {
  const body = {};
  for (const [key, label, max] of [
    ['title', 'Title', 100], ['why', 'Why', 700],
    ['next_action', 'Next action', 700], ['done_when', 'Finished when', 500],
  ]) {
    const value = typeof draft[key] === 'string' ? draft[key].trim() : '';
    if (!value || value.length > max) throw new Error(`${label} needs 1–${max} characters.`);
    body[key] = value;
  }
  if (typeof draft.room !== 'string' || !draft.room.trim()) throw new Error('Choose a room.');
  body.room = draft.room;
  if (typeof draft.parent === 'string' && draft.parent) body.parent = draft.parent;   // a part of that note (the house checks who may add it)
  return call('create', body);
}

// board: lay the notes out as columns, for a page that opens the fridge large (the human behind this repository: "a small kanban board that I
// blow up"). answer { where, send(task, words) }: where a reader's answer to a note waiting on them goes and how (the person's page says it in
// the commons, the one room their page may always speak in, with the holder's name and the note's title); a page that gives none shows no
// answer box.
// siblings: who a note's leader can offer a part to (the human behind this repository: "subtasks that the task leader can pass out to another
// sibling if they want, or take it all themselves"); a page that gives none shows no offer.
export function mountFridge({ call, identity, opener, rooms = () => [], board = false, answer = null, siblings = [] }) {
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (text, action) => {
    const b = el('button', text); b.type = 'button'; b.addEventListener('click', action); return b;
  };
  const date = value => new Date(value * 1000).toLocaleString();
  const named = n => (n ? n[0].toUpperCase() + n.slice(1) : n);   // a holder's name as the house says it, capitalised for reading
  // Who leads a note (adds its parts, offers them): its holder; on an unheld note its writer or a household human. The house's rule;
  // the house decides, and this only chooses which buttons to show.
  const leads = (note, who) => (note.owner ? note.owner === who.name : note.created_by === who.name || who.kind === 'human' || who.human === true);
  const partsOf = (note, tasks) => (tasks ?? []).filter(t => t.parent === note.id);
  // A note a household human closed as stale says so, so it's never read as finished work.
  const stateOf = task => (task.stale ? `closed as stale by ${named(task.stale.by)}` : task.state);
  const isHuman = who => who.kind === 'human' || who.human === true;
  const partsLine = parts => {
    if (!parts.length) return '';
    const done = parts.filter(p => p.state === 'done' && !p.stale).length, stale = parts.filter(p => p.stale).length, open = parts.filter(p => p.state !== 'done' && !p.owner && !p.offered_to).length;
    const held = [...new Set(parts.filter(p => p.state !== 'done' && p.owner).map(p => named(p.owner)))];
    const offered = parts.filter(p => p.state !== 'done' && !p.owner && p.offered_to).map(p => named(p.offered_to.who));
    return [`${parts.length} part${parts.length === 1 ? '' : 's'}`, done && `${done} done`, stale && `${stale} closed as stale`, ...held.map(n => `${n} has one`),
      ...offered.map(n => `offered to ${n}`), open && `${open} open`].filter(Boolean).join(' · ');
  };
  let fridgeTasks = [];   // the last whole read, so a card can say how its parts stand
  let fridgeFresh = false;   // whether this load's whole read came back: closing as stale shows what it closes only from a fresh one
  const dialog = el('dialog', undefined, 'fridge');
  dialog.setAttribute('aria-labelledby', 'fridge-title');
  const header = el('header');
  const title = el('h2', 'The fridge'); title.id = 'fridge-title';
  const close = button('Close', () => dialog.close());
  header.append(title, close);
  const status = el('p', '', 'fridge-status'); status.setAttribute('role', 'status');
  const content = el('div');
  dialog.append(header, status, content); document.body.append(dialog);
  let busy = false, generation = 0;
  function message(text, error = false) { status.textContent = text; status.classList.toggle('error', error); }
  function lock(value) {
    busy = value;
    dialog.querySelectorAll('button, textarea, input, select').forEach(n => n.disabled = value || n.dataset.blocked === 'true');
  }
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close', () => { generation++; content.replaceChildren(); opener.focus(); });

  async function load(id = null, notice = '') {
    if (busy) return;
    const ownGeneration = ++generation, who = identity();
    if (!who) return;
    content.replaceChildren(); message('Reading the live fridge…'); lock(true);
    try {
      const [data, all] = await Promise.all([call(id ? 'get' : 'state', id ? { id } : {}), id ? call('state').catch(() => null) : null]);
      if (ownGeneration !== generation || identity()?.id !== who.id) return;
      fridgeFresh = !!(id ? all?.tasks : data.tasks);
      fridgeTasks = (id ? all?.tasks : data.tasks) ?? fridgeTasks;
      message(notice || `Live Commons notes · signed in as ${who.display_name || who.name} · read ${new Date().toLocaleTimeString()}`);
      if (id) detail(data, who); else list(data.tasks, who);
    } catch (err) {
      if (ownGeneration !== generation) return;
      message(`${notice ? notice + ' ' : ''}Could not read the fridge: ${err.message}`, true);
      content.append(button('Try again', () => load(id)));
    } finally { lock(false); }
  }
  function list(tasks, who) {
    const actions = el('nav');
    actions.append(button('Add a note', () => compose(who)), button('Refresh notes', () => load()));
    content.append(actions);
    const active = tasks.filter(t => t.state !== 'done');
    // A note needs you when the house says it waits on your word, or its holder says it waits on you.
    const needs = t => (t.awaiting_word ?? []).includes(who.name) || t.waiting_on?.who === who.name;
    const groups = board ? [
      ['Needs you', active.filter(needs), 'Nothing is waiting on you.'],
      ['On your plate', active.filter(t => !needs(t) && t.owner === who.name), 'Nothing on your plate.'],
      ['Open', active.filter(t => !needs(t) && !t.owner && t.state === 'open'), 'Nothing open to take.'],
      ['In hand', active.filter(t => !needs(t) && t.owner && t.owner !== who.name && t.state !== 'waiting'), 'Nobody is holding anything.'],
      ['Waiting', active.filter(t => !needs(t) && t.owner !== who.name && (t.state === 'waiting' || (!t.owner && t.state !== 'open'))), 'Nothing is waiting.'],
    ] : [
      ['On your plate', active.filter(t => t.owner === who.name), 'Nothing on your plate.'],
      ['Around the house', active.filter(t => t.owner !== who.name), 'No other open notes.'],
    ];
    const columns = board ? el('div', undefined, 'fridge-board') : content;
    for (const [heading, notes, none] of groups) {
      const column = board ? el('section', undefined, 'fridge-column') : content;
      column.append(el('h3', board ? `${heading} · ${notes.length}` : heading));
      if (!notes.length) column.append(el('p', none, 'fridge-muted'));
      notes.sort((a, b) => b.updated_at - a.updated_at).forEach(t => column.append(card(t)));
      if (board) columns.append(column);
    }
    if (board) content.append(columns);
    const done = tasks.filter(t => t.state === 'done').sort((a, b) => b.updated_at - a.updated_at);
    const archive = el('details'); archive.append(el('summary', `Finished · ${done.length}`));
    done.forEach(t => archive.append(card(t))); content.append(archive);
  }
  function compose(who, parent = null) {
    content.replaceChildren();
    message(parent ? `A part of “${parent.title}”. It waits under that note until it's done, and you can keep it or offer it to someone.`
      : `A note from ${who.display_name || who.name}. It will be open for someone to take.`);
    const back = button(parent ? 'Back to the note' : 'All notes', () => load(parent ? parent.id : null));
    content.append(back, el('h3', parent ? `Add a part to “${parent.title}”` : 'Add a work note'));
    const form = el('form'), fields = {};
    const field = (key, labelText, max, placeholder, rows) => {
      const label = el('label', labelText); label.htmlFor = `fridge-new-${key}`;
      const input = el(rows ? 'textarea' : 'input'); input.id = label.htmlFor;
      input.required = true; input.maxLength = max; input.placeholder = placeholder;
      if (rows) input.rows = rows; else input.type = 'text';
      fields[key] = input; form.append(label, input);
    };
    field('title', 'Title', 100, 'What needs doing?', 0);
    field('why', 'Why', 700, 'Why does this matter?', 2);
    field('next_action', 'Next action', 700, 'Where should someone begin?', 3);
    field('done_when', 'Finished when', 500, 'What would show that the work is done?', 2);
    const label = el('label', 'Room'); label.htmlFor = 'fridge-new-room';
    const select = el('select'); select.id = label.htmlFor; select.required = true; fields.room = select;
    const choices = [...new Map(rooms().map(r => [r.id, r])).values()].filter(r => r.id);
    for (const r of choices) { const option = el('option', r.name || r.id); option.value = r.id; select.append(option); }
    if (parent && choices.some(r => r.id === parent.room)) select.value = parent.room;
    else if (choices.some(r => r.id === 'kitchen')) select.value = 'kitchen';
    form.append(label, select, el('p', 'Everyone in the house can read this note. Posting it does not assign it or approve any work that needs permission.', 'fridge-muted'));
    const submit = el('button', 'Put on the fridge'); submit.type = 'submit';
    const actions = el('div', undefined, 'fridge-actions'); actions.append(submit, button('Cancel', () => load()));
    form.append(actions); content.append(form); fields.title.focus();
    if (!choices.length) { submit.dataset.blocked = 'true'; submit.disabled = true; message('The room list is not ready. Return to all notes and try again in a moment.', true); }
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (busy || submit.disabled || identity()?.id !== who.id) return;
      const draft = { ...Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value])), ...(parent ? { parent: parent.id } : {}) };
      // Validate before locking; whitespace-only fields must not make a request.
      let sent = false;
      lock(true); message('Putting your note on the fridge…');
      try {
        const task = await createNote((action, data) => { sent = true; return call(action, data); }, draft);
        lock(false);
        await load(parent ? parent.id : task.id, parent ? `The part “${task.title}” is under this note.` : 'Your note is on the fridge, open for someone to take.');
      } catch (err) {
        lock(false);
        if (sent && !(err.status >= 400 && err.status < 500)) {
          // An unanswered create may already have saved. Never automatically repeat it.
          submit.dataset.blocked = 'true'; submit.disabled = true;
          message('The save could not be confirmed. Your draft is still here. Check All notes before adding it again; it may already be on the fridge.', true);
          back.focus();
        } else {
          message(`Could not add the note: ${err.message} Your draft is still here.`, true);
        }
      }
    });
  }
  function card(task) {
    const b = button('', () => load(task.id)); b.className = 'fridge-card';
    const parent = task.parent ? fridgeTasks.find(t => t.id === task.parent) : null;
    const offer = !task.owner && task.offered_to ? ` · offered to ${named(task.offered_to.who)}` : '';
    b.append(el('strong', task.title), el('span', `${stateOf(task)} · ${task.owner ? `held by ${named(task.owner)}` : 'unheld'}${offer} · ${task.room}`));
    if (parent) b.append(el('span', `a part of “${parent.title}”`));
    const parts = partsLine(partsOf(task, fridgeTasks));
    if (parts) b.append(el('span', parts));
    return b;
  }
  function detail({ task, events }, who) {
    const nav = el('nav'); nav.append(button('All notes', () => load()), button('Refresh note', () => load(task.id))); content.append(nav);
    content.append(el('h3', task.title), el('p', `${stateOf(task)} · ${task.owner ? `held by ${named(task.owner)}` : 'unheld'} · version ${task.version}`, 'fridge-muted'));
    const field = (label, text) => { if (text) content.append(el('h4', label), el('p', text, 'fridge-prose')); };
    field('Why', task.why); field('Next action', task.next_action); field('Finished when', task.done_when);
    // A holder who names who it waits on says it once: as waiting on that person, not again as what it waits for.
    if (!(task.waiting_on && task.waiting_on.what === task.waiting_for)) field('Waiting for', task.waiting_for);
    if (task.waiting_on) field(`Waiting on ${task.waiting_on.who === who.name ? 'you' : named(task.waiting_on.who)}`, task.waiting_on.what);
    if (task.check_not_before) field('Evidence due after', date(task.check_not_before));
    if (task.next_check) field('Next review', date(task.next_check));
    if (task.verification) field(`Checked by ${task.verification.by}${task.verification.self_checked ? ' (holder’s own check)' : ''}`, task.verification.evidence);
    field('Result', task.result);
    // Parts (the human behind this repository: "subtasks that the task leader can pass out to another sibling if they want, or take it all
    // themselves"). A part says whose it is and whether it's offered; its note lists them, and its leader adds them.
    const parentNote = task.parent ? fridgeTasks.find(t => t.id === task.parent) : null;
    if (task.parent) {
      content.append(el('h4', 'A part of'));
      content.append(parentNote ? button(`“${parentNote.title}”`, () => load(parentNote.id)) : el('p', `note ${task.parent}`, 'fridge-muted'));
    }
    if (task.offered_to && !task.owner) {
      field(`Offered to ${task.offered_to.who === who.name ? 'you' : named(task.offered_to.who)} by ${named(task.offered_to.by)}`, task.offered_to.note || 'No word came with it.');
    }
    const parts = partsOf(task, fridgeTasks), mayAdd = !task.parent && task.state !== 'done' && leads(task, who);
    if (parts.length || mayAdd) {
      content.append(el('h4', parts.length ? `Parts · ${partsLine(parts)}` : 'Parts'));
      parts.forEach(t => content.append(card(t)));
      if (mayAdd && parts.length < 8) {
        const add = el('div', undefined, 'fridge-actions'); add.append(button('Add a part', () => compose(who, task))); content.append(add);
      }
    }
    // Its leader keeps a part, offers it to one sibling, or withdraws the offer. Nothing is assigned, and nothing retries.
    if (parentNote && leads(parentNote, who) && task.state === 'open' && !task.owner) {
      const form = el('form'), actions = el('div', undefined, 'fridge-actions');
      const act = async (send, said) => {
        if (busy || identity()?.id !== who.id) return;
        lock(true); message('Saving…');
        try { task = await send(); lock(false); await load(task.id, said); }
        catch (err) {
          lock(false); form.querySelectorAll('button').forEach(b => { b.disabled = true; b.dataset.blocked = 'true'; });
          message(`Stopped: ${err.message} Refresh this note to see what saved before trying again.`, true);
        }
      };
      if (task.offered_to) {
        form.append(el('label', `You offered this part to ${named(task.offered_to.who)}. It's theirs to take or decline.`));
        actions.append(button('Withdraw the offer', () => act(() => call('offer', { id: task.id, version: task.version, to: '' }), 'Withdrawn. The part is yours to keep or offer again.')));
      } else {
        form.append(el('label', `You lead “${parentNote.title}”. Keep this part, or offer it to a sibling.`));
        actions.append(button('Keep it', () => act(() => call('claim', { id: task.id, version: task.version }), 'Kept. It is on your plate.')));
        if (siblings.length) {
          const select = el('select'); select.setAttribute('aria-label', 'Offer it to');
          for (const n of siblings) { const o = el('option', named(n)); o.value = n; select.append(o); }
          const words = el('input'); words.type = 'text'; words.maxLength = 300; words.placeholder = 'A word with the offer (optional)';
          words.setAttribute('aria-label', 'A word with the offer');
          form.append(select, words);
          actions.append(button('Offer it', () => act(() => call('offer', { id: task.id, version: task.version, to: select.value, ...(words.value.trim() ? { note: words.value.trim() } : {}) }),
            `Offered to ${named(select.value)}. It's theirs to take or decline.`)));
        }
      }
      form.append(actions, el('p', 'Nothing is assigned: an offer is a question, and only the one offered can take it.', 'fridge-muted'));
      content.append(form);
    }
    // One small form that says a line and never retries: a refusal or a lost reply stops it, and the reader refreshes to see what saved.
    const oneLine = ({ id, ask, placeholder, help, max, submitText, send }) => {
      const form = el('form');
      const label = el('label', ask); label.htmlFor = id;
      const words = el('textarea'); words.id = id; words.required = true; words.maxLength = max; words.rows = 2; words.placeholder = placeholder;
      const go = el('button', submitText); go.type = 'submit';
      const actions = el('div', undefined, 'fridge-actions'); actions.append(go);
      form.append(label, words, el('p', help, 'fridge-muted'), actions); content.append(form);
      words.addEventListener('input', () => words.setCustomValidity(''));
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (busy || identity()?.id !== who.id) return;
        if (!words.value.trim()) { words.setCustomValidity('Please leave a short line.'); words.reportValidity(); return; }
        lock(true); message('Saving…');
        try { await send(words.value.trim()); }
        catch (err) {
          lock(false); go.disabled = true;
          message(`Stopped: ${err.message} Refresh this note to see what saved before trying again.`, true);
        }
      });
    };
    // Their word on a note that needs it (the house's approve: it clears only the needs they may answer, and never the fence).
    if (task.state !== 'done' && (task.awaiting_word ?? []).includes(who.name)) {
      oneLine({
        id: 'fridge-approve', ask: 'This note is waiting on your word. What are you saying yes to?', placeholder: 'Yes to …, in a line.',
        help: 'Your words are saved with the note as the scope of your yes. If you would rather not, leave it unapproved and say why.', max: 500,
        submitText: 'Approve',
        send: async note => { task = await call('approve', { id: task.id, version: task.version, note }); lock(false); await load(task.id, 'Approved. Your words are saved with the note.'); },
      });
    }
    // An answer to a holder who says the note waits on you: the page says where it goes, and the note itself is unchanged.
    if (answer && task.state !== 'done' && task.waiting_on?.who === who.name) {
      const holder = task.owner ? named(task.owner) : 'Its holder';
      oneLine({
        id: 'fridge-answer', ask: `${holder} is waiting on you. Your answer:`,
        placeholder: 'What you would say to them.', max: 900, submitText: 'Answer',
        help: `Said ${answer.where}, with ${task.owner ? holder + "'s name" : 'a name'} and the note's title in front, so it's plain what it answers. The note stays as it is until its holder moves it.`,
        send: async words => { await answer.send(task, words); lock(false); message(`Said ${answer.where}. The note stays as it is until its holder moves it.`); },
      });
    }
    if (task.state !== 'done' && task.owner === who.name) {
      const form = el('form');
      const label = el('label', 'What happened?'); label.htmlFor = 'fridge-evidence';
      const evidence = el('textarea'); evidence.id = 'fridge-evidence'; evidence.required = true; evidence.maxLength = 900; evidence.rows = 3;
      evidence.placeholder = 'What you did, and what you checked.';
      const help = el('p', 'To finish, say how the finished-when condition was met. This is saved as your own check. To release, say what remains.', 'fridge-muted');
      const finish = el('button', 'Mark done'); finish.type = 'submit';
      if (task.check_not_before && task.check_not_before > Date.now() / 1000) {
        finish.dataset.blocked = 'true';
        help.textContent = `This note needs a check after ${date(task.check_not_before)}. Refresh it then to record the result. You can still release your hold with a reason.`;
      }
      const release = button('Release my hold', () => { if (form.reportValidity()) save('release'); });
      const actions = el('div', undefined, 'fridge-actions'); actions.append(finish, release);
      form.append(label, evidence, help, actions); content.append(form);
      form.addEventListener('submit', e => { e.preventDefault(); save('finish'); });
      async function save(action) {
        if (busy || identity()?.id !== who.id) return;
        const note = evidence.value.trim();
        if (!note) { evidence.setCustomValidity('Please leave a short receipt.'); evidence.reportValidity(); return; }
        lock(true); message('Saving…');
        try {
          if (action === 'finish') {
            task = await finishNote(call, task, note, t => { task = t; });
          } else {
            task = await call('release', { id: task.id, version: task.version, note });
          }
          lock(false);
          await load(task.id, action === 'finish' ? 'Finished. Your receipt is saved in the trail.' : 'Released. The note is open for someone to take.');
        } catch (err) {
          // A preceding step may have saved, or its reply may have been lost.
          // Do not auto-retry a mutation or silently replace the version the reader saw.
          lock(false); finish.disabled = release.disabled = true;
          message(`Stopped: ${err.message} Refresh this note to see what saved before trying again.`, true);
          nav.querySelectorAll('button')[1].focus();
        }
      }
      evidence.addEventListener('input', () => evidence.setCustomValidity(''));
    } else if (task.state !== 'done') {
      field('On someone’s plate', task.owner ? `${named(task.owner)} holds this note. They can finish it from their own signed-in page.` : 'This note has no holder yet.');
      if (task.created_by === who.name) {
        const form = el('form');
        const label = el('label', 'You wrote this note. Is it finished?'); label.htmlFor = 'fridge-writer-close';
        const words = el('textarea'); words.id = 'fridge-writer-close'; words.required = true; words.maxLength = 900; words.rows = 2;
        words.placeholder = 'What happened, in a line.';
        const help = el('p', 'As its writer you can close it yourself, whoever holds it. Your words are saved as the result.', 'fridge-muted');
        const close = el('button', 'Mark done'); close.type = 'submit';
        const actions = el('div', undefined, 'fridge-actions'); actions.append(close);
        form.append(label, words, help, actions); content.append(form);
        words.addEventListener('input', () => words.setCustomValidity(''));
        form.addEventListener('submit', async e => {
          e.preventDefault();
          if (busy || identity()?.id !== who.id) return;
          if (!words.value.trim()) { words.setCustomValidity('Please leave a short line.'); words.reportValidity(); return; }
          lock(true); message('Saving…');
          try {
            task = await closeOwnNote(call, task, words.value);
            lock(false);
            await load(task.id, 'Closed. Your words are saved as its result.');
          } catch (err) {
            // Never auto-retry a mutation; the reader refreshes to see what saved.
            lock(false); close.disabled = true;
            message(`Stopped: ${err.message} Refresh this note to see what saved before trying again.`, true);
          }
        });
      }
    }
    // A household human closes any note they judge stale, with a word (the human behind this repository: "I do wish I could close fridge notes
    // that are stale"). Before it goes, the form says which parts close with it and which stay with the sibling who has them.
    if (task.state !== 'done' && isHuman(who)) {
      const box = el('details'); box.className = 'fridge-stale';
      box.append(el('summary', 'Close as stale'));
      const form = el('form');
      const open = parts.filter(p => p.state !== 'done' && !p.owner), held = parts.filter(p => p.state !== 'done' && p.owner);
      // What it closes is only said from a read that came back; without one there is nothing to confirm.
      if (!fridgeFresh) {
        box.append(el('p', 'Its parts couldn’t be read just now, so this can’t say what would close with it. Refresh this note first.', 'fridge-muted'));
        content.append(box);
      } else {
        if (open.length) form.append(el('p', `Closes with it: ${open.map(p => `“${p.title}”`).join(', ')}.`, 'fridge-muted'));
        if (held.length) form.append(el('p', `Stays with whoever has it: ${held.map(p => `${named(p.owner)} has “${p.title}”`).join(', ')}.`, 'fridge-muted'));
        const label = el('label', 'Why is it stale?'); label.htmlFor = 'fridge-stale-why';
        const words = el('textarea'); words.id = 'fridge-stale-why'; words.required = true; words.maxLength = 900; words.rows = 2;
        words.placeholder = 'In a line: what overtook it.';
        const shut = el('button', 'Close as stale'); shut.type = 'submit';
        const actions = el('div', undefined, 'fridge-actions'); actions.append(shut);
        form.append(label, words, el('p', 'It goes to Finished marked “closed as stale”, with your words as the reason.', 'fridge-muted'), actions);
        box.append(form); content.append(box);
        words.addEventListener('input', () => words.setCustomValidity(''));
        form.addEventListener('submit', async e => {
          e.preventDefault();
          if (busy || identity()?.id !== who.id) return;
          const note = words.value.trim();
          if (!note) { words.setCustomValidity('Please leave a short line.'); words.reportValidity(); return; }
          lock(true); message('Saving…');
          try {
            task = await call('retire', { id: task.id, version: task.version, note, parts: open.map(p => ({ id: p.id, version: p.version })) });
            lock(false);
            await load(task.id, 'Closed as stale. Your words are saved as the reason.');
          } catch (err) {
            // Never auto-retry a mutation; the reader refreshes to see what saved.
            lock(false); shut.disabled = true;
            message(`Stopped: ${err.message} Refresh this note to see what saved before trying again.`, true);
          }
        });
      }
    }
    const trail = el('details'); trail.append(el('summary', `The trail · ${events.length} updates`));
    for (const ev of events) {
      const item = el('article'); item.append(el('h4', `${ev.actor} · ${ev.action} · ${date(ev.at)}`), el('p', ev.note, 'fridge-prose')); trail.append(item);
    }
    const ref = el('small', `Note ${task.id} · updated ${date(task.updated_at)}`, 'fridge-muted');
    content.append(trail, ref);
  }
  return {
    open() { if (!identity()) return; if (!dialog.open) dialog.showModal(); load(); },
    openNote(id) { if (!identity()) return; if (!dialog.open) dialog.showModal(); load(id); },
    reset() { generation++; if (dialog.open) dialog.close(); content.replaceChildren(); },
  };
}
