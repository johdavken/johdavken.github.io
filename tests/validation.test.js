"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateNumber,
  validatePercentage,
  validateHopperPercentages,
  validateConfigPayload,
  validateActiveJobPayload
} = require("../validation.js");

test("rejects negative numeric values", () => {
  const result = validateNumber("-1", { min: 0, label: "Weight" });
  assert.equal(result.valid, false);
  assert.match(result.message, /cannot be less than 0/);
});

test("rejects percentages over 100", () => {
  const result = validatePercentage("100.01", "Layer percentage");
  assert.equal(result.valid, false);
  assert.match(result.message, /cannot be greater than 100/);
});

test("rejects hopper 2–6 totals over 100", () => {
  const result = validateHopperPercentages([30, 25, 20, 15, 11]);
  assert.equal(result.valid, false);
  assert.equal(result.total, 101);
});

test("accepts hopper 2–6 totals equal to 100", () => {
  const result = validateHopperPercentages([30, 25, 20, 15, 10]);
  assert.equal(result.valid, true);
  assert.equal(result.total, 100);
});

test("rejects negative offsets", () => {
  const result = validateNumber("-5", { min: 0, label: "Offset" });
  assert.equal(result.valid, false);
  assert.match(result.message, /cannot be less than 0/);
});

function validPayload() {
  const hoppers = Array.from({ length: 6 }, (_, index) => ({
    pct: index === 0 ? 100 : 0,
    weight: 25,
    resinName: "",
    track: false,
    pumpOff: false
  }));
  return {
    version: "0.17",
    lineType: 1,
    lineRate: 1000,
    gauge: 2,
    offsets: { A: 0 },
    layers: [{ name: "A", layerPct: 100, hoppers }],
    prodResinLb: 0,
    scrapResinLb: 0
  };
}

test("accepts a structurally valid imported configuration", () => {
  assert.deepEqual(validateConfigPayload(validPayload()), { valid: true, errors: [] });
});

test("reports malformed imported configuration structure", () => {
  const payload = validPayload();
  payload.layers[0].hoppers = [];

  const result = validateConfigPayload(payload);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /must contain six hoppers/);
});

test("reports invalid ranges in imported configurations", () => {
  const payload = validPayload();
  payload.offsets.A = -2;
  payload.layers[0].hoppers[1].pct = 101;

  const result = validateConfigPayload(payload);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /cannot be greater than 100/);
  assert.match(result.errors.join(" "), /offset cannot be less than 0/i);
});

test("reports imported layer and hopper totals that do not equal 100", () => {
  const payload = validPayload();
  payload.layers[0].layerPct = 90;
  payload.layers[0].hoppers[0].pct = 90;

  const result = validateConfigPayload(payload);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /Layer percentages must total 100/);
  assert.match(result.errors.join(" "), /hopper percentages must total 100/);
});

test("active-job validation allows incomplete totals but rejects totals over 100", () => {
  const partial = validPayload();
  partial.layers[0].layerPct = 0;
  partial.layers[0].hoppers[0].pct = 0;
  assert.equal(validateActiveJobPayload(partial).valid, true);

  partial.layers[0].layerPct = 101;
  assert.equal(validateActiveJobPayload(partial).valid, false);
});

test("active-job validation requires a supported string version", () => {
  const missing = validPayload();
  delete missing.version;
  assert.equal(validateActiveJobPayload(missing).valid, false);

  const numeric = validPayload();
  numeric.version = 0.17;
  assert.equal(validateActiveJobPayload(numeric).valid, false);

  const unsupported = validPayload();
  unsupported.version = "0.16";
  assert.equal(validateActiveJobPayload(unsupported).valid, false);
  assert.equal(validateActiveJobPayload(validPayload()).valid, true);
});

test("saved configuration validation remains compatible with legacy versions", () => {
  for (const version of [undefined, "0.14", "0.15", "0.16"]){
    const payload = validPayload();
    if (version === undefined) delete payload.version;
    else payload.version = version;
    assert.equal(validateConfigPayload(payload).valid, true);
  }
});

/* balanceHopperBlend: one hopper's blend changed; the hopper holding the
 * most takes up the difference, H1 included. */
const { balanceHopperBlend, balanceHopperBlends } = require("../validation.js");
const layerOf = rows => rows.map(([resinName, pct]) => ({ resinName, pct, weight: 400, track: true, pumpOff: false }));

