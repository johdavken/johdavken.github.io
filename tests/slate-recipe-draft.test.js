"use strict";

/* slate-recipe-draft.js: the bulk edit's arithmetic - the base, the diff
 * against the contract's shape, the balance after an edit, the layer
 * totals against the application's own rule, the foot's words. Pure. */

const test = require("node:test");
const assert = require("node:assert/strict");

const draft = require("../slate/slate-recipe-draft.js");
const source = require("../slate/slate-source.js");
const demo = require("../slate/slate-demo.js");
const validation = require("../validation.js");
const contract = require("../station-command-contract.js");

function resolved() {
  return source.resolveSource({ snapshot: demo.snapshot(5000) });
}

function baseNow() {
  const current = resolved();
  return draft.baseFrom(source.stateFor(current, "current"), current.line);
}

test("the base lists every slot of the shown recipe by the rows' keys, resin as stored, blend as a number; the draft starts as that text", () => {
  const base = baseNow();
  assert.deepEqual(Object.keys(base).slice(0, 7), ["A:0", "A:1", "A:2", "A:3", "A:4", "A:5", "B:0"]);
  assert.deepEqual(base["A:1"], { key: "A:1", layer: "A", index: 1, hopper: "A2", resin: "LD105", pct: 30 });
  assert.deepEqual(base["A:3"], { key: "A:3", layer: "A", index: 3, hopper: "A4", resin: "", pct: 0 });
  const text = draft.draftFrom(base);
  assert.deepEqual(text["A:0"], { resin: "HX204", pct: "60" });
  assert.deepEqual(text["A:1"], { resin: "LD105", pct: "30" });
  assert.deepEqual(text["A:3"], { resin: "", pct: "" });
  assert.ok(Object.isFrozen(base["A:1"]));
});

test("the diff names only what differs on each hopper - resin, blend or both - and nothing for an unchanged row", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  text["A:0"].resin = "hx204";          // the same code, as the application compares it
  text["A:1"].resin = "LL318";          // resin only
  text["A:2"].pct = "15";               // blend only
  text["B:1"].resin = "SL710";
  text["B:1"].pct = "25";               // both
  text["C:1"].pct = "20.0";             // the same number, written differently
  const changes = draft.changesFor(base, text, source.sameResin);
  assert.deepEqual(changes, [
    { layer: "A", index: 1, resin: "LL318" },
    { layer: "A", index: 2, pct: 15 },
    { layer: "B", index: 1, resin: "SL710", pct: 25 }
  ]);
  for (const entry of changes) assert.ok(Object.isFrozen(entry));
  // H1 the same way: its blend only when it moved.
  text["A:0"].resin = "NEW-1";
  const h1 = draft.changesFor(base, text, source.sameResin).find(entry => entry.index === 0);
  assert.deepEqual(h1, { layer: "A", index: 0, resin: "NEW-1" });
  text["A:0"].pct = "55";
  assert.deepEqual(draft.changesFor(base, text, source.sameResin)[0], { layer: "A", index: 0, resin: "NEW-1", pct: 55 });
  // The contract accepts the list exactly as shaped.
  const normalized = contract.normalizeArguments("setHopperAssignments", { recipe: "current", hoppers: draft.changesFor(base, text, source.sameResin) });
  assert.ok(!normalized.error, normalized.error && normalized.error.message);
});

test("a blanked resin is a clear: with the blend blanked beside it the entry carries resin '' and pct 0; a blank blend alone is 0; a comma is read", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  text["A:1"].resin = "";
  text["A:1"].pct = "";
  text["A:2"].pct = " ";
  text["B:1"].pct = "1,5";
  assert.deepEqual(draft.changesFor(base, text, source.sameResin), [
    { layer: "A", index: 1, resin: "", pct: 0 },
    { layer: "A", index: 2, pct: 0 },
    { layer: "B", index: 1, pct: 15 }
  ]);
  // Whitespace inside a code collapses as the application stores it.
  text["A:3"].resin = "  MB   white ";
  assert.deepEqual(draft.changesFor(base, text, source.sameResin).find(entry => entry.index === 3), { layer: "A", index: 3, resin: "MB white" });
});

