// 계정별 재료/장보기 보관본과 재전송 작업을 관리하며 서버 삭제와 미전송 데이터를 구분합니다.
export interface InventoryRecord {
  id: string;
  deviceId: string;
  userId: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryScope { deviceId: string; userId: string | null }
export type InventoryStorage = Pick<Storage, "getItem" | "setItem">;
export type InventoryMutation<T> =
  | { token: string; id: string; kind: "put"; create: boolean; record: T }
  | { token: string; id: string; kind: "delete" };
export interface InventoryCache<T> {
  version: 1;
  guestClaims?: Record<string, string>;
  records: T[];
  pending: InventoryMutation<T>[];
  recovery: T[];
  importedIds: string[];
}

export function inventoryScopeKey(scope: InventoryScope): string {
  return scope.userId ? `user:${scope.userId}` : `guest:${scope.deviceId}`;
}

export function inventoryStorageKey(base: string, scope: InventoryScope): string {
  return `${base}:sync-v1:${inventoryScopeKey(scope)}`;
}

export function belongsToInventoryScope(record: InventoryRecord, scope: InventoryScope): boolean {
  return scope.userId ? record.userId === scope.userId : !record.userId && record.deviceId === scope.deviceId;
}

function isRecord(value: unknown): value is InventoryRecord {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<InventoryRecord>;
  return typeof row.id === "string" && typeof row.deviceId === "string" && typeof row.name === "string"
    && (row.userId === null || typeof row.userId === "string")
    && typeof row.createdAt === "string" && typeof row.updatedAt === "string";
}

export function emptyInventoryCache<T>(): InventoryCache<T> {
  return { version: 1, records: [], pending: [], recovery: [], importedIds: [] };
}

export function readInventoryCache<T extends InventoryRecord>(
  storage: InventoryStorage, base: string, scope: InventoryScope,
): InventoryCache<T> {
  const raw = storage.getItem(inventoryStorageKey(base, scope));
  let cache = emptyInventoryCache<T>();
  if (raw) {
    const parsed = JSON.parse(raw) as InventoryCache<T>;
    if (parsed.version !== 1 || !Array.isArray(parsed.records) || !Array.isArray(parsed.pending)
      || !Array.isArray(parsed.recovery) || !Array.isArray(parsed.importedIds)) {
      throw new Error("기기 보관본 형식을 확인하지 못했습니다. 원본을 보존했으니 새로고침 후 다시 확인해 주세요.");
    }
    cache = parsed;
  }
  const owned = (value: unknown): value is T => isRecord(value) && belongsToInventoryScope(value, scope);
  cache = { ...cache, records: cache.records.filter(owned), recovery: cache.recovery.filter(owned),
    pending: cache.pending.filter(operation => operation.kind === "delete" || owned(operation.record)) };

  // 구형 배열에는 동기화 여부가 없습니다. 원본을 지우거나 삭제된 행을 자동 업로드하지 않고 복구 보관합니다.
  const legacy = storage.getItem(base);
  if (legacy) {
    const parsed = JSON.parse(legacy) as unknown;
    if (Array.isArray(parsed)) {
      const imported = new Set(cache.importedIds);
      const normalized = parsed.map(value => {
        if (!value || typeof value !== "object") return value;
        const row = value as Partial<InventoryRecord>;
        return { ...row, userId: row.userId || null, deviceId: row.deviceId || scope.deviceId,
          createdAt: row.createdAt || "1970-01-01T00:00:00.000Z", updatedAt: row.updatedAt || row.createdAt || "1970-01-01T00:00:00.000Z" };
      });
      const added = normalized.filter(owned).filter(record => !imported.has(record.id));
      if (added.length) {
        cache = { ...cache, recovery: [...cache.recovery, ...added], importedIds: [...imported, ...added.map(row => row.id)] };
        writeInventoryCache(storage, base, scope, cache);
      }
    }
  }
  return cache;
}

export function writeInventoryCache<T>(
  storage: InventoryStorage, base: string, scope: InventoryScope, cache: InventoryCache<T>,
): void {
  // 쓰기 실패를 호출자에게 전달합니다. 저장되지 않은 변경을 성공으로 표시하지 않습니다.
  storage.setItem(inventoryStorageKey(base, scope), JSON.stringify(cache));
}

export function queueInventoryPut<T extends InventoryRecord>(
  cache: InventoryCache<T>, record: T, token: string, create: boolean,
): InventoryCache<T> {
  const prior = cache.pending.find(operation => operation.id === record.id);
  return { ...cache,
    records: [record, ...cache.records.filter(row => row.id !== record.id)],
    pending: [...cache.pending.filter(operation => operation.id !== record.id),
      { token, id: record.id, kind: "put", create: prior?.kind === "put" ? prior.create : create, record }],
  };
}

export function queueInventoryDelete<T extends InventoryRecord>(cache: InventoryCache<T>, id: string, token: string): InventoryCache<T> {
  return { ...cache, records: cache.records.filter(row => row.id !== id),
    recovery: cache.recovery.filter(row => row.id !== id),
    pending: [...cache.pending.filter(operation => operation.id !== id), { token, id, kind: "delete" }] };
}

export function acknowledgeInventoryMutation<T extends InventoryRecord>(
  cache: InventoryCache<T>, sent: InventoryMutation<T>, saved: T | null,
): InventoryCache<T> {
  const current = cache.pending.find(operation => operation.id === sent.id);
  if (current?.token !== sent.token) {
    // 요청 도중 수정/삭제가 추가됐으면 새 작업을 지우지 않습니다. 성공한 생성 다음 수정은 UPDATE로 보냅니다.
    return saved && current?.kind === "put" ? { ...cache, pending: cache.pending.map(operation =>
      operation.id === current.id ? { ...current, create: false } : operation) } : cache;
  }
  const next = { ...cache, pending: cache.pending.filter(operation => operation.token !== sent.token),
    records: cache.records.filter(row => row.id !== sent.id) };
  if (saved) return { ...next, records: [saved, ...next.records] };
  // 다른 기기에서 지운 행에 대한 오프라인 수정을 자동 재생성하지 않고 사용자가 복구할 수 있게 보관합니다.
  return sent.kind === "put" ? { ...next, recovery: [sent.record, ...next.recovery.filter(row => row.id !== sent.id)] } : next;
}

export function reconcileInventory<T extends InventoryRecord>(cache: InventoryCache<T>, remote: T[]): InventoryCache<T> {
  const byId = new Map(remote.map(row => [row.id, row]));
  for (const operation of cache.pending) {
    if (operation.kind === "delete") byId.delete(operation.id);
    else byId.set(operation.id, operation.record);
  }
  const remoteById = new Map(remote.map(row => [row.id, row]));
  return { ...cache, records: [...byId.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    recovery: cache.recovery.filter(row => {
      const saved = remoteById.get(row.id);
      return !saved || Date.parse(row.updatedAt) > Date.parse(saved.updatedAt);
    }) };
}

export function restoreInventoryRecovery<T extends InventoryRecord>(
  cache: InventoryCache<T>, scope: InventoryScope, uuid: () => string,
): InventoryCache<T> {
  let next = { ...cache, recovery: [] as T[] };
  for (const archived of cache.recovery) {
    const existing = cache.records.find(row => row.id === archived.id);
    // 보이지 않는 서버 행과 충돌하거나 과거 계정의 행을 덮어쓰지 않도록 복구 생성에는 새 UUID를 씁니다.
    const record = { ...archived, id: existing?.id ?? uuid(), userId: scope.userId,
      deviceId: existing?.deviceId ?? scope.deviceId, updatedAt: new Date().toISOString() };
    next = queueInventoryPut(next, record, uuid(), !existing);
  }
  return next;
}

export interface InventoryTransport<T> {
  send: (operation: InventoryMutation<T>) => Promise<T | null>;
  readAll: () => Promise<T[]>;
}

export async function synchronizeInventory<T extends InventoryRecord>(options: {
  read: () => InventoryCache<T>;
  write: (cache: InventoryCache<T>) => void;
  transport: InventoryTransport<T>;
  isCurrent: () => boolean;
}): Promise<InventoryCache<T>> {
  const assertCurrent = () => { if (!options.isCurrent()) throw new Error("계정이 변경되어 이전 계정의 동기화를 중단했습니다."); };
  assertCurrent();
  for (const operation of options.read().pending) {
    assertCurrent();
    if (!options.read().pending.some(current => current.token === operation.token)) continue;
    const saved = await options.transport.send(operation);
    assertCurrent();
    options.write(acknowledgeInventoryMutation(options.read(), operation, saved));
  }
  const remote = await options.transport.readAll();
  assertCurrent();
  const next = reconcileInventory(options.read(), remote);
  options.write(next);
  return next;
}

const syncLocks = new Map<string, Promise<unknown>>();
export function withInventorySyncLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const result = (syncLocks.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
  syncLocks.set(key, result);
  void result.finally(() => { if (syncLocks.get(key) === result) syncLocks.delete(key); }).catch(() => undefined);
  return result;
}

export const INVENTORY_CHANGE_EVENT = "jipbab-inventory-change";

export function preserveGuestInventoryForAccount(storage: InventoryStorage, deviceId: string, userId: string): number {
  let count = 0;
  for (const base of ["jipbab-note-ingredients", "jipbab-note-shopping-items"]) {
    const guest = readInventoryCache<InventoryRecord>(storage, base, { deviceId, userId: null });
    const scope = { deviceId, userId };
    const account = readInventoryCache<InventoryRecord>(storage, base, scope);
    const seen = new Set(account.importedIds);
    const records = [...guest.records, ...guest.recovery].filter(row => !seen.has(`guest:${row.id}`)
      && (!guest.guestClaims?.[row.id] || guest.guestClaims[row.id] === userId));
    if (!records.length) continue;
    // 원격 이전에 성공한 행은 다음 조회 때 자동 정리되고 나머지는 명시적으로 복구할 수 있습니다.
    const recovery = new Map(account.recovery.map(row => [row.id, row]));
    for (const row of records) {
      const existing = recovery.get(row.id);
      if (!existing || Date.parse(row.updatedAt) > Date.parse(existing.updatedAt)) recovery.set(row.id, { ...row, userId });
    }
    writeInventoryCache(storage, base, scope, { ...account,
      recovery: [...recovery.values()],
      importedIds: [...account.importedIds, ...records.map(row => `guest:${row.id}`)] });
    writeInventoryCache(storage, base, { deviceId, userId: null }, { ...guest,
      guestClaims: { ...guest.guestClaims, ...Object.fromEntries(records.map(row => [row.id, userId])) } });
    count += records.length;
  }
  return count;
}
