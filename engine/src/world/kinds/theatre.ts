import { dayPartAt } from "../../../../interaction/door-words.ts";
import { seasonOf } from "../../../../interaction/season.ts";
import type { Ctx, Kind, Shared, Verb, View } from "../core.ts";
import { isStation, part, places, readBill, stationName, turn, type Cue, type Cues, type Play, type Score, type Station } from "../theatre/plays.ts";

const ROOM = "theatre";
const DESK = "theatre-desk";
const RAIL = "archive-rail";
const FORM = "theatre-curtain";

type House = "bowl" | "hall";
type Sitting = {
  house?: House; // Sittings saved in the former indoor theatre finish in the hall.
  play: Play;
  opener: string;
  cast: Partial<Record<Station, string>>;
  score: Score;
  rounds: Cues[];
  pending: Cues;
  public: string[];
};

const sitting = (desk: View): Sitting | null => desk.data.sitting ?? null;
const archive = (ctx: Ctx) => ctx.wall.kept(ROOM, RAIL).filter(piece => piece.form === FORM);
const fail = (why: string) => ({ ok: false, why });
const say = (words: string) => ({ ok: true, words });
const save = (ctx: Ctx, show: Sitting | null) => ctx.update(DESK, { sitting: show });
const at = (actor: View, place: string) => actor.room === ROOM && actor.place === place && !actor.carried_by;
const field = (raw: Record<string, unknown>) => (raw.input && typeof raw.input === "object" && !Array.isArray(raw.input))
  ? raw.input as Record<string, unknown> : raw;
const missing = (show: Sitting) => show.play.stations.filter(station => !show.cast[station]);
const hasAllCues = (show: Sitting) => show.play.stations.every(station => show.pending[station]);
const arrivals = (show: Sitting) => show.play.stations.length - missing(show).length;
const mayLower = (show: Sitting, who: string, ctx: Ctx) => show.opener === who || ctx.keepersOf(ROOM).includes(who) || ctx.humans().includes(who);

function houseFor(show: Sitting | null, now: number): House {
  if (show) return show.house ?? "hall";
  return seasonOf(now).step === "winter" ? "hall" : "bowl";
}

const rowHouse = (place: string) => place === "back-row" ? "hall" : place === "bowl-row" ? "bowl" : undefined;

function lights(show: Sitting | null) {
  if (!show) return { callLamp: false, playing: false };
  const playing = !missing(show).length;
  return { callLamp: !playing && arrivals(show) > 0, playing, house: show.house ?? "hall" };
}

function status(show: Sitting | null, warm: boolean): string {
  if (!show) return warm
    ? "The show lights have gone low. The last curtain account is ready to read at the seats."
    : "The hatch lamp belongs to the path. The show lights are down; the bill is under glass.";
  const vacancies = missing(show);
  if (vacancies.length) {
    const ways = vacancies.map(station => stationName[station]).join(" and ");
    return arrivals(show) ? `The blue call lamp shows a slit of light. Still open: ${ways}.`
      : `Places are called for “${show.play.title}”. The parts wait in ${ways}.`;
  }
  return `“${show.play.title}” is playing. The back row can see the stage.`;
}

