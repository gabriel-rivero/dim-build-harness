// Keyless Bungie manifest access: fetch the item, bucket, collectible and vendor tables once, cache
// them, and extract display data for a set of hashes.
// Exports: resolveHashes, definitions, bucketNames, collectibleInfo, vendorNames, manifestInfo.

import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";

const MANIFEST = "https://www.bungie.net/Platform/Destiny2/Manifest/";
const CACHE_DIR = path.resolve("cache");
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Manifest version and the English table paths this tool needs. */
export async function manifestInfo() {
  const file = path.resolve(CACHE_DIR, "manifest-info.json");
  try {
    const cached = JSON.parse(await readFile(file, "utf8"));
    const complete = TABLE_KEYS.every((key) => cached[key]);
    if (complete && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) return cached;
  } catch {}

  const res = await fetch(MANIFEST, { headers: { "User-Agent": "dim-build-harness" } });
  if (!res.ok) throw new Error(`Manifest ${res.status}: ${await res.text()}`);
  const { Response } = await res.json();
  const paths = Response.jsonWorldComponentContentPaths.en;
  const info = {
    fetchedAt: Date.now(),
    version: Response.version,
    itemPath: paths.DestinyInventoryItemDefinition,
    bucketPath: paths.DestinyInventoryBucketDefinition,
    collectiblePath: paths.DestinyCollectibleDefinition,
    vendorPath: paths.DestinyVendorDefinition,
  };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(info));
  return info;
}

// A cache written by an older version of this file lacks the newer paths, so it is refetched.
const TABLE_KEYS = ["version", "itemPath", "bucketPath", "collectiblePath", "vendorPath"];

async function cachedTable(version, name, urlPath) {
  if (!urlPath) throw new Error(`The manifest has no ${name} table path`);
  await mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `${name}-${version}.json`);
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs < CACHE_MAX_AGE_MS) {
      return await readFile(file, "utf8");
    }
  } catch {}
  const res = await fetch(`https://www.bungie.net${urlPath}`, {
    headers: { "User-Agent": "dim-build-harness" },
  });
  if (!res.ok) throw new Error(`${name} table ${res.status}`);
  const text = await res.text();
  await writeFile(file, text);
  return text;
}

/** Item slots by hash, e.g. 1498876634 -> "Kinetic Weapons". */
export async function bucketNames(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, bucketPath } = await manifestInfo();
  const table = JSON.parse(await cachedTable(version, "buckets", bucketPath));
  const out = new Map();
  for (const hash of wanted) {
    out.set(hash, table[hash]?.displayProperties?.name ?? `bucket ${hash}`);
  }
  return out;
}

/** Vendor names by hash, e.g. 3298600270 -> "Monument to Lost Lights". */
export async function vendorNames(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, vendorPath } = await manifestInfo();
  const table = JSON.parse(await cachedTable(version, "vendors", vendorPath));
  const out = new Map();
  for (const hash of wanted) {
    out.set(hash, table[hash]?.displayProperties?.name ?? `vendor ${hash}`);
  }
  return out;
}

/**
 * Bungie's own acquisition text for collectibles, e.g. "Source: Exotic Archive at the Tower".
 * That string is the only trustworthy answer to "how do I get this now"; the model does not know.
 */
export async function collectibleInfo(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, collectiblePath } = await manifestInfo();
  const table = JSON.parse(await cachedTable(version, "collectibles", collectiblePath));
  const out = new Map();
  for (const hash of wanted) {
    const entry = table[hash];
    if (!entry) continue;
    out.set(hash, {
      name: entry.displayProperties?.name ?? "",
      source: entry.sourceString ?? "",
    });
  }
  return out;
}

// End index of the JSON object that starts at `start`, honoring strings and escapes.
function objectEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

function pick(def, hash) {
  if (!def) return { hash, name: "(unknown)" };
  return {
    hash,
    name: def.displayProperties?.name ?? "",
    description: def.displayProperties?.description ?? "",
    type: def.itemTypeDisplayName ?? "",
    tier: def.inventory?.tierTypeName ?? "",
    tierType: def.inventory?.tierType ?? 0,
    bucket: def.inventory?.bucketTypeHash ?? 0,
    classType: def.classType ?? 3,
    isExotic: def.inventory?.tierType === 6,
    element: ELEMENTS[def.defaultDamageType] ?? "none",
  };
}

// DestinyDamageType: 1 kinetic, 2 arc, 3 solar, 4 void, 6 stasis, 7 strand.
const ELEMENTS = { 1: "kinetic", 2: "arc", 3: "solar", 4: "void", 6: "stasis", 7: "strand" };

/** Raw item definitions for each hash, for fields pick() does not keep (collectible, sources). */
export async function definitions(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, itemPath } = await manifestInfo();
  const text = await cachedTable(version, "items", itemPath);
  return scan(text, wanted);
}

/**
 * Items by exact display name, for "what do I do to get X". This parses the whole item table, so
 * callers use it only for a name the user typed.
 */
export async function findItemsByName(names) {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  if (!wanted.size) return new Map();
  const { version, itemPath } = await manifestInfo();
  const table = JSON.parse(await cachedTable(version, "items", itemPath));
  const out = new Map();
  for (const [hash, def] of Object.entries(table)) {
    const name = def.displayProperties?.name;
    if (!name || def.redacted) continue;
    const key = name.toLowerCase();
    if (!wanted.has(key) || out.has(key)) continue;
    out.set(key, { hash: Number(hash), name, type: def.itemTypeDisplayName ?? "" });
  }
  return out;
}

/** One pass over the item table, parsing only the objects whose hash is wanted. */
function scan(text, wanted) {
  const out = new Map();
  const re = /"(\d{4,})":\{/g;
  for (let m; (m = re.exec(text)); ) {
    const hash = Number(m[1]);
    if (!wanted.has(hash) || out.has(hash)) continue;
    const start = m.index + m[0].length - 1;
    const end = objectEnd(text, start);
    if (end < 0) continue;
    try {
      out.set(hash, JSON.parse(text.slice(start, end)));
    } catch {}
    if (out.size === wanted.size) break;
  }
  return out;
}

/** Display data for each hash. One pass over the table, so large inventories stay fast. */export async function resolveHashes(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, itemPath } = await manifestInfo();
  const text = await cachedTable(version, "items", itemPath);
  const raw = scan(text, wanted);
  const out = new Map();
  for (const [hash, def] of raw) out.set(hash, pick(def, hash));
  for (const hash of wanted) {
    if (!out.has(hash)) out.set(hash, { hash, name: "(unknown)" });
  }
  return out;
}
