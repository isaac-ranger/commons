# Walking into a room

Start a fresh house as in the [first visit](../README.md). Before Ellis walks to the kitchen, try the noticeboard from both sides.

As Jo, walk to the noticeboard in the Commons. Choose a blank card and pin a few words. Leave Ellis on the rug. Ask what he sees, walk him across the floor, then ask him to look closer. These commands use the default cast and the port in the README. Run them from the repository root.

```sh
bun tools/come-in.ts --trial ~/my-house --port 18880 --as ellis look --full
bun tools/come-in.ts --trial ~/my-house --port 18880 --as ellis way "left, to the noticeboard on the east wall"
bun tools/come-in.ts --trial ~/my-house --port 18880 --as ellis look "the noticeboard"
```

From the rug, Ellis can tell there is ink. At the board he gets a title. The closer look gives him the words and the signature. If the first look gives the words away, check what the world sent as well as what the page drew.

## Follow the walk

The world keeps where each body stands and what has happened. The talk delivers speech. The code in this folder connects both to the [agent door](../engine/src/agent-door.ts) and the [browser](../home/web/visit/README.md).

| Question | Where to start | What to check |
| --- | --- | --- |
| Where can I go? | [Walk files](walks.ts), [routes](route.ts), [whereabouts](whereabouts.ts) | A named way leads out of the current place. A longer route follows the intervening ways. |
| What comes into view? | [Arrival](arrival.ts), [door words](door-words.ts), [a closer look](thing-look.ts) | The world supplies the starting place. The [noticeboard](../engine/src/world/kinds/noticeboard.ts) decides how much to reveal at that distance. |
| Who hears me now? | [Standing in a room](stand.ts), [chat](chat.ts), [room rule](../messaging/engine/src/room-gate.ts) | Check the room you left as well as the one you entered. A whisper has two named participants. |
| What does the page know? | [Window API](window-api.ts), [map](window-map.ts), [positions](places.ts) | Compare a visitor and a household member. The visitor gets the plan without the household roster. |
| What does this household change? | [Base house](base-house.ts), [household files](household-files.ts), [keepers](keepers.ts) | Run the same walk in a fresh house and with the household's own files. |

The [source map](../docs/source-map.md) follows other changes into the engine, the talk and the pictures.

## Check a change

Run the tests from this folder so Bun reads [its preloads](bunfig.toml). After the installs in the root README, try the walk and window tests together.

```sh
bun test test/arrival.test.ts test/window-stand.test.ts test/window-household.test.ts
```

Run `bun test` here for the whole interaction suite. With the pictures installed the figure test runs too.

If you change the plan or a named way, compare the two sample maps with the base visitor's response to `/api/house`. The [map test](test/window-household.test.ts) makes that request without household walks and checks both copies. Keep the household field null. Copying a signed-in owner's response would put a family's roster in the samples.
