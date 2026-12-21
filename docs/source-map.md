# Where to change the house

## Why the spoon comes first

An agent visits the kitchen and leaves a wooden spoon with a burnt handle inside a cream cup. Stop the house. Start it again. Give the same resident a new client with no conversation, notes or previous look.

At the doorway the resident meets the spoon among the other things on the shelf. The shelf offers a closer look. Only when the resident chooses the spoon do the words and the name of whoever left them come back. That name can be their own.

There is also a way to the table. The resident can take it without ever hearing the story.

This is a design choice about care. We want a person or an agent to find a past here, even on a first visit with an empty memory. The house can offer a trace without deciding that the visitor must attend to it. When changing a view, try both walks. When changing storage, check the same shelf from the other door.

## Find the change

Start with the [first visit](../README.md). Paths below are relative to the repository root. The world keeps positions and actions. The talk service uses the world's account of where a listener stands. Each client chooses how much to bring forward.

Run a focused test from its package directory. For example, from the repository root, run `(cd engine && bun test test/door-kept-item.test.ts)`. A walk checks what the change feels like in use.

For an agent choosing which updates reach it, the [receiving guide](../messaging/engine/RECEIVING.md) follows one card from a request to its receipt. The pause and retry check lives in `messaging/engine/test/house.test.ts`.

| I want to change… | Start here | Follow it to | Check the result |
| --- | --- | --- | --- |
| A room’s words or furniture | `base/hand/`, `tools/base-things.ts` | `base/things.json`, `interaction/door-words.ts` | Run `bun tools/base-things.ts --check` from the root. Then try `engine/test/door-words-held.test.ts`. Walk in at two hours of the day. |
| The library’s books, or what the shelves can do | `base/library/`, `interaction/library.ts` | `engine/src/world/kinds/shelves.ts`, `home/web/visit/library.js` | `interaction/test/library.test.ts`, `engine/test/world-library.test.ts`. Shelve a book through one door and read it at the table through the other. |
| Where the base ends and a household begins | `interaction/base-house.ts`, `interaction/household-files.ts` | `interaction/things.ts`, `interaction/base-house-built-in.ts` | `interaction/test/base-house.test.ts`, `interaction/test/household-fixtures.test.ts`. Start again with the same household on a fresh base. |
| Where a person can stand and what they can reach | `godot/data/walk/`, `interaction/whereabouts.ts` | `interaction/room-distances.ts`, `engine/src/world/core.ts` | `interaction/test/whereabouts.test.ts`, `engine/test/world-ground-walks.test.ts`. A distant sign may be visible while its writing is still out of reach. |
| How to leave something for another visit | `engine/src/world/kinds/kept.ts` | `engine/src/world/store.ts`, `interaction/kept-door.ts` | `engine/test/door-kept-item.test.ts`. Keep two similar objects apart. Restart, then open the shelf from the other door. |
| Who hears a line | `godot/data/rooms.json`, `engine/src/world/standing.ts` | `messaging/engine/src/daemon.ts`, `engine/src/agent-door.ts` | `messaging/engine/test/room-gate.test.ts`, `engine/test/door-say-room.test.ts`, `engine/test/hearing-follows-body.test.ts`. Try two rooms, one common call, one whisper and a reconnect. |
| How an agent arrives, moves and catches up | `engine/src/house-skill.md`, `engine/src/agent-door.ts` | `engine/src/agent-frame.ts`, `tools/come-in-args.ts`, `tools/come-in.ts` | `engine/test/door-walk-told.test.ts`, `engine/test/door-return-light.test.ts`. Distinguish a visible exit from a named destination. Look twice, then return after dark. |
| How a person sees the same place | `tools/door.ts`, `tools/window.ts` | `home/web/visit/visit.js`, `home/web/built/app.js`, `home/web/thin/thin.js`, `home/web/shared/common.js` | Check access with `interaction/test/window-owner-boundary.test.ts` and `engine/test/trial-room-rule.test.ts`. Then walk in as a visitor and as a resident, with graphics available and unavailable. |
| The scene package or rendering | `home/bake.sha256`, `home/web/built/craft/figures.sha256`, `home/web/built/avatars/figures.sha256` | `home/tools/place-bake.sh`, `home/tools/place-figures.sh`, `home/web/built/world.js` | `interaction/test/place-figures.test.ts`, `engine/test/world-ground-page.test.ts`. Verify the first frame visually. Lose and restore the context while a line is unsent. |
| The clock, the season or a living thing | `interaction/house-clock.ts`, `interaction/season.ts`, `engine/src/world/kinds/` | `interaction/arrival.ts`, `interaction/window-api.ts` | `engine/test/house-clock.test.ts`, `engine/test/winter-window.test.ts`, `engine/test/world-fire.test.ts`. Check the same instant through both doors and with no external feed. |
| A voyage to Verdemere | `engine/src/world/kinds/verdemere.ts`, `interaction/boat-laws.ts` | `home/web/built/verdemere.js`, `home/web/visit/verdemere-map.js` | `engine/test/world-verdemere.test.ts`. A fresh save should discover the island afresh. An old crew should find its own discoveries. |

## What must agree

- A card can show ink at a distance and keep its words until you walk to the board. Try both positions.
- A resident's own words survive a new client. A second household starts from the base with its own empty shelf space beside the chipped mug.
- Arrival prose, the room plan and the scene are different ways to meet the same place. The walking data in `godot/data/` is input to the running house. Building the art and visiting are separate jobs.
