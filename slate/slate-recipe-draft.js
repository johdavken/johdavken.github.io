/* The bulk edit's arithmetic: what a draft of a whole tab would change.
 *
 * Bulk edit turns every resin and blend cell of the shown recipe into a
 * field at once, and nothing reaches the line until Apply. Apply is ONE
 * setHopperAssignments: `{ recipe, hoppers: [{ layer, index, resin?,
 * pct? }] }`, where each entry names what changes on that hopper and
 * leaves out what does not (station-command-contract.js). This file is
 * the pure part - the base the draft starts from, the diff, the balance
 * of a layer after an edit, the layer totals, the foot's line - so the
 * form (slate-recipe-form.js) holds only fields and the section only the
 * mode.
 *
 * Rules the contract and the executor set, kept here so the form never
 * sends what would be refused:
 *   - A layer totals 100. An edit is balanced at once by the hopper
 *     holding the most (the application's own balanceHopperBlends, handed
 *     in by the boot), H1 as any other; values typed over a whole layer
 *     that come to 100 by themselves stand exactly as typed.
 *   - Resins compare as the application compares them (sameResin from
 *     slate-source.js: trimmed, collapsed, case-insensitive); the code
 *     itself goes as typed.
 *   - A blank blend is 0. Blanking a resin is a clear: the row's blend
 *     goes with it (the form blanks the field, the diff carries pct 0).
 *   - A layer whose blends were edited must still total 100 before Apply
 *     (and pass the application's validateHopperPercentages, handed in by
 *     the boot).
 *   - A fill writes one resin and/or one blend into several rows of the
 *     draft at once (the form's selection); a blank fill value leaves
 *     that field alone on every row. H1 takes a blend when it is picked
 *     alone in its layer; picked with others it is what they leave.
 *
 * No DOM, no timers, no bridge.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PolynSlateRecipeDraft = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const NOT_A_NUMBER = "The blend must be a number.";
  const OUT_OF_RANGE = "The blend must be between 0 and 100.";
  const OVER_TOTAL = "Hopper percentages 2–6 cannot total more than 100%.";

  function finite(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function plainSame(a, b) {
    const norm = value => String(value == null ? "" : value).trim().replace(/\s+/g, " ").toUpperCase();
    return norm(a) === norm(b);
  }

  /** A blend field's text as a number: blank is 0; not a number is NaN. */
  function pctOf(text) {
    const raw = String(text == null ? "" : text).trim().replace(/,/g, "");
    if (raw === "") return 0;
    const number = Number(raw);
    return Number.isFinite(number) ? number : NaN;
  }

  /** A blend as its field's text: none is a blank. */
  function textOf(pct) {
    return pct > 0 ? String(pct) : "";
  }

  /** What is wrong with one blend field's text, or null. */
  function pctProblem(text) {
    const number = pctOf(text);
    if (Number.isNaN(number)) return NOT_A_NUMBER;
    if (number < 0 || number > 100) return OUT_OF_RANGE;
    return null;
  }

  /**
   * The base a draft starts from: every slot of the shown recipe, keyed
   * as the section's rows are ("A:0"), in layer then hopper order.
   *
   * @param {object} state  slate-source.js stateFor(resolved, recipe)
   * @param {object} model  resolved.line
   */
  function baseFrom(state, model) {
    const base = {};
    const hoppers = (state && state.hoppers) || {};
    const layers = model && Array.isArray(model.layers) ? model.layers : [];
    for (const layer of layers) {
      for (const hopper of layer.hoppers) {
        const key = `${layer.id}:${hopper.index}`;
        const slot = hoppers[key] || {};
        base[key] = Object.freeze({
          key, layer: layer.id, index: hopper.index, hopper: hopper.id,
          resin: slot.resinName ? String(slot.resinName) : "",
          pct: finite(slot.pct)
        });
      }
    }
    return base;
  }

  /** A draft seeded from the base: the text each field starts with. */
  function draftFrom(base) {
    const draft = {};
    for (const key of Object.keys(base)) {
      const slot = base[key];
      draft[key] = { resin: slot.resin, pct: textOf(slot.pct) };
    }
    return draft;
  }

  /** The base with one slot moved underneath the draft (a foreign publish). */
  function rebase(base, key, slot) {
    if (!base[key]) return base;
    const next = Object.assign({}, base);
    next[key] = Object.freeze(Object.assign({}, base[key], {
      resin: slot && slot.resinName ? String(slot.resinName) : "",
      pct: finite(slot && slot.pct)
    }));
    return next;
  }

  /**
   * The contract-shaped list of what the draft changes: an entry per
   * hopper whose resin or blend differs from the base, naming only what
   * differs. A blend that is not a number is skipped here - problemsFor says so, and Apply is withheld on it.
   */
  function changesFor(base, draft, sameResin) {
    const same = typeof sameResin === "function" ? sameResin : plainSame;
    const out = [];
    for (const key of Object.keys(base)) {
      const from = base[key];
      const to = draft && draft[key];
      if (!to) continue;
      const entry = { layer: from.layer, index: from.index };
      const resin = String(to.resin == null ? "" : to.resin).trim().replace(/\s+/g, " ");
      if (!same(resin, from.resin)) entry.resin = resin;
      const pct = pctOf(to.pct);
      if (Number.isFinite(pct) && pct !== from.pct) entry.pct = pct;
      if (entry.resin !== undefined || entry.pct !== undefined) out.push(Object.freeze(entry));
    }
    return out;
  }

  /**
   * The changes the operator can see. A share waiting on an H1 with no
   * resin is sent like any other, but its row shows no blend, so it is
   * neither marked nor counted.
   */
  function shownChanges(changes, draft) {
    return changes.filter(change => change.index !== 0 || change.resin !== undefined
      || String((draft[`${change.layer}:0`] || {}).resin || "").trim() !== "");
  }

  /** The fields that cannot be sent as typed: [{ key, message }]. */
  function problemsFor(base, draft) {
    const out = [];
    for (const key of Object.keys(base)) {
      const to = draft && draft[key];
      if (!to) continue;
      const message = pctProblem(to.pct);
      if (message) out.push(Object.freeze({ key, message }));
    }
    return out;
  }

  function layerSlots(base, layerId) {
    return Object.keys(base).map(key => base[key]).filter(slot => slot.layer === layerId).sort((a, b) => a.index - b.index);
  }

  /**
   * One layer balanced after `keys` (all on it) were edited: their blends
   * stand, and the hopper holding the most of the rest takes up the
   * difference, by the application's own rule (`balance`). `typed`, a Map
   * of key -> the number the operator last entered, settles it first when
   * those come to 100 by themselves: then they are the whole recipe.
   * Writes the draft's text; false when nothing could be balanced (a
   * field that is no number, or more than one hopper can give), leaving
   * every other field alone.
   */
  function settle(base, draft, keys, balance, typed) {
    const slots = layerSlots(base, base[keys[0]].layer);
    const pcts = slots.map(slot => pctOf(draft[slot.key].pct));
    if (pcts.some(pct => Number.isNaN(pct) || pct < 0 || pct > 100)) return false;
    const entered = slots.map(slot => (typed && typed.has(slot.key) ? typed.get(slot.key) : 0));
    let next = null;
    if (Math.abs(entered.reduce((sum, pct) => sum + pct, 0) - 100) < 1e-6) {
      next = entered;
    } else if (typeof balance === "function") {
      const edits = {};
      slots.forEach((slot, at) => { if (keys.includes(slot.key)) edits[at] = pcts[at]; });
      const result = balance(slots.map((slot, at) => ({ resinName: draft[slot.key].resin, pct: pcts[at] })), edits);
      if (result && result.valid) next = result.pcts;
    } else {
      const first = Math.round((100 - pcts.slice(1).reduce((sum, pct) => sum + pct, 0)) * 1e6) / 1e6;
      if (first >= 0 && !keys.includes(slots[0].key)) next = [first].concat(pcts.slice(1));
    }
    if (!next) return false;
    slots.forEach((slot, at) => { if (next[at] !== pcts[at]) draft[slot.key].pct = textOf(next[at]); });
    return true;
  }

  /**
   * Whether each layer would be taken, so the foot can say which would be
   * refused before Apply asks: every blend in range, by the application's
   * own rule, and - where a blend was changed - the layer at 100.
   */
  function totalsFor(base, draft, model, validate) {
    const out = [];
    const layers = model && Array.isArray(model.layers) ? model.layers : [];
    for (const layer of layers) {
      const slots = layerSlots(base, layer.id);
      const pcts = slots.map(slot => pctOf(draft && draft[slot.key] ? draft[slot.key].pct : ""));
      const answer = message => out.push(Object.freeze({ layer: layer.id, ok: !message, message }));
      if (pcts.some(Number.isNaN)) { answer(NOT_A_NUMBER); continue; }
      if (pcts.some(pct => pct < 0 || pct > 100)) { answer(OUT_OF_RANGE); continue; }
      const total = Math.round(pcts.reduce((sum, pct) => sum + pct, 0) * 1000) / 1000;
      if (slots.some((slot, at) => pcts[at] !== slot.pct) && total !== 100) {
        const by = Math.round(Math.abs(total - 100) * 1000) / 1000;
        answer(total > 100
          ? `This layer totals ${total}%. Take ${by}% off another hopper.`
          : `This layer totals ${total}%. The other ${by}% is not on any hopper.`);
        continue;
      }
      let result = null;
      if (typeof validate === "function") {
        try { result = validate(pcts.slice(1)); } catch (error) { result = null; }
      }
      answer(result && !result.valid ? String(result.message || OVER_TOTAL) : "");
    }
    return out;
  }

  /** Whether a blend for several rows reaches this one: always, but for an
   * H1 picked with others of its layer, which takes what they leave. */
  function takesBlend(base, keys, key) {
    return base[key].index > 0 || !keys.some(other => other !== key && base[other] && base[other].layer === base[key].layer);
  }

  /**
   * One value into many rows: the selected keys take `resin` where one
   * is given and `pct` where one is given (takesBlend). Returns how many
   * fields moved, so the caller can say so; a fill naming nothing moves
   * none.
   */
  function fillInto(base, draft, keys, values) {
    const resin = String(values && values.resin != null ? values.resin : "").trim().replace(/\s+/g, " ");
    const pct = String(values && values.pct != null ? values.pct : "").trim();
    let moved = 0;
    for (const key of Array.isArray(keys) ? keys : []) {
      const slot = base[key];
      const to = draft && draft[key];
      if (!slot || !to) continue;
      if (resin !== "" && to.resin !== resin) { to.resin = resin; moved += 1; }
      if (pct !== "" && takesBlend(base, keys, key) && to.pct !== pct) { to.pct = pct; moved += 1; }
    }
    return moved;
  }

  /** The foot's line. */
  function summary(changes) {
    const count = Array.isArray(changes) ? changes.length : 0;
    if (count === 0) return "Nothing changes";
    if (count === 1) return "1 hopper changes on Apply";
    return `${count} hoppers change on Apply`;
  }

  /** What the section says once the application took the list. */
  function applied(changes) {
    const count = Array.isArray(changes) ? changes.length : 0;
    return count === 1 ? "1 hopper changed." : `${count} hoppers changed.`;
  }

  return Object.freeze({
    NOT_A_NUMBER, OUT_OF_RANGE, OVER_TOTAL,
    pctOf, pctProblem, baseFrom, draftFrom, rebase, changesFor, shownChanges, problemsFor, settle, totalsFor, takesBlend, fillInto, summary, applied
  });
});
