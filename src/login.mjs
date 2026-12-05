// One-time Bungie login: print the authorize URL, take the redirect you land on, write token.json.
// Bungie only accepts an https redirect URL, so the registered callback is usually unreachable from
// this machine. The browser still ends up on `...?code=...`; paste that whole URL here.
//
// Usage: node src/login.mjs                        print the authorize URL
//        node src/login.mjs --code <code|url>      exchange it and save token.json

import { writeFile } from "node:fs/promises";
import { authorizeUrl, exchangeCode } from "./bungie.mjs";
import { loadEnv } from "./env.mjs";

loadEnv();

async function main() {
  const clientId = required("BUNGIE_CLIENT_ID");
  const clientSecret = required("BUNGIE_CLIENT_SECRET");

  const code = arg("code") ?? arg("url");
  if (!code) {
    const state = crypto.randomUUID();
    console.log("Open this URL, approve, then copy the address bar of the page it lands on:\n");
    console.log(authorizeUrl({ clientId, state }));
    console.log(`\nThen run: node src/login.mjs --code "<that url or just the code>"`);
    return;
  }

  const tokens = await exchangeCode({ code: extractCode(code), clientId, clientSecret });
  await writeFile("token.json", JSON.stringify(tokens, null, 2));
  console.log(`Saved token.json for Bungie membership ${tokens.membership_id}`);
  console.log("Next: node src/pull-inventory.mjs");
}

/** Accept either a bare code or the full redirect URL the browser landed on. */
function extractCode(input) {
  if (/^https?:\/\//i.test(input)) {
    const url = new URL(input);
    const code = url.searchParams.get("code");
    if (!code) throw new Error(`No ?code= in ${input}`);
    return code;
  }
  return input.trim();
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env (from bungie.net/en/Application)`);
  return value;
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
