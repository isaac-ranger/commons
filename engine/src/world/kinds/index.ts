/** The engine's own mudlib: every kind that's in the world whatever else is loaded. Bundled whole, so a reload reloads what these import. */
import noticeboard from "./noticeboard.ts";
import cat from "./cat.ts";
import pika from "./pika.ts";   // who lives in the trailhead's cairn
import vehicle from "./vehicle.ts";
import wind from "./wind.ts";
import river, { lantern, riverCurrent } from "./river.ts";
import { rosemary, sensor as rosemarySensor } from "./rosemary.ts";
import fog from "./fog.ts";
import yard, { openSky } from "./yard.ts";
import farEye, { dome } from "./far-eye.ts";
import sky from "./sky.ts";
import moon from "./moon.ts";   // the real one, over the house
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
import warmth from "./warmth.ts";   // what the living room fire is like from each seat, and its smells
import table from "./table.ts";   // who's sitting round the kitchen table, from where you sit
import hearthside from "./hearthside.ts";   // a seat and a blanket of your own at that fire, in your own words
import pot from "./pot.ts";   // coffee and tea at it, and how far the smell goes
import television from "./television.ts";   // the light off whatever's really on the air, and nobody watching it; snow until COMMONS_WORLD_TELEVISION names a reader
import lampPath from "./lamp-path.ts";   // a lamp you go round and don't come back to where you were
import lifeHabitats from "./life-habitats.ts";
import brookBank from "./brook-bank.ts";
import waters from "./waters.ts";
import lakeCraft from "./lake-craft.ts";   // the lake's boats where they are; asleep until COMMONS_WORLD_LAKE_FIXES names the lake's file
import lake from "./lake.ts";   // the lake held by the world: its kernel the world's worker; asleep until COMMONS_WORLD_LAKE_KERNEL and COMMONS_WORLD_LAKE_RUN
import lakeKept from "./lake-kept.ts";     // what the world keeps for the lake, told to it: the cove's slow life; asleep until COMMONS_WORLD_LAKE_KEPT names a file
import tide from "./tide.ts";   // the lake's tide off the real moon, and what the water did while nobody looked
import eastField from "./field.ts";
import wall from "./wall.ts";
import kept from "./kept.ts";
import { shelves, slipBox } from "./shelves.ts";
import windowGlass from "./window-glass.ts";
import theatre from "./theatre.ts";
import cabGlass from "./cab-glass.ts";
import sounds from "./sounds.ts";   // what a place sounds like, and who's about

export default [vehicle, lampPath, cat, pika, wind, river, lantern, riverCurrent, rosemarySensor, rosemary, yard, openSky, farEye, dome, fog, sky, moon, smoke, lamp, tarp, watch, pencil, register, island, islandBearing, verdemere, upriver, seaStones, paper, seaWay, trailheadSky, lighthouseLog, garden, fire, warmth, hearthside, pot, television, waterside, seat, lifeHabitats, brookBank, waters, lakeCraft, lake, lakeKept, tide, eastField, noticeboard, wall, kept, theatre, windowGlass, cabGlass, shelves, slipBox, sounds, table];
