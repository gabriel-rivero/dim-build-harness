// Minimal CLI: decode a dim.gg build, print it, and optionally ask a model for changes.
// Usage: node src/cli.mjs describe <url>
//        node src/cli.mjs advise <url> [--inventory <file>] [--goal "<text>"] [--model <id>]
//                                     [--base-url <openai-compatible url>] [--opencode-model <provider/id>]

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseShareInput, fetchSharedLoadout, loadoutDeepLink, summarizeLoadout } from "./loadout.mjs";
import { describeLoadout, renderBuild } from "./describe.mjs";
import { buildPrompt, resolveAnswer, filterLegal } from "./prompt.mjs";
import { askModel, chosenModel } from "./llm.mjs";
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
  const inventory = await readFile(inventoryPath, "utf8").then(JSON.parse).catch(() => {
    throw new Error(`No ${inventoryPath}. Run "node src/pull-inventory.mjs" first, or pass --inventory <file>.`);
  });
  const goal = arg("goal", "Suggest the highest-impact changes to this build.");
  const model = arg("model");
  const baseUrl = arg("base-url");
  const opencodeModel = arg("opencode-model");
  if (model) process.env.DIM_MODEL = model;
  if (baseUrl) process.env.DIM_BASE_URL = baseUrl;
  if (opencodeModel) process.env.DIM_OPENCODE_MODEL = opencodeModel;
  const { messages, candidates } = await buildPrompt({ build, inventory, goal });

  if (process.argv.includes("--print-prompt")) {
    console.log(JSON.stringify(messages, null, 2));
    return;
  }

  console.error(`model: ${chosenModel().label}`);
  const answer = await askModel(messages);
  console.log(answer);

  const { changes, unresolved, unparsed } = resolveAnswer(answer, candidates);
  const owned = new Set((inventory.items ?? []).map((i) => i.hash));
  const { accepted, blocked, missing } = filterLegal(changes, build, owned);

  if (accepted.length) {
    console.log("\nlegal swaps (same slot, item owned, exotic rule holds):");
    for (const c of accepted) console.log(`- ${c.slot}: ${c.current} -> ${c.name} [${c.hash}]`);
  } else if (!unresolved.length) {
    console.log(`\nno usable change lines in the answer (${unparsed.length} lines ignored)`);
  }
  if (blocked.length) {
    console.log("\nblocked by the exotic rule:");
    for (const c of blocked) console.log(`- ${c.slot}: ${c.current} -> ${c.name} (${c.reason})`);
  }
  if (unresolved.length) {
    console.log(`\nnot in your owned list, ignored: ${unresolved.map((u) => `${u.slot}: ${u.replacement}`).join("; ")}`);
  }
  if (missing.length) {
    console.log(`\nstill not owned after these swaps, farm or substitute: ${missing.join(", ")}`);
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
