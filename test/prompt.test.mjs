// Tests for the answer pipeline: a model reply becomes a list of legal, owned swaps.
// Fixtures are plain values, so nothing here touches Bungie, DIM or a model.

import test from "node:test";
import assert from "node:assert/strict";
import { resolveAnswer, filterLegal } from "../src/prompt.mjs";

const BUCKETS = {
  kinetic: 1498876634,
  energy: 2465295065,
  power: 953998645,
  helmet: 3448274439,
  gauntlets: 3551918588,
  chest: 14239492,
  legs: 20886954,
  classItem: 1585787867,
  subclass: 3284755031,
};

const build = {
  name: "Test build",
  class: "Warlock",
  items: [
    { bucket: BUCKETS.kinetic, name: "Lethal Abundance", tier: "Legendary", hash: 1 },
    { bucket: BUCKETS.energy, name: "Wavesplitter", tier: "Exotic", hash: 2 },
    { bucket: BUCKETS.power, name: "Commemoration", tier: "Legendary", hash: 3 },
    { bucket: BUCKETS.helmet, name: "Exodus Down Hood", tier: "Legendary", hash: 4 },
    { bucket: BUCKETS.gauntlets, name: "Nothing Manacles", tier: "Exotic", hash: 5 },
    { bucket: BUCKETS.chest, name: "Exodus Down Robes", tier: "Legendary", hash: 6 },
    { bucket: BUCKETS.legs, name: "Exodus Down Boots", tier: "Legendary", hash: 7 },
    { bucket: BUCKETS.classItem, name: "Exodus Down Bond", tier: "Legendary", hash: 8 },
    { bucket: BUCKETS.subclass, name: "Voidwalker", tier: "Common", hash: 9 },
  ],
};

const candidates = [
  {
    slot: "Kinetic Weapons",
    bucket: BUCKETS.kinetic,
    items: [
      { name: "Ace of Spades", hash: 100, tier: "Exotic", isExotic: true },
      { name: "Bad News", hash: 101, tier: "Legendary", isExotic: false },
    ],
  },
  {
    slot: "Gauntlets",
    bucket: BUCKETS.gauntlets,
    items: [
      { name: "Claws of Ahamkara", hash: 200, tier: "Exotic", isExotic: true },
      { name: "Prodigal Gloves", hash: 201, tier: "Legendary", isExotic: false },
    ],
  },
  {
    slot: "Helmet",
    bucket: BUCKETS.helmet,
    items: [{ name: "Apotheosis Veil", hash: 300, tier: "Exotic", isExotic: true }],
  },
  {
    slot: "Power Weapons",
    bucket: BUCKETS.power,
    items: [{ name: "21% Delirium", hash: 500, tier: "Legendary", isExotic: false }],
  },
  {
    slot: "Class Armor",
    bucket: BUCKETS.classItem,
    items: [{ name: "Notorious Sentry Bond", hash: 400, tier: "Legendary", isExotic: false }],
  },
];

test("Given a change line with an owned name, When resolved, Then it keeps the slot and hash", () => {
  const { changes, unresolved } = resolveAnswer("Kinetic Weapons: Lethal Abundance -> Bad News", candidates);
  assert.deepEqual(unresolved, []);
  assert.equal(changes.length, 1);
  assert.deepEqual(
    { slot: changes[0].slot, bucket: changes[0].bucket, name: changes[0].name, hash: changes[0].hash },
    { slot: "Kinetic Weapons", bucket: BUCKETS.kinetic, name: "Bad News", hash: 101 },
  );
});

test("Given a trailing (reason), When resolved, Then the name still matches", () => {
  const { changes } = resolveAnswer("Kinetic Weapons: Lethal Abundance -> Ace of Spades (best exotic)", candidates);
  assert.equal(changes[0]?.hash, 100);
});

test("Given two trailing parentheticals, When resolved, Then both are dropped", () => {
  const answer = "Kinetic Weapons: Lethal Abundance (Legendary, not owned) -> Ace of Spades (Exotic) (best exotic)";
  const { changes, unresolved } = resolveAnswer(answer, candidates);
  assert.equal(changes[0]?.name, "Ace of Spades");
  assert.deepEqual(unresolved, []);
});

test("Given an invented item in a known slot, When resolved, Then it is unresolved and changes nothing", () => {
  const { changes, unresolved } = resolveAnswer("Power Weapons: Commemoration -> Gjallarhorn", candidates);
  assert.deepEqual(changes, []);
  assert.deepEqual(unresolved, [{ slot: "Power Weapons", replacement: "Gjallarhorn" }]);
});

test("Given a line for a slot that was never offered, When resolved, Then it is unparsed", () => {
  const { changes, unparsed } = resolveAnswer("Chest Armor: Exodus Down Robes -> Chromatic Fire", candidates);
  assert.deepEqual(changes, []);
  assert.equal(unparsed.length, 1);
});

