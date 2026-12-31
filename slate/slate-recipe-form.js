/* The bulk edit's fields: one tab of the Recipe section as a form.
 *
 * Built over a body the section already holds - its rows, each with a
 * resin cell and a blend cell - the form hides those two cells on every
 * row and stands a field in each one's place, seeded with the value
 * shown: the resin as a text field with the catalog's suggestions under
 * it (slate-resin-search.js's attach) and the blend as a number field.
 * As a blend is typed the hopper holding the most in that layer takes up
 * the difference, in its own field, so what Apply will send is what
 * shows (slate-recipe-draft.js settle). The draft lives here, as text,
 * exactly as typed; slate-recipe-draft.js says what it changes.
 *
 * Keys: Enter moves on - resin to blend, blend to the next row's resin
 * (passing H1's blend, which is mostly what the others leave it),
 * the last field to whatever the section names (Apply); a suggestion
 * chosen with Enter moves on the same way. Tab is the browser's. Escape
 * is the section's (it closes an open list first, in the search). A
 * blanked resin blanks the row's blend with it, visibly, so the diff
 * clears the hopper as the inline editor's blank does.
 *
 * A selection rides on the form for the fill: a row is picked by its
 * id (Shift for a run within the layer), a layer by its name, and the
 * section's fill strip writes one resin and/or one blend into every
 * picked row's fields - still the draft, still one Apply. Picking is
 * pointer work; the fields themselves stay the keyboard's.
 *
 * With `plain` (a desktop's always-open form) the fields are drawn as
 * the cell's own text (recipe.css): an empty resin shows the cell's "+",
 * the blend carries its "%", and a field that differs from the line is
 * marked is-drafted - the one sign, with no box, that it will be sent.
 *
 * Under an always-open form (a desktop's Recipe) follow() lets a publish
 * reach the fields not typed in, so the form can stay open for good.
 *
 * The form dispatches nothing and touches no cell text: the section
 * applies the draft and restores the cells when the form is destroyed.
 */