function theatreView(desk: View, viewer: { who: string; room: string; place: string; page?: boolean; closer?: boolean }, ctx: Ctx): Shared | undefined {
  const show = sitting(desk);
  if (viewer.room !== ROOM) {
    if (viewer.room === "arcade" && viewer.place === "bill-recess" && !viewer.page) {
      const { plays } = readBill(ctx.theatreBill, seasonOf(ctx.now).step === "winter");
      return { state: { name: "The playbill" }, detail: plays.map(p => p.title + "\n" + p.bill).join("\n\n") +
        "\n\nFrom the south gate, cross the outlet by the cedar footway. Turn for the theatre before the camp.", acts: [] };
    }
    if (viewer.page || viewer.closer) return { state: lights(show), acts: [] };
    return;
  }
  if (viewer.place === "foyer") {
    const bill = readBill(ctx.theatreBill, seasonOf(ctx.now).step === "winter");
    const list = bill.plays.map(play => `${play.title} (${play.id})\n${play.bill}`);
    return {
      detail: [status(show, archive(ctx).length > 0), ...list, ...(!show && list.length > 1 ? ['To call a particular play, use open with play="its title".'] : []), bill.problem].filter(Boolean).join("\n\n"),
      state: {
        name: "The playbill",
        bill: bill.plays.map(({ id, title, bill, stations }) => ({ id, title, bill, stations })),
        on: show?.play.title ?? null,
        ...lights(show),
      },
      acts: show ? (mayLower(show, viewer.who, ctx) ? ["lower"] : []) : ["open"],
    };
  }
  const audience = rowHouse(viewer.place);
  if (audience) {
    const kept = archive(ctx), last = kept.at(-1);
    const live = show && audience === houseFor(show, ctx.now) && !missing(show).length ? show.public : [];
    return {
      detail: [
        ...(live.length ? live : [show && audience !== houseFor(show, ctx.now) ? "The sitting is in the other house." : status(show, !!last)]),
        ...(last ? [`On the rail: ${last.title}\n${last.words}`] : []),
      ].join("\n\n"),
      keeps: "The rail keeps the audience’s account of each sitting.",
      state: {
        name: "The archive rail", fixture: audience === "hall" ? "hall-rail" : "bowl-case",
        ...lights(show),
        publicCues: live,
        curtains: kept.map(({ id, title, at }) => ({ id, title, at })),
        last: last?.id ?? null,
      },
      acts: last ? ["read"] : [],
    };
  }
  if (!isStation(viewer.place)) return viewer.page ? { state: lights(show), acts: [] } : undefined;
  const station = viewer.place;
  const fixture = { flies: "fly-shelf", boards: "music-stand", wing: "wing-desk" }[station];
  if (!show?.play.stations.includes(station)) return {
    detail: "The station is dark. Its part will be dealt with the next sitting.",
    state: { ...lights(show), name: "The cue desk", fixture }, acts: [],
  };
  const holder = show.cast[station];
  if (holder !== viewer.who) {
    const elsewhere = Object.values(show.cast).includes(viewer.who);
    return {
      detail: holder ? "Another hand has this station." : "The part is folded on the desk.",
      state: { ...lights(show), name: "The cue desk", fixture },
      acts: holder || elsewhere ? [] : ["take"],
    };
  }
  const card = part(show.play, show.score.setup, show.rounds, station);
  const queued = !!show.pending[station];
  const ready = !missing(show).length;
  const round = show.rounds.length + 1;
  const cueWords = ready && !queued
    ? [`Cue ${round}. Set it when you’re ready.`, ...card.controls.map(c => `${c.prompt} ${c.choices.join(", ")}.`)].join("\n")
    : queued ? "Your cue is set. The other hands still have the line." : "The call lamp is still showing. Wait for the other hands.";
  return {
    detail: [card.words, cueWords].join("\n\n"),
    state: { ...lights(show), name: "The cue desk", fixture, play: show.play.title, round, controls: queued ? [] : card.controls },
    acts: [...(ready && !queued ? ["cue"] : []), ...(Object.keys(show.cast).length > 1 ? ["bell", "whisper"] : [])],
  };
}

function here(actor: View, ctx: Ctx): { show: Sitting; station: Station } | null {
  const show = sitting(ctx.entity(DESK));
  return show && isStation(actor.place) && at(actor, actor.place) && show.cast[actor.place] === actor.id
    ? { show, station: actor.place } : null;
}

const act = (run: Verb["run"]): Verb => ({ seen: "acts", requireSeen: true, run });

