// UUID를 유지한 재전송과 전체 목록 조회로 오프라인 작업의 중복 및 삭제 누락을 막습니다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { withTimeout } from "./ingredient-sync.ts";
import { belongsToInventoryScope, type InventoryRecord, type InventoryScope, type InventoryTransport } from "./inventory-cache.ts";

export function createInventoryTransport<T extends InventoryRecord>(options: {
  client: SupabaseClient;
  table: "ingredients" | "shopping_items";
  scope: InventoryScope;
  fromRow: (row: Record<string, unknown>) => T;
  toRow: (record: T) => Record<string, unknown>;
}): InventoryTransport<T> {
  const { client, table, scope } = options;
  const run = <TResult>(promise: PromiseLike<TResult>) => withTimeout(Promise.resolve(promise), 8000, "연결이 지연되어 변경을 이 기기에 보관했습니다. 연결되면 다시 동기화합니다.");
  return {
    async send(operation) {
      if (operation.kind === "delete") {
        let query = client.from(table).delete().eq("id", operation.id);
        query = scope.userId ? query.eq("user_id", scope.userId) : query.is("user_id", null).eq("device_id", scope.deviceId);
        const { error } = await run(query);
        if (error) throw error;
        return null;
      }
      if (!belongsToInventoryScope(operation.record, scope)) throw new Error("다른 계정의 변경은 전송할 수 없습니다.");
      const row = options.toRow(operation.record);
      let update = client.from(table).update(row).eq("id", operation.id);
      update = scope.userId ? update.eq("user_id", scope.userId) : update.is("user_id", null).eq("device_id", scope.deviceId);
      const query = operation.create
        ? client.from(table).upsert({ ...row, id: operation.id, created_at: operation.record.createdAt }, { onConflict: "id" }).select("*").maybeSingle()
        : update.select("*").maybeSingle();
      const { data, error } = await run(query);
      if (error) throw error;
      if (!data && operation.create) throw new Error("새 항목의 서버 저장을 확인하지 못했습니다. 기기 보관본은 유지됩니다.");
      return data ? options.fromRow(data) : null;
    },
    async readAll() {
      const records: T[] = [];
      let lastId: string | undefined;
      for (;;) {
        let query = client.from(table).select("*").order("id", { ascending: true }).limit(500);
        query = scope.userId ? query.eq("user_id", scope.userId) : query.is("user_id", null).eq("device_id", scope.deviceId);
        if (lastId) query = query.gt("id", lastId);
        const { data, error } = await run(query);
        if (error) throw error;
        if (!data?.length) return records;
        const page = data.map(options.fromRow).filter(record => belongsToInventoryScope(record, scope));
        records.push(...page);
        const nextId = String(data[data.length - 1].id);
        if (nextId === lastId) throw new Error("전체 목록 조회를 확인하지 못했습니다. 기기 보관본은 유지됩니다.");
        lastId = nextId;
        // 서버의 응답 제한이 500보다 작을 수도 있어 빈 페이지까지 확인한 뒤에만 삭제를 반영합니다.
      }
    },
  };
}
