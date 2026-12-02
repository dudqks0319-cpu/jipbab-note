import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const hook = readFileSync("hooks/useFamilyShare.ts", "utf8");
const route = readFileSync("app/api/family-groups/route.ts", "utf8");

test("family sharing attaches the selected verified session", () => {
  assert.match(hook, /requireCloudSession\(true\)/);
  assert.match(hook, /Authorization: .*session\.access_token/);
  assert.doesNotMatch(hook, /"x-device-id"/);
});

test("the family route assigns actor identity from Auth and applies a durable request bound", () => {
  assert.match(route, /auth\.getUser\(credential\)/);
  assert.match(route, /actor_id: data\.user\.id/);
  assert.match(route, /allow_family_group_request/);
  assert.doesNotMatch(route, /x-device-id/);
});