test("a blend that is not a number, or out of range, is a problem on that field and is left out of the diff", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  text["A:1"].pct = "thirty";
  text["A:2"].pct = "120";
  text["B:1"].pct = "-1";
  assert.deepEqual(draft.problemsFor(base, text), [
    { key: "A:1", message: draft.NOT_A_NUMBER },
    { key: "A:2", message: draft.OUT_OF_RANGE },
    { key: "B:1", message: draft.OUT_OF_RANGE }
  ]);
  const changes = draft.changesFor(base, text, source.sameResin);
  assert.deepEqual(changes, [{ layer: "A", index: 2, pct: 120 }, { layer: "B", index: 1, pct: -1 }], "a non-number was sent");
  assert.equal(draft.pctProblem("12.5"), null);
  assert.equal(draft.pctProblem(""), null);
  assert.equal(draft.pctOf(""), 0);
  assert.ok(Number.isNaN(draft.pctOf("x")));
});

const balance = validation.balanceHopperBlends;
const pctsOf = (text, layer) => [0, 1, 2, 3, 4, 5].map(index => text[`${layer}:${index}`].pct);

test("settle: after an edit the application's rule moves the highest other blend, as text; the edited keys stand", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  assert.deepEqual(pctsOf(text, "A"), ["60", "30", "10", "", "", ""]);
  text["A:3"].pct = "12.5";
  assert.equal(draft.settle(base, text, ["A:3"], balance), true);
  assert.deepEqual(pctsOf(text, "A"), ["47.5", "30", "10", "12.5", "", ""], "H1 holds the most here");
  text["A:0"].pct = "5";
  assert.equal(draft.settle(base, text, ["A:0"], balance), true);
  assert.deepEqual(pctsOf(text, "A"), ["5", "72.5", "10", "12.5", "", ""], "H1 typed: the next highest takes it");
  text["A:2"].pct = "";
  draft.settle(base, text, ["A:2"], balance);
  assert.deepEqual(pctsOf(text, "A"), ["5", "82.5", "", "12.5", "", ""], "taken off H3: to H2, not H1");
  // Too much for one hopper, or a field that is no number: nothing else moves.
  text["A:3"].pct = "99";
  assert.equal(draft.settle(base, text, ["A:3"], balance), false);
  text["A:3"].pct = "x";
  assert.equal(draft.settle(base, text, ["A:3"], balance), false);
  assert.deepEqual(pctsOf(text, "A"), ["5", "82.5", "", "x", "", ""]);
  // Without the application's rule, H1 takes the rest.
  const plain = draft.draftFrom(base);
  plain["A:1"].pct = "20";
  assert.equal(draft.settle(base, plain, ["A:1"], null), true);
  assert.deepEqual(pctsOf(plain, "A").slice(0, 3), ["70", "20", "10"]);
});

test("the totals say which layer does not come to 100, and by how much; a layer whose blends were not touched is left alone", () => {
  const current = resolved();
  const base = baseNow();
  const text = draft.draftFrom(base);
  const totals = () => draft.totalsFor(base, text, current.line, validation.validateHopperPercentages);
  assert.deepEqual(totals(), [{ layer: "A", ok: true, message: "" }, { layer: "B", ok: true, message: "" }, { layer: "C", ok: true, message: "" }]);
  text["A:3"].pct = "45";
  assert.deepEqual(totals()[0], { layer: "A", ok: false, message: "This layer totals 145%. Take 45% off another hopper." });
  assert.equal(totals()[1].ok, true);
  text["A:3"].pct = "";
  text["A:1"].pct = "27";
  assert.deepEqual(totals()[0], { layer: "A", ok: false, message: "This layer totals 97%. The other 3% is not on any hopper." });
  text["A:1"].pct = "x";
  assert.equal(totals()[0].message, draft.NOT_A_NUMBER);
  text["A:1"].pct = "120";
  assert.equal(totals()[0].ok, false);
  // An emptied layer stands at 0 until something is entered: not a fault.
  const bare = Object.fromEntries(Object.entries(base).map(([key, slot]) => [key, slot.layer === "C" ? { ...slot, pct: 0, resin: "" } : slot]));
  assert.equal(draft.totalsFor(bare, draft.draftFrom(bare), current.line, validation.validateHopperPercentages)[2].ok, true);
  // A validator that throws is no validator.
  assert.equal(draft.totalsFor(base, draft.draftFrom(base), current.line, () => { throw new Error("no"); })[1].ok, true);
});

