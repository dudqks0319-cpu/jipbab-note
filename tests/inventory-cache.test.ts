// 계정 전환, 재연결, 삭제 및 구형 보관본 복구를 실제 동기화 상태 전이로 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import {
  acknowledgeInventoryMutation, emptyInventoryCache, inventoryStorageKey, preserveGuestInventoryForAccount,
  queueInventoryDelete, queueInventoryPut, readInventoryCache, reconcileInventory, restoreInventoryRecovery,
  synchronizeInventory, writeInventoryCache, withInventorySyncLock,
  type InventoryRecord, type InventoryCache, type InventoryMutation,
} from "../lib/inventory-cache.ts";

type Item = InventoryRecord & { checked: boolean };
const scope = { deviceId: "device-1", userId: "user-a" };
const base = "jipbab-note-shopping-items";
function item(overrides: Partial<Item> = {}): Item {
  return { id: "one", deviceId: scope.deviceId, userId: scope.userId, name: "우유", checked: false,
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...overrides };
}
function memory() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
function runner(initial: InventoryCache<Item>) {
  let cache = initial;
  const remote = new Map<string, Item>();
  let fail = false;
  const options = {
    read: () => cache,
    write: (next: InventoryCache<Item>) => { cache = next; },
    isCurrent: () => true,
    transport: {
      async send(operation: InventoryMutation<Item>) {
        if (fail) throw new Error("offline");
        if (operation.kind === "delete") { remote.delete(operation.id); return null; }
        if (!operation.create && !remote.has(operation.id)) return null;
        remote.set(operation.id, operation.record);
        return operation.record;
      },
      async readAll() { if (fail) throw new Error("offline"); return [...remote.values()]; },
    },
  };
  return { options, remote, get cache() { return cache; }, set cache(value) { cache = value; }, setOffline(value: boolean) { fail = value; } };
}

test("A의 캐시는 B 및 로그아웃 게스트에게 노출되지 않고 A의 다른 기기 기록은 유지한다", () => {
  const storage = memory();
  writeInventoryCache(storage, base, scope, { ...emptyInventoryCache<Item>(), records: [item({ deviceId: "another-device" })] });
  assert.equal(readInventoryCache(storage, base, scope).records.length, 1);
  assert.deepEqual(readInventoryCache(storage, base, { ...scope, userId: "user-b" }).records, []);
  assert.deepEqual(readInventoryCache(storage, base, { ...scope, userId: null }).records, []);
});

test("구형 배열을 다른 계정과 섞거나 자동 업로드하지 않고 원본 그대로 복구 보관한다", () => {
  const storage = memory();
  const original = JSON.stringify([item(), item({ id: "b", userId: "user-b" })]);
  storage.setItem(base, original);
  const cache = readInventoryCache<Item>(storage, base, scope);
  assert.deepEqual(cache.records, []);
  assert.deepEqual(cache.pending, []);
  assert.deepEqual(cache.recovery.map(row => row.id), ["one"]);
  assert.equal(storage.getItem(base), original);
  assert.deepEqual(readInventoryCache<Item>(storage, base, scope).recovery.map(row => row.id), ["one"]);
});

test("구형 userId 없는 게스트 항목도 보존한다", () => {
  const storage = memory();
  storage.setItem(base, JSON.stringify([{ id: "old", deviceId: "device-1", name: "구형 항목" }]));
  const cache = readInventoryCache<Item>(storage, base, { ...scope, userId: null });
  assert.equal(cache.recovery[0]?.id, "old");
  assert.equal(cache.recovery[0]?.userId, null);
});

test("완전한 서버 목록에서 사라진 synced 항목만 제거하고 미전송 생성은 유지한다", () => {
  let cache = { ...emptyInventoryCache<Item>(), records: [item()] };
  cache = queueInventoryPut(cache, item({ id: "offline" }), "create-1", true);
  const next = reconcileInventory(cache, []);
  assert.deepEqual(next.records.map(row => row.id), ["offline"]);
  assert.equal(next.pending.length, 1);
});

