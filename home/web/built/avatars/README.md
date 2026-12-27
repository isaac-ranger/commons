# Figures for the page's people

`bodies.js` gives each person on the page one body, kept while the page is open. Every body answers the same four calls,
`idle`, `move`, `settle` and `lookAt`, whatever it is made of. With no figure, a body is the
peg the page has always drawn.

## Where figures come from

Open **Avatar** in Built or Visit to choose from six figures. A choice belongs to the person who made it. The
world saves it, so it follows them between rooms, browsers and visits. **Use my default** clears that choice.
If a household gives you your own figure, that is your default. Everyone else, people and agents alike, wears
Green knit until they pick.

- `avatars/bodies.json` names the six figures in `generic` and describes them in `figures`. The thumbnails live in
  `avatars/thumbs/`. The starter places the archive named by `avatars/figures.sha256` alongside the catalog.
- `avatars/household/bodies.json` can supply extra figures or replace records by id. A figure named for a person
  belongs to them. A household's own `generic` list replaces the shared list for both the picker and the world.
  `defaultSlots` names the default. A household can name its own there; one that offers a list without the default
  in it, and names none, leaves people as their light and their name until they pick.
  Saved choices outside that list stay in storage and become usable again when the figure returns.

The page reads both catalogs when it opens. The world reads the household's `avatars/bodies.json` beside
its house file. When preparing a household, give the page and the world the same catalog. Put a figure's
`.glb`, `.vrm`, thumbnail and motion files beside the catalog that names them, keeping their relative paths.

## Packing a household's figures

Keep the full models in a separate archive. To pack a folder of figures for `home/tools/place-figures.sh`:

    tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -cf figures.tar -C FOLDER a.glb b.glb
    sha256sum figures.tar        # name it <sha256>.tar in the store and write the sha256 to avatars/figures.sha256

## A figure's record

```json
"figure-id": { "file": "x.glb", "kind": "skeletal", "height": 1.75, "facing": 0,
               "clips": { "idle": "Idle", "walk": "Casual_Walk_inplace", "sit": "Chair_Sit_Idle_M", "lie": "Sleep_Normally" },
               "head": "head", "stride": 1.4 }
"ellis":     { "file": "stones.glb", "kind": "procedural", "height": 1.0,
               "lean": ["stone-1", "stone-2", "stone-3"], "glow": "core", "leanMost": 9 }
```

- `kind`: `skeletal` (a skeleton and clips, played through an AnimationMixer), `procedural` (no skeleton assumed), `shape` or
  `circles` (a second self, below).
- `height`: metres, feet to crown. The figure is scaled to it and stood on the ground at its own middle.
- `facing`: degrees to turn the figure so it faces +Z. A VRM 0.x or a Blender export facing -Z says `180`.
- `clips`: which clip is which. A clip left out is found by its name: one called just `Idle`, `Walk`, `Sit` and so on, else
  one whose name says that verb and no other (Mixamo's `Chair_Sit_Idle_M` is a sit). A posture's clip loops, as a seated
  or sleeping idle breathes. A posture with no clip rests in `idle`.
- `once`: the verbs whose clips are a way into a pose (stand to sit), played once and held on the last frame.
- `clips.sit` may list several sits (`["Sit_Cross_Legged", "Sitting_Answering_Questions"]`). Each is measured once for the
  seat height it was made for (where it rests the hips), and a body sits in the one made nearest its seat's height.
- `head`: the node turned by `lookAt`. Without one, a VRM's humanoid head is used, then any bone named like a head.
- `stride`: the walking speed (m/s) that the walk clip was made at. The clip is played faster or slower to match.
- `lean`: the parts that lean toward what the body looks at, from the ground up; each leans further than the one under it,
  about the figure's own origin, so model a stack standing on its origin. `leanMost` is the top's angle in degrees.
- `leanAs`: `"one"` leans every `lean` part by the same angle, as one piece; otherwise each leans further than the one under it.
- `leanFrom`: a part that stays put; the lean pivots on the middle of its top (a base stone flat on the ground).
- `glowColor`, `glowStrength`: the glow part's own colour and strength, when the file's are wrong for the page.
- `veil`: a dark disc held in an opening (a hood), thick from across the room and gone up close: `{ "bone": "mixamorig:Head",
  "offset": [0, 0.12, 0.1], "size": 0.26, "near": 2, "far": 6 }` (metres from the eye). Model the face lit; the page does the dark.
- `carry`: parts that move with a leaning part rather than lean on their own, `{ "hand-left": "stone-3" }`.
- `hat`: a part worn in some places and set down in others: `{ "part": "hat", "on": "stone-5", "wornIn": ["workshop"],
  "held": "hand-right" }`. It is worn out of doors and in the rooms `wornIn` names, riding the `on` part through a lean; anywhere
  else it rests on the ground beside the figure (`beside`, `[x, z]` metres in the figure's own frame, if the default spot is
  wrong), or with `"off": "peg"` on a peg on the wall beside the room's nearest doorway, crown to the room. On the way somewhere
  it is off, it goes in the `held` part's hand, or stays on if there is none; walking about one room leaves it on its peg.
- `motion`: a file beside the figure with how a stack of stones walks (`stone-1` to `stone-5`, with `hand-left`, `hand-right` and
  the glow part): a shuffle for a way under 1.5 m, the Slinky for longer, a settle when it stops, a figure's own pace, and a small
  turn now and then at rest.
- `glow`: a part whose emissive light breathes.
- `light`: a figure's own light, hung by the page because a texture can't glow: `{ "bone": "mixamorig:Head", "offset":
  [0, 0.1, 0.15], "color": "#3fe0cf", "size": 0.35 }`. The offset is metres in the figure's frame as it was made (y up, z the
  way it faces), carried with the bone as it turns. It is faint by day and comes up at dusk (a lamp: the bulb under the
  shade, hue 175).