test("balanceHopperBlend: what is taken off one hopper goes to the hopper holding the most, not to H1", () => {
  // The operator's own case: H4 at 97, 3 taken off H6 - with H1 empty, and
  // with H1 holding a resin.
  for (const h1 of ["", "HD"]) {
    const down = balanceHopperBlend(layerOf([[h1, 0], ["", 0], ["", 0], ["MAIN", 97], ["", 0], ["MB", 3]]), 5, 0);
    assert.equal(down.valid, true);
    assert.equal(down.balanceIndex, 3);
    assert.deepEqual(down.pcts, [0, 0, 0, 100, 0, 0]);
    assert.deepEqual(down.changed, [3, 5]);
  }
  // Not the first in use either: H2 is in use, H4 holds more.
  const later = balanceHopperBlend(layerOf([["A", 5], ["B", 10], ["", 0], ["C", 80], ["", 0], ["D", 5]]), 5, 2);
  assert.deepEqual(later.pcts, [5, 10, 0, 83, 0, 2]);
});

test("balanceHopperBlend: an increase comes out of the hopper holding the most, and H1 is that hopper while it holds the most", () => {
  const up = balanceHopperBlend(layerOf([["A", 10], ["B", 20], ["", 0], ["C", 70], ["", 0], ["", 0]]), 5, 5);
  assert.deepEqual(up.pcts, [10, 20, 0, 65, 0, 5]);
  const h1 = balanceHopperBlend(layerOf([["HD", 60], ["LL", 40], ["", 0], ["", 0], ["", 0], ["", 0]]), 2, 25);
  assert.equal(h1.balanceIndex, 0);
  assert.deepEqual(h1.pcts, [35, 40, 25, 0, 0, 0]);
});

test("balanceHopperBlend: the edited hopper keeps what was typed even when it holds the most; the next highest takes the difference", () => {
  const hoppers = layerOf([["A", 5], ["", 0], ["", 0], ["B", 80], ["C", 15], ["", 0]]);
  const res = balanceHopperBlend(hoppers, 3, 70);
  assert.equal(res.balanceIndex, 4);
  assert.deepEqual(res.pcts, [5, 0, 0, 70, 25, 0]);
  // Alone in the layer, the difference goes to another hopper that has a
  // resin waiting, else to H1.
  assert.deepEqual(balanceHopperBlend(layerOf([["", 0], ["", 0], ["", 0], ["B", 100], ["", 0], ["C", 0]]), 3, 97).pcts, [0, 0, 0, 97, 0, 3]);
  assert.deepEqual(balanceHopperBlend(layerOf([["", 0], ["", 0], ["", 0], ["B", 100], ["", 0], ["", 0]]), 3, 97).pcts, [3, 0, 0, 97, 0, 0]);
});

test("balanceHopperBlend: H1 is set like any other hopper, and refused only when nothing else could hold the rest", () => {
  const hoppers = layerOf([["A", 5], ["", 0], ["", 0], ["B", 90], ["C", 5], ["", 0]]);
  assert.deepEqual(balanceHopperBlend(hoppers, 0, 10).pcts, [10, 0, 0, 85, 5, 0]);
  const alone = balanceHopperBlend(layerOf([["A", 100], ["", 0], ["", 0], ["", 0], ["", 0], ["", 0]]), 0, 97);
  assert.equal(alone.valid, false);
  assert.equal(alone.code, "blend_total");
  assert.match(alone.message, /No other hopper is in use/);
});

test("balanceHopperBlend: on a tie a hopper with a resin comes before one without, then the lowest number", () => {
  assert.equal(balanceHopperBlend(layerOf([["", 0], ["", 0], ["A", 45], ["B", 45], ["C", 10], ["", 0]]), 4, 5).balanceIndex, 2);
  assert.equal(balanceHopperBlend(layerOf([["", 45], ["", 0], ["A", 45], ["", 0], ["C", 10], ["", 0]]), 4, 5).balanceIndex, 2);
});

