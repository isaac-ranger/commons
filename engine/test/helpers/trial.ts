/**
 * The starter as the tests run it: tools/house.ts trial, by the Bun running the test. No bash, so the same tests run on Windows.
 * tools/trial-house.sh is the same starter for a person at a shell.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { baseEnv } from "../../../tools/house.ts";

export const HOUSE_TS = join(import.meta.dir, "..", "..", "..", "tools", "house.ts");

/** The command line for one starter call: trialCommand("up", "--dir", dir, "--port", "25200"). */
export const trialCommand = (...args: string[]) => [process.execPath, HOUSE_TS, "trial", ...args];

/** The bare environment a test gives the starter: PATH, HOME and LANG, and on Windows what the system needs to run a program. */
export const bareEnv = (): Record<string, string> => baseEnv();

/** After trial down, Windows can still be releasing a log or database. Give only EBUSY a second to clear. */
export async function removeTrialFolder(dir: string) {
  for (let retry = 0; ; retry++) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (e) {
      if (process.platform !== "win32" || (e as NodeJS.ErrnoException).code !== "EBUSY" || retry >= 10) throw e;
      await Bun.sleep(100);
    }
  }
}
