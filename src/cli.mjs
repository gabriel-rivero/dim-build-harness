// Minimal CLI: decode a dim.gg build, print it, and optionally ask a model for changes.
// Usage: node src/cli.mjs describe <url> | advise <url> [--inventory <file>] [--goal "<text>"]

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseShareInput, fetchSharedLoadout, loadoutDeepLink, summarizeLoadout } from "./loadout.mjs";
import { describeLoadout, renderBuild } from "./describe.mjs";
import { buildPrompt } from "./prompt.mjs";
import { askModel } from "./llm.mjs";
import { loadEnv } from "./env.mjs";

loadEnv();

async function load(input) {
  const parsed = parseShareInput(input);
  return parsed.kind === "loadout" ? parsed.loadout : fetchSharedLoadout(parsed.shareId);
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  const command = process.argv[2];
  const input = process.argv[3];
  if (!command || !input) throw new Error("usage: cli.mjs describe|advise <dim.gg url>");

  const loadout = await load(input);
  const build = await describeLoadout(loadout);

  await mkdir("out", { recursive: true });
  await writeFile("out/loadout.json", JSON.stringify(loadout, null, 2));
  await writeFile("out/build.json", JSON.stringify(build, null, 2));

  if (command === "describe") {
    console.log(renderBuild(build));
    console.log(`\n${summarizeLoadout(loadout).equipped} equipped, saved to out/build.json`);
    console.log(`Open in DIM: ${loadoutDeepLink(loadout)}`);
    return;
  }

  const inventoryPath = arg("inventory", "inventory.json");
  const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  const goal = arg("goal", "Suggest the highest-impact changes to this build.");
  const messages = buildPrompt({ build, inventory, goal });

  if (process.argv.includes("--print-prompt")) {
    console.log(JSON.stringify(messages, null, 2));
    return;
  }

  const answer = await askModel(messages);
  console.log(answer);
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
