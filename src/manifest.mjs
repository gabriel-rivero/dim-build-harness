// Keyless Bungie manifest access: fetch the item definition table once, cache it, and
// extract display data for a set of hashes. Exports: resolveHashes.

import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";

const MANIFEST = "https://www.bungie.net/Platform/Destiny2/Manifest/";
const CACHE_DIR = path.resolve("cache");
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Manifest version and the English item-definition table path. */
export async function manifestInfo() {
  const res = await fetch(MANIFEST, { headers: { "User-Agent": "dim-build-harness" } });
  if (!res.ok) throw new Error(`Manifest ${res.status}`);
  const { Response } = await res.json();
  return {
    version: Response.version,
    itemPath: Response.jsonWorldComponentContentPaths.en.DestinyInventoryItemDefinition,
  };
}

async function cachedTable(version, itemPath) {
  await mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `items-${version}.json`);
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs < CACHE_MAX_AGE_MS) {
      return await readFile(file, "utf8");
    }
  } catch {}
  const res = await fetch(`https://www.bungie.net${itemPath}`, {
    headers: { "User-Agent": "dim-build-harness" },
  });
  if (!res.ok) throw new Error(`Item table ${res.status}`);
  const text = await res.text();
  await writeFile(file, text);
  return text;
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
  };
}

/** Display data for each hash. One pass over the table, so large inventories stay fast. */
export async function resolveHashes(hashes) {
  const wanted = new Set(hashes.filter((h) => Number.isFinite(h)));
  if (!wanted.size) return new Map();
  const { version, itemPath } = await manifestInfo();
  const text = await cachedTable(version, itemPath);
  const out = new Map();
  const re = /"(\d{4,})":\{/g;
  for (let m; (m = re.exec(text)); ) {
    const hash = Number(m[1]);
    if (!wanted.has(hash) || out.has(hash)) continue;
    const start = m.index + m[0].length - 1;
    const end = objectEnd(text, start);
    if (end < 0) continue;
    try {
      out.set(hash, pick(JSON.parse(text.slice(start, end)), hash));
    } catch {}
    if (out.size === wanted.size) break;
  }
  for (const hash of wanted) {
    if (!out.has(hash)) out.set(hash, { hash, name: "(unknown)" });
  }
  return out;
}
