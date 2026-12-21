/** The engine's own mudlib: every kind that's in the world whatever else is loaded. Bundled whole, so a reload reloads what these import. */
import noticeboard from "./noticeboard.ts";
import cat from "./cat.ts";
import vehicle from "./vehicle.ts";
import wind from "./wind.ts";
import river, { lantern, riverCurrent } from "./river.ts";
import { rosemary, sensor as rosemarySensor } from "./rosemary.ts";
import fog from "./fog.ts";
import yard, { openSky } from "./yard.ts";
import farEye, { dome } from "./far-eye.ts";
import sky from "./sky.ts";
import smoke from "./smoke.ts";
import lamp from "./lamp.ts";
import tarp from "./hammock.ts";
import watch, { pencil } from "./watch.ts";
import lighthouseLog from "./lighthouse-log.ts";
import register from "./register.ts";
import paper from "./paper.ts";
import island, { islandBearing } from "./island.ts";
import verdemere from "./verdemere.ts";
import upriver from "./upriver.ts";
import seaWay from "./sea-way.ts";
import seaStones from "./sea-stones.ts";
import trailheadSky from "./trailhead-sky.ts";
import garden from "./garden.ts";
import fire from "./fire.ts";
import waterside from "./waterside.ts";
import seat from "./seat.ts";
import lifeHabitats from "./life-habitats.ts";
import brookBank from "./brook-bank.ts";
import waters from "./waters.ts";
import lakeCraft from "./lake-craft.ts";   // the lake's boats where they are; asleep until COMMONS_WORLD_LAKE_FIXES names the lake's file
import lake from "./lake.ts";   // the lake held by the world: its kernel the world's worker; asleep until COMMONS_WORLD_LAKE_KERNEL and COMMONS_WORLD_LAKE_RUN
import lakeKept from "./lake-kept.ts";     // what the world keeps for the lake, told to it: the cove's slow life; asleep until COMMONS_WORLD_LAKE_KEPT names a file
import eastField from "./field.ts";
import wall from "./wall.ts";
import kept from "./kept.ts";
import { shelves, slipBox } from "./shelves.ts";
import windowGlass from "./window-glass.ts";
import theatre from "./theatre.ts";
import cabGlass from "./cab-glass.ts";

export default [vehicle, cat, wind, river, lantern, riverCurrent, rosemarySensor, rosemary, yard, openSky, farEye, dome, fog, sky, smoke, lamp, tarp, watch, pencil, register, island, islandBearing, verdemere, upriver, seaStones, paper, seaWay, trailheadSky, lighthouseLog, garden, fire, waterside, seat, lifeHabitats, brookBank, waters, lakeCraft, lake, lakeKept, eastField, noticeboard, wall, kept, theatre, windowGlass, cabGlass, shelves, slipBox];