test("오프라인 생성과 완료 체크가 같은 UUID로 한 번만 서버에 저장된다", async () => {
  const r = runner(queueInventoryPut(emptyInventoryCache<Item>(), item(), "create", true));
  r.setOffline(true);
  await assert.rejects(synchronizeInventory(r.options), /offline/);
  r.cache = queueInventoryPut(r.cache, item({ checked: true }), "edit", false);
  const pending = r.cache.pending[0];
  assert.equal(pending?.kind === "put" && pending.create, true);
  r.setOffline(false);
  await synchronizeInventory(r.options);
  assert.equal(r.remote.size, 1);
  assert.equal(r.remote.get("one")?.checked, true);
  assert.equal(r.cache.pending.length, 0);
});

test("서버 INSERT 후 응답이 끊겨도 재전송은 같은 ID를 사용해 중복을 만들지 않는다", async () => {
  const r = runner(queueInventoryPut(emptyInventoryCache<Item>(), item(), "create", true));
  const original = r.options.transport.send;
  let lost = true;
  r.options.transport.send = async operation => {
    const saved = await original(operation);
    if (lost) { lost = false; throw new Error("response lost"); }
    return saved;
  };
  await assert.rejects(synchronizeInventory(r.options), /response lost/);
  assert.equal(r.cache.pending.length, 1);
  await synchronizeInventory(r.options);
  assert.equal(r.remote.size, 1);
  assert.equal(r.cache.pending.length, 0);
});

test("오프라인 삭제의 tombstone은 실패해도 유지되고 서버 목록이 항목을 되살리지 않는다", async () => {
  const r = runner(queueInventoryDelete({ ...emptyInventoryCache<Item>(), records: [item()] }, "one", "delete"));
  r.remote.set("one", item());
  r.setOffline(true);
  await assert.rejects(synchronizeInventory(r.options), /offline/);
  assert.deepEqual(reconcileInventory(r.cache, [item()]).records, []);
  r.setOffline(false);
  await synchronizeInventory(r.options);
  assert.equal(r.remote.size, 0);
  assert.deepEqual(r.cache.records, []);
  assert.deepEqual(r.cache.pending, []);
});

test("다른 기기의 삭제는 성공적인 재조회 후 이 기기 목록에서도 사라진다", async () => {
  const r = runner(emptyInventoryCache<Item>());
  r.remote.set("one", item());
  await synchronizeInventory(r.options);
  assert.equal(r.cache.records.length, 1);
  r.remote.delete("one");
  await synchronizeInventory(r.options);
  assert.equal(r.cache.records.length, 0);
});

test("전송 중 추가한 수정은 이전 응답으로 지워지지 않는다", async () => {
  const sent = { token: "first", id: "one", kind: "put" as const, create: true, record: item() };
  const cache = queueInventoryPut(queueInventoryPut(emptyInventoryCache<Item>(), item(), "first", true), item({ checked: true }), "later", false);
  const next = acknowledgeInventoryMutation(cache, sent, item());
  assert.equal(next.pending[0]?.token, "later");
  assert.equal(next.pending[0]?.kind === "put" && next.pending[0].create, false);
  assert.equal(next.records[0]?.checked, true);
});

test("전송 중 추가한 삭제는 생성 응답으로 취소되지 않는다", () => {
  const sent = { token: "first", id: "one", kind: "put" as const, create: true, record: item() };
  const cache = queueInventoryDelete(queueInventoryPut(emptyInventoryCache<Item>(), item(), "first", true), "one", "delete");
  const next = acknowledgeInventoryMutation(cache, sent, item());
  assert.equal(next.pending[0]?.kind, "delete");
  assert.deepEqual(next.records, []);
});

test("네트워크 응답 도중 계정이 바뀌면 이전 계정 응답을 반영하지 않는다", async () => {
  const r = runner(queueInventoryPut(emptyInventoryCache<Item>(), item(), "create", true));
  let current = true;
  r.options.isCurrent = () => current;
  r.options.transport.send = async () => { current = false; return item(); };
  await assert.rejects(synchronizeInventory(r.options), /계정이 변경/);
  assert.equal(r.cache.pending.length, 1);
});

