// Build the model prompt: the current build plus a trimmed menu of owned alternatives.
// Exports: selectCandidates, buildPrompt.

const CANDIDATES_PER_BUCKET = 10;
const CLASS_NAMES = ["Titan", "Hunter", "Warlock", "Unknown"];

/** Owned items to offer as alternatives, grouped by bucket and trimmed per slot. */
export function selectCandidates(inventory, build) {
  const used = new Set(build.items.map((i) => i.hash));
  const slotOf = new Map(build.items.map((i) => [i.bucket, i.type]));
  const byBucket = new Map();
  for (const item of inventory.items ?? []) {
    if (!item.hash || used.has(item.hash)) continue;
    if (item.classType !== undefined && item.classType !== 3 && item.classType !== build.classType) {
      continue;
    }
    const list = byBucket.get(item.bucket) ?? [];
    list.push(item);
    byBucket.set(item.bucket, list);
  }
  const out = [];
  for (const [bucket, list] of byBucket) {
    const sorted = list.sort((a, b) => (b.tierRank ?? 0) - (a.tierRank ?? 0));
    const slot = slotOf.get(bucket) || sorted[0]?.type || `bucket ${bucket}`;
    out.push({ slot, bucket, items: sorted.slice(0, CANDIDATES_PER_BUCKET) });
  }
  return out;
}

const SYSTEM = `You suggest Destiny 2 build changes. You get a current build and a list of items the
player owns, grouped by slot. Only suggest swaps using owned items, and only within the same slot:
never put a weapon in an armor slot or a gauntlet in a helmet slot. Use item hashes exactly as given.
Do not invent items, perks, stats or game knowledge you were not given. If the owned list is too thin
to judge, say so. Answer as: one short paragraph of what to change, then a bullet list where each
bullet is "slot: current -> owned alternative (reason)".`;

/** Chat messages for a model: system rules, the build, the owned shortlist, the goal. */
export function buildPrompt({ build, inventory, goal }) {
  const candidates = selectCandidates(inventory, build);
  const payload = {
    goal,
    build: {
      name: build.name,
      class: CLASS_NAMES[build.classType] ?? "Unknown",
      items: build.items.map((i) => ({
        slot: i.type,
        bucket: i.bucket,
        name: i.name,
        hash: i.hash,
        tier: i.tier,
        perks: i.perks.map((p) => p.name),
      })),
      mods: build.mods.map((m) => m.name),
      statConstraints: build.statConstraints,
    },
    ownedByBucket: candidates,
  };
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: JSON.stringify(payload, null, 2) },
  ];
}
