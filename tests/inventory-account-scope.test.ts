import assert from "node:assert/strict";
import test from "node:test";
import { belongsToInventoryScope, canWriteInventoryRecord } from "../lib/local-db/inventory-scope.ts";
import type { LocalDataScopeContext } from "../lib/local-db/schema.ts";

const personal: LocalDataScopeContext = { scope: "personal", familyGroupId: null, ownerId: "second-account" };

test("switching accounts on one device hides owned records and prevents syncing them", () => {
  const record = { deviceId: "shared-device", userId: "first-account" };
  assert.equal(belongsToInventoryScope(record, "shared-device", personal), false);
  assert.equal(canWriteInventoryRecord(record, "shared-device", "second-account"), false);
  assert.equal(belongsToInventoryScope(record, "shared-device", { ...personal, ownerId: null }), false);
  assert.equal(belongsToInventoryScope(record, "another-device", { ...personal, ownerId: "first-account" }), true);
  assert.equal(belongsToInventoryScope({ deviceId: "shared-device", userId: null }, "shared-device", personal), true);
});

test("authorized family cache is visible to the recorded viewer but only the owner can write", () => {
  const record = {
    deviceId: "shared-device", familyGroupId: "family", userId: "first-account", familyCacheViewerId: "second-account",
  };
  const family: LocalDataScopeContext = { ...personal, scope: "family", familyGroupId: "family" };
  assert.equal(belongsToInventoryScope(record, "shared-device", family), true);
  assert.equal(belongsToInventoryScope(record, "shared-device", { ...family, ownerId: "third-account" }), false);
  assert.equal(canWriteInventoryRecord(record, "shared-device", "second-account"), false);
  assert.equal(canWriteInventoryRecord(record, "shared-device", "first-account"), true);
});
