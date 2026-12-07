// 로그인 계정이 확인된 뒤에만 보관본을 표시하고 재료/장보기의 미전송 작업을 재연결 시 처리합니다.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { getDeviceId } from "@/lib/device-id";
import { getSupabaseClient } from "@/lib/supabase";
import {
  INVENTORY_CHANGE_EVENT, inventoryScopeKey, inventoryStorageKey, readInventoryCache,
  writeInventoryCache, queueInventoryPut, queueInventoryDelete, restoreInventoryRecovery,
  synchronizeInventory, withInventorySyncLock, type InventoryRecord, type InventoryScope, type InventoryCache,
} from "@/lib/inventory-cache";
import { createInventoryTransport } from "@/lib/inventory-remote";

export interface InventoryConfig<T extends InventoryRecord> {
  key: string;
  table: "ingredients" | "shopping_items";
  fromRow: (row: Record<string, unknown>) => T;
  toRow: (record: T) => Record<string, unknown>;
}

type InventoryState<T> = {
  scopeKey: string;
  records: T[];
  recoveryCount: number;
  loading: boolean;
  source: "supabase" | "local";
  error: { message: string; source: "supabase" | "local" } | null;
};

export function useInventory<T extends InventoryRecord>(config: InventoryConfig<T>) {
  const deviceId = useMemo(() => getDeviceId(), []);
  const [scope, setScope] = useState<InventoryScope | null>(null);
  const activeScope = useRef<InventoryScope | null>(null);
  const [state, setState] = useState<InventoryState<T>>({ scopeKey: "", records: [], recoveryCount: 0, loading: true, source: "local", error: null });
  const sameScope = useCallback((target: InventoryScope) => activeScope.current !== null
    && inventoryScopeKey(activeScope.current) === inventoryScopeKey(target), []);
  const read = useCallback((target: InventoryScope) => readInventoryCache<T>(window.localStorage, config.key, target), [config]);
  const publish = useCallback((target: InventoryScope, cache: InventoryCache<T>, source: "supabase" | "local", error: InventoryState<T>["error"] = null) => {
    if (!sameScope(target)) return;
    setState({ scopeKey: inventoryScopeKey(target), records: cache.records, recoveryCount: cache.recovery.length,
      loading: false, source: cache.pending.length ? "local" : source, error });
  }, [sameScope]);
  const write = useCallback((target: InventoryScope, cache: InventoryCache<T>) => {
    try {
      writeInventoryCache(window.localStorage, config.key, target, cache);
    } catch (caught) {
      if (sameScope(target)) setState(previous => ({ ...previous,
        error: { message: "변경을 기기에 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.", source: "local" } }));
      throw caught;
    }
    window.dispatchEvent(new CustomEvent(INVENTORY_CHANGE_EVENT, { detail: inventoryStorageKey(config.key, target) }));
  }, [config, sameScope]);

  useEffect(() => {
    let alive = true, authVersion = 0;
    const apply = (userId: string | null) => {
      if (!alive) return;
      const next = { deviceId, userId };
      activeScope.current = next;
      setScope(previous => previous && inventoryScopeKey(previous) === inventoryScopeKey(next) ? previous : next);
    };
    try {
      const client = getSupabaseClient({ deviceId });
      const startVersion = authVersion;
      const { data } = client.auth.onAuthStateChange((_event, session) => { authVersion++; apply(session?.user.id ?? null); });
      void client.auth.getSession().then(({ data, error }) => {
        if (authVersion === startVersion) apply(error ? null : data.session?.user.id ?? null);
      }).catch(() => { if (authVersion === startVersion) apply(null); });
      return () => { alive = false; data.subscription.unsubscribe(); activeScope.current = null; };
    } catch {
      // 서버 설정이 없는 로컬 모드에서도 다른 사용자의 보관본을 게스트에게 보여주지 않습니다.
      apply(null);
      return () => { alive = false; activeScope.current = null; };
    }
  }, [deviceId]);

  const refresh = useCallback(async (): Promise<T[]> => {
    const target = activeScope.current;
    if (!target) return [];
    try {
      publish(target, read(target), "local");
      const cache = await withInventorySyncLock(inventoryStorageKey(config.key, target), async () => {
        const client = getSupabaseClient({ deviceId });
        return synchronizeInventory({ read: () => read(target), write: cache => write(target, cache),
          isCurrent: () => sameScope(target),
          transport: createInventoryTransport({ client, table: config.table, scope: target, fromRow: config.fromRow, toRow: config.toRow }) });
      });
      publish(target, cache, "supabase");
      return sameScope(target) ? cache.records : [];
    } catch (caught) {
      if (!sameScope(target)) return [];
      const message = caught instanceof Error ? caught.message : "동기화하지 못했습니다. 변경을 기기에 보관하고 다시 시도합니다.";
      try {
        const cache = read(target);
        publish(target, cache, "local", { message, source: "supabase" });
        return cache.records;
      } catch {
        setState({ scopeKey: inventoryScopeKey(target), records: [], recoveryCount: 0, loading: false, source: "local",
          error: { message: "기기 저장 공간을 사용할 수 없습니다. 기존 보관본을 지우지 않았습니다.", source: "local" } });
        return [];
      }
    }
  }, [config, deviceId, publish, read, sameScope, write]);

  useEffect(() => {
    if (!scope) return;
    void refresh();
    const retry = () => { void refresh(); };
    const storageChanged = (event: Event) => {
      const key = event instanceof StorageEvent ? event.key : (event as CustomEvent<string>).detail;
      if (key && key !== config.key && key !== inventoryStorageKey(config.key, scope)) return;
      try { publish(scope, read(scope), "local"); } catch { /* 읽기 실패는 다음 동기화에서 안내합니다. */ }
    };
    const migrated = () => { void refresh(); };
    window.addEventListener("online", retry);
    window.addEventListener("storage", storageChanged);
    window.addEventListener(INVENTORY_CHANGE_EVENT, storageChanged);
    window.addEventListener("jipbab-inventory-migrated", migrated);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener(INVENTORY_CHANGE_EVENT, storageChanged);
      window.removeEventListener("jipbab-inventory-migrated", migrated);
    };
  }, [scope, config, publish, read, refresh]);

  const requireScope = useCallback(() => {
    const target = activeScope.current;
    if (!target) throw new Error("계정 정보를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.");
    return target;
  }, []);

  const putMany = useCallback(async (records: T[], create = false): Promise<void> => {
    const target = requireScope();
    let next = read(target);
    for (const record of records) {
      if (record.userId !== target.userId) throw new Error("계정이 바뀌었습니다. 현재 목록에서 다시 시도해 주세요.");
      next = queueInventoryPut(next, record, uuidv4(), create);
    }
    write(target, next);
    publish(target, next, "local");
    await refresh();
  }, [publish, read, refresh, requireScope, write]);

  const put = useCallback(async (record: T, create = false): Promise<T | null> => {
    const target = requireScope();
    await putMany([record], create);
    return sameScope(target) ? read(target).records.find(row => row.id === record.id) ?? null : null;
  }, [putMany, read, requireScope, sameScope]);

  const remove = useCallback(async (ids: string[]): Promise<void> => {
    const target = requireScope();
    let cache = read(target);
    for (const id of ids) cache = queueInventoryDelete(cache, id, uuidv4());
    write(target, cache);
    publish(target, cache, "local");
    await refresh();
  }, [publish, read, refresh, requireScope, write]);

  const recover = useCallback(async (): Promise<void> => {
    const target = requireScope();
    const next = restoreInventoryRecovery(read(target), target, uuidv4);
    write(target, next);
    publish(target, next, "local");
    await refresh();
  }, [publish, read, refresh, requireScope, write]);

  const current = scope && state.scopeKey === inventoryScopeKey(scope) ? state : {
    scopeKey: "", records: [] as T[], recoveryCount: 0, loading: true, source: "local" as const, error: null,
  };
  const readCurrent = useCallback(() => read(requireScope()).records, [read, requireScope]);
  return { ...current, refresh, put, putMany, remove, recover, requireScope,
    readCurrent };
}
