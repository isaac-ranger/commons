import type { Card, Cues, Play, Score, Station, Turn } from "./plays.ts";

const MARKS = ["moon", "star", "pear"] as const;
const SEATING = [
  ["programme", "patron", "viola"], ["viola", "programme", "patron"], ["patron", "programme", "viola"],
] as const;
const CHAIRS = {
  programme: "an empty chair with a violet programme on its cushion",
  patron: "the patron, trying the runner on his closed black umbrella",
  viola: "the violist, leaning into the light to see the last bar",
};

export const smallWeather: Play = {
  kind: "weather", id: "small-weather", title: "One Cup for the Royal Box",
  bill: "A duet for two stagehands. A gentleman has brought his umbrella to the matinee. One rib is mended with copper. Find out whether his stitch will hold.",
  stations: ["flies", "boards"],
  opening: "The royal box hangs over stage left like a gilt drawer someone forgot to shut. A red tassel at the end of the rail moves whenever the foyer door opens.",
};

const control = (field: string, prompt: string, choices: readonly string[]) => ({ field, prompt, choices });

export function weatherOpening(): Score {
  return {
    opening: smallWeather.opening,
    setup: { seats: String(Math.floor(Math.random() * SEATING.length)), foyer: Math.random() < 0.5 ? "early" : "late" },
  };
}

function caught(setup: Score["setup"], rounds: Cues[]) {
  const flies = rounds[0]!.flies!, boards = rounds[0]!.boards!;
  const seats = SEATING[Number(setup.seats)]!;
  const draught = (beat: string) => setup.foyer === "early" ? beat === "note" : beat === "claps";
  const landing = (mark: string, beat: string): keyof typeof CHAIRS | "aisle" =>
    seats[MARKS.findIndex(m => m === mark) + Number(draught(beat))] ?? "aisle";
  const first = landing(flies.mark!, boards.beat!);
  const roof: keyof typeof CHAIRS = first === "patron" || first === "viola" ? "viola" : first === "programme" ? "programme" : "patron";
  const click = first === "patron" || boards.sound === "crack";
  const later = boards.beat === "note" ? "claps" : "quiet";
  const words = {
    patron: "A bead finds the patron’s bare thumb. He pushes the runner home, tries a corner of his violet ticket under the copper stitch, and draws it out dry.",
    viola: "A drop strikes the violist’s knuckle. She tucks the instrument under her coat. Beads gather on the lid of her rosin tin.",
    programme: "A drop takes the dot off the i in Matinee. Violet ink begins to move toward the second violin.",
    aisle: "The gilt pear drips on the runner. The usher slides her maidenhair fern under the leak.",
  };
  const reach = roof === "viola"
    ? "The patron reaches across to roof the violist’s bow. Its tip sticks out at one edge of the silk, and his bare ear at the other."
    : roof === "programme"
      ? "He leans across to keep the violet tail of the programme under the silk. His back is uncovered."
      : "He squares the umbrella over his knees and leaves the aisle open to the usher and her flowerpot.";
  return { flies, boards, seats, draught, landing, first, roof, click, later, words, reach };
}

export function weatherCard(setup: Score["setup"], rounds: Cues[], station: Station): Card {
  if (!rounds.length) {
    if (station === "flies") {
      const seats = SEATING[Number(setup.seats)]!;
      return {
        words: [
          "From the moon end of the rail you see:",
          ...MARKS.map((mark, i) => `${mark.toUpperCase()}: ${CHAIRS[seats[i]!]}`),
          "A draught pushes the water one mark toward the pear, then into the aisle. The foyer door is out of sight. BEAD gives one warning drop and a half-cup catch. RUSH sends the whole cup.",
        ].join("\n"),
        controls: [control("mark", "Where do you set the rose?", MARKS), control("mouth", "Set its mouth", ["bead", "rush"])],
      };
    }
    return {
      words: [
        setup.foyer === "early"
          ? "Through the knot-hole the usher whispers, “In on the last note. Pull the door to behind you.” A draught on NOTE. Still air on CLAPS."
          : "Through the knot-hole the usher whispers, “Let her finish. I’ll open the door when they clap.” Still air on NOTE. A draught on CLAPS.",
        "The patron tells the violist to take her time. You have the valve and the tin. REST leaves the stage to itself. ROLL lets a low note through. CRACK will turn heads.",
      ].join("\n"),
      controls: [control("beat", "Take the valve on", ["note", "claps"]), control("sound", "Play the tin", ["rest", "roll", "crack"])],
    };
  }

  const scene = caught(setup, rounds);
  if (station === "flies") return {
    words: `${scene.reach} The copper point hangs above ${MARKS[scene.seats.indexOf(scene.roof)]!.toUpperCase()}. Your rose is at ${scene.flies.mark!.toUpperCase()}. The silk hides the runner.`,
    controls: [control("aim", "Where does the rose go?", ["stay", ...MARKS])],
  };
  const ear = scene.first === "patron"
    ? "She taps the rain back on the lid: two short strokes and a long one. “I could play that,” she says."
    : scene.first === "viola" ? "Tin rings where silk would drum."
      : scene.first === "programme" ? "Wet paper lifts and sticks to velvet." : "A leaf tips water into the fern’s saucer.";
  return {
    words: [
      "Half a cup stands in the glass. " + ear,
      scene.click ? "One clean click. “Quick, while I’ve got it there.” A tremor in his voice." : "A brass scrape, then cloth. “It’s caught my cuff.” Give him one beat and the runner can seat.",
      `At the valve you feel ${scene.draught(scene.boards.beat!) ? "a draught" : "still air"}. One beat later you’ll have ${scene.draught(scene.later) ? "a draught" : "still air"}.`,
    ].join("\n"),
    controls: [control("valve", "What does the water do?", ["now", "wait", "save"])],
  };
}

