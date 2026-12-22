// NS-705: the release gate tries a landing with the hs about to ship, through this repository's own land gate.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readHaystackConfig } from "../packages/protocol/src/config.ts";
import { trialConfig } from "../scripts/land-trial.ts";

const root = join(import.meta.dir, "..");

test("the release gate requires the landing trial, whose gate is this one without the suite", async () => {
  const config = await readHaystackConfig(root);
  expect(config.gate?.release?.requires).toContain("repo:land_trial");
  const text = await Bun.file(join(root, ".haystack")).text();
  const cut = Bun.TOML.parse(trialConfig(text)) as typeof config;
  const land = config.gate!.land!.requires;
  expect(cut.gate!.land!.requires).toEqual(land.filter((r) => r !== "repo:test" && r !== "ratchets"));
  expect(cut.gate!.land!.requires).toContain("repo:parity");
  expect(cut.gate!.release).toEqual((Bun.TOML.parse(text) as typeof config).gate!.release); // nothing else is touched
  expect(() => trialConfig('[gate.land]\nrequires = ["lint"]\n')).toThrow("does not know this gate");
});
