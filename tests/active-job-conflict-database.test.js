"use strict";

/* Runs update_active_job in a real Postgres. The conflict step shipped broken
 * in 202608250001 because the source-level SQL tests only checked its text:
 * the statement was present, and it could not run.
 *
 * Needs psql and an EMPTY throwaway database, and skips without one:
 *   createdb resin_test
 *   RESIN_TEST_DATABASE_URL=postgres:///resin_test node --test tests/active-job-conflict-database.test.js
 * Never point it at the Supabase project. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const url = process.env.RESIN_TEST_DATABASE_URL;
const skip = url ? false : "set RESIN_TEST_DATABASE_URL to an empty throwaway Postgres database";
const SUPABASE = path.join(__dirname, "../supabase");
const PSQL_ARGS = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", url];

const PC = "11111111-1111-4111-8111-111111111111";
const PHONE = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";

function run(...args){
  const result = spawnSync("psql", [...PSQL_ARGS, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || String(result.error));
  return result.stdout.trim();
}
function job(lineRate){
  const hopper = { pct: 0, weight: 0, resinName: "", track: false, pumpOff: false };
  return JSON.stringify({
    version: "0.17", lineType: 1, lineRate, gauge: 0, changeoverTime: "", prodResinLb: 0, scrapResinLb: 0,
    offsets: { A: 0 }, layers: [{ name: "A", layerPct: 100, hoppers: Array(6).fill(hopper) }]
  });
}
function asUser(userId, sql){
  return `begin; set local request.jwt.claim.sub = '${userId}'; set local role authenticated; ${sql}; commit;`;
}
function saveSql(workspaceId, lineRate, expectedRevision){
  return `select revision || '/' || (payload->>'lineRate') from public.update_active_job(`
    + `'${workspaceId}', '${job(lineRate)}'::jsonb, ${expectedRevision}, gen_random_uuid())`;
}
function createLine(name){
  const id = run("-c", asUser(PC, `select workspace_id from public.create_workspace('${name}', gen_random_uuid(), 'Line PC', '${job(100)}'::jsonb, gen_random_uuid())`));
  run("-c", `insert into public.line_workspace_members (workspace_id, user_id, device_id, device_label) values ('${id}', '${PHONE}', gen_random_uuid(), 'Operator Phone')`);
  return id;
}
const sharedJob = id => run("-c", `select revision || '/' || (payload->>'lineRate') from public.active_jobs where workspace_id = '${id}'`);
const conflicts = id => run("-c", `select user_id || '/' || conflict_count || '/' || (blocked_until is not null) from private.active_job_conflict_guards where workspace_id = '${id}'`);
const alerts = () => run("-c", asUser(ADMIN, "select workspace_name || '/' || device_label || '/' || conflict_count || '/' || is_active from public.admin_list_conflict_storms()"));

test("update_active_job settles real two-device conflicts", { skip }, async t => {
  run("-f", path.join(SUPABASE, "tests/local_auth_stub.sql"));
  const migrations = fs.readdirSync(path.join(SUPABASE, "migrations")).filter(name=>name.endsWith(".sql")).sort();
  for (const name of migrations) run("-f", path.join(SUPABASE, "migrations", name));
  run("-c", `insert into auth.users (id) values ('${PC}'), ('${PHONE}'), ('${ADMIN}'); insert into public.admin_users (user_id) values ('${ADMIN}')`);

  await t.test("a stale save returns the winning job, changes nothing, and is recorded", () => {
    const line = createLine("Line 1");
    assert.equal(run("-c", asUser(PC, saveSql(line, 200, 1))), "2/200");
    assert.equal(run("-c", asUser(PHONE, saveSql(line, 300, 1))), "2/200", "the phone is handed the PC's job");
    assert.equal(sharedJob(line), "2/200");
    assert.equal(conflicts(line), `${PHONE}/1/false`);
    assert.equal(run("-c", asUser(PHONE, saveSql(line, 300, 2))), "3/300", "keeping the phone's version then lands");
  });

  await t.test("two devices saving at the same moment: one wins, the other is told", async () => {
    const line = createLine("Line 2");
    const first = spawn("psql", [...PSQL_ARGS, "-c", asUser(PC, `${saveSql(line, 200, 1)}; select pg_sleep(1.5)`)]);
    const firstDone = new Promise(resolve=>first.on("close", resolve));
    await new Promise(resolve=>setTimeout(resolve, 500));
    assert.equal(run("-c", asUser(PHONE, saveSql(line, 300, 1))), "2/200");
    assert.equal(await firstDone, 0);
    assert.equal(sharedJob(line), "2/200");
  });

  await t.test("one ordinary conflict is not an admin alert; twelve in ten seconds is", () => {
    const line = createLine("Line 3");
    run("-c", asUser(PC, saveSql(line, 200, 1)));
    run("-c", asUser(PHONE, saveSql(line, 300, 1)));
    assert.equal(alerts(), "");
    run("-c", asUser(PHONE, Array.from({ length: 11 }, ()=>saveSql(line, 300, 1)).join("; ")));
    assert.equal(alerts(), "Line 3/Operator Phone/12/true");
    assert.throws(()=>run("-c", asUser(PHONE, "select * from public.admin_list_conflict_storms()")), /admin_access_required/);
  });

  await t.test("a device that is not on the line is still refused", () => {
    const line = createLine("Line 4");
    assert.throws(()=>run("-c", asUser(ADMIN, saveSql(line, 300, 1))), /workspace_access_denied/);
    assert.equal(sharedJob(line), "1/100");
  });
});
