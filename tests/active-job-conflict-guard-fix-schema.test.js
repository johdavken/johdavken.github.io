"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const MIGRATIONS = path.join(__dirname, "..", "supabase/migrations");
const MARKER = "create or replace function public.update_active_job(";
const functionOf = name => {
  const sql = fs.readFileSync(path.join(MIGRATIONS, name), "utf8");
  return sql.slice(sql.indexOf(MARKER));
};
const FIX = "202612310001_fix_active_job_conflict_guard.sql";

test("the conflict guard fix changes only how the guard row's key is named", () => {
  const broken = functionOf("202608250001_active_job_conflict_circuit_breaker.sql");
  assert.equal(
    functionOf(FIX),
    broken.replace("on conflict (workspace_id, user_id) do update", "on conflict on constraint active_job_conflict_guards_pkey do update")
  );
});

test("the newest update_active_job never names its own output columns as a conflict target", () => {
  // The function returns a workspace_id column, so an unqualified one in
  // "on conflict (...)" is ambiguous and fails only when a conflict happens.
  const latest = fs.readdirSync(MIGRATIONS).filter(name=>functionOf(name).startsWith(MARKER)).sort((a, b)=>a < b ? -1 : 1).pop();
  assert.doesNotMatch(functionOf(latest), /on conflict \([^)]*workspace_id/i);
});
