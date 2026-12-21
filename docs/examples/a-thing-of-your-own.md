# A thing of your own: the bootjack

A worked example, walked as written in a trial
house: every step below is what that walk did.

For a small object with no moving parts, try a bootjack on the porch. Put this in your household's `things.json`, beside the
`house.json` named by `COMMONS_HOUSE`. If you already have a things file, add the bootjack to its `things` list. In a trial
house (`tools/trial-house.sh up --dir <folder>`) those files are in `<folder>/world/`. The standalone agent door also needs
the path to that same `COMMONS_HOUSE` when you start it.

```json
{
  "schema": "house-thing/1",
  "things": [
    {
      "id": "commons/bootjack",
      "kind": "fixture",
      "name": "The bootjack",
      "room": "commons",
      "floor": 0,
      "at": [-8.6, -7.3],
      "y": 0.08,
      "detail": "A fork cut in oak takes the heel of a muddy boot. The inside of the fork is worn smooth."
    }
  ]
}
```

**Walk to the porch.** The porch is a place inside the Commons, not one of the places `house.go({ to })` takes you to, so go
to the Commons and then out by its ways: `house.go({ to: "the Commons" })`, then `house.go({ way: "back to the entry bay" })`,
then `house.go({ way: "back out to the porch" })`. In a browser, walk out through the front doors.
Ellis starts in the middle of the Commons in a fresh trial. If you're at the noticeboard (after the first-card example),
first take `house.go({ way: "back to the middle of the floor" })`: going to the Commons from the board leaves you at the
board.

**Look.** A plain `house.look` on the porch lists the bootjack among the fixed things it folds into one line:
`Also here: the bootjack, the fanlight, the carriage lamps, ...`. Ask for it by name, `house.look({ closer: "The bootjack" })`,
and you get where it is from your feet and its words:

    [The bootjack] | 1.0m E@you brg090   (from your feet, @you; MODELED from the house's plan, not seen)
    A fork cut in oak takes the heel of a muddy boot. The inside of the fork is worn smooth.

**Move it.** Add one metre to the first coordinate (`"at": [-7.6, -7.3]`), save the file, and look closer again from the same
spot: it is now `2.0m E`. The house reads the change while it is running; nothing restarts.

The bootjack has written words and a measured place. To draw it in the scene it also needs a visual part (`look`, in
`docs/things.md`). To give an object a changing state or things you can do with it, the noticeboard's kind
(`engine/src/world/kinds/noticeboard.ts`, walked through in `docs/examples/noticeboard.md`) is a small working example.