function signal(actor: View, raw: Record<string, unknown>, ctx: Ctx, whisper: boolean) {
  const hand = here(actor, ctx);
  if (!hand) return fail("The tube and bell reach the hands at their stations.");
  const { show, station } = hand;
  const message = field(raw).words;
  if (whisper && (typeof message !== "string" || !message.trim() || message.length > 280)) {
    return fail("Keep your whisper to one short line, up to 280 characters.");
  }
  const receiving = show.play.stations.filter(other => {
    const id = show.cast[other];
    return other !== station && id && ctx.at(ROOM, other).includes(id);
  });
  if (!receiving.length) return fail("There is no other hand at a station to hear you yet.");
  for (const other of receiving) {
    const words = whisper
      ? `Through the tube from ${stationName[station]}: ${String(message).trim()}`
      : `A quiet ting from ${stationName[station]}.`;
    ctx.tell(show.cast[other]!, { kind: "theatre", id: DESK, words });
  }
  return say(whisper ? "You speak into the tube." : "One ting goes down the line.");
}

const theatre: Kind = {
  kind: "theatre",
  say: { open: "Call places", take: "Take the part", cue: "Set your cue", lower: "Lower the curtain", read: "Read the curtain account", bell: "Ring the backstage bell", whisper: "Speak into the tube" },
  beyondItsRoom: true, // The page sees the exterior signals. The arcade recess carries the printed bill.
  seeds: () => [{ id: DESK, room: ROOM, place: "foyer", data: { sitting: null } }],
  describe(desk, viewer, ctx) {
    if (viewer.room !== ROOM) return;
    const show = sitting(desk);
    const venue = houseFor(show, ctx.now);
    if (viewer.place === "foyer") {
      const way = venue === "hall" ? "HALL. Down past the stage door and round to the porch." : "BOWL. Straight in along the top row.";
      if (!show && venue === "hall") return "Under glass: a red mitten on a nail. The winter bill has a shadow play one hand can put on. HALL. Down the path past the stage door.";
      return `A slip at the hatch reads “${way}” ${status(show, archive(ctx).length > 0)}`;
    }
    if (viewer.place === "porch") {
      const signal = lights(show);
      if (venue === "hall" && signal.playing) return "The four windows give onto the path in bars of amber. Smoke lifts from the two chimney pots.";
      if (venue === "hall" && signal.callLamp) return "The cupola shows blue above the hall. A part is still waiting.";
      if ((venue === "hall" || seasonOf(ctx.now).step === "winter") && dayPartAt(ctx.now) !== "day") {
        return "There is a low warmth behind the four windows. The porch lamp picks out the latch.";
      }
    }
    if (viewer.place === "clay" || viewer.place === "bowl-row" || viewer.place === "forestage") {
      if (venue === "bowl" && lights(show).playing) return "The footlights pick out the grain at the edge of the stage. Two braziers throw long shadows into the aisles.";
    }
    if (rowHouse(viewer.place)) {
      if (rowHouse(viewer.place) !== venue) return "The shutters are across at this end. The three doors hold the light along their sills.";
      return venue === "bowl"
        ? "Through the two red posts you can see right down the boards to the three doors at the far end."
        : "At the foot of the hall the inner stage stands open. The three shut doors beyond it keep out the weather.";
    }
    if (viewer.place === "inner-stage") return venue === "hall"
      ? "Stand by the trap ring and the rows of the winter hall are in front of you. The bowl-side wall is down in its sill."
      : "Stand by the trap ring and you can look the length of the forestage into the bowl. The hall-side wall is down in its sill.";
  },
  share: theatreView,
  verbs: {
    "theatre.open": act((actor, raw, ctx) => {
      if (!at(actor, "foyer")) return fail("Call places at the box office.");
      if (sitting(ctx.entity(DESK))) return fail("A sitting is already on.");
      const bill = readBill(ctx.theatreBill, seasonOf(ctx.now).step === "winter").plays, asked = field(raw).play;
      const titles = typeof asked === "string" ? bill.filter(p => p.title.toLowerCase() === asked.trim().toLowerCase()) : [];
      const byId = bill.find(p => p.id === asked);
      if (!byId && titles.length > 1) return fail(`Two bills have that title. Choose the id: ${titles.map(p => p.id).join(", ")}.`);
      const play = asked === undefined ? bill[0] : byId ?? titles[0];
      if (!play) return fail("That play is not on the bill. Look at the playbill for its name.");
      const score = places(play);
      const show: Sitting = { play, house: houseFor(null, ctx.now), opener: actor.id, cast: {}, score, rounds: [], pending: {}, public: [score.opening] };
      save(ctx, show);
      return say(status(show, false));
    }),
    "theatre.lower": act((actor, _raw, ctx) => {
      const show = sitting(ctx.entity(DESK));
      if (!at(actor, "foyer") || !show || !mayLower(show, actor.id, ctx)) return fail("Only the one who called places or the keeper can lower the curtain early, at the box office.");
      save(ctx, null);
      return say("The curtain comes down. The rail keeps the sittings already played.");
    }),
    "theatre.take": act((actor, _raw, ctx) => {
      const show = sitting(ctx.entity(DESK)), station = actor.place;
      if (!show || !isStation(station) || !at(actor, station) || !show.play.stations.includes(station)) return fail("There is no part at your feet.");
      if (Object.values(show.cast).includes(actor.id)) return fail("You already have a part in this sitting.");
      if (show.cast[station]) return fail("Another hand has this part.");
      show.cast[station] = actor.id;
      save(ctx, show);
      return say("The folded sheet is yours. Look at the cue desk to read your part.");
    }),
    "theatre.cue": act((actor, raw, ctx) => {
      const hand = here(actor, ctx);
      if (!hand) return fail("Only the hand at its own station can set a cue.");
      const { show, station } = hand, args = field(raw);
      if (missing(show).length || show.pending[station]) return fail("Wait for the other hands.");
      if (args.round !== show.rounds.length + 1) return fail("The play has moved to another beat. Read your card again.");
      const card = part(show.play, show.score.setup, show.rounds, station);
      const choices: Cue = {};
      for (const control of card.controls) {
        const word = args[control.field];
        if (typeof word !== "string" || !control.choices.includes(word)) {
          return fail(`${control.prompt} Choose ${control.choices.join(", ")}.`);
        }
        choices[control.field] = word;
      }
      show.pending[station] = choices;
      if (!hasAllCues(show)) {
        save(ctx, show);
        return say("Your cue is set. Wait for the other hands.");
      }
      show.rounds.push(show.pending);
      show.pending = {};
      const next = turn(show.play, show.score.setup, show.rounds);
      show.public.push(next.public);
      if (!next.finished) {
        save(ctx, show);
        return say("The cue lands. Look at your card for the next beat.");
      }
      ctx.wall.hang({ room: ROOM, by: show.opener, at: ctx.now, title: show.play.title, words: show.public.join("\n\n"), place: RAIL, form: FORM });
      save(ctx, null);
      return say("Curtain. The back row has the account.");
    }),
    "theatre.bell": act((actor, raw, ctx) => signal(actor, raw, ctx, false)),
    "theatre.whisper": act((actor, raw, ctx) => signal(actor, raw, ctx, true)),
    "theatre.read": {
      seen: "none", keepAwake: false, why: "reading the curtain leaves the room and rail alone",
      run(actor, raw, ctx) {
        if (actor.room !== ROOM || !rowHouse(actor.place ?? "") || actor.carried_by) return fail("Read the curtain accounts from the seats.");
        const set = archive(ctx), id = field(raw).curtain;
        const record = id === undefined ? set.at(-1) : set.find(piece => piece.id === id);
        return record ? say(`${record.title}\n\n${record.words}`) : fail("There is no curtain account by that number.");
      },
    },
  },
};
export default theatre;
