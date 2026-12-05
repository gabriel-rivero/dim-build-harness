// Bungie OAuth and profile reads. Inventory lives behind the authenticated user, so this
// module needs your own Bungie application (client id, client secret, API key).
// Exports: authorizeUrl, exchangeCode, refreshTokens, getProfile, normalizeInventory.

import { resolveHashes } from "./manifest.mjs";

const TOKEN_URL = "https://www.bungie.net/platform/app/oauth/token/";
const AUTHORIZE_URL = "https://www.bungie.net/en/OAuth/Authorize";
const API = "https://www.bungie.net/Platform";
const PLATFORM = 3; // Steam. Change if your account lives elsewhere.
const COMPONENTS = [100, 102, 200, 201, 205];

/** URL to open in a browser to get an authorization code. */
export function authorizeUrl({ clientId, state, redirectUri }) {
  const params = new URLSearchParams({ client_id: clientId, response_type: "code", state });
  if (redirectUri) params.set("redirect_uri", redirectUri);
  return `${AUTHORIZE_URL}?${params}`;
}

function form(fields) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  };
}

/** Token set from an authorization code. */
export async function exchangeCode({ code, clientId, clientSecret }) {
  const res = await fetch(
    TOKEN_URL,
    form({ grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret }),
  );
  if (!res.ok) throw new Error(`Token exchange ${res.status}: ${await res.text()}`);
  return withInception(await res.json());
}

/** Refresh an expired access token. */
export async function refreshTokens({ refreshToken, clientId, clientSecret }) {
  const res = await fetch(
    TOKEN_URL,
    form({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  );
  if (!res.ok) throw new Error(`Token refresh ${res.status}: ${await res.text()}`);
  return withInception(await res.json());
}

function withInception(tokens) {
  return { ...tokens, inception: Date.now() };
}

function apiKey() {
  const key = process.env.BUNGIE_API_KEY;
  if (!key) throw new Error("Set BUNGIE_API_KEY (from bungie.net/Application)");
  return key;
}

async function apiGet(path, accessToken) {
  const res = await fetch(`${API}${path}`, {
    headers: { "X-API-Key": apiKey(), Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.ErrorCode && body.ErrorCode !== 1) throw new Error(`${path}: ${body.Message}`);
  return body.Response;
}

/** Destiny memberships linked to a Bungie.net account. */
export async function getLinkedProfiles({ accessToken, bungieMembershipId }) {
  return apiGet(
    `/Destiny2/254/Profile/${bungieMembershipId}/LinkedProfiles/?getAllMemberships=true`,
    accessToken,
  );
}

/** Raw Destiny profile with the components needed for a build review. */
export async function getProfile({ accessToken, membershipType, destinyMembershipId }) {
  return apiGet(
    `/Destiny2/${membershipType}/Profile/${destinyMembershipId}/?components=${COMPONENTS.join(",")}`,
    accessToken,
  );
}

/** Flat owned-item list with names, grouped later by bucket. */
export async function normalizeInventory(profile, { membershipId }) {
  const characters = profile.characters?.data ?? {};
  const classOf = (characterId) => characters[characterId]?.classType ?? 3;
  const rows = [];

  const push = (items, where, classType) => {
    for (const item of items ?? []) {
      rows.push({
        hash: item.itemHash,
        instanceId: item.itemInstanceId,
        bucket: item.bucketHash,
        location: where,
        classType,
      });
    }
  };

  push(profile.profileInventory?.data?.items, "vault", 3);
  for (const [id, char] of Object.entries(characters)) {
    push(profile.characterInventories?.data?.[id]?.items, `${char.classType}:inventory`, char.classType);
    push(profile.characterEquipment?.data?.[id]?.items, `${char.classType}:equipped`, char.classType);
  }

  const defs = await resolveHashes(rows.map((r) => r.hash));
  const items = rows.map((row) => {
    const def = defs.get(row.hash) ?? {};
    return {
      ...row,
      name: def.name ?? "",
      type: def.type ?? "",
      tier: def.tier ?? "",
      tierRank: def.tierType ?? 0,
      isExotic: Boolean(def.isExotic),
    };
  });

  return { membershipId, platform: PLATFORM, characterCount: Object.keys(characters).length, items };
}
