// Fetch and normalize DIM loadout share links (dim.gg and ?loadout= deep links).
// Exports: parseShareInput, fetchSharedLoadout, loadoutDeepLink, summarizeLoadout.

const DIM_API = "https://api.destinyitemmanager.com";
const APP = "https://app.destinyitemmanager.com";

/** Share id from a dim.gg URL, a bare share id, or the JSON in an app ?loadout= URL. */
export function parseShareInput(input) {
  const text = String(input).trim();
  const dimGg = text.match(/^(?:(?:https?:\/\/)?dim\.gg\/)?([a-z0-9]{7,})(?:\/.*)?$/i);
  if (dimGg) return { kind: "shareId", shareId: dimGg[1] };
  try {
    const url = new URL(text);
    const inline = url.searchParams.get("loadout");
    if (url.pathname.endsWith("/loadouts") && inline) {
      return { kind: "loadout", loadout: JSON.parse(inline) };
    }
  } catch {}
  throw new Error(`Not a dim.gg share link or app loadout URL: ${text}`);
}

/** Full loadout JSON for a dim.gg share id. The endpoint needs no auth. */
export async function fetchSharedLoadout(shareId) {
  const res = await fetch(
    `${DIM_API}/loadout_share?shareId=${encodeURIComponent(shareId)}`,
    { headers: { "User-Agent": "dim-build-harness" } },
  );
  if (!res.ok) throw new Error(`DIM API ${res.status}: ${await res.text()}`);
  const { loadout } = await res.json();
  return loadout;
}

/** App deep link that opens the loadout in DIM without saving a new share. */
export function loadoutDeepLink(loadout) {
  return `${APP}/loadouts?loadout=${encodeURIComponent(JSON.stringify(loadout))}`;
}

/** Counts and class name for a loadout, before any manifest lookups. */
export function summarizeLoadout(loadout) {
  const mods = loadout.parameters?.mods?.length ?? 0;
  return {
    name: loadout.name,
    classType: loadout.classType,
    equipped: loadout.equipped?.length ?? 0,
    unequipped: loadout.unequipped?.length ?? 0,
    mods,
    hasFashion: Boolean(loadout.parameters?.modsByBucket),
    notes: loadout.notes ?? "",
  };
}
