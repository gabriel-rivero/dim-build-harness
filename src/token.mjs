// token.json handling shared by the commands that call the Bungie API.
// Exports: readTokens, freshAccessToken.

import { readFile, writeFile } from "node:fs/promises";
import { refreshTokens } from "./bungie.mjs";
import { loadEnv } from "./env.mjs";

loadEnv();

/** Saved token set, with a message that says how to make one. */
export async function readTokens(file = "token.json") {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new Error(`No ${file}. Run "node src/login.mjs" first, then "node src/pull-inventory.mjs".`);
  }
}

/** The same token set with a live access token, refreshed and saved when it is about to expire. */
export async function freshAccessToken(tokens) {
  if (Date.now() < tokens.inception + tokens.expires_in * 1000 - 60_000) return tokens;
  const refreshed = await refreshTokens({
    refreshToken: tokens.refresh_token,
    clientId: process.env.BUNGIE_CLIENT_ID,
    clientSecret: process.env.BUNGIE_CLIENT_SECRET,
  });
  await writeFile("token.json", JSON.stringify(refreshed, null, 2));
  return refreshed;
}
