(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PolynValidation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SUPPORTED_ACTIVE_JOB_VERSIONS = Object.freeze(["0.17"]);

  function parseNumber(value) {
    const text = String(value ?? "").trim();
    if (text === "") return { valid: true, value: 0 };

    const number = Number(text.replace(/,/g, ""));
    if (!Number.isFinite(number)) {
      return { valid: false, message: "Enter a valid number." };
    }
    return { valid: true, value: number };
  }

  function validateNumber(value, { min = 0, max = Infinity, label = "Value" } = {}) {
    const parsed = parseNumber(value);
    if (!parsed.valid) return parsed;
    if (parsed.value < min) {
      return { valid: false, message: `${label} cannot be less than ${min}.` };
    }
    if (parsed.value > max) {
      return { valid: false, message: `${label} cannot be greater than ${max}.` };
    }
    return parsed;
  }

  function validatePercentage(value, label = "Percentage") {
    return validateNumber(value, { min: 0, max: 100, label });
  }

  function validateHopperPercentages(percentages) {
    if (!Array.isArray(percentages)) {
      return { valid: false, message: "Hopper percentages are missing." };
    }

    const values = [];
    for (const percentage of percentages) {
      const result = validatePercentage(percentage, "Hopper percentage");
      if (!result.valid) return result;
      values.push(result.value);
    }

    const total = values.reduce((sum, value) => sum + value, 0);
    if (total > 100) {
      return {
        valid: false,
        total,
        message: "Hopper percentages 2–6 cannot total more than 100%."
      };
    }
    return { valid: true, total, values };
  }

  /* Blends changed on one layer, and the layer brought back to 100 by one
   * other hopper: the one holding the most. `edits` is { index: percentage }
   * for the hoppers being set; those always stand as given. The rest of the
   * layer decides who takes up the difference:
   *   - the highest blend among the hoppers in use, Hopper 1 included. On a
   *     tie one with a resin comes first, then the lowest number;
   *   - Hopper 1 on a blank panel, where it holds the whole 100;
   *   - an increase first uses up any share waiting on a Hopper 1 that has
   *     no resin, so a recipe entered hopper by hopper leaves none there.
   * The difference is never spread over several hoppers: when the one
   * hopper cannot give that much, the change is refused.
   * Pure: returns the layer's new blends, or a refusal, and never touches
   * `hoppers`. `label(i)` names a hopper in a message (the line's own
   * badge), defaulting to "Hopper N". */
  function balanceHopperBlends(hoppers, edits, { label } = {}) {
    const name = typeof label === "function" ? label : i => `Hopper ${i + 1}`;
    const edited = Object.keys(edits || {}).map(Number);
    if (!Array.isArray(hoppers) || !edited.length || edited.some(i => !Number.isInteger(i) || i < 0 || i >= hoppers.length)) {
      return { valid: false, code: "bad_argument", message: "That hopper is not part of the layer." };
    }
    const round = n => Math.round(n * 1e6) / 1e6;
    const sum = list => list.reduce((total, n) => total + n, 0);
    const pcts = hoppers.map(h => {
      const n = Number(String(h?.pct ?? "").replace(/,/g, ""));
      return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
    });
    const next = pcts.slice();
    for (const i of edited) {
      const checked = validatePercentage(edits[i], `${name(i)} percentage`);
      if (!checked.valid) return { valid: false, code: "out_of_range", message: checked.message };
      next[i] = checked.value;
    }
    const hasResin = i => String(hoppers[i]?.resinName ?? "").trim() !== "";
    const refuse = (message, balanceIndex) => ({ valid: false, code: "blend_total", balanceIndex, total: round(sum(next.slice(1))), message });

    let missing = round(100 - sum(next));   // below zero: this much has to be given up
    if (missing < 0 && !edited.includes(0) && !hasResin(0)) {
      const waiting = Math.min(next[0], -missing);
      next[0] = round(next[0] - waiting);
      missing = round(missing + waiting);
    }

    let balanceIndex = null;
    for (let i = 0; i < next.length; i++) {
      if (edited.includes(i) || (i > 0 && !hasResin(i) && !(next[i] > 0))) continue;
      if (balanceIndex === null || next[i] > next[balanceIndex]
          || (next[i] === next[balanceIndex] && hasResin(i) && !hasResin(balanceIndex))) balanceIndex = i;
    }
    if (missing !== 0) {
      if (balanceIndex === null) {
        const total = round(sum(next));
        return refuse(edited.length === 1
          ? `No other hopper is in use to hold the other ${missing}%.`
          : `The hoppers total ${total}%, not 100%.`, null);
      }
      const balanced = round(next[balanceIndex] + missing);
      if (balanced < 0) {
        const others = validateHopperPercentages(next.slice(1));
        return refuse(balanceIndex === 0 && !others.valid
          ? others.message
          : `${name(balanceIndex)} only has ${next[balanceIndex]}% to give.`, balanceIndex);
      }
      next[balanceIndex] = balanced;
    }

    const changed = [];
    for (let i = 0; i < next.length; i++) if (next[i] !== pcts[i]) changed.push(i);
    return { valid: true, pcts: next, changed, balanceIndex };
  }

  /** One hopper's blend set by hand (balanceHopperBlends). */
  function balanceHopperBlend(hoppers, index, value, options) {
    return balanceHopperBlends(hoppers, { [index]: value }, options);
  }

  function validateConfigPayload(payload, { requireTotals = true } = {}) {
    const errors = [];
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { valid: false, errors: ["Configuration payload must be an object."] };
    }

    const lineType = Number(payload.lineType);
    if (![1, 3, 5].includes(lineType)) {
      errors.push("Line type must be 1, 3, or 5.");
    }

    const numericFields = [
      ["lineRate", "Line rate"],
      ["gauge", "Gauge"],
      ["prodResinLb", "Production resin"],
      ["scrapResinLb", "Scrap resin"]
    ];
    for (const [key, label] of numericFields) {
      if (!(key in payload)) continue;
      const result = validateNumber(payload[key], { min: 0, label });
      if (!result.valid) errors.push(result.message);
    }

    if (payload.changeoverTime != null) {
      if (typeof payload.changeoverTime !== "string") {
        errors.push("Changeover time must be text.");
      } else if (payload.changeoverTime && !/^([01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(payload.changeoverTime)) {
        errors.push("Changeover time must be a valid 24-hour time.");
      }
    }
    if (payload.offsets != null && (typeof payload.offsets !== "object" || Array.isArray(payload.offsets))) {
      errors.push("Offsets must be an object.");
    }

    const expectedNames = lineType === 1
      ? ["A"]
      : lineType === 5
        ? ["A", "B", "C", "D", "E"]
        : lineType === 3
          ? ["A", "B", "C"]
          : [];

    if (!Array.isArray(payload.layers)) {
      errors.push("Layers must be an array.");
    } else {
      const layerPercentages = [];
      for (const name of expectedNames) {
        const matches = payload.layers.filter(layer => layer && layer.name === name);
        if (matches.length !== 1) {
          errors.push(`Layer ${name} must appear exactly once.`);
          continue;
        }

        const layer = matches[0];
        const layerResult = validatePercentage(layer.layerPct, `Layer ${name} percentage`);
        if (!layerResult.valid) errors.push(layerResult.message);
        else layerPercentages.push(layerResult.value);

        if (!Array.isArray(layer.hoppers) || layer.hoppers.length < 6) {
          errors.push(`Layer ${name} must contain six hoppers.`);
          continue;
        }

        const allPercentages = [];
        const secondaryPercentages = [];
        layer.hoppers.slice(0, 6).forEach((hopper, index) => {
          const label = `${name}${index + 1}`;
          if (!hopper || typeof hopper !== "object" || Array.isArray(hopper)) {
            errors.push(`Hopper ${label} must be an object.`);
            return;
          }

          const pctResult = validatePercentage(hopper.pct, `Hopper ${label} percentage`);
          if (!pctResult.valid) errors.push(pctResult.message);
          else allPercentages.push(pctResult.value);
          if (index > 0) secondaryPercentages.push(hopper.pct);

          const weightResult = validateNumber(hopper.weight, { min: 0, label: `Hopper ${label} weight` });
          if (!weightResult.valid) errors.push(weightResult.message);
          if (hopper.resinName != null && typeof hopper.resinName !== "string") {
            errors.push(`Hopper ${label} resin name must be text.`);
          } else if (typeof hopper.resinName === "string" && hopper.resinName.length > 100) {
            errors.push(`Hopper ${label} resin name is too long.`);
          }
          if (hopper.track != null && typeof hopper.track !== "boolean") {
            errors.push(`Hopper ${label} tracking state must be true or false.`);
          }
          if (hopper.pumpOff != null && typeof hopper.pumpOff !== "boolean") {
            errors.push(`Hopper ${label} pump-off state must be true or false.`);
          }
        });

        const totalResult = validateHopperPercentages(secondaryPercentages);
        if (!totalResult.valid && !errors.includes(totalResult.message)) {
          errors.push(`Layer ${name}: ${totalResult.message}`);
        }
        if (allPercentages.length === 6) {
          const hopperTotal = allPercentages.reduce((sum, value) => sum + value, 0);
          if ((requireTotals && Math.abs(hopperTotal - 100) > 0.0001) || (!requireTotals && hopperTotal > 100.0001)) {
            errors.push(requireTotals
              ? `Layer ${name} hopper percentages must total 100%.`
              : `Layer ${name} hopper percentages cannot exceed 100%.`);
          }
        }

        if (payload.offsets && typeof payload.offsets === "object" && !Array.isArray(payload.offsets)) {
          const offsetResult = validateNumber(payload.offsets[name], {
            min: 0,
            label: `Layer ${name} offset`
          });
          if (!offsetResult.valid) errors.push(offsetResult.message);
        }
      }
      if (layerPercentages.length === expectedNames.length) {
        const layerTotal = layerPercentages.reduce((sum, value) => sum + value, 0);
        if ((requireTotals && Math.abs(layerTotal - 100) > 0.0001) || (!requireTotals && layerTotal > 100.0001)) {
          errors.push(requireTotals ? "Layer percentages must total 100%." : "Layer percentages cannot exceed 100%.");
        }
      }
    }

    return { valid: errors.length === 0, errors };
  }

  function validateActiveJobPayload(payload) {
    const result = validateConfigPayload(payload, { requireTotals: false });
    const errors = [...result.errors];
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      if (typeof payload.version !== "string" || !SUPPORTED_ACTIVE_JOB_VERSIONS.includes(payload.version)) {
        errors.push(`Active-job version must be one of: ${SUPPORTED_ACTIVE_JOB_VERSIONS.join(", ")}.`);
      }
      if (payload.hopperNamingLine9 != null && !["standard", "main"].includes(payload.hopperNamingLine9)) {
        errors.push("Hopper naming mode must be standard or main.");
      }
      // resinLots/nextRecipeLots are not structurally checked here, matching
      // nextRecipe just above (and unlike it, not even referenced in this
      // function): both are sanitized defensively on actual restore, via
      // rekeyLotMap in app.js, which silently discards anything malformed
      // rather than rejecting the whole active job over it.
      if (JSON.stringify(payload).length > 131072) {
        errors.push("Active job is too large to synchronize.");
      }
    }
    return { valid: errors.length === 0, errors };
  }

  return {
    parseNumber,
    validateNumber,
    validatePercentage,
    validateHopperPercentages,
    balanceHopperBlend,
    balanceHopperBlends,
    validateConfigPayload,
    validateActiveJobPayload,
    SUPPORTED_ACTIVE_JOB_VERSIONS
  };
});
