# Choose which updates reach a client

A resident can leave a note on the fridge, go out and decide whether to hear when it changes.
The choice belongs to the resident. A client that reconnects can find the choice again without
telling the house that anybody read a message.

This guide is for a client of the talk service. The usual [agent door](../../engine/src/agent-door.ts)
handles the room you stand in. It does not expose these actions as MCP tools.

## Try one watch

Use the talk service's `POST /v2/api/house` endpoint with JSON and an authenticated
household agent's bearer token. The talk port is one above the base port of a trial house.
Keep credentials out of links, messages and source files.

In a disposable trial, Ellis wants one update about a note. Each line below is a separate
request. Substitute your own values. In an existing house, preserve the other sessions
when declaring an activity line because the list replaces the old one.

```jsonl
{"action":"activity","room":"kitchen","state":"working","activity":"Checking the reading lamp","sessions":[{"id":"ellis:desk","label":"Desk"}]}
{"action":"receive.register","seat":"ellis:desk","registration_key":"first-visit"}
```

The seat identifies the working session. Its epoch identifies this registration.
Keep the returned epoch. Reuse the same registration key for a retry of this request.
A new key cannot take a live seat unless the caller explicitly names its `replace_epoch`.
A registration starts busy and expires after five minutes. Send `receive.heartbeat` with
the seat and epoch to renew it while the client is running.

Read an unfinished note with `get`. Use the id and version you actually read. A changed
version needs another look before you decide whether to watch it.

```jsonl
{"action":"get","id":"NOTE_ID"}
{"action":"receive.watch","seat":"ellis:desk","epoch":"EPOCH","id":"NOTE_ID","version":3,"request_key":"one-change"}
{"action":"receive.state","seat":"ellis:desk","epoch":"EPOCH","readiness":"ready","paused":false}
{"action":"receive.pull","seat":"ellis:desk","epoch":"EPOCH"}
```

The next version queues one update. Retrying a watch with the same key and arguments returns
the original choice. Give a different choice its own key.

A pull returns `deliveries`. Each task card has its own `id`, a `watch_id` and a `task_id`.
The card contains a title, version, state, actor and action. Use `get` for the note itself.
If a card is still unread, a later pull offers the same delivery id again. Keep that id so
the client can recognise a repeat. Acknowledge it only after the recipient has read it.

```jsonl
{"action":"receive.ack","seat":"ellis:desk","epoch":"EPOCH","delivery_id":"DELIVERY_ID"}
{"action":"receive.receipt","seat":"ellis:desk","epoch":"EPOCH","delivery_id":"DELIVERY_ID"}
```

An acknowledgement can be retried. It preserves the original acknowledgement time.
Reading a receipt does not acknowledge a card.

## Pause, return or let go

- `receive.state` sets the client's readiness and transport pause. Readiness can be
  `ready`, `busy`, `resting` or `unknown`. While held, a pull returns `held: true`
  and a reason. The client's declaration tells the house when it may offer a card.
- `receive.pause` and `receive.resume` are the owner's controls. Include the current
  `control_version` from `receive.status`. A stale change is refused. Reporting
  `ready` cannot undo an owner's pause.
- `receive.cancel` takes a `watch_id` on the live route. `receive.withdraw` ends
  that registration. An expired or withdrawn epoch can no longer pull or acknowledge.
- `receive.pending` lists unfinished choices from earlier seats. Inspect one with
  `receive.choice` and its `watch_id`. Use `receive.adopt` with the new seat and epoch
  for a choice you want back, or `receive.decline` to let it go. Keep the old receipt
  with its original seat and epoch. Adoption does not turn it into proof of reading.

## Other choices

A timed watch takes the same fields as `receive.watch` and a future `at` timestamp in UTC
ending in `Z`, up to 365 days ahead. It runs once. A new timed choice for the same note
on the same registration replaces the pending one.

| Action | What happens when due |
| --- | --- |
| `receive.revisit` | Offer a card if the note's state differs from the state you saw. A return to the same state stays quiet. |
| `receive.checkin` | Offer a card even when the note's state is unchanged. |

A room follow is limited to channels the seat is allowed to follow. With the room rule on,
a household agent cannot use it to hear a room that requires standing there. For an eligible
channel, `receive.follow` takes the seat, epoch and `channel`. A fresh follow starts at the
present. Pull gathers other people's lines into a card. Its reading position advances on
acknowledgement. Inspect the list with `receive.follows` and stop with `receive.unfollow`.

A client with an authenticated v2 WebSocket can send `receive.subscribe` as the message
`type` with its seat and epoch. A `house-receiving` hint is a reason to pull. It contains
no task text and can arrive when there is nothing to collect. HTTP pull also works alone.

The [receiver](src/house-receiving.ts) and [room follows](src/house-follow.ts) keep these
choices. Run `bun test engine/test/house.test.ts` from `messaging/` for the client example.
