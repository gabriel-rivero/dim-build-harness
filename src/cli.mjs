// Minimal CLI: decode a dim.gg build, print it, ask a model for changes, or plan what to chase.
// Usage: node src/cli.mjs describe <url>
//        node src/cli.mjs advise <url> [--inventory <file>] [--goal "<text>"] [--model <id>]
//                                     [--base-url <openai-compatible url>] [--opencode-model <provider/id>]
//        node src/cli.mjs next   <url> [--inventory <file>] [--goal "<text>"] [--print-prompt]

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseShareInput, fetchSharedLoadout, loadoutDeepLink, summarizeLoadout } from "./loadout.mjs";
import { describeLoadout, renderBuild } from "./describe.mjs";
import { buildPrompt, resolveAnswer, filterLegal, buildNextPrompt, parsePlan } from "./prompt.mjs";
import { getLinkedProfiles, getProfile } from "./bungie.mjs";
import { resolveHashes, findItemsByName } from "./manifest.mjs";
import { missingItems, vendorOffers, withSources } from "./sources.mjs";
import { readTokens, freshAccessToken } from "./token.mjs";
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

async function loadInventory() {
  const inventoryPath = arg("inventory", "inventory.json");
  return readFile(inventoryPath, "utf8")
    .then(JSON.parse)
    .catch(() => {
      throw new Error(`No ${inventoryPath}. Run "node src/pull-inventory.mjs" first, or pass --inventory <file>.`);
    });
}

async function main() {
  const command = process.argv[2];
  const input = process.argv[3];
  if (!command || !input) throw new Error("usage: cli.mjs describe|advise|next <dim.gg url>");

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

  const inventory = await loadInventory();
  const goal = arg("goal", "Suggest the highest-impact changes to this build.");
  const model = arg("model");
  const baseUrl = arg("base-url");
  const opencodeModel = arg("opencode-model");
  if (model) process.env.DIM_MODEL = model;
  if (baseUrl) process.env.DIM_BASE_URL = baseUrl;
  if (opencodeModel) process.env.DIM_OPENCODE_MODEL = opencodeModel;

  if (command === "next") {
    await next({ build, inventory, goal });
    return;
  }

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

/** What to chase: Bungie's own source text per missing item, vendor sales, then a model plan. */
async function next({ build, inventory, goal }) {
  let missing = await missingItems(build, inventory);

  // --want "Bad Juju, Commemoration" adds items the build does not list, which is how you ask
  // about a build idea before saving it.
  const want = arg("want");
  if (want) {
    const found = await findItemsByName(want.split(",").map((name) => name.trim()).filter(Boolean));
    const extra = [...found.values()]
      .filter((item) => !missing.some((m) => m.hash === item.hash))
      .map((item) => ({ hash: item.hash, name: item.name, type: item.type, tier: "" }));
    const ownedHashes = new Set((inventory.items ?? []).map((i) => i.hash));
    missing = [...missing, ...(await withSources(extra.filter((item) => !ownedHashes.has(item.hash))))];
    const alreadyOwned = extra.filter((item) => ownedHashes.has(item.hash)).map((item) => item.name);
    if (alreadyOwned.length) console.log(`You already own: ${alreadyOwned.join(", ")}\n`);
    if (!found.size) console.log(`No manifest item named "${want}"\n`);
  }

  if (!missing.length) {
    console.log("Every build item is already owned. Run `advise` for swaps instead.");
    return;
  }

  const tokens = await readTokens();
  const live = await freshAccessToken(tokens);
  const linked = await getLinkedProfiles({ accessToken: live.access_token, bungieMembershipId: tokens.membership_id });
  const target = (linked.profiles ?? []).find((m) => m.membershipType === Number(process.env.BUNGIE_PLATFORM ?? 3));
  if (!target) throw new Error("No linked Destiny membership. Check BUNGIE_PLATFORM in .env.");

  const profile = await getProfile({
    accessToken: live.access_token,
    membershipType: target.membershipType,
    destinyMembershipId: target.membershipId,
  });
  const characters = Object.entries(profile.characters?.data ?? {});
  const characterId = (characters.find(([, c]) => c.classType === build.classType) ?? characters[0])?.[0];
  if (!characterId) throw new Error("No character on this account.");

  let offers = [];
  try {
    offers = await vendorOffers(
      missing.map((item) => item.hash),
      {
        accessToken: live.access_token,
        apiKey: process.env.BUNGIE_API_KEY,
        membershipType: target.membershipType,
        membershipId: target.membershipId,
        characterId,
      },
    );
  } catch (err) {
    console.error(`vendor check skipped: ${err.message}`);
  }

  // Costs are currency hashes; name them and say how many the player has.
  const costDefs = await resolveHashes(offers.flatMap((offer) => offer.costs.map((cost) => cost.hash)));
  const owned = (hash) => (inventory.items ?? []).filter((i) => i.hash === hash).reduce((n, i) => n + (i.quantity ?? 1), 0);
  const decorated = offers.map((offer) => ({
    ...offer,
    costs: offer.costs.map((cost) => ({
      ...cost,
      name: costDefs.get(cost.hash)?.name ?? `item ${cost.hash}`,
      owned: owned(cost.hash),
    })),
  }));

  console.log(`Missing for ${build.name} (${build.class}), where Bungie says they come from:\n`);
  for (const item of missing) {
    console.log(`- ${item.name} (${item.type}, ${item.tier})`);
    console.log(`  ${item.source || "Bungie lists no source text"}`);
    for (const offer of decorated.filter((o) => o.itemHash === item.hash)) {
      const costs = offer.costs.map((c) => `${c.quantity} ${c.name} (you own ${c.owned})`).join(" + ");
      console.log(`  ${offer.canPurchase ? "on sale" : "listed, not purchasable now"} at ${offer.vendor}: ${costs}`);
    }
  }

  const messages = buildNextPrompt({ build, goal, missing, offers: decorated });
  if (process.argv.includes("--print-prompt")) {
    console.log(`\n${JSON.stringify(messages, null, 2)}`);
    return;
  }

  console.error(`\nmodel: ${chosenModel().label}`);
  const answer = await askModel(messages);
  const { steps, ignored } = parsePlan(answer);
  if (steps.length) {
    console.log("\nSuggested next steps:");
    for (const [i, step] of steps.entries()) console.log(`${i + 1}. ${step}`);
  } else {
    console.log(`\n${answer.trim()}`);
  }
  if (ignored.length) console.log(`\n(${ignored.length} non-step lines ignored)`);
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
