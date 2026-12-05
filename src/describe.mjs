// Turn a dim.gg loadout into readable build data by resolving hashes through the manifest.
// Exports: describeLoadout.

import { resolveHashes } from "./manifest.mjs";

const CLASS_NAMES = ["Titan", "Hunter", "Warlock", "Unknown"];

function collectHashes(loadout) {
  const hashes = [];
  for (const item of [...(loadout.equipped ?? []), ...(loadout.unequipped ?? [])]) {
    hashes.push(item.hash);
    for (const plug of Object.values(item.socketOverrides ?? {})) hashes.push(plug);
  }
  hashes.push(...(loadout.parameters?.mods ?? []));
  hashes.push(...Object.values(loadout.parameters?.modsByBucket ?? {}).flat());
  return hashes;
}

/** Readable build: items with perk/mod names, class, and requested stat constraints. */
export async function describeLoadout(loadout) {
  const defs = await resolveHashes(collectHashes(loadout));
  const name = (hash) => defs.get(hash)?.name || `#${hash}`;

  const items = (loadout.equipped ?? []).map((item) => {
    const def = defs.get(item.hash);
    return {
      hash: item.hash,
      name: name(item.hash),
      type: def?.type ?? "",
      tier: def?.tier ?? "",
      bucket: def?.bucket ?? 0,
      isCrafted: Boolean(item.craftedDate),
      perks: Object.entries(item.socketOverrides ?? {}).map(([socket, plug]) => ({
        socket: Number(socket),
        hash: plug,
        name: name(plug),
      })),
    };
  });

  return {
    name: loadout.name,
    classType: loadout.classType,
    class: CLASS_NAMES[loadout.classType] ?? "Unknown",
    notes: loadout.notes ?? "",
    items,
    mods: (loadout.parameters?.mods ?? []).map((hash) => ({ hash, name: name(hash) })),
    statConstraints: loadout.parameters?.statConstraints ?? [],
    searchQuery: loadout.parameters?.query ?? "",
    hasFashion: Boolean(loadout.parameters?.modsByBucket),
  };
}

/** Plain-text rendering of describeLoadout output, for a terminal or a model prompt. */
export function renderBuild(build) {
  const lines = [`${build.name} — ${build.class}`];
  if (build.notes) lines.push(build.notes);
  for (const item of build.items) {
    const tier = item.tier ? ` (${item.tier})` : "";
    lines.push(`- ${item.type || "Item"}: ${item.name}${tier}${item.isCrafted ? " [crafted]" : ""}`);
    for (const perk of item.perks) lines.push(`    perk: ${perk.name}`);
  }
  if (build.mods.length) lines.push(`Mods: ${build.mods.map((m) => m.name).join(", ")}`);
  for (const s of build.statConstraints) {
    lines.push(`Stat target ${s.statHash}: ${s.minStat ?? "-"}..${s.maxStat ?? "-"}`);
  }
  return lines.join("\n");
}
