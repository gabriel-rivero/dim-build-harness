// Build the model prompt (a short menu of owned items per slot) and resolve its answer back to
// item names the app can trust. The model never handles hashes: it names items, this module maps
// names to hashes within the slot, so an invented item is caught instead of applied.
// Exports: selectCandidates, buildPrompt, resolveAnswer, filterLegal, buildNextPrompt, parsePlan.

import { bucketNames } from "./manifest.mjs";

const CANDIDATES_PER_SLOT = 5;
const EXOTICS_PER_SLOT = 2;

// Slots where a swap changes what the build can do. Ghost, ship, vehicle, emblem and artifact are
// left out: they either do nothing for combat or are cosmetic.
export const RELEVANT_BUCKETS = new Set([
  1498876634, // Kinetic Weapons
  2465295065, // Energy Weapons
  953998645, // Power Weapons
  3448274439, // Helmet
  3551918588, // Gauntlets
  14239492, // Chest Armor
  20886954, // Leg Armor
  1585787867, // Class Armor
  3284755031, // Subclass
]);

const SYSTEM = `You review Destiny 2 builds. You get the current build and the items the player owns,
grouped by slot. Reply with change lines only, at most 5:
SLOT: current item -> replacement (short reason)
Rules:
- The replacement must be in that slot's owned list, copied exactly as written. Never invent an item.
- The final build, including every item you do not change, may hold one exotic weapon and one exotic
  armor piece. Count them before you answer and drop the weakest exotic.
- A build item marked "not owned" must be replaced.
Do not restate the inventory, add headings or use tables. If nothing needs changing, reply exactly:
no changes.`;

/** Owned items per build slot, deduplicated by name, trimmed to a few per slot. */
export async function selectCandidates(inventory, build) {
  const buildBuckets = new Set(build.items.map((i) => i.bucket).filter((b) => RELEVANT_BUCKETS.has(b)));
  const used = new Set(build.items.map((i) => i.hash));
  const byBucket = new Map();

  for (const item of inventory.items ?? []) {
    if (!buildBuckets.has(item.bucket) || used.has(item.hash)) continue;
    if (item.classType !== 3 && item.classType !== build.classType) continue;
    const list = byBucket.get(item.bucket) ?? [];
    if (list.some((x) => x.name === item.name)) continue; // one line per item name
    list.push(item);
    byBucket.set(item.bucket, list);
  }

  const names = await bucketNames([...buildBuckets]);
  const slotOf = new Map(build.items.map((i) => [i.bucket, names.get(i.bucket)]));

  return [...byBucket].map(([bucket, list]) => {
    const byName = (a, b) => a.name.localeCompare(b.name);
    const exotics = list.filter((i) => i.isExotic).sort(byName).slice(0, EXOTICS_PER_SLOT);
    const legendaries = list.filter((i) => !i.isExotic).sort(byName);
    return {
      slot: slotOf.get(bucket) ?? names.get(bucket) ?? `bucket ${bucket}`,
      bucket,
      items: [...exotics, ...legendaries]
        .slice(0, CANDIDATES_PER_SLOT)
        .map((i) => ({ name: i.name, hash: i.hash, tier: i.tier, type: i.type, element: i.element, isExotic: Boolean(i.isExotic) })),
    };
  });
}

/** Readable build + owned menu, in plain text. Small models follow text far better than JSON. */
function render({ build, candidates, goal, owned }) {
  const lines = [`Goal: ${goal}`, "", `Current build (${build.class}): ${build.name}`];

  for (const item of build.items) {
    if (!RELEVANT_BUCKETS.has(item.bucket)) continue;
    const state = owned.has(item.hash) ? "owned" : "not owned";
    lines.push(`- ${item.slotName ?? item.type}: ${item.name} (${item.tier}, ${state})`);
  }

  lines.push("", "Owned alternatives, best per slot:");
  for (const slot of candidates) {
    if (!slot.items.length) continue;
    const list = slot.items.map((i) => `${i.name} (${i.tier}${i.element !== "none" ? `, ${i.element}` : ""})`);
    lines.push(`- ${slot.slot}: ${list.join(", ")}`);
  }

  lines.push(
    "",
    "Limits for the final build: 1 exotic weapon, 1 exotic armor piece. Every other slot must use a",
    "Legendary or Common item from that slot's list.",
    "Reply with change lines only.",
  );
  return lines.join("\n");
}

/** Chat messages for a model, plus the candidate list the answer is resolved against. */
export async function buildPrompt({ build, inventory, goal }) {
  // Build items carry no slot name, so ask the bucket table once for rendering.
  const buckets = await bucketNames(build.items.map((i) => i.bucket));
  const named = { ...build, items: build.items.map((i) => ({ ...i, slotName: buckets.get(i.bucket) })) };
  const owned = new Set((inventory.items ?? []).map((i) => i.hash));
  const candidates = await selectCandidates(inventory, named);
  const text = render({ build: named, candidates, goal, owned });

  return { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text }], candidates };
}

const CHANGE_LINE = /^\s*[-*]?\s*(?<slot>[^:]+):\s*(?<current>.+?)\s*(?:->|→|=>)\s*(?<replacement>.+?)\s*(?:[—–]\s*(?<reason>.+))?$/;

