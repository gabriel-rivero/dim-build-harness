# dim build harness

Read a dim.gg loadout, resolve every hash to a name, and (optionally) ask a model which items
you own would improve it. Plain Node, no dependencies.

```
node src/cli.mjs describe "https://dim.gg/vdfcglq/1-A-A-Void-Nukes"
node src/cli.mjs advise   "https://dim.gg/vdfcglq/1-A-A-Void-Nukes" --goal "GM add clear"
```

## What works with no credentials (verified 2026-12-04)

- **A dim.gg link is a stored loadout, not an encoded blob.** `shareId` is the 7-char `[a-z0-9]`
  segment, the slug after it is cosmetic. One keyless GET returns the whole loadout:
  `GET https://api.destinyitemmanager.com/loadout_share?shareId=vdfcglq`
  (`{loadout: {id, name, classType, equipped: [{id, hash, socketOverrides}], parameters}}`).
- The dim.gg HTML page also embeds the app deep link
  `app.destinyitemmanager.com/loadouts?loadout=<JSON>`, so the JSON is recoverable from the page too.
- **Item hashes resolve with no API key.** `GET https://www.bungie.net/Platform/Destiny2/Manifest/`
  is open; the item table is at `jsonWorldComponentContentPaths.en.DestinyInventoryItemDefinition`
  (~40 MB, cached in `cache/` for 7 days).
- The `describe` command was run on the link above and produced the full build: Voidwalker with
  Chaos Accelerant / Feed the Void, Nothing Manacles, Wavesplitter, Lethal Abundance, Commemoration,
  Tablet of Ruin artifact perks, and all 24 mods.

So everything about the *build* is free and easy. The hard part is the *account*.

## The one thing that needs a login: inventory

"What's available for the account" means the player's inventory, and Bungie only returns inventory
components to the authenticated player. DIM reads them through its OAuth client, not the API key:
`getStores` in `src/app/bungie-api/destiny2-api.ts` uses `authenticatedHttpClient`. There is no
public inventory endpoint, and a dim.gg link does not expose the sharer's membership.

So `advise` needs your own Bungie app:

1. Create an app at <https://www.bungie.net/en/Application> with these values:
   - **Application Name** `dim-build-harness`, **Application Status** Private
   - **Website** `https://github.com/gabriel-rivero/dim-build-harness` (Bungie rejects
     `localhost` here; any public https URL works)
   - **OAuth Client Type** Confidential, **Origin Header** blank
   - **Redirect URL** `https://localhost:8721/callback`. Bungie only accepts HTTPS redirects, so
     the browser will fail to connect there. That is expected: the authorization code is in the
     address bar.
   - **Scope** tick only *Read your Destiny 2 information (Vault, Inventory, and Vendors)*. The
     others (move/equip, clans, notifications) are not used.
2. Copy the client id, client secret, and API key into a `.env` next to `package.json`:
   `BUNGIE_CLIENT_ID=`, `BUNGIE_CLIENT_SECRET=`, `BUNGIE_API_KEY=`. `.env` is git-ignored.
3. `node src/login.mjs` prints an authorize URL. Open it, approve, and the browser lands on
   `https://localhost:8721/callback?code=...&state=...`. Copy that whole URL and run
   `node src/login.mjs --code "<pasted URL>"`. A bare code works too. This writes `token.json`.
4. `node src/pull-inventory.mjs` resolves your linked membership and writes `inventory.json`.
   Set `BUNGIE_PLATFORM` if you are not on Steam (1 Xbox, 2 PSN, 3 Steam, 6 Epic).
5. `node src/cli.mjs advise <link> --goal "..."`.

The authorize request sends no `redirect_uri`, matching DIM (`src/app/login/Login.tsx`), so Bungie
uses whatever is registered on the app. The token exchange omits it for the same reason.

Throwaway shortcut: DIM's own login lives in browser `localStorage` under the key `authorization`
(`{accessToken: {value, expires, inception}, refreshToken: {...}, bungieMembershipId}`). Dump that
access token into `token.json` as `{access_token, refresh_token, expires_in, inception,
membership_id}` to skip steps 1-3. Access tokens last about an hour.

## Model call

- With `OPENROUTER_API_KEY` set, it posts to OpenRouter. Default model
  `google/gemma-4-31b-it:free`; override with `DIM_MODEL`. Free slugs change, so list them with
  `curl https://openrouter.ai/api/v1/models` and filter `:free`.
- Without the key, it uses local Ollama (`DIM_OLLAMA_MODEL`, default
  `baytout3/qwen3.5-uncensored:9b`).
- `--print-prompt` prints the exact messages without calling a model.

## Don't make the model do the optimizer's job

The combinatorial work is already deterministic in DIM, and it is better than an LLM at it:

- `src/app/loadout-builder/` — Loadout Optimizer searches your inventory for sets that hit stat and
  mod constraints.
- `src/app/loadout-analyzer/analysis.ts` — already reports `MissingItems`, `InvalidMods`,
  `NeedsArmorUpgrades`, `BetterStatsAvailable`, `DoesNotSatisfyStatConstraints`, empty fragment slots.

A free model is bad at stat math and does not know the live meta. It is fine at ranking a short,
pre-filtered list and writing the "why". `src/prompt.mjs` sends exactly that: the build, up to 10
owned alternatives per bucket, and your goal, with a rule not to invent anything.

## Files

| file | role |
| --- | --- |
| `src/loadout.mjs` | parse dim.gg / `?loadout=` URLs, fetch the share, build the deep link |
| `src/manifest.mjs` | keyless manifest fetch, cache, one-pass hash resolver |
| `src/describe.mjs` | loadout + defs -> readable build (items, perks, mods) |
| `src/bungie.mjs` | OAuth token exchange/refresh, linked profiles, profile read, inventory normalization |
| `src/login.mjs` | one-time OAuth code -> `token.json` |
| `src/env.mjs` | load `.env` without a dependency |
| `src/pull-inventory.mjs` | `token.json` -> `inventory.json` |
| `src/prompt.mjs` | choose owned candidates per bucket, build the chat messages |
| `src/llm.mjs` | OpenRouter or Ollama chat call |
| `src/cli.mjs` | `describe` and `advise` commands |

## What the model actually produced

Smoke test on the link above with local Gemma 4 e4b against a fake 14-item inventory: usable output
in ~5 minutes, correct format, and it did read the goal. It also crossed slots — proposed Contraverse
Hold for the helmet, Osmiomancy for legs, Sunshot for the machine gun. The system prompt now names the
slot rule and candidates are grouped by slot, but the real fix is to validate the answer against
bucket and hash before applying anything. That is why the model here recommends and does not apply.

## Limits

- A shared loadout stores instance ids and hashes, not rolls: most weapons have no
  `socketOverrides`, and armor stats are absent. Perk-roll advice needs the profile, not the share.
- Crafted items are matched by `craftedDate`, so a reshaped item can show as missing.
- The manifest table is a ~40 MB download the first time.
- Free OpenRouter models are rate-limited and often busy; local 6-9B models on this machine take
  roughly a minute just to load.

## Next steps worth doing

- Validate the model's swaps against bucket and hash, reject cross-slot suggestions, then emit a
  modified loadout JSON plus the deep link so applying it is one click in DIM.
- Request components 304 (item stats) and 305 (sockets) in `getProfile` so owned weapons carry
  perks and armor carries stat tiers; then `statConstraints` in the prompt mean something.
- Or drop the LLM entirely for the "what's wrong" pass and surface `loadout-analyzer` findings.

## License

MIT, see LICENSE.