test("전체 목록 조회가 실패하면 기존 보관 목록을 삭제하지 않는다", async () => {
  const r = runner({ ...emptyInventoryCache<Item>(), records: [item()] });
  r.options.transport.readAll = async () => { throw new Error("second page failed"); };
  await assert.rejects(synchronizeInventory(r.options), /second page/);
  assert.equal(r.cache.records.length, 1);
});

test("서버에서 지운 행의 오프라인 수정은 자동 재생성하지 않고 복구 보관한다", async () => {
  const r = runner(queueInventoryPut({ ...emptyInventoryCache<Item>(), records: [item()] }, item({ checked: true }), "edit", false));
  await synchronizeInventory(r.options);
  assert.equal(r.remote.size, 0);
  assert.equal(r.cache.pending.length, 0);
  assert.equal(r.cache.records.length, 0);
  assert.equal(r.cache.recovery[0]?.checked, true);
  let id = 0;
  r.cache = restoreInventoryRecovery(r.cache, scope, () => `new-${++id}`);
  await synchronizeInventory(r.options);
  assert.equal(r.remote.get("new-1")?.checked, true);
  assert.equal(r.cache.recovery.length, 0);
});

test("구형 복구를 완료한 뒤 원본 배열을 다시 가져오지 않는다", () => {
  const storage = memory();
  storage.setItem(base, JSON.stringify([item()]));
  const cache = readInventoryCache<Item>(storage, base, scope);
  let id = 0;
  const restored = restoreInventoryRecovery(cache, scope, () => `restored-${++id}`);
  writeInventoryCache(storage, base, scope, restored);
  assert.equal(readInventoryCache<Item>(storage, base, scope).recovery.length, 0);
  assert.equal(readInventoryCache<Item>(storage, base, scope).records[0]?.id, "restored-1");
});

test("구형 보관본보다 최신인 서버 행은 복구 중복을 만들지 않는다", () => {
  const cache = { ...emptyInventoryCache<Item>(), recovery: [item()] };
  const next = reconcileInventory(cache, [item({ updatedAt: "2026-02-01T00:00:00Z" })]);
  assert.equal(next.records.length, 1);
  assert.equal(next.recovery.length, 0);
});

test("게스트 미전송 기록은 최초 계정의 복구 보관본으로 보존하고 B에게 재이전하지 않는다", () => {
  const storage = memory();
  writeInventoryCache(storage, base, { ...scope, userId: null }, queueInventoryPut(emptyInventoryCache<Item>(), item({ userId: null }), "guest-create", true));
  assert.equal(preserveGuestInventoryForAccount(storage, scope.deviceId, scope.userId), 1);
  assert.equal(readInventoryCache<Item>(storage, base, scope).recovery[0]?.userId, "user-a");
  assert.equal(preserveGuestInventoryForAccount(storage, scope.deviceId, "user-b"), 0);
  assert.equal(readInventoryCache<Item>(storage, base, { ...scope, userId: "user-b" }).recovery.length, 0);
  const guestScope = { ...scope, userId: null };
  writeInventoryCache(storage, base, guestScope, queueInventoryPut(readInventoryCache<Item>(storage, base, guestScope), item({ id: "new-guest", userId: null }), "new-guest", true));
  assert.equal(preserveGuestInventoryForAccount(storage, scope.deviceId, "user-b"), 1);
  assert.deepEqual(readInventoryCache<Item>(storage, base, { ...scope, userId: "user-b" }).recovery.map(row => row.id), ["new-guest"]);
});

test("같은 계정의 동기화는 순서대로 처리되고 실패 이후 다음 요청이 진행된다", async () => {
  const order: string[] = [];
  const first = withInventorySyncLock("account", async () => { order.push("first"); throw new Error("offline"); });
  const second = withInventorySyncLock("account", async () => { order.push("second"); return 2; });
  await assert.rejects(first);
  assert.equal(await second, 2);
  assert.deepEqual(order, ["first", "second"]);
});

test("잘못된 새 보관본을 빈 데이터로 덮어쓰지 않는다", () => {
  const storage = memory(), key = inventoryStorageKey(base, scope);
  storage.setItem(key, "broken data");
  assert.throws(() => readInventoryCache(storage, base, scope));
  assert.equal(storage.getItem(key), "broken data");
});
