// 서버의 행 수 제한보다 큰 목록을 끝까지 읽고 계정 조건을 모든 요청에 적용하는지 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createInventoryTransport } from "../lib/inventory-remote.ts";
import type { InventoryRecord } from "../lib/inventory-cache.ts";

test("서버 페이지 제한이 요청한 500보다 작아도 빈 페이지까지 읽는다", async () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({ id: String(index), device_id: "d", user_id: "a", name: "재료", created_at: "2026-01-01", updated_at: "2026-01-01" }));
  const calls: Array<{ after: string | null; user: string | null }> = [];
  const client = { from() {
    let after: string | null = null, user: string | null = null;
    const query = { select() { return query; }, order() { return query; }, limit() { return query; },
      eq(key: string, value: string) { if (key === "user_id") user = value; return query; },
      is() { return query; }, gt(_key: string, value: string) { after = value; return query; },
      then(resolve: (value: unknown) => unknown) { calls.push({ after, user }); return Promise.resolve({ data: rows.filter(row => after === null || row.id > after).slice(0, 2), error: null }).then(resolve); },
    }; return query;
  } } as unknown as SupabaseClient;
  const transport = createInventoryTransport<InventoryRecord>({ client, table: "ingredients", scope: { deviceId: "d", userId: "a" },
    fromRow: row => ({ id: String(row.id), userId: String(row.user_id), deviceId: String(row.device_id), name: String(row.name), createdAt: String(row.created_at), updatedAt: String(row.updated_at) }),
    toRow: row => ({ id: row.id }),
  });
  assert.deepEqual((await transport.readAll()).map(row => row.id), ["0", "1", "2", "3", "4"]);
  assert.deepEqual(calls, [{ after: null, user: "a" }, { after: "1", user: "a" }, { after: "3", user: "a" }, { after: "4", user: "a" }]);
});
