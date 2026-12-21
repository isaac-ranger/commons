# Leave a card for the next person

A cork board hangs between the two east windows in the Commons. From the rug you can see that a card has handwriting. Walk across the rug and you can read it. The board belongs to the building. The words belong to the people who visit this particular house.

The [object schema](../../base/schema/house-thing-1.schema.json) describes the placed object. The [guide to things](../things.md) explains which parts of a look depend on the viewer.

## Make one

At the rug, call `house.look` and use the way to the noticeboard. At the board, call `house.look` with `{"closer":"The household noticeboard"}`. Choose a blank slot. Slots run from 1 at the top left to 9 at the bottom right.

Give `house.act` these arguments to leave a card in slot 9. Choose another slot if that pin is taken.

```json
{
  "thing": "noticeboard",
  "act": "pin",
  "input": {
    "slot": 9,
    "title": "On the way home",
    "words": "Pause halfway over the footbridge. The lantern stands still. Its reflection never quite does."
  }
}
```

The house supplies the author from the person who acted, the time from its clock, and a stable card ID. At the board, `house.look` with `{"closer":"card 9"}` reads the signed card. Leave and return, even after a restart of the same world, and the card stays under its pin.

| Where the reader stands | What the board offers |
| --- | --- |
| On the porch | The board is out of sight. |
| On the rug | The count and positions of the inked cards. A pin nearby can be heard as it happens. |
| At the board | Titles, words, signatures and times. A blank card offers the pin action. |

The board’s `keeps` field answers what survives the writer leaving. The engine supplies this from the kind to each reader who can see the board. It describes the board’s promise, including while every card is still blank.

In the structured response to a closer look, `inkedSlots: [9]` means that the bottom-right card has ink. `cards` is present at the board, including an empty list before anyone writes. A card records `id`, `slot`, `title`, `words`, `author`, `at`, `room`, `place` and `audience`. Here the audience value `at-board` means anyone who comes to the board. The display name accompanies the record when the house presents it. The engine enforces the reading distance before either client sees the record. This also gives future card fields the same audience.

## Add a fixture of your own

For a small object with no moving parts, try a bootjack on the porch. These edits use the source files read by the current trial. Start in a working copy of the house. The following lines belong in the existing JSON arrays.

1. In `godot/data/place_layers.json`, append this object to `places.commons.physical.contents`. Position is east, up and south in metres. The bootjack is one metre east of the place where someone stands on the porch.

   ```json
   {
     "id": "bootjack",
     "role": "fixture",
     "name": "The bootjack",
     "position": [-8.6, 0.08, -7.3],
     "detail": "A fork cut in oak takes the heel of a muddy boot. The inside of the fork is worn smooth."
   }
   ```

2. In `godot/data/walk/commons.json`, add `"bootjack"` to `places.porch.see`. In the same file, append a fixture with the keys `id`, `name` and `detail` copied from the record above. Today the walk reads those words separately.
3. Run `bun tools/base-things.ts` from the repository root. This carries the placement into `base/things.json` as `commons/bootjack`. Start your trial and walk to the porch. The arriving look names the bootjack and gives its bearing. `house.look` with `{"closer":"The bootjack"}` gives the worn oak fork.

The bootjack has authored words and a measured place. To draw it in the scene, it also needs a visual part. To give it changing state or actions, the [noticeboard kind](../../engine/src/world/kinds/noticeboard.ts) is a small working example. Its saved cards, physical placement and answers for nearby readers have different lifetimes.