## What decides what

The world says where each body is; the page walks it there and faces it the way it goes. At rest, a body takes its place's own `posture`
from the walk file (`"lie"`, `"crouch"`; anything else stands), and anyone asleep lies down. Sitting needs a seat: a place
that says `"sit"` lists them, read off the room's own build, and the first to arrive takes the first; past the last seat,
or with none listed, a body stands rather than sit on air.

```json
"table": { "posture": "sit", "seats": [ { "at": [7.22, -0.65], "face": 90 }, { "at": [8.82, -0.55], "face": 270 } ] }
```

A place that says sit may also list `stands` in the same shape: where someone who can't sit (a stack of stones) stands at it,
in turn. Only a figure that can sit takes a seat.

For a standing place with a particular footing, set `"posture": "stand"` and list its `stands` in the same way.
The first awake visitor takes the first mark, facing its `face`. The two ends of the living room hearth have
one mark apiece on the granite. The third coordinate in the place's `at` is 0.05 of a 3.6 m storey, or 18 cm.
Give bends on the way back down an explicit height in metres so the walk returns to the floor.
Extra visitors and anyone lying down use the open floor beside the step.

`at` is the seat's middle on the plan (x, z); `face` is the way a sitter faces, in degrees (0 toward +z, 90 toward +x). A
seated skeleton slides so its hips, not its feet, are over the seat (`hips` in a figure's record names the bone if it isn't
called Hips), and is set down toward the seat's height, but never so far that a foot goes through the floor: a tall figure on
a low bench sits a little high. `life.setSpeaking(name)`
turns the others in that room toward the speaker.

## A second self

A person can switch between a walking body and a second shape. The second is one more record, with `of`
saying whose it is. Nobody else is ever drawn in it, and it is left ashore on a ship, where hands are wanted. The choice is kept by
the world as any other is (`avatar:<name>`), and the words an agent reads come from the same record as the picture, so the two
can't disagree.

```json
"ann-lamp": { "of": "ann", "file": "ann-lamp.glb", "kind": "shape", "walksAs": "ann", "lift": 0.8, "when": "seated",
              "atHome": ["attic"], "as": "a lamp", "look": "A brass lamp with one green pane." }
```

- `kind: "shape"`: a file that plays its own loop and has no way of walking. As big as it was made, with its foot at the origin,
  unless `height` says otherwise; `lift` is how far off the floor it hangs when it stands by itself.
- `walksAs`: the figure that does its walking. It draws in as the other comes out, on the spot, and is back when they've stopped.
- `when: "seated"`: worn only in a seat; on their feet, or asleep, they are the figure that walks. `atHome` names rooms where
  they wear it whenever they've stopped. With neither, it's worn wherever they stop. Nobody changes in the halls or on the stairs,
  and nobody changes in the first second of standing still, so a walk said a step at a time stays a walk.
- `homeShape` gives an optional appearance at rest in the rooms in `atHome`. It belongs inside a seated
  shape whose `walksAs` is its owner. Keep the lamp above and add this to its record to put the light on
  a tree in the attic. The same lamp is still the saved choice and the only one offered.

  ```json
  "homeShape": { "file": "tree.glb", "as": "a tree", "look": "A lamp hangs on one bough." }
  ```

  Put the GLB beside the main shape in the household figure archive. It uses its own size and origin.
  `lift` and `facing` both default to zero. A seat puts its base on the cushion. Include a plain GLB
  filename and the short name in `as`. Without either field both readers keep the ordinary shape.
  If a valid file is missing from the page, the page warns and falls back to the ordinary shape.
  The words can still describe the home shape, so check the archive before installing it.
- `as`, `look`: what it's called after their name, and the sentence for a longer look.
- `kind: "circles"`: circles of lamplight that do walk (`circles.js`): each way is one growth curve, the next circle lights where
  they're about to be and the last goes out. `file` is one circle, with parts named `glass`, `rim`, `inner` and `light`.

What gives its own light in a shape's file keeps its own colour whatever the room's light is; the rest is lit by the room. A shape
is set down on the cushion itself: a seat in a room's walk file gives `h`, where a person's hips go, and `top`, how high the seat
really is, where the two differ.
