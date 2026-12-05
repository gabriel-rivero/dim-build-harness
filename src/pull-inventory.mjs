// Pull owned items into inventory.json, refreshing token.json when the access token expired.
// Usage: node src/pull-inventory.mjs
// BUNGIE_PLATFORM picks the Destiny membership when several are linked: 1 Xbox, 2 PSN, 3 Steam, 6 Epic.

import { readFile, writeFile } from "node:fs/promises";
import { getLinkedProfiles, getProfile, normalizeInventory } from "./bungie.mjs";
import { readTokens, freshAccessToken } from "./token.mjs";
import { loadEnv } from "./env.mjs";

loadEnv();

const PLATFORM = Number(process.env.BUNGIE_PLATFORM ?? 3);

async function main() {
  const tokens = await readTokens();
  const live = await freshAccessToken(tokens);

  const linked = await getLinkedProfiles({
    accessToken: live.access_token,
    bungieMembershipId: tokens.membership_id,
  });
  const memberships = linked.profiles ?? [];
  const target = memberships.find((m) => m.membershipType === PLATFORM) ?? memberships[0];
  if (!target) throw new Error("No Destiny membership linked to this Bungie account");

  console.log(`Reading ${target.displayName ?? target.membershipId} (type ${target.membershipType})`);
  const profile = await getProfile({
    accessToken: live.access_token,
    membershipType: target.membershipType,
    destinyMembershipId: target.membershipId,
  });
  const inventory = await normalizeInventory(profile, {
    membershipId: target.membershipId,
    membershipType: target.membershipType,
  });
  await writeFile("inventory.json", JSON.stringify(inventory, null, 2));
  console.log(`${inventory.items.length} items written to inventory.json (${inventory.characterCount} characters)`);
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