/** Split a line on semicolons that are not inside parentheses, so "(a; b)" stays one reason. */
function splitSwaps(line) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "(") depth += 1;
    else if (line[i] === ")") depth = Math.max(0, depth - 1);
    else if (line[i] === ";" && depth === 0) {
      parts.push(line.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(line.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** Map each change line back to a real owned item in that slot. Invented names are returned. */
export function resolveAnswer(answer, candidates) {
  if (/^\s*no changes\s*$/i.test(answer)) return { changes: [], unresolved: [], unparsed: [] };

  const bySlot = new Map(candidates.map((s) => [s.slot.toLowerCase(), s]));
  const changes = [];
  const unresolved = [];
  const unparsed = [];

  for (const line of answer.split(/\r?\n/)) {
    if (!line.trim() || /^#/.test(line) || /^reply with/i.test(line)) continue;

    // Small models pack several swaps onto one line ("Helmet: a -> b; Chest: c -> d").
    let handled = false;
    for (const segment of splitSwaps(line)) {
      const match = CHANGE_LINE.exec(segment.trim());
      if (!match) continue;
      handled = true;

      const { slot, current, replacement, reason } = match.groups;
      const bucket = bySlot.get(slot.trim().toLowerCase());
      if (!bucket) {
        unparsed.push(segment.trim());
        continue;
      }
      let clean = replacement.replace(/[*_`]/g, "").trim();
      // Drop trailing "(reason)" notes, including two of them: "(Exotic) (good for grenades)".
      while (/\([^)]*\)$/.test(clean)) clean = clean.replace(/\s*\([^)]*\)$/, "").trim();
      clean = clean.toLowerCase();
      const item = bucket.items.find((i) => i.name.toLowerCase() === clean);
      if (!item) {
        unresolved.push({ slot: bucket.slot, replacement: replacement.trim() });
        continue;
      }
      changes.push({
        slot: bucket.slot,
        bucket: bucket.bucket,
        current: current.trim(),
        name: item.name,
        hash: item.hash,
        isExotic: Boolean(item.isExotic),
        reason: reason?.trim() ?? "",
      });
    }

    if (!handled) unparsed.push(line.trim());
  }

  return { changes, unresolved, unparsed };
}

const WEAPON_BUCKETS = new Set([1498876634, 2465295065, 953998645]);
const ARMOR_BUCKETS = new Set([3448274439, 3551918588, 14239492, 20886954, 1585787867]);

/**
 * Apply the changes in the model's order, blocking any that would break Destiny's one-exotic rule,
 * then report the combat slots whose final item the player still does not own.
 * The model does not reliably count; the rule is enforced here instead of asked for.
 */
export function filterLegal(changes, build, owned) {
  const final = new Map();
  for (const item of build.items) {
    final.set(item.bucket, { name: item.name, isExotic: item.tier === "Exotic", hash: item.hash });
  }

  const exoticsIn = (buckets) =>
    [...final].filter(([bucket, item]) => buckets.has(bucket) && item.isExotic).map(([, item]) => item.name);

  const accepted = [];
  const blocked = [];
  for (const change of changes) {
    const previous = final.get(change.bucket);
    final.set(change.bucket, { name: change.name, isExotic: change.isExotic, hash: change.hash });

    const weapons = exoticsIn(WEAPON_BUCKETS);
    const armor = exoticsIn(ARMOR_BUCKETS);
    const reason =
      weapons.length > 1
        ? `would be ${weapons.length} exotic weapons (${weapons.join(", ")})`
        : armor.length > 1
          ? `would be ${armor.length} exotic armor pieces (${armor.join(", ")})`
          : null;

    if (reason) {
      final.set(change.bucket, previous);
      blocked.push({ ...change, reason });
    } else {
      accepted.push(change);
    }
  }

  const missing = owned
    ? [...final]
        .filter(([bucket, item]) => RELEVANT_BUCKETS.has(bucket) && !owned.has(item.hash))
        .map(([, item]) => item.name)
    : [];

  return { accepted, blocked, missing };
}

const NEXT_SYSTEM = `You plan catch-up steps for a returning Destiny 2 player. You get the target
build, the goal, and the items they do not own, each with Bungie's own source text and, when there is
one, a vendor that sells it right now.
Reply with at most 5 steps, one per line:
STEP: <action> - <why>
Rules:
- For how to obtain an item, use only the source text or the vendor given. Never invent a quest, a
  location, an activity or a vendor, and never say an item is farmable somewhere that is not listed.
- If an item has no source text, say to check Collections in game rather than guessing.
- Prefer what is available now: a vendor sale or an owned currency first, then the source text.
- Do not restate the inventory, add headings or use tables. If nothing is missing, reply exactly:
nothing to do.`;

/** Prompt for "what do I do next": the build, what is missing, and Bungie's own source text. */
export function buildNextPrompt({ build, goal, missing, offers }) {
  const lines = [`Goal: ${goal}`, "", `Target build (${build.class}): ${build.name}`, ""];
  lines.push("Missing items:");

  for (const item of missing) {
    lines.push(`- ${item.name} (${item.type}, ${item.tier})`);
    lines.push(`  Bungie says: ${item.source || "no source text"}`);
    for (const offer of offers.filter((o) => o.itemHash === item.hash)) {
      const costs = offer.costs.map((c) => `${c.quantity} ${c.name} (you own ${c.owned})`).join(" + ");
      const state = offer.canPurchase ? "on sale" : "listed but you cannot buy it now";
      lines.push(`  ${state} at ${offer.vendor}: ${costs}`);
    }
  }

  lines.push("", "Reply with STEP lines only.");
  return [{ role: "system", content: NEXT_SYSTEM }, { role: "user", content: lines.join("\n") }];
}

/** Steps from a model reply. Anything that is not a step line is returned separately. */
export function parsePlan(answer) {
  const steps = [];
  const ignored = [];
  for (const line of answer.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    const match = /^(?:[-*]|\d+[.)])?\s*STEP\s*[:\-]\s*(.+)$/i.exec(text);
    if (match) steps.push(match[1].trim());
    else ignored.push(text);
  }
  return { steps, ignored };
}
