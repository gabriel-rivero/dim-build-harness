// Where the build's missing items come from: Bungie's own source text for each, plus which vendors
// sell them right now. Exports: unownedBuildItems, missingItems, vendorOffers.

import { definitions, collectibleInfo, vendorNames } from "./manifest.mjs";
import { RELEVANT_BUCKETS } from "./prompt.mjs";

const API = "https://www.bungie.net/Platform";
// The exotic kiosk is split into one vendor page per expansion ("Forsaken Exotics", ...), plus Xûr.
const EXOTIC_VENDORS = /exotics|monument|lost lights|xûr|xur/i;
const REQUEST_TRIES = 2;

/** GET with one retry: Bungie and the local network both drop a connection now and then. */
async function getJson(url, headers) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetch(url, { headers });
      return await res.json();
    } catch (err) {
      if (attempt >= REQUEST_TRIES) throw err;
    }
  }
}

/** Build items the player does not own, combat slots only. Pure, so the shape is testable. */
export function unownedBuildItems(build, inventory) {
  const owned = new Set((inventory.items ?? []).map((i) => i.hash));
  return build.items
    .filter((item) => RELEVANT_BUCKETS.has(item.bucket) && !owned.has(item.hash))
    .map((item) => ({ hash: item.hash, name: item.name, type: item.type, tier: item.tier }));
}

/** Adds type, tier and the collectible's source string to bare item rows. */
export async function withSources(items) {
  if (!items.length) return [];
  const defs = await definitions(items.map((item) => item.hash));
  const collectibleHashes = [...defs.values()].map((def) => def.collectibleHash).filter(Boolean);
  const collected = await collectibleInfo(collectibleHashes);

  return items.map((item) => {
    const def = defs.get(item.hash) ?? {};
    const collectible = def.collectibleHash ? collected.get(def.collectibleHash) : undefined;
    return {
      ...item,
      type: item.type || def.itemTypeDisplayName || "",
      tier: item.tier || def.inventory?.tierTypeName || "",
      source: collectible?.source || def.displaySource || "",
    };
  });
}

/**
 * Missing build items with the collectible's source string. That string is the only trustworthy
 * answer to "how do I get this now": the model's training data predates the content vault.
 */
export async function missingItems(build, inventory) {
  return withSources(unownedBuildItems(build, inventory));
}

/**
 * Vendor sales for the given item hashes, limited to the vendors that sell exotic gear. Sales carry
 * the currency hashes, not names; the caller resolves those.
 */
export async function vendorOffers(hashes, { accessToken, apiKey, membershipType, membershipId, characterId }) {
  const wanted = new Set(hashes);
  if (!wanted.size) return [];
  const headers = { "X-API-Key": apiKey, Authorization: `Bearer ${accessToken}` };
  const base = `${API}/Destiny2/${membershipType}/Profile/${membershipId}/Character/${characterId}`;

  const list = await getJson(`${base}/Vendors/?components=400`, headers);
  const openVendors = Object.keys(list.Response?.vendors?.data ?? {}).map(Number);
  const names = await vendorNames(openVendors);
  const exoticVendors = openVendors.filter((hash) => EXOTIC_VENDORS.test(names.get(hash) ?? ""));

  const offers = [];
  for (const vendorHash of exoticVendors) {
    const page = await getJson(`${base}/Vendors/${vendorHash}/?components=400,401,402`, headers);
    const sales = page.Response?.sales?.data ?? {};
    for (const sale of Object.values(sales)) {
      if (!wanted.has(sale.itemHash)) continue;
      offers.push({
        itemHash: sale.itemHash,
        vendor: names.get(vendorHash) ?? `vendor ${vendorHash}`,
        costs: (sale.costs ?? []).map((cost) => ({ hash: cost.itemHash, quantity: cost.quantity })),
        canPurchase: (sale.failureIndexes ?? []).length === 0,
      });
    }
  }
  return offers;
}
