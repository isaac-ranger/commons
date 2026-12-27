# The door's words: dealing a glance, choosing among says

Design, for pushback before anyone builds.

What this is for. The rule: *"Words are written ahead of time by a keeper, one phrase for each
state a thing can be in. At the door the house only chooses. Nobody composes there."* The words are in (`base/hand`, 127
glances, 26 things with `says`, 15 `wants`). Nothing reads them at a door yet: only a closer look shows a glance
(`interaction/thing-look.ts`).

## What a door gets, in one place

One function, `interaction/door-words.ts`, called from `arrive()` (`interaction/arrival.ts`), so the person's page
(`/api/look`) and the agent's door (`renderArrivingFrame`) say the same words. The page and the agent may lay them out
differently; neither chooses.

```
doorWords({ room, at, walker, now, held }) -> {
  glance: { id, words } | null,          // at most one, on an arrival into the room (not on a step inside it)
  now:    [{ id, state, words }],          // each thing in view whose state the house holds and whose says has words for it
}
```

## The glance

- **When:** on arriving in a room from outside it. A step between places in one room deals nothing new.
- **A turn moves only on a real arrival, never on a look**. The page's `/api/look` is `say(arrive())` and
  the page looks again every 15 s and after every act; if dealing moved the turn, an open tab would spend a room's
  glances with nobody reading. So the walker's store keeps the card dealt and the room it was dealt for: a look in the
  same room shows the same card again; only arriving in a different room than the one last dealt for deals the next.
- **Shown where its thing is**: the card is kept for the room, and
  shown only at a place where its source (the room's own record, or a thing in view there) can be seen. A room of
  several places had kept the first place's card for all of them: the tributary's road bridge was told at the crossing
  above the lake. Walking back to where the thing is in view shows the card again; a return that heard it there before
  isn't told it twice.
- **Which:** from the room's own record (thing zero, `base/hand/<place>.json` `room`) and the things in this room that
  have a `glance` and are in view from where you arrive. Each walker keeps
  their own turn per room: a glance is not dealt again to you until every other glance in that room has had its turn.
  A thing whose `glance` is a list deals its own lines in turn the same way.
- **Kept where:** with the walker in the world, so a page and a door for the same person agree and a restart does not
  reset it; not in the agent door's local state file. (Where exactly in the world's walker store is still to read.)
- **A visitor** (no body kept between visits): the deck starts fresh each visit. That is fine.

## Choosing among says

