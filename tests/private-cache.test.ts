import assert from "node:assert/strict";
import { test } from "node:test";
import { belongsToPrivateCache, replacePrivateCache } from "../lib/private-cache.ts";

test("private caches on one device stay isolated when switching accounts", () => {
  const records = [
    { id: "old-guest", deviceId: "same-device", userId: null },
    { id: "guest-a", deviceId: "same-device", userId: "a" },
    { id: "account-b", deviceId: "same-device", userId: "b" },
  ];
  assert.deepEqual(records.filter(row => belongsToPrivateCache(row, "same-device", "a")).map(row => row.id), ["guest-a"]);
  assert.deepEqual(records.filter(row => belongsToPrivateCache(row, "same-device", null)).map(row => row.id), ["old-guest"]);
  assert.deepEqual(replacePrivateCache(records, [records[2]], "same-device", "a").map(row => row.id), ["old-guest", "account-b"]);
});