(function (root, factory) {
  const pick = (name, file) => (typeof require === "function" ? require(file) : (root && root[name]));
  const api = factory(
    pick("PolynSlateRecipeDraft", "./slate-recipe-draft.js"),
    pick("PolynSlateResinSearch", "./slate-resin-search.js")
  );
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PolynSlateRecipeForm = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (draftModule, searchModule) {
  "use strict";

  const CHANGED_UNDERNEATH = "changed in the application while you were editing; what you are entering here has not been applied.";

  function element(doc, name, className, attributes) {
    const node = doc.createElement(name);
    if (className) node.setAttribute("class", className);
    if (attributes) for (const key of Object.keys(attributes)) node.setAttribute(key, attributes[key]);
    return node;
  }

  function show(node, on) {
    if (on) node.removeAttribute("hidden");
    else node.setAttribute("hidden", "");
  }

  /**
   * @param {Document} doc
   * @param {object} body        the section's body: { recipe, rows: Map(key -> entry), el }
   * @param {object} options
   * @param {object} options.base       slate-recipe-draft.js baseFrom(...)
   * @param {object} options.model      resolved.line (its layers, for the totals)
   * @param {function} options.resins   () => the catalog
   * @param {function} [options.sameResin]  slate-source.js's comparison
   * @param {function} [options.validate]   the application's validateHopperPercentages
   * @param {function} [options.balance]    the application's balanceHopperBlends
   * @param {function} [options.onChange]   after any field moved
   * @param {function} [options.onLast]     Enter on the last field
   * @param {function} [options.onPick]     after the selection moved
   */
  function create(doc, body, options) {
    const settings = options || {};
    const resins = typeof settings.resins === "function" ? settings.resins : () => [];
    const onChange = typeof settings.onChange === "function" ? settings.onChange : () => {};
    const onLast = typeof settings.onLast === "function" ? settings.onLast : () => {};
    const onPick = typeof settings.onPick === "function" ? settings.onPick : () => {};
    const sameResin = typeof settings.sameResin === "function" ? settings.sameResin : null;
    const validate = typeof settings.validate === "function" ? settings.validate : null;
    const balance = typeof settings.balance === "function" ? settings.balance : null;
    const model = settings.model || null;
    const plain = !!settings.plain;
    let base = settings.base || {};
    const draft = draftModule.draftFrom(base);
    const fields = [];          // in tab order: { key, kind, input, entry }
    const byKey = new Map();    // key -> { entry, resin, pct, search }
    const typed = new Map();    // key -> the blend last typed, filled or blanked here
    let typing = null;          // the blend being typed: { key, start: the layer's texts before it }
    const picked = new Set();   // the selection, by key
    let anchor = null;          // the last key picked alone, for a Shift run
    let destroyed = false;

    body.el.classList.add("is-drafting");

    function advanceFrom(input) {
      const at = fields.findIndex(field => field.input === input);
      if (at < 0) return;
      const next = fields.slice(at + 1).find(field => !field.passed);
      if (!next) { onLast(); return; }
      if (typeof next.input.focus === "function") next.input.focus();
      if (typeof next.input.select === "function") next.input.select();
    }

    function layerKeys(layerId) {
      return Object.keys(base).filter(key => base[key].layer === layerId);
    }

    /* A blend typed. Every keystroke starts from the layer as it stood
     * when typing in this field began: "25" passes through "2", and what
     * a field passes through must not move a share between the others. */
    function typePct(key, value) {
      const keys = layerKeys(base[key].layer);
      if (!typing || typing.key !== key) typing = { key, start: new Map(keys.map(each => [each, draft[each].pct])) };
      for (const each of keys) draft[each].pct = typing.start.get(each);
      draft[key].pct = value;
      wrote([key]);
      draftModule.settle(base, draft, [key], balance, typed);
    }

    // What the operator entered, by hand or by a fill or a clear.
    function wrote(keys) {
      for (const key of keys) {
        const pct = draftModule.pctOf(draft[key].pct);
        if (Number.isNaN(pct)) typed.delete(key);
        else typed.set(key, pct);
      }
    }

    // Several blends entered at once, each layer balanced around its own.
    function settleTogether(keys) {
      typing = null;
      wrote(keys);
      const layers = new Map();
      for (const key of keys) {
        const layer = base[key].layer;
        if (!layers.has(layer)) layers.set(layer, []);
        layers.get(layer).push(key);
      }
      for (const group of layers.values()) draftModule.settle(base, draft, group, balance, typed);
    }

    // The fields show the draft. An H1 with no resin shows no blend, as
    // its cell does not, unless one was typed there.
    function paintBlends() {
      for (const [key, slot] of byKey) {
        const waiting = base[key].index === 0 && !typed.has(key) && String(draft[key].resin || "").trim() === "";
        const text = waiting ? "" : draft[key].pct;
        if (slot.pct.value !== text) slot.pct.value = text;
      }
    }

    function paintProblems() {
      const problems = new Map(draftModule.problemsFor(base, draft).map(problem => [problem.key, problem.message]));
      for (const [key, slot] of byKey) {
        const message = problems.get(key) || null;
        if (message) slot.pct.setAttribute("aria-invalid", "true");
        else slot.pct.removeAttribute("aria-invalid");
        if (slot.foreign) continue;
        slot.entry.note.textContent = message || "";
        show(slot.entry.note, !!message);
      }
    }

    // A row with an edit still to be applied is marked is-pending, and
    // lit as a picked row is (recipe-edit.css). Plain fields have no box:
    // what will be sent is marked on the field too.
    function paintDrafted() {
      for (const [key, slot] of byKey) {
        const own = { [key]: draft[key] };
        const change = draftModule.shownChanges(draftModule.changesFor({ [key]: base[key] }, own, sameResin), own)[0] || {};
        slot.entry.row.classList.toggle("is-pending", change.resin !== undefined || change.pct !== undefined);
        if (!plain) continue;
        slot.resin.classList.toggle("is-drafted", change.resin !== undefined);
        slot.pct.classList.toggle("is-drafted", change.pct !== undefined);
      }
    }

    function refresh() {
      if (destroyed) return;
      paintDrafted();
      paintBlends();
      paintProblems();
      onChange();
    }

    /* A resin entered. Blanking it clears the hopper, so its blend goes
     * with it; H1 keeps its share, waiting for the next hopper that needs
     * it (the application's own clear does the same). */
    function enterResin(key, code) {
      draft[key].resin = code;
      if (String(code).trim() !== "" || base[key].index === 0 || draft[key].pct === "") return;
      draft[key].pct = "";
      settleTogether([key]);
    }

    for (const [key, entry] of body.rows) {
      const start = draft[key];
      if (!start) continue;
      const slot = { entry, resin: null, pct: null, search: null, foreign: false };
      const wrapper = element(doc, "div", "slate-combobox slate-hopper__draft");
      const resin = element(doc, "input", "slate-hopper__draft-resin", {
        type: "text", autocomplete: "off", spellcheck: "false", autocapitalize: "characters", enterkeyhint: "next", maxlength: String(searchModule.CODE_MAX),
        "aria-label": `Resin for ${entry.hopper}`, "data-slate-draft": "resin", placeholder: plain ? "+" : "No resin"
      });
      resin.value = start.resin;
      wrapper.appendChild(resin);
      show(entry.cells.resin, false);
      entry.row.insertBefore(wrapper, entry.cells.resin.nextSibling);
      slot.resin = resin;
      slot.search = searchModule.attach(doc, resin, {
        resins, host: wrapper, id: `slate-draft-${body.recipe}-${entry.layer}-${entry.index}`, touch: !!settings.touch, view: settings.view || null,
        onChoose: code => { enterResin(key, code); refresh(); advanceFrom(resin); }
      });
      fields.push({ key, kind: "resin", input: resin, entry });
      resin.addEventListener("input", () => {
        enterResin(key, resin.value);
        refresh();
      });

      show(entry.cells.pct, false);
      const pct = element(doc, "input", "slate-hopper__draft-pct", {
        type: "text", inputmode: "decimal", enterkeyhint: "next", autocomplete: "off", "aria-label": `Blend for ${entry.hopper}`, "data-slate-draft": "pct"
      });
      pct.value = start.pct;
      // Plain, the blend carries its "%" as the cell does - hidden with
      // the blend's placeholder while there is none (recipe.css).
      if (plain) {
        pct.setAttribute("placeholder", " ");
        const holder = element(doc, "span", "slate-hopper__draft-pctwrap");
        holder.appendChild(pct);
        const unit = element(doc, "span", "slate-hopper__draft-unit", { "aria-hidden": "true" });
        unit.textContent = "%";
        holder.appendChild(unit);
        entry.row.insertBefore(holder, entry.cells.pct.nextSibling);
        slot.holder = holder;
      } else {
        entry.row.insertBefore(pct, entry.cells.pct.nextSibling);
      }
      slot.pct = pct;
      fields.push({ key, kind: "pct", input: pct, entry, passed: entry.index === 0 });
      pct.addEventListener("input", () => { typePct(key, pct.value); refresh(); });
      pct.addEventListener("blur", () => { typing = null; });
      byKey.set(key, slot);
      entry.row.classList.add("is-drafting");
    }

    // Enter moves on. Listened for on each row, below the search's own
    // handler on the field: an Enter the open list spent never gets here.
    const onKeydown = event => {
      if (!event || event.key !== "Enter" || destroyed) return;
      const target = event.target;
      if (!target || !target.hasAttribute || !target.hasAttribute("data-slate-draft")) return;
      if (typeof event.preventDefault === "function") event.preventDefault();
      advanceFrom(target);
    };
    for (const slot of byKey.values()) slot.entry.row.addEventListener("keydown", onKeydown);

    /* ---- The selection and the fill ---- */

    function paintPicked() {
      for (const [key, slot] of byKey) slot.entry.row.classList.toggle("is-picked", picked.has(key));
      onPick();
    }

    /** Toggle one row; with `range`, every row of its layer between the anchor and it. */
    function pick(key, options) {
      if (destroyed || !byKey.has(key)) return;
      const range = !!(options && options.range);
      if (range && anchor && base[anchor] && base[anchor].layer === base[key].layer) {
        const [from, to] = [base[anchor].index, base[key].index].sort((a, b) => a - b);
        for (const each of Object.keys(base)) {
          if (base[each].layer === base[key].layer && base[each].index >= from && base[each].index <= to) picked.add(each);
        }
      } else {
        if (picked.has(key)) picked.delete(key); else picked.add(key);
        anchor = key;
      }
      paintPicked();
    }

    /** Every row of a layer, or none of them when all are picked already. */
    function pickLayer(layerId) {
      if (destroyed) return;
      const keys = Object.keys(base).filter(key => base[key].layer === layerId && byKey.has(key));
      if (!keys.length) return;
      const all = keys.every(key => picked.has(key));
      for (const key of keys) { if (all) picked.delete(key); else picked.add(key); }
      anchor = null;
      paintPicked();
    }

    function clearPicked() {
      if (!picked.size) return;
      picked.clear();
      anchor = null;
      paintPicked();
    }

    /** The fill: `values` into every picked row's fields. Returns how many fields moved. */
    function fill(values) {
      if (destroyed) return 0;
      const keys = [...picked];
      const moved = draftModule.fillInto(base, draft, keys, values);
      if (!moved) return 0;
      for (const key of keys) if (byKey.has(key)) byKey.get(key).resin.value = draft[key].resin;
      if (String(values.pct == null ? "" : values.pct).trim() !== "") settleTogether(keys.filter(key => draftModule.takesBlend(base, keys, key)));
      refresh();
      return moved;
    }

    /** Clear recipe: every hopper's resin and blend blanked, into the
     * draft - one Apply sends it. Returns how many fields moved. */
    function clearAll() {
      return blank([...byKey.keys()]);
    }

    /** Empty: the picked hoppers' resin and blend blanked, the same way -
     * into the draft, one Apply. The selection stays, to be seen. */
    function emptyPicked() {
      return blank([...picked]);
    }

    function blank(keys) {
      if (destroyed) return 0;
      let moved = 0;
      const blanked = [];
      for (const key of keys) {
        const slot = byKey.get(key);
        if (!slot) continue;
        if (String(draft[key].resin || "") !== "") { draft[key].resin = ""; slot.resin.value = ""; moved += 1; }
        if (base[key].index === 0) continue;
        if (String(draft[key].pct || "") !== "") { draft[key].pct = ""; moved += 1; }
        blanked.push(key);
      }
      if (moved && blanked.length) settleTogether(blanked);
      if (moved) refresh();
      return moved;
    }

    function focusFirst() {
      const first = fields[0];
      if (!first) return;
      if (typeof first.input.focus === "function") first.input.focus();
      if (typeof first.input.select === "function") first.input.select();
    }

    /* A foreign publish moved a slot under the draft: the diff is now
     * against the new value, the field keeps what was typed, and the row
     * says so until the form goes. */
    function rebase(key, next) {
      const slot = byKey.get(key);
      if (!slot) return;
      base = draftModule.rebase(base, key, next);
      slot.foreign = true;
      slot.entry.row.classList.add("is-changed-underneath");
      slot.entry.note.textContent = `${slot.entry.hopper} ${CHANGED_UNDERNEATH}`;
      show(slot.entry.note, true);
      refresh();
    }

    /* A publish moved a slot under an always-open form (a desktop's
     * Recipe): a slot not typed in takes the new value, field and base
     * alike, and says nothing; one typed in keeps what was typed and is
     * rebased and marked, as rebase() does. Where the layer's blends were
     * being edited it is balanced again around the new value - never out
     * of what was typed. */
    function follow(key, next) {
      const slot = byKey.get(key);
      if (!slot || !base[key]) return false;
      const touched = draftModule.changesFor({ [key]: base[key] }, { [key]: draft[key] }, sameResin).length > 0;
      typing = null;
      if (touched) { rebase(key, next); return false; }
      const keys = layerKeys(base[key].layer);
      const edited = keys.some(each => draftModule.pctOf(draft[each].pct) !== base[each].pct);
      base = draftModule.rebase(base, key, next);
      draft[key] = draftModule.draftFrom({ [key]: base[key] })[key];
      slot.resin.value = draft[key].resin;
      if (edited) draftModule.settle(base, draft, keys.filter(each => each === key || typed.has(each)), balance);
      else for (const each of keys) typed.delete(each);
      refresh();
      return true;
    }

    /** The application's words on one row (a refusal naming a hopper). */
    function setNote(key, message) {
      const slot = byKey.get(key);
      if (!slot) return;
      slot.entry.note.textContent = message || "";
      show(slot.entry.note, !!message);
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [, slot] of byKey) {
        slot.entry.row.removeEventListener("keydown", onKeydown);
        if (slot.search) slot.search.destroy();
        const wrapper = slot.resin.parentNode;
        if (wrapper && wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
        if (slot.holder && slot.holder.parentNode) slot.holder.parentNode.removeChild(slot.holder);
        else if (slot.pct.parentNode) slot.pct.parentNode.removeChild(slot.pct);
        show(slot.entry.cells.resin, true);
        show(slot.entry.cells.pct, true);
        slot.entry.row.classList.remove("is-drafting", "is-changed-underneath", "is-picked", "is-pending");
        slot.entry.note.textContent = "";
        show(slot.entry.note, false);
      }
      byKey.clear();
      fields.length = 0;
      picked.clear();
      body.el.classList.remove("is-drafting");
    }

    paintDrafted();
    paintBlends();
    paintProblems();

    return Object.freeze({
      recipe: body.recipe,
      changes: () => draftModule.changesFor(base, draft, sameResin),
      shownChanges: () => draftModule.shownChanges(draftModule.changesFor(base, draft, sameResin), draft),
      problems: () => draftModule.problemsFor(base, draft),
      totals: () => draftModule.totalsFor(base, draft, model, validate),
      draft: () => JSON.parse(JSON.stringify(draft)),
      fields: () => fields.map(field => ({ key: field.key, kind: field.kind, input: field.input })),
      rebase,
      follow,
      setNote,
      pick,
      pickLayer,
      clearPicked,
      picked: () => [...picked],
      fill,
      clearAll,
      emptyPicked,
      focusFirst,
      refresh,
      destroy,
      isDestroyed: () => destroyed
    });
  }

  return Object.freeze({ CHANGED_UNDERNEATH, create });
});
