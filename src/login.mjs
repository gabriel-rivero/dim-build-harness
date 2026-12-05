// One-time Bungie login. Either catch the code on a local port, or exchange a code you paste.
// Needs BUNGIE_CLIENT_ID and BUNGIE_CLIENT_SECRET in the environment.
// Usage: node src/login.mjs            (local callback on 127.0.0.1:8721)
//        node src/login.mjs --code XYZ (redirect URL is not reachable from this machine)

import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { authorizeUrl, exchangeCode } from "./bungie.mjs";

const PORT = 8721;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

async function main() {
  const clientId = required("BUNGIE_CLIENT_ID");
  const clientSecret = required("BUNGIE_CLIENT_SECRET");

  const codeIndex = process.argv.indexOf("--code");
  if (codeIndex >= 0) {
    const code = process.argv[codeIndex + 1];
    const tokens = await exchangeCode({ code, clientId, clientSecret });
    await writeFile("token.json", JSON.stringify(tokens, null, 2));
    console.log(`Saved token.json for membership ${tokens.membership_id}`);
    return;
  }

  const state = crypto.randomUUID();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, REDIRECT);
    if (url.pathname !== "/callback") return;
    const code = url.searchParams.get("code");
    if (!code || url.searchParams.get("state") !== state) {
      res.writeHead(400).end("Missing code or state mismatch");
      return;
    }
    try {
      const tokens = await exchangeCode({ code, clientId, clientSecret });
      await writeFile("token.json", JSON.stringify(tokens, null, 2));
      res.writeHead(200, { "Content-Type": "text/plain" }).end("Logged in. Close this tab.");
      console.log(`Saved token.json for membership ${tokens.membership_id}`);
    } catch (err) {
      res.writeHead(500).end(err.message);
      console.error(err.message);
    } finally {
      server.close();
    }
  });

  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Open this URL and approve:\n\n${authorizeUrl({ clientId, state, redirectUri: REDIRECT })}\n`);
    console.log(`Waiting on ${REDIRECT} ... if the redirect is not reachable, rerun with --code <code>.`);
  });
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (from bungie.net/Application)`);
  return value;
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
