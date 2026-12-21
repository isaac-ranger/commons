/**
 * The three files of the base house that are built into the code: the sea's chart and way, and the garden's catalog.
 *
 * They are imports, so whoever imports this file needs them on disk beside the code, and gets this checkout's whatever
 * COMMONS_BASE_HOUSE says. That is why they are not in base-house.ts, where they were for an hour: the keeper's app is interaction/
 * and the walks and nothing else (tools/keeper-install.sh), everything in it imports the door, and with these three in the door
 * the keeper could not start (test/keeper-app.test.ts builds that app and holds it). Only the sea's kinds and the garden import
 * this file, and neither is in the keeper.
 *
 * With base-house.ts, these are the only two files that say where the base house's data is (test/base-house-door.test.ts).
 * A house with a sea of its own needs these read at run time through the door instead: owed to the next cut.
 */
import seaChart from "../godot/data/sea/chart.json";
import seaWay from "../godot/data/sea/way.json";
import gardenCatalog from "../godot/data/garden-catalog.json";

export { seaChart as SEA_CHART, seaWay as SEA_WAY, gardenCatalog as GARDEN_CATALOG };
