// Tests for dim.gg input parsing and the deep link built from a loadout. No network.

import test from "node:test";
import assert from "node:assert/strict";
import { parseShareInput, loadoutDeepLink, summarizeLoadout } from "../src/loadout.mjs";

test("Given a dim.gg URL with a slug, When parsed, Then the share id is the first segment", () => {
  assert.deepEqual(parseShareInput("https://dim.gg/vdfcglq/1-A-A-Void-Nukes"), {
    kind: "shareId",
    shareId: "vdfcglq",
  });
});

test("Given a bare share id, When parsed, Then it is accepted", () => {
  assert.deepEqual(parseShareInput("vdfcglq"), { kind: "shareId", shareId: "vdfcglq" });
});

test("Given an app loadouts URL with inline JSON, When parsed, Then the loadout is returned", () => {
  const loadout = { name: "Inline", classType: 2, equipped: [] };
  const url = `https://app.destinyitemmanager.com/loadouts?loadout=${encodeURIComponent(JSON.stringify(loadout))}`;
  assert.deepEqual(parseShareInput(url), { kind: "loadout", loadout });
});

test("Given something else, When parsed, Then it throws naming the input", () => {
  assert.throws(() => parseShareInput("https://example.com/nope"), /Not a dim\.gg share link/);
});

test("Given a loadout, When deep linked, Then the JSON survives the round trip", () => {
  const loadout = { name: "Void Nukes", classType: 2, equipped: [{ id: "x", hash: 1 }] };
  const url = new URL(loadoutDeepLink(loadout));
  assert.equal(url.origin + url.pathname, "https://app.destinyitemmanager.com/loadouts");
  assert.deepEqual(JSON.parse(url.searchParams.get("loadout")), loadout);
});

test("Given a loadout, When summarized, Then the counts match", () => {
  const summary = summarizeLoadout({ name: "x", classType: 2, equipped: [1, 2], unequipped: [3], parameters: { mods: [1, 2, 3] } });
  assert.equal(summary.equipped, 2);
  assert.equal(summary.unequipped, 1);
  assert.equal(summary.mods, 3);
  assert.equal(summary.hasFashion, false);
});
