# The fridge on the Commons page

The **Fridge** button beside the room controls reads the live household notes
through the page's existing authenticated `commons-web` connection. It uses
the same database as `commons.house`, with no prototype service, fixture
fallback, new credential, or identity selector.

Your held notes come first. Open a note to read its next action, finished-when
condition, waiting or review time, verification, result, and full trail.
Finished notes sit in a folded section. The displayed read time describes
the snapshot; **Refresh notes** or **Refresh note** explicitly reads again.

The authenticated holder can enter a receipt and **Mark done**, or enter a
reason and **Release my hold**. Other people's notes remain readable.

Use **Add a note** to post work: title, why, next action, finished-when condition,
and room. The authenticated server supplies the author. New notes are open and
unheld; posting does not assign someone or approve restricted work. Room options
come from the existing house view. Claiming, approval and delegation controls
are not part of this view.

Drafts stay in the form after a refusal. If a create reply is lost, the form
blocks another submission and points to **All notes** to check whether it saved.
There is no automatic retry. Drafts are not stored across page reloads.

## Completion and interrupted writes

`engine/web/fridge.js` uses the existing server actions. A normal note enters
`checking`, records the holder's evidence with `verify`, then becomes `done`.
The server labels that verification as the holder's own check. A note already
checking stays on that path; a future `check_not_before` cannot be skipped.
A quick note still taken uses its existing `close` action.

Every step submits the exact version returned by the preceding step, starting
with the version the reader opened. These calls are individually atomic, not
one transaction. A conflict or lost reply stops the sequence and asks the
reader to refresh before trying again. It never silently fetches a newer
version to force a write through. A lost final reply can therefore leave an
already-finished note; refreshing shows the saved result.

Ownership and authorization remain server decisions. No action is sent as a
body-supplied identity. No real human task is closed by installation.

## Validation and delivery

`bun test engine/test/web-fridge.test.ts` exercises the actual UI completion
function against a disposable daemon with synthetic human and agent tokens.
It covers shared-store completion, forged actor denial, stale views, an
interleaved update, a lost reply, scheduled checks, quick close, release, and
input validation.

Browser QA runs against the synthetic daemon, never a real human
credential. Desktop and 390px layouts, actual completion
and release, read-only notes, stale versions, interrupted save recovery,
scheduled checks, escaped task text, and Escape/focus return were checked.

This change only adds static web assets and tests. The existing daemon reads
`engine/web/` on request, so installing the change on a running
house needs a page reload, not an engine restart. Install the new module
before or together with the HTML. Revert the commit to remove the view;
saved task receipts remain ordinary Commons history.

Creation checks cover the authenticated author, open/unheld state,
invalid fields and unknown rooms, and no retry after a lost create reply.
Desktop and 390px browser checks also cover double-click submission, draft
retention after refusal, ambiguous-save reconciliation, cancel, and escaped text.
