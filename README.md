# dim build harness

Read a dim.gg loadout, resolve every hash to a name, and (optionally) ask a model which items
you own would improve it. Plain Node, no dependencies.

```
node src/cli.mjs describe "https://dim.gg/vdfcglq/1-A-A-Void-Nukes"
node src/cli.mjs advise   "https://dim.gg/vdfcglq/1-A-A-Void-Nukes" --goal "GM add clear"
node src/cli.mjs next     "https://dim.gg/vdfcglq/1-A-A-Void-Nukes" --want "Bad Juju"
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
   - **Scope** tick *Read your Destiny 2 information (Vault, Inventory, and Vendors)*. This is the
     only scope the harness needs. *Move and equip Destiny items* is optional and only matters if you
     add the `--apply` step described in "Applying changes".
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

## Reading the account

Two Bungie API behaviours decide how this works:

- **Vault items all report the same `bucketHash`.** Component 102 returns every vaulted item with
  `bucketHash: 138197802` ("General"), not the slot it goes in. On a real account that hid 477 of
  865 items, including most of the arsenal. `normalizeInventory` therefore takes the slot from the
  item definition (`inventory.bucketTypeHash`) and treats the profile value as the container.
- **Class is only reliable on the definition.** Vaulted armor has `classType: 3` in the profile, so
  the manifest value is used and Titan/Hunter armor is filtered out of a Warlock build.

`inventory.json` is a flat list: `{hash, name, type, tier, bucket, element, classType, location,
isEquipped}`. Component 304 (stats) and 305 (sockets) are not requested yet, so armor stat tiers and
weapon perks are absent.

## Model call

Four backends, checked in this order:

1. `DIM_BASE_URL` — any OpenAI-compatible server, with `DIM_MODEL` and optional `DIM_API_KEY`.
   Example: a local router such as the NOAPI browser bridge on `http://127.0.0.1:8787/v1`.
