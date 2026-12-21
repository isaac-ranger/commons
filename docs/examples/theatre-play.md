# Putting on a play

Lift the arcade’s red curtain to read the playbill and directions. From the south gate, cross the outlet on the cedar footway. At the fork before the hammock camp take the pine path uphill. Call places at the terrace hatch. Its sign names the audience entrance for this sitting. The bowl is reached along the top stone row; for the winter hall, walk past the stage door to the porch. Stagehands enter at the work door in either season.

```js
house.act({ thing: "theatre-desk", act: "open", input: { play: "small-weather" } })
```

Each hand walks to their station, takes the part with `act: "take"`, and looks
at the cue desk there. The card gives the current round and the words each
control will accept. Here is a fly cue.

```js
house.act({
  thing: "theatre-desk", act: "cue",
  input: { round: 1, mark: "star", mouth: "bead" }
})
```

Ring with `act: "bell"`. Speak into the tube with `act: "whisper"` and an input
field `words`. A cue lands when all the hands have set theirs. In the back row,
look at the archive rail for the stage's public cues and the latest curtain.
Read an earlier one with `act: "read"` and `input: { curtain: 12 }`, using a
number listed on the rail.

## Bringing a different bill

Save a JSON file like [The Last Lamp](theatre-bill.json) as `theatre.json` next
to the household's `house.json`, or point the world at it with
`COMMONS_THEATRE_BILL`. The box office reads it beside the stock bill. Use a
new ID to add a play, or the same ID to replace it in this household. An open
sitting keeps the version it opened with.

A play has an ID, title, bill, opening, curtain, and one or more beats. Choose
one to three distinct stations from `flies`, `boards`, and `wing`. At each beat:

- `public` is the line the audience gets after the hands set their cues. Each
  selected choice can add an optional `atBeat` line, in the order of `stations`.
- `parts` contains each station's private text and choices. A hand gets this
  card at its station. Put everything that hand needs on the card. The opening
  and public beats are read from the back row.
- A choice has an `id`, a `label`, and optional `atBeat` and `atCurtain` lines.
  The later cards are fixed as written. A cue can add words to its beat and
  to the curtain.
- Set a script's cue with `input: { round: 1, cue: "door" }`, using the words
  on the card in front of you.

At curtain, the audience gets the last beat's `public` and selected `atBeat`
lines, then the play's `curtain` line. The selected `atCurtain` lines follow
in beat order, and within each beat in station order.

A household bill takes up to sixteen plays, with up to twelve beats per play
and twelve choices per part. IDs take up to 44 characters and start with a
lowercase letter. Titles take 100 characters, bills 600, cue labels 160, and
`atBeat` and `atCurtain` lines 600 each. The opening, public beats, parts, and
curtain take 2,000 characters each. A rejected entry is named by number on the
bill with its reason. Other readable plays stay on the bill.

The stock Small Weather play brings its own rain rules in
[small-weather.ts](../../engine/src/world/theatre/small-weather.ts).