export function weatherTurn(setup: Score["setup"], rounds: Cues[]): Turn {
  const s = caught(setup, rounds);
  if (rounds.length === 1) {
    const heard = s.boards.beat === "note"
      ? { rest: "You can hear the horsehair dragging on the string.", roll: "A low note from the tin meets the viola and parts from it.",
          crack: "The sheet cuts the note in two. The conductor gives a downbeat for the crack." }
      : { rest: "Two people clap at different speeds.", roll: "A soft roll travels under the applause. A man near the back keeps his hands apart to let it pass.",
          crack: "The first two claps bring down a tremendous reply from under the floor." };
    const sound = heard[s.boards.sound as keyof typeof heard];
    if (s.flies.mouth === "bead") return {
      public: [sound, s.words[s.first], "The valve checks at half a cup. " + s.reach].join("\n\n"), finished: false,
    };
    const whole = {
      patron: "The cupful rattles on the black silk. He takes his spectacles off to check one dry finger beneath the mended rib.",
      viola: "The violist ducks her instrument under her coat and wrings a wet cuff into the gentleman’s hat.",
      programme: "Violet runs down the programme. He lifts it by two dry corners. It leaves the theatre looking like a map.",
      aisle: "Six small footprints cross the dry carpet, the last one only a heel.",
    };
    return { public: sound + "\n\n" + whole[s.first] + "\n\nThe empty cup knocks once against its hook.", finished: true };
  }

  const aim = rounds[1]!.flies!.aim!, valve = rounds[1]!.boards!.valve!;
  if (valve === "save") return { public: "They keep the other half. The violist plays two short strokes and a long one on a dry string. In the glass the water stands on the etched line for another afternoon.", finished: true };

  const mark = aim === "stay" ? s.flies.mark! : aim;
  const beat = valve === "wait" ? s.later : s.boards.beat!;
  const roof = valve === "wait" && s.click ? "patron" : s.roof;
  const land = s.landing(mark, beat);
  const lines: string[] = [];
  if (mark !== s.flies.mark) lines.push(`The brass rose slides from the ${s.flies.mark} to the ${mark}.`);
  if (valve === "wait") lines.push(s.click && s.roof !== "patron"
    ? "His arm tires. He brings the open umbrella back over his lap."
    : s.click ? "A beat goes by. The silk holds." : "The patron eases his cuff off the wire. The spring seats.");
  else lines.push("The valve goes on the same beat, while his hand is still out.");
  if (land === roof && !s.click && valve === "now") lines.push("A panel folds. A little stream follows the copper wire and comes out at his elbow. “Ah,” he says. “There you are.”");
  else if (land === roof && roof === "viola") lines.push("Rain plays on the silk above the violist. She takes up its rhythm on an open string. When the pipe runs dry she plays it once more. He holds the umbrella for that bar too.");
  else if (land === roof) lines.push("The black silk takes the rain. A drop hangs at the copper stitch before it joins the others outside.");
  else if (land === "patron") lines.push("He keeps the roof where he offered it. The usher quietly hands him a towel.");
  else if (land === "viola") lines.push("She puts her tin out on her palm and hands him his rain, then asks for the tin back.");
  else if (land === "programme") lines.push("A comma comes loose and runs the length of the bill.");
  else lines.push("A dark island forms on the runner. The usher sets her fern in the middle of it.");
  lines.push("Behind the curtain the empty cup knocks once against its hook.");
  return { public: lines.join("\n\n"), finished: true };
}