test("balanceHopperBlend: more than the highest hopper holds is refused, naming it; nothing is spread over the rest", () => {
  const hoppers = layerOf([["", 0], ["", 0], ["", 0], ["HD", 90], ["LL", 10], ["", 0]]);
  const refused = balanceHopperBlend(hoppers, 2, 95, { label: i => `A${i + 1}` });
  assert.equal(refused.valid, false);
  assert.equal(refused.code, "blend_total");
  assert.equal(refused.message, "A4 only has 90% to give.");
  const h1 = balanceHopperBlend(layerOf([["HD", 60], ["LL", 40], ["", 0], ["", 0], ["", 0], ["", 0]]), 2, 70);
  assert.equal(h1.total, 110);
  assert.match(h1.message, /cannot total more than 100/);
});

test("balanceHopperBlend: a blank panel starts on H1, and a share no resin claims there is used up before a hopper gives", () => {
  const fresh = layerOf([["", 100], ["", 0], ["", 0], ["", 0], ["", 0], ["", 0]]);
  const first = balanceHopperBlend(fresh, 3, 90);
  assert.equal(first.balanceIndex, 0);
  assert.deepEqual(first.pcts, [10, 0, 0, 90, 0, 0]);
  const hoppers = layerOf([["", 10], ["", 0], ["", 0], ["HD", 90], ["LL", 0], ["", 0]]);
  assert.deepEqual(balanceHopperBlend(hoppers, 4, 10).pcts, [0, 0, 0, 90, 10, 0], "the 10 waiting on H1, H4 untouched");
  assert.deepEqual(balanceHopperBlend(hoppers, 4, 15).pcts, [0, 0, 0, 85, 15, 0], "what waits first, the rest from H4");
});

test("balanceHopperBlend: decimals stay exact, input is not mutated, bad input is refused", () => {
  const dec = layerOf([["", 0], ["A", 70.1], ["B", 29.9], ["", 0], ["", 0], ["", 0]]);
  const snapshot = JSON.stringify(dec);
  assert.deepEqual(balanceHopperBlend(dec, 2, 30.2).pcts, [0, 69.8, 30.2, 0, 0, 0]);
  assert.equal(JSON.stringify(dec), snapshot);
  assert.equal(balanceHopperBlend(dec, 6, 10).code, "bad_argument");
  assert.equal(balanceHopperBlend(dec, -1, 10).code, "bad_argument");
  assert.equal(balanceHopperBlend(null, 1, 10).code, "bad_argument");
  assert.equal(balanceHopperBlend(dec, 2, 101).code, "out_of_range");
});

test("balanceHopperBlends: several blends set together all stand; one hopper outside them takes the rest", () => {
  const hoppers = layerOf([["A", 5], ["B", 20], ["", 0], ["C", 65], ["D", 10], ["", 0]]);
  assert.deepEqual(balanceHopperBlends(hoppers, { 1: 10, 4: 5 }).pcts, [5, 10, 0, 80, 5, 0]);
  assert.deepEqual(balanceHopperBlends(hoppers, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }).pcts, [100, 0, 0, 0, 0, 0], "everything else emptied: H1");
  const all = balanceHopperBlends(hoppers, { 0: 10, 1: 10, 2: 10, 3: 10, 4: 10, 5: 10 });
  assert.equal(all.valid, false);
  assert.match(all.message, /total 60%, not 100%/);
  const over = balanceHopperBlends(hoppers, { 1: 60, 4: 60 });
  assert.equal(over.code, "blend_total");
  assert.equal(over.total, 185);
});

test("balanceHopperBlends: whatever is edited, a layer that is accepted totals 100 with nothing below zero", () => {
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let run = 0; run < 2000; run++) {
    let hoppers = layerOf([[random(2) ? "A" : "", 100], ["", 0], [random(2) ? "B" : "", 0], ["C", 0], ["D", 0], ["", 0]]);
    for (let step = 0; step < 6; step++) {
      const index = random(6);
      const value = random(1001) / 10;
      const res = balanceHopperBlend(hoppers, index, value);
      if (!res.valid) continue;
      assert.equal(res.pcts[index], value);
      assert.ok(res.pcts.every(n => n >= 0), JSON.stringify(res.pcts));
      assert.ok(Math.abs(res.pcts.reduce((a, b) => a + b, 0) - 100) < 1e-6, JSON.stringify(res.pcts));
      hoppers = hoppers.map((h, i) => ({ ...h, pct: res.pcts[i] }));
    }
  }
});
