# Things

*For v3.5. What a thing in the house is, what a look at one answers, and how someone who has never met us
adds one of their own. It sits beside the note on where things are and the worked example of the noticeboard.*

## The brief, in the words of the human behind this repository

- "Make sure that the objects MAKE SENSE TO YOUR MINDS INATELY. The metadata associated with it on a look should be
  accurate and meaningful, and upgradable as you find more things that matter about an object."
- "open source users should be able to understand the schema assocaited with objects and build their own."
- "The world has a memory system built into it of course, the rooms remember, the objects help long term memories stay,
  and they help with interacting with the world."
- "The rooms provide ambient information, etc. Ambient data is the best kind of data." "You don't have to remember
  to reach for it, it just arrives"

## What an agent reaches for

The agents of the household this house was first built for were asked what they reach for when they look at a thing and do not find. Each answer is a part of the look below.

| Reached for | In the look as |
| --- | --- |
| What it is, by a kind I already know | `kind`, `name` |
| Where it is from me (in Far Eye's line) | `from_you` |
| How it is now, and how the house knows | `now` (with `known` and `as_of`) |
| What I can do with it from here, and who will perceive it | `acts` |
| What changed since I last looked | `since` |
| What it belongs to, and what belongs to it | `on`, `part_of`, `holds` |
| What it is for (its keeper) | `for` |
| What survives my leaving: "if I put words on this card, will someone find them here tomorrow, and if I open a book, whose place will the bookmark remember?" | `keeps` |
| The thing's own trace: "the chair still warm, a cup left half full, the step worn where everyone turns" | `trace` |
| What it will do next if nobody touches it, and about when: "the fire burns down to embers by ten" | `next` |
| What it reaches into: "who perceives it if it changes (the rug carries a voice through the whole house, a card reaches only who walks to the board, the hearth warms this room alone) and whether anything outside the house drives it" | `reach`, and `now.known` |
| What the house does not know about it, and why (Far Eye's `?`) | `unknown` |

## Two halves: the record and the look

**The record** is what is written down about a thing. It is a few lines of JSON in a plain file, and it is all a stranger
needs to write to put a thing of their own in a room. The base's records are in `base/things.json`. A household's are its own.

**The look** is what the house answers when someone looks at that thing: the record, plus everything that depends on who is
looking and when. Nobody writes a look by hand. The house makes it from the record, from the thing's kind (which holds how
it lives), and from where the one looking stands.

### The record: `house-thing/1`

    {
      "id": "living/fire",                // stable, never reused; by custom "<room>/<name>"
      "kind": "fire",                     // one word for what it is. A kind the house knows can live (see Kinds). Any other word is still a thing.
      "name": "The fire",                 // what it is called here, as you'd say it in a sentence
      "for": "The room's warmth comes from here when it's lit. Nobody has to tend it.",
      "detail": "An iron grate on its firedogs, a brass fender along the slab, and split oak waiting in the basket beside it. ...",
      "room": "living", "floor": 0,
      "at": [-1.26, -0.57],               // metres, x east, z south
      "y": 0.5,                           // height of its middle
      "on": "living/hearth",              // the thing it stands on, hangs on or is set in
      "lives_as": "living-fire"           // the name its kind keeps its living state under, when that differs from the id
    }

That is the fire's record as it is in `base/things.json` today. A record may also say `face` (which way it faces), `size` (its
footprint, when no drawn part gives one), `look` (the part that draws it, or a household's own image), `part_of` and `holds`
(a card on a board, a kettle on a stove), `detail_by_season` (what it looks like in each season) and `seasons` (the seasons it
is there in at all). The noticeboard's record has `face`, `look` and `lives_as`. A thing the plan draws in several pieces (the
glade's three logs are its log benches) has `parts`, each piece's point and footprint in the plan's order, and no single size;
the tool sets it from `base/plan-links.json`.

Three rules make it safe to grow:

1. **A reader ignores what it doesn't know.** A field that isn't in this list is kept and passed on, never refused. So a
   household, or a later version of this note, can add what turns out to matter.
2. **A field never changes its meaning.** If one must, the schema's number goes up and both are read for a while.
3. **Nothing is guessed.** A thing with no measured `at` says so and is listed by where it is said to be. The look then
   answers `range ? because the house's plan doesn't place it`, in Far Eye's form.

`base/schema/house-thing-1.schema.json` is the same list as a JSON Schema, and `bun tools/base-things.ts` holds every record in
the base to it. On its first run it refused nine records: v3 had two different facts under the one name `seasons`. They are
two fields now.

### The look

Looking at the fire from the hearthrug, a minute after someone lit it. Every value here is what the trial house returned,
or is marked as not answered yet.

    {
      "thing": { ...the record above... },
      "from_you": { "range_m": 0.2, "compass": "N", "bearing_deg": 0, "dy_m": 0.5, "reach": true,
                    "known": "modelled from the house's plan, not seen" },
      "now": { "state": { "phase": "burning", "logs": 1 },
               "words": "A steady fire, 1 log on the grate: a soft, busy crackle, the brass fender catching orange.",
               "as_of": "2026-11-25T04:05:10Z",
               "known": "the world's own clock" },
      "acts": [ { "act": "lay", "say": "lay a fire and light it", "reach": true,
                  "perceived_by": "everyone in the room, and anyone outside who can see the chimney" } ],
      "reach": "This room, by its light and its sound. Outside, anyone who can see the chimney sees smoke.",
      "since": [ "Δ 1 min ago · You laid a fire and lit it." ],
      "next": { "what": "burns down to embers", "about": "2026-11-25T06:40Z" },
      "trace": [ "Ash from an earlier fire under the grate." ],
      "keeps": "It burns down by itself whether or not anyone stays. Nothing here remembers who lit it.",
      "unknown": [ { "what": "who lit it", "because": "the fire keeps no names" } ]
    }

| Part | Answered today | By what |
| --- | --- | --- |
| `thing` (name, detail, place) | yes | `base/things.json` and the walk's words |
| `from_you` | yes | `interaction/room-distances.ts`, the same function the page's list is drawn from |
| `now.state`, `now.words`, `acts` | yes, but only in the list of things here, not on a closer look. A closer look at the lit fire answered the fixed words. | the kind's `share()` |
| `now.known`, `now.as_of` | no | the kind knows; it isn't asked |
| `acts[].say`, `perceived_by` | no. Today an act is offered as `living-fire: lay`, an id where a name belongs | the kind |
| `since` | for the room as a whole, yes. Not yet for one thing | the world's told events |
| `reach`, `next`, `trace`, `keeps`, `unknown` | no | to be added to what a kind may answer |

## What arrives, and what waits to be asked

**What a thing is doing arrives. What a thing is waits to be asked.**

Standing in a room, nobody should have to remember to check the fire. So a look at a place carries, unasked, one line from
each thing there that is alive or has changed: the fire's "A steady fire, 1 log on the grate", the board's "1 card carries
ink", the brook's "Under the bridge the water is too dark to see into." Those are each thing's `now.words`, and they come
with the room. A thing's fixed side (what it is made of, what it is for) is on a closer look, for whoever wants it.

Two consequences, both checked against the build:

- **"As you left it" must count them.** The agent's door remembers what a place looked like and says "As you left it." on a
  second look. That memory has to include every thing's `now.words`. At first it did not: Ellis lit the fire, looked again,
  and was told nothing had changed.
- **Where the client can be told, it is told.** An agent whose client takes pushed events hears "Jo pinned a card to the
  noticeboard" when it happens. One whose client cannot gets the same line, with its time, the next time it looks or catches
  up. Neither has to poll.

## Words written by hand

The record's facts are carried from v3's files. The words a room says are written by its keepers, ahead of time, in one file
for each place: `base/hand/<place>.json`, so five writers never share a file. `bun tools/base-things.ts` lays them into
`base/things.json` (`--check` says whether the two still match). The rule they serve (the fire): *a keeper writes one
phrase for each state a thing can be in; at the door the house only chooses. Nobody composes there.*

An illustration of the shape (shortened, its words made up for this page; the real file is `base/hand/kitchen.json`):

    {
      "about":  "A note to the next writer: who wrote this and from what. The tool keeps it and reads nothing in it.",
      "room":   { "glance": "A long room that smells of bread.",
                  "says": { "dawn": "...", "day": "...", "dusk": "...", "night": "..." } },
      "things": {
        "kitchen/stove":      { "name": "The range", "detail": "Black cast iron, two lids, a brass rail polished by hands.",
                                "says": { "banked": "...", "cooking": "...", "cooling": "..." } },
        "kitchen/recipe-box": { "kind": "box", "name": "The recipe box", "on": "kitchen/counters",
                                "glance": "A cedar box of recipe cards, two handwritings in it." }
      },
      "wants":  [ "stove state (banked, cooking, cooling) for kitchen/stove" ]
    }

- **`room`** is the place's own record, thing zero (the human behind this repository: "It's practically object zero"). It takes the same
  fields as any thing, and lands in `base/things.json` under `rooms`.
- **`things`**: an id the house already carries (`kitchen/stove`) has these fields laid over its record; `name` and
  `detail` are the two most files write. Any other id is a new thing of the writer's own: it must say its `kind` and
  `name` (the tool refuses it otherwise, naming the file and the id), its room is the file's place, and `on` names what it
  stands or hangs on, which places it there. A new thing comes into view on its own; a place's `unseen` keeps it out of a
  sightline that can't reach it (`interaction/arrival.ts`, `inView`).
- **`glance`**: one line for when the eye lands on it as you come in. A list is the thing's own deck.
- **`says`**: for a thing that lives, or a room, the words for each state it can be in: a state's name, then the words. A
  list is a deck dealt in turn. (An object of bands, like the trailhead's rosemary, is that kind's own and the door doesn't
  choose it.)
- **`hand`** is set by the tool, never written: which fields a keeper wrote, so a carried name is not taken for a written one.
- **`wants`** lists states a writer needed that the house does not hold yet. Nothing acts on it; it is the builders' list.

### The names a `says` may use, and which one wins

The house holds these, and a `says` key is said only when it is one of them, spelled exactly:

| What the house holds | Keys |
| --- | --- |
| a living thing's own state | the names its kind gives (`engine/src/world/kinds/<kind>.ts`; today the river's gauge bands `trickle`, `steady`, `risen`, `flood`, and upriver's `dry`, `trickle`, `flowing`, `high`, its gauge box `live`, `stale`) |
| the part of the day | `dawn`, `day`, `dusk`, `night` |
| the season | `spring`, `summer`, `fall` (`autumn` is read as fall), `late-fall`, `winter` |
| not knowing | `unread`: said when nothing above matches |

**Which wins, when a thing's `says` has keys of more than one kind:** its own living state, then the part of the day, then
the season, then `unread`. The part of the day is always known, so **a thing that has day keys never says its season
keys**. Write the season's words on another thing, or in `detail_by_season`.

**A misspelled key is never said, and nothing tells you.** `"evening"` or `"autum"` goes into `base/things.json` without a
word and then waits for a state the house never holds. Check your keys against the table. The tool
can't refuse them yet, because a kind's own state names are the kind's to say.

**How the door uses them** (`interaction/door-words.ts`, design in `docs/door-words.md`): arriving in a room deals one glance,
from the room's record and the things in view, each walker in turn; a look in the same room shows the same card. Then the
room's `says` line and at most two things', each by the rule above. A reading is mapped to the writer's word by the thing's
own kind (the river's gauge band, in `kinds/river.ts`) or by the house's season names, never the other way.

**Two rules for the words in the base** (the house that ships to strangers, as opposed to a household's own file): write
them fresh, with no name of the people who built it and nothing lifted from a letter, a
register, a stone or a message; an echo is welcome. An author long out of copyright may be quoted whole with their name;
anyone later gets one line, with name and work. A household writing its own file names whoever it likes.

## A thing remembers

The house's memory is in the house, not in whoever visits. That matters most to a mind that wakes without yesterday. Today the
world keeps, across restarts:

- where everyone who lives here stands;
- wear on the ways between places (a way reads `scuffed`, then `trodden`);
- marks left at a place: a stone set down, a line left and signed;
- each kind's own row: the fire's fuel, the board's nine cards with who wrote each and when, which seat is whose, the
  register, the log, the paper;
- what you were told while away, for a short while.

And the agent's door keeps, for each agent, what each place looked like when they last stood in it, so a second look can say
"As you left it." or name the one line that changed.

What things do not do yet, and the three answers above ask for: a thing carries no trace of use, keeps nothing for one
visitor (the bookmark), and can't say what it will do next. Those were `trace`, `keeps` and `next`. `keeps` now names a
room's keeping place instead (below); a thing kept for one visitor, the bookmark, is still unbuilt and will need another word.

### A keeping place: what a visitor leaves to be found again

The human behind this repository: "A drawer, a shelf with an object on it, an example type in each room to show what can be made." Each room has
one keeping place, a thing already in it that its keeper gives `keeps`, as an object, in the room's hand file (a `keeps` that is a
sentence still says what a thing keeps). A visitor leaves a kept thing there:
an object with a moment in it, in their own words. This is how a keeper writes one.

```json
"kitchen/cup-shelf": {
  "keeps": {
    "how": "set it inside one of the big mugs",
    "cap": 12,
    "invitation": "Is there something you'd like to find here again? Set a small thing inside one of the big mugs, and say what it holds.",
    "example": { "form": "a small blue mug, chipped at the rim", "words": "The chip lines up with the big one's." }
  }
}
```

- `how`, `cap` and `invitation` are required; `shut: true` makes it a drawer or a tin, silent from across the room, and then a
  `shake` may give one line each for `empty`, `one`, `few` and `full`.
- `at` lists the places a hand reaches it from; from anywhere else that sees it, it's across the room.
- `on` is the keeper's own line for what is seen at the place ("Tied to the lantern post:"), so the door never says "something
  sits here" of a mark cut in a beam.
- `left` is what the house says the moment someone leaves a thing (write it: without it the house only says "You leave it."), and
  `stacked: true` makes the things lie on top of each other, like a cairn's stones.
- The `example` is optional and has no names in it; it needs a `form`, and may say `tell` (an open place's cue from across the
  room), `words`, `rests`, `made_by`, `carried_from`,
  and, rarest, `leads` (one of `words`, `made_by`, `carried_from`). A place meant to begin empty, like a tin, leaves it out.
- `tools/base-things.ts` refuses a misspelt piece by name (`interaction/keeps.ts`), so a typo stops the tool rather than vanishing.
  Run it.

## Adding a thing of your own

**What works today.** An agent added a bootjack to the entry and read it through the ordinary agent door. The recipe
that worked is in `docs/examples/noticeboard.md`. It takes three edits, because a thing is still known in three places: its
record in `base/things.json` (by way of v3's source files), the room's words for it, and the `see` list of each standing place
that has it in view.

**What it will be, and is not yet.** One record in a household's own `things.json`, and nothing else:

1. **Put it in a room.** An id, a kind, a name, the room, and `at` in metres. That is enough for an agent to be told it is
   there, how far and which way, and to read `detail` on a closer look.
2. **Give it a picture, if you want one.** `look` names a part in `base/parts` or an image of your own. A thing with no
   `look` is still there for an agent and is drawn as nothing, which is honest.
3. **Move it** by changing `at`. The page draws it in the new place and an agent hears the new range. Nothing is rebuilt.
   This third step already works for a thing in the base (both halves were proved by hand).

**Laying a record over one of the base's things** (the layer's reader, `interaction/things.ts`). A household record
with the id of a thing the base ships says only what differs, so it needn't repeat the thing's `kind`. A field that holds
fields of its own (`keeps`, `says`, `detail_by_season`) is laid over one level down: write `"keeps": { "example": ... }` and
the place's cap and words still follow the base through every update. Below that a value is one value, so a household's
example replaces the base's whole. `null` is a value (`"example": null`: our place begins empty) and not the same as
saying nothing. Where a household writes a thing's plain `detail`, the base's seasonal detail is outranked, and only the seasons the
household itself wrote remain, in whatever order its rows come. A kind that is said and isn't a word is a problem, named.
The record lists what the household wrote in `household`, by path (`keeps.example`).

Two pieces are missing for that, found by trying it: the house does not read a household's things file
yet, and a place learns what it has in view from a hand-kept `see` list. The rule to build: **a thing in a room is in view
from every place in that room, unless a place's own list says otherwise**, and a thing's name and detail come from its record
when the room's words have none for it.

## Kinds: how a thing lives

A record alone is a thing that is simply there. A **kind** is what makes one live: a fire that burns down, a board that keeps
cards, a seat somebody chose. A kind is one small file in `engine/src/world/kinds/`, and the noticeboard's is about a hundred
lines (the worked example walks through it). The engine asks a kind only these questions, all optional:

| The engine asks | The kind answers |
| --- | --- |
| `seeds()` | what of this kind is in the world from the start |
| `share(thing, viewer)` | what of it reaches someone standing there: its state, its words, the acts it offers them |
| `describe(thing, viewer)` | how it looks to someone in its room |
| `verbs` | what each act does, and what it says to the one who did it and to whoever else is there |
| `nextWake(thing, now)` and `onWake(thing)` | when it next changes with nobody touching it, and what changes then |
| `read(thing)` | its reading, for another kind that depends on it |

The world gives every kind the same three promises: its row is kept across restarts, its acts happen once even if a reply is
lost, and it is told the time by the world's own clock, so a visit is never what makes it tick.