- **The house only chooses.** `held` is what the house holds now, each with its time: the sky's part of the day
  (`sun.ts` `phaseOf`: day, dusk, night), the season (`season.ts` `seasonOf`), and the live kinds' own states where a
  thing `lives_as` one. A thing (the room record included: most
  day-part words are the room's own) is said only when its state is held **and** its `says` has a key for that state.
- **Unknown says nothing.** No held state, no line. A `says` that has an `unread` key is the one exception: the keeper
  wrote words for not knowing, and the house uses them when the reading is missing or stale.
- **How many speak:** the room's own line, then at most two things,
  in the order `arrival.in_view` gives them (nearest first). The river at night would otherwise say five lines before
  anything alive. A closer look at any thing still gives its own line; the cap is only for the door.
- **A list** is a deck dealt in turn (same turn rule as the glance, per walker). **An object** is bands of a reading:
  the house picks the band its number falls in (the trailhead's rosemary).
- **Dawn is held already.** `phaseOf` has three phases, but `sun.ts` tells a morning twilight from an evening one by the
  sun's bearing (`lightWords`, line 66: east of south is dawn). The chooser uses that, so the five room records with a
  `dawn` key (commons, kitchen, lookout, observatory, river) get their dawn words.

## The wants, joined or not (`wants` in 15 of the 27 places)

| Joined now (the house already holds it) | Waits (the house doesn't hold it yet) |
|---|---|
| sky part of day: commons oculus, glade lanterns, kitchen light, lighthouse lanterns, lookout, observatory, river | river and upriver gauge bands (island.ts writes `world/live/upriver.json`: next, it is nearly held) |
| season: glade trees | coastal visibility, surf, sea state (weather service) |
| held already, to join right after: the lookout catwalk's wind bands (`engine/src/world/kinds/wind.ts`), the roof's rain (the hammock already reads real rain) | |
| | kettle, stove, table company, cat on the hearthrug, oars, the field's flock, the grounds lantern's lit state, the veranda rain setting, the scaffold's last timber |

Anything in the right column says nothing at the door until it is held. That is correct, not a gap to paper over.

## What it is not

- Not composing: no sentence is built from parts at the door. A chosen line goes out whole as its keeper wrote it.
- Not the whole look: the door still says what is alive, who is here, what is waiting, what moved (the rule's test for a
  line: is it now, is it here, did it move, could I act on it or be asked about it). A glance and the says lines are
  the room's own voice, one glance and only the `says` lines whose state is held.

## Found while reading, for the stranger's house

`sun.ts` has the house's latitude and longitude written in; `season.ts` reads a hand file under the household's own
path; the time zone is hand-written in seven places. A stranger's house needs each from its
own `house.json`.

## Found by the count, before building

- **What counts as in view is `arrival.in_view`, plus the room record.** An earlier count said 36 of 127 glances
  were in no `see` list and so would never be dealt, but `inView()` (`interaction/arrival.ts`
  491-494) already admits a new `base/hand` or household thing that no list names, unless a place's `unseen` says
  otherwise. So the count was wrong in effect, and `in_view` keeps sightlines honest (a star chart inside the boathouse is
  not dealt from across the river). Anything left over is an old export-id mismatch, for the label pass.
- A band's name can differ between reader and writer: the river gauge's 2-30 cfs is `low` in `waterside.ts` and `steady`
  in `base/hand/river.json`. The chooser maps a reading to the writer's key, never the reverse.

## Built, and the open seam

- **Built:** `interaction/door-words.ts`: `doorWords({ room, inView, records, held, last })`
  returns `{ glance, now, deal }`; `dayPartAt(ms)` and `heldAt(ms, states)` give what the house's clocks hold. Pure and not yet
  called.
- **Open: where a walker's deal is kept.** The world's `State` holds bodies, calls and closed rooms, nothing else per walker.
  The page runs `arrive()` in the window server, the agent's door in its own process over HTTP, so a deal both agree on has
  to live in the world server. Two shapes: (a) a file beside the store, as marks and the cat keep theirs (`WorldStore.file`),
  written under the store's lock, read and written through one authenticated world route for the caller's own walker; or
  (b) a column on the walker's row in the engine's store. Either way the deal is the walker's own and nobody else's to read.

## Wired through the agent's door, and what the house holds

- **The agent's door calls it.** `engine/src/agent-door.ts` asks `doorWords()` on every look, on a walk's arrival and for
  the still picture, and the frame prints what comes back. The walker's deal is kept in the door's own state file
  (`door_deal`), written only once the look was shown. The page doesn't deal yet, so the question above of a deal both
  doors agree on is still open; it closes when the look is answered in the house.
- **The world says what its living things hold, where you stand.** The intent `holds` answers `{ ok, states }`: record id to
  the writer's key. `states` is gathered from the living kinds: a kind that speaks for a record adds
  `holds(e, viewer, ctx) → { "<record id>": "<the writer's key>" }` (`Kind.holds`, `engine/src/world/core.ts`), a pure read.
  The kind maps its reading to the writer's key, never the reverse, as above. A kind that fails is left out and logged.
- **What leaves the world is what the walker may see** (`WorldCore.holdsFor`; a table in use is a fact
  about its room). Nobody without a body is answered. Only things in the walker's own room are asked, and kinds seen beyond
  their room (`beyondItsRoom`), which say themselves what reaches whom: a feed that speaks for several places (the fog, the
  river's gauge) is such a kind. Of what they answer, only the walker's own room's record and the things in view from their
  place are told, by the list an arrival there has (`inViewAt`, `interaction/arrival.ts`).
- **The hour stays the door's clock's, and one look is of one moment.** The part of the day and the season are chosen for
  the instant the arrival was made at (`Arrival.made_at`), the one its first sentence is told by, so one look never tells
  two hours, and a walk's last line is of the moment it arrived. When the look is answered in the house, that clock is the
  house's for both.
- **Not known is said, never filled in.** If the read fails, is refused, isn't an answer, takes longer than the door's
  deadline for it (`HOLDS_DEADLINE_MS`, 1.5 s; no other intent has one), or the world is too old to have the question, the
  look or walk that asked still happens; no living state is held, so a keeper's `unread` words are what
  the door says; and the look's facts carry `door_words.living: "unread"` (`"read"` when the world answered).
- **At the eastern field**, the flock at the walker's place chooses the room's line for foraging, wheeling, roosting
  or sheltering. A quiet, gone or unseen flock adds no bird line. The river and fog likewise speak from their own readings.
- **Words that wait on a state nobody holds yet** stay unread and are not an error: the kitchen's stove and kettle, the
  scaffold's `still` and `today`, the after-rain room's rain. Each needs a living thing first.

## What you feel on a step

A keeper can give one crossing a short line. Put a `footfall` on each end in the walk files.
Name each end with a distinct `mark`. The place you step **into** chooses its words by
the mark you came from. For example, the veranda can say what the first dry board feels like.

```json
{
  "rain-court": { "footfall": { "mark": "rain-stones" } },
  "veranda": {
    "footfall": {
      "mark": "rain-eaves",
      "from": {
        "rain-stones": { "says": "A dark heel on the first board. Half a heel on the next.", "wets_sole": true }
      }
    }
  }
}
```

These are fields on existing places. Keep each line to 160 characters or fewer. A household can
put `footfall: null` on either end to quiet it. A household that changes a place's plain words
also writes its own footfall if it wants one. Repeating the base words leaves the step alone.

Only the walker gets the line, once on a confirmed step. A longer walk still gives a room
one telling. Steps passed over by name can change what you carry. Looking again adds nothing.
The walker’s door keeps a movement revision and times. Another door moving the body breaks the sequence.

In After Rain the court is wet in the room's own weather. The winter gesture that catches a drop
sets `catch_drop: true` on the act. The next step's `with_drop` line takes precedence over
`with_wet_sole`, then `says`. A crossing with `carry: true` inside the room can keep both traces
for another step. The drop lasts up to 45 seconds in winter and stays inside. A wet sole lasts up to
a minute and can sound once on the other side. Neither clock starts over on the way.
A `leaving` step hushes an immediate `entering` step back for 30 seconds.

The tests in `engine/test/footfall.test.ts` walk both ways and try a household with different words.