test("Given a real item named under another slot, When resolved, Then it is unresolved", () => {
  const { changes, unresolved } = resolveAnswer("Helmet: Exodus Down Hood -> Claws of Ahamkara", candidates);
  assert.deepEqual(changes, []);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].slot, "Helmet");
});

test("Given prose instead of change lines, When resolved, Then it is unparsed, not applied", () => {
  const answer = "The build looks fine.\nLet me think about exotics.";
  const { changes, unparsed } = resolveAnswer(answer, candidates);
  assert.deepEqual(changes, []);
  assert.equal(unparsed.length, 2);
});

test("Given several swaps packed onto one line, When resolved, Then each segment resolves", () => {
  const answer = "Gauntlets: Nothing Manacles -> Claws of Ahamkara (best exotic); Class Armor: Exodus Down Bond -> Notorious Sentry Bond (legendary)";
  const { changes, unparsed } = resolveAnswer(answer, candidates);
  assert.deepEqual(
    changes.map((c) => c.name),
    ["Claws of Ahamkara", "Notorious Sentry Bond"],
  );
  assert.deepEqual(unparsed, []);
});

test("Given a packed line whose reason has a semicolon, When resolved, Then the name still resolves", () => {
  const answer = "Kinetic Weapons: Lethal Abundance -> Bad News (owned; keeps the exotic slot free); Class Armor: Exodus Down Bond -> Notorious Sentry Bond";
  const { changes, unresolved } = resolveAnswer(answer, candidates);
  assert.deepEqual(
    changes.map((c) => c.name),
    ["Bad News", "Notorious Sentry Bond"],
  );
  assert.deepEqual(unresolved, []);
});

test("Given a line that is only prose, When resolved, Then it is unparsed", () => {
  const { unparsed } = resolveAnswer("I would keep the subclass as it is.", candidates);
  assert.equal(unparsed.length, 1);
});

test("Given 'no changes', When resolved, Then the result is empty", () => {
  assert.deepEqual(resolveAnswer("no changes", candidates), { changes: [], unresolved: [], unparsed: [] });
});

test("Given two exotic weapons in the result, When filtered, Then both are blocked", () => {
  const withTalons = candidates.map((slot) =>
    slot.slot === "Power Weapons"
      ? { ...slot, items: [...slot.items, { name: "Black Talon", hash: 501, tier: "Exotic", isExotic: true }] }
      : slot,
  );
  const changes = resolveAnswer(
    "Kinetic Weapons: Lethal Abundance -> Ace of Spades\nPower Weapons: Commemoration -> Black Talon",
    withTalons,
  ).changes;

  const { accepted, blocked } = filterLegal(changes, build, new Set());
  assert.deepEqual(accepted, []);
  assert.equal(blocked.length, 2);
  assert.match(blocked[0].reason, /2 exotic weapons/);
});

test("Given the exotic weapon is replaced by a legendary first, When filtered, Then the exotic kinetic is legal", () => {
  const swapWeapon = resolveAnswer("Energy Weapons: Wavesplitter -> Bad News", [
    {
      slot: "Energy Weapons",
      bucket: BUCKETS.energy,
      items: [{ name: "Bad News", hash: 101, tier: "Legendary", isExotic: false }],
    },
  ]).changes;
  const exoticKinetic = resolveAnswer("Kinetic Weapons: Lethal Abundance -> Ace of Spades", candidates).changes;

  const { accepted, blocked } = filterLegal([...swapWeapon, ...exoticKinetic], build, new Set());
  assert.deepEqual(blocked, []);
  assert.deepEqual(
    accepted.map((c) => c.name),
    ["Bad News", "Ace of Spades"],
  );
});

test("Given the only exotic armor is swapped out first, When filtered, Then another exotic armor is legal", () => {
  const changes = [
    ...resolveAnswer("Gauntlets: Nothing Manacles -> Prodigal Gloves", candidates).changes,
    ...resolveAnswer("Helmet: Exodus Down Hood -> Apotheosis Veil", candidates).changes,
  ];
  const { accepted, blocked } = filterLegal(changes, build, new Set());
  assert.deepEqual(
    accepted.map((c) => c.name),
    ["Prodigal Gloves", "Apotheosis Veil"],
  );
  assert.deepEqual(blocked, []);
});

test("Given an unowned build item the model did not replace, When filtered, Then it is reported missing", () => {
  const changes = resolveAnswer("Class Armor: Exodus Down Bond -> Notorious Sentry Bond", candidates).changes;
  const owned = new Set([2, 9, 400]); // Wavesplitter, Voidwalker, the new class item
  const { missing } = filterLegal(changes, build, owned);
  assert.ok(missing.includes("Lethal Abundance"), `missing was ${JSON.stringify(missing)}`);
  assert.ok(missing.includes("Nothing Manacles"));
  assert.ok(!missing.includes("Notorious Sentry Bond"), "an accepted swap must count as owned");
});

test("Given no owned set, When filtered, Then missing stays empty", () => {
  const { missing } = filterLegal([], build);
  assert.deepEqual(missing, []);
});