2. `DIM_OPENCODE_MODEL` — a model the [OpenCode](https://opencode.ai) app is already signed in for,
   as `provider/model`. No second key. The harness calls OpenCode's own stateless generate route
   through `opencode api`, so the prompt gets one model reply and no agent tools.
3. `OPENROUTER_API_KEY` — OpenRouter directly, default `google/gemma-4-31b-it:free`, override with
   `DIM_MODEL`. Free slugs change, so filter `https://openrouter.ai/api/v1/models` for `:free`.
4. Nothing set — local Ollama (`DIM_OLLAMA_MODEL`, default `baytout3/qwen3.5-uncensored:9b`).

```
node src/cli.mjs advise <link> --goal "..." --opencode-model opencode-go/iceman-contributor-free
node src/cli.mjs advise <link> --goal "..." --base-url http://127.0.0.1:8787/v1 --model claude
node src/cli.mjs advise <link> --goal "..." --model google/gemma-4-31b-it:free   # needs OPENROUTER_API_KEY
```

`--print-prompt` prints the exact messages without calling a model.

Free models seen working through an existing OpenCode install, no OpenRouter key:

| ref | result |
| --- | --- |
| `console-openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | good on `next`: bought Bad Juju with the owned cipher, Iron Banner for Lethal Abundance, Deep Stone Crypt for Commemoration, and refused to invent a source for Nothing Manacles |
| `opencode-go/iceman-contributor-free` | the best free model for `advise`, but it was retired from the catalog within a day |

Free slugs rotate: `iceman` disappeared between runs, `opencode/*-free` answered
`429 Free usage limit reached`, and the free OpenRouter models behind OpenCode's gateway answer `429`
when the provider is busy. `opencode models | grep free` prints the current list.

The model is given plain text, not JSON, and it never sees hashes. It replies with lines like
`Energy Weapons: Wavesplitter -> Borealis (void, and the build runs void)`. Three deterministic
passes then decide what survives:

- `resolveAnswer` maps each line back to a real owned item **in that slot**, so an invented item or a
  cross-slot swap is reported as unresolved instead of applied. It splits several swaps packed on
  one line, outside parentheses, because small models do that.
- `filterLegal` applies the changes in order and blocks any that would leave more than one exotic
  weapon or one exotic armor piece, naming the clash. A small model fails that count even when the
  limit is stated in the prompt, so it is enforced in code and the blocked lines are printed rather
  than silently dropped.
- Anything still not owned after the legal swaps is listed separately, so an item the model could not
  replace is never presented as solved.

That is the design: the model proposes, the app rules on what is real and legal.

## Applying changes (writes)

Probed against the live account on 2026-12-05 with the saved token. Every call re-equipped or
re-inserted what was already there, so nothing changed; only the API's answer was read.

| write | endpoint | result |
| --- | --- | --- |
| equip a weapon | `EquipItem` | `ErrorCode 1 Success` |
| equip the subclass | `EquipItem` | `ErrorCode 1 Success` |
| armor mod | `InsertSocketPlugFree` | accepted, `1679 SocketAlreadyHasPlug` on the no-op |
| weapon socket (perk or mod) | `InsertSocketPlugFree` | `1663 DestinyItemActionForbidden`, "only in-game" |
| subclass ability, aspect, fragment | `InsertSocketPlugFree` | `1663`, "only in-game" |
| any paid plug | `InsertSocketPlug` | `403 AccessNotPermittedByApplicationScope`, `RequiredScope: AdvancedWriteActions` |

The app portal offers exactly five scopes, and this app has all five ticked: read inventory and
vault, read vendors (Destiny 1, obsolete), move and equip items, administer groups, read user data.
There is no `AdvancedWriteActions` checkbox to tick, and Bungie marks `InsertSocketPlug` as
*Preview - Not Ready for Release* and said in the 2018 changelog that the advanced-write flow is
"not yet available to 3rd parties". Re-authorizing is only needed when one of those five boxes
changes, because a token refresh keeps the scope of the token being refreshed; a fresh login here
returned the same five scopes.

So the token can equip gear and the subclass, and change armor mods. Weapon perks and subclass picks
cannot be changed by a third-party app at all; Bungie allows those only in game.

To apply a build the harness would transfer each item to the character, equip it, insert the armor
mods, and wait 0.5 s between item actions (`ThrottleSecondsBetweenActionPerUser`), with the character
in orbit or a social space. `resolveAnswer` and `filterLegal` already return the item hashes; the
mods still need a manifest lookup of plug hashes per slot. The repo does not write yet, by design:
the output is a plan, and applying it is one click in DIM through the deep link.

## What to do next

`next` answers "what do I chase", which is the question a returning player actually has, without
trusting the model to remember what was vaulted. Two deterministic layers come first:

- **Bungie's own source text.** Every item has a collectible with a `sourceString`, e.g. Bad Juju is
  `Source: Exotic Archive at the Tower`. That text comes from the manifest, not from the model.
- **Live vendor sales.** The character's open vendors are checked, the exotic kiosk pages
  (`Forsaken Exotics`, `Beyond Light Exotics`, …) and Xûr among them, and a matching sale is printed
  with its cost and how many of that currency you own. Bad Juju: `1 Forsaken Cipher (you own 3)`.

`--want "Bad Juju"` adds an item the build does not list, so a build idea can be checked before it
is saved. The model then gets only those facts and writes up to five `STEP:` lines.

Limits, all visible in the output rather than hidden:

- Some exotics, mostly armor, have no collectible at all (`Nothing Manacles`), so Bungie has no
  source text and the plan says to check Collections rather than guessing.
- `Random Perks: This item cannot be reacquired from Collections` is Bungie's text for a world-drop
  legendary. It means the exact roll cannot be re-pulled from Collections; it does not say where the
  set drops, and the harness will not invent that.
- Vendor stock rotates hourly and weekly, so a sale line is only true at the moment of the run.

## Tests

`npm test` runs `node --test test/`, no dependencies. The cases cover input parsing and the two
answer rules: a name only resolves inside its own slot, and the one-exotic limit is enforced in
order (replace the exotic first, then another exotic is legal). They are fixtures, so they never
call Bungie, DIM or a model. That check is the reason the output can be trusted at all
with a small model.

## Don't make the model do the optimizer's job

The combinatorial work is already deterministic in DIM, and it is better than an LLM at it:

- `src/app/loadout-builder/` — Loadout Optimizer searches your inventory for sets that hit stat and
  mod constraints.
- `src/app/loadout-analyzer/analysis.ts` — already reports `MissingItems`, `InvalidMods`,
  `NeedsArmorUpgrades`, `BetterStatsAvailable`, `DoesNotSatisfyStatConstraints`, empty fragment slots.

A free model is bad at stat math and does not know the live meta. It is fine at ranking a short,
pre-filtered list and writing the "why". `src/prompt.mjs` sends exactly that: the build, up to 5
owned alternatives per combat slot (at most 2 exotics each), and your goal.

Only slots that change what the build can do are sent: 3 weapon slots, 5 armor slots and the
subclass. Ghost, ship, vehicle, emblem and artifact are dropped, and the bucket names come from
`DestinyInventoryBucketDefinition`, so nothing is hardcoded.

## Files

| file | role |
| --- | --- |
| `src/loadout.mjs` | parse dim.gg / `?loadout=` URLs, fetch the share, build the deep link |
| `src/manifest.mjs` | keyless manifest fetch, cache, one-pass hash resolver, bucket names |
| `src/describe.mjs` | loadout + defs -> readable build (items, perks, mods) |
| `src/bungie.mjs` | OAuth token exchange/refresh, linked profiles, profile read, inventory normalization |
| `src/login.mjs` | one-time OAuth code -> `token.json` |
| `src/env.mjs` | load `.env` without a dependency |
| `src/pull-inventory.mjs` | `token.json` -> `inventory.json` |
| `src/prompt.mjs` | pick owned candidates per slot, render the prompt, resolve the answer, plan steps |
| `src/sources.mjs` | missing items with Bungie's source text, and live exotic vendor sales |
| `src/token.mjs` | `token.json` read and refresh, shared by the commands that call the API |
| `src/llm.mjs` | model call: OpenAI-compatible endpoint, OpenCode, OpenRouter or Ollama |
| `src/cli.mjs` | `describe` and `advise` commands |
| `test/` | `node --test` cases for input parsing and the two answer rules |

## What the model actually produced

Runs on the real account (865 items, Steam, Warlock 2), all against the same 2 KB prompt:

- **Gemma 4 e4b against the first JSON prompt** restated the inventory as a markdown table and hit
  the token limit. A 4B model with a 16 KB JSON blob does the summarising task instead of the
  advising one. Plain text, 5 candidates per slot and "no tables" fixed the shape completely.
- **Gemma 4 e4b against the text prompt** answers in the right format in about 2 seconds, picks
  real owned items, and honours "not owned must be replaced". It cannot count exotics: asked for one
  exotic weapon and one exotic armor piece, it proposed seven exotics and justified it. `filterLegal`
  keeps the first legal pick per exotic slot and blocks the rest.
- **`opencode-go/iceman-contributor-free`** is the first model that read the goal: Contraverse Hold
  for the void grenade exotic, legendary add-clear weapons, a legendary replacement for every unowned
  armor slot, and it left Wavesplitter as the one exotic weapon. 7 of 7 swaps resolved, 0 blocked.
  It also packed two swaps per line, which is why `resolveAnswer` splits on semicolons now.
- **Quality ceiling for a 4B.** Its picks are "best exotic" per slot, not a coherent void grenade
  build: it takes Claws of Ahamkara over Contraverse Hold and ignores element entirely.

## Limits

- A shared loadout stores instance ids and hashes, not rolls: most weapons have no
  `socketOverrides`, and armor stats are absent. Perk-roll advice needs the profile, not the share.
- Crafted items are matched by `craftedDate`, so a reshaped item can show as missing.
- The manifest item table is a ~40 MB download the first time; the bucket table is small.
- Free hosted capacity is the real limit, not the code. OpenCode's own free models answer with
  `429 Free usage limit reached` and a retry window measured in hours, OpenRouter free slugs return
  `429` when the provider is busy, and a local 4B model is not good at this task.
- Only 5 candidates per slot are shown, alphabetically within tier. That is a filter, not a ranking:
  a good legendary whose name sorts late never reaches the model.

## Next steps worth doing

- Rank the candidate list instead of sorting it alphabetically, e.g. by element match with the
  subclass and by whether the item is already on a character rather than in the vault. That is now
  the weakest link, since `iceman` already reasons about the goal.
- Request components 304 (item stats) and 305 (sockets) in `getProfile` so owned weapons carry
  perks and armor carries stat tiers; then `statConstraints` in the prompt mean something.
- Emit the resolved swaps as modified loadout JSON plus the deep link, so applying them is one click
  in DIM. `resolveAnswer` already returns the hashes.
- Or add `--apply`: transfer, equip and insert armor mods with `EquipItem` / `InsertSocketPlugFree`,
  which the saved token is already allowed to do. Keep it explicit and print the plan first.
- Or drop the LLM entirely for the "what's wrong" pass and surface `loadout-analyzer` findings.

## License

MIT, see LICENSE.
