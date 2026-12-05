// Tests for the "what to chase" pieces: which items count, and what a model plan looks like.
// Fixtures only; nothing here touches Bungie.

import test from "node:test";
import assert from "node:assert/strict";
import { unownedBuildItems } from "../src/sources.mjs";
import { buildNextPrompt, parsePlan } from "../src/prompt.mjs";

const WEAPON = 1498876634;
const HELMET = 3448274439;
const GHOST = 4023194814;
const EMBLEM = 4274335291;

const build = {
  name: "Void Nukes",
  class: "Warlock",
  classType: 2,
  items: [
    { hash: 1, name: "Lethal Abundance", type: "Auto Rifle", tier: "Legendary", bucket: WEAPON },
    { hash: 2, name: "Wavesplitter", type: "Trace Rifle", tier: "Exotic", bucket: 2465295065 },
    { hash: 3, name: "Exodus Down Hood", type: "Helmet", tier: "Legendary", bucket: HELMET },
    { hash: 4, name: "In Memoriam Shell", type: "Ghost Shell", tier: "Exotic", bucket: GHOST },
    { hash: 5, name: "Exotemporal", type: "Emblem", tier: "Legendary", bucket: EMBLEM },
  ],
};

const inventory = { items: [{ hash: 2, name: "Wavesplitter" }] };

test("Given owned items and cosmetic slots, When missing items are listed, Then only unowned combat items remain", () => {
  const missing = unownedBuildItems(build, inventory);
  assert.deepEqual(
    missing.map((item) => item.name),
    ["Lethal Abundance", "Exodus Down Hood"],
  );
});

test("Given everything owned, When missing items are listed, Then the list is empty", () => {
  const all = { items: build.items.map((item) => ({ hash: item.hash })) };
  assert.deepEqual(unownedBuildItems(build, all), []);
});

test("Given a prompt with a source and a sale, When rendered, Then both appear with the owned count", () => {
  const messages = buildNextPrompt({
    build,
    goal: "add clear",
    missing: [{ hash: 9, name: "Bad Juju", type: "Pulse Rifle", tier: "Exotic", source: "Source: Exotic Archive at the Tower" }],
    offers: [
      {
        itemHash: 9,
        vendor: "Forsaken Exotics",
        canPurchase: true,
        costs: [{ name: "Forsaken Cipher", quantity: 1, owned: 3 }],
      },
    ],
  });
  const text = messages[1].content;
  assert.match(text, /Bad Juju \(Pulse Rifle, Exotic\)/);
  assert.match(text, /Source: Exotic Archive at the Tower/);
  assert.match(text, /on sale at Forsaken Exotics: 1 Forsaken Cipher \(you own 3\)/);
});

test("Given an item with no source text, When rendered, Then it says so instead of inventing one", () => {
  const messages = buildNextPrompt({
    build,
    goal: "add clear",
    missing: [{ hash: 9, name: "Nothing Manacles", type: "Gauntlets", tier: "Exotic", source: "" }],
    offers: [],
  });
  assert.match(messages[1].content, /Bungie says: no source text/);
});

test("Given step lines with bullets and numbering, When parsed, Then each step is returned in order", () => {
  const answer = [
    "STEP: Buy Bad Juju with the cipher you own - it is on sale now",
    "- STEP: Run Iron Banner for Lethal Abundance - source text says so",
    "2. STEP: Do Deep Stone Crypt - raid source",
    "",
  ].join("\n");
  const { steps, ignored } = parsePlan(answer);
  assert.deepEqual(steps, [
    "Buy Bad Juju with the cipher you own - it is on sale now",
    "Run Iron Banner for Lethal Abundance - source text says so",
    "Do Deep Stone Crypt - raid source",
  ]);
  assert.deepEqual(ignored, []);
});

test("Given prose instead of steps, When parsed, Then no steps are reported", () => {
  const { steps, ignored } = parsePlan("Here are some ideas.\nThe build looks good.");
  assert.deepEqual(steps, []);
  assert.equal(ignored.length, 2);
});