test("a share waiting on an H1 with no resin is sent but not counted: the row shows nothing to have changed", () => {
  const base = Object.fromEntries(Object.entries(baseNow()).map(([key, slot]) => [key, key === "A:0" ? { ...slot, resin: "" } : slot]));
  const text = draft.draftFrom(base);
  text["A:3"].pct = "5";
  draft.settle(base, text, ["A:3"], balance);
  const changes = draft.changesFor(base, text, source.sameResin);
  assert.deepEqual(changes, [{ layer: "A", index: 0, pct: 55 }, { layer: "A", index: 3, pct: 5 }]);
  assert.deepEqual(draft.shownChanges(changes, text), [{ layer: "A", index: 3, pct: 5 }]);
  text["A:0"].resin = "HX204";
  assert.equal(draft.shownChanges(draft.changesFor(base, text, source.sameResin), text).length, 2);
});

test("a rebase moves one slot of the base under the draft, so a foreign change that matches what was typed sends nothing", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  text["A:1"].resin = "LL318";
  assert.equal(draft.changesFor(base, text, source.sameResin).length, 1);
  const moved = draft.rebase(base, "A:1", { resinName: "LL318", pct: 30 });
  assert.notEqual(moved, base);
  assert.equal(base["A:1"].resin, "LD105", "the old base was written");
  assert.equal(moved["A:1"].resin, "LL318");
  assert.deepEqual(draft.changesFor(moved, text, source.sameResin), []);
  assert.equal(draft.rebase(base, "Z:9", { resinName: "X" }), base, "an unknown key made a new base");
});

test("the foot's words", () => {
  assert.equal(draft.summary([]), "Nothing changes");
  assert.equal(draft.summary([{}]), "1 hopper changes on Apply");
  assert.equal(draft.summary([{}, {}, {}]), "3 hoppers change on Apply");
  assert.equal(draft.applied([{}]), "1 hopper changed.");
  assert.equal(draft.applied([{}, {}]), "2 hoppers changed.");
});

test("a fill writes one resin and/or one blend into the keys given: blank leaves that field alone, H1 takes the blend only when it is picked alone in its layer, and what already matches is not counted", () => {
  const base = baseNow();
  const text = draft.draftFrom(base);
  assert.equal(draft.fillInto(base, text, ["A:0", "A:1", "A:3"], { resin: " LL318 ", pct: "" }), 3);
  assert.deepEqual([text["A:0"].resin, text["A:1"].resin, text["A:3"].resin], ["LL318", "LL318", "LL318"]);
  assert.equal(text["A:1"].pct, "30", "a resin-only fill moved a blend");
  assert.equal(draft.fillInto(base, text, ["A:0", "A:1", "A:3"], { resin: "", pct: "20" }), 2, "H1 took a blend");
  assert.deepEqual([text["A:0"].pct, text["A:1"].pct, text["A:3"].pct], ["60", "20", "20"]);
  assert.equal(draft.fillInto(base, text, ["A:1"], { resin: "LL318", pct: "20" }), 0, "an unchanged fill counted");
  const alone = draft.draftFrom(base);
  assert.equal(draft.fillInto(base, alone, ["A:0", "B:1"], { pct: "5" }), 2, "H1 is the only one picked on A");
  assert.deepEqual([alone["A:0"].pct, alone["B:1"].pct], ["5", "5"]);
  assert.equal(draft.fillInto(base, text, ["Z:9"], { resin: "X" }), 0);
  assert.equal(draft.fillInto(base, text, [], { resin: "X" }), 0);
  assert.equal(draft.fillInto(base, text, ["A:2"], {}), 0);
  assert.deepEqual(draft.changesFor(base, text, source.sameResin), [
    { layer: "A", index: 0, resin: "LL318" },
    { layer: "A", index: 1, resin: "LL318", pct: 20 },
    { layer: "A", index: 3, resin: "LL318", pct: 20 }
  ]);
});
