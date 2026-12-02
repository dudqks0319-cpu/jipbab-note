// 재료와 장보기 캐시에 현재 계정과 가족 공유 범위를 적용합니다.
import type { LocalDataScopeContext } from "./schema.ts";

type InventoryOwner = {
  deviceId: string;
  userId?: string | null;
  familyGroupId?: string | null;
  familyCacheViewerId?: string;
};

export function canWriteInventoryRecord(
  item: InventoryOwner,
  deviceId: string,
  ownerId: string | null,
): boolean {
  return item.userId ? item.userId === ownerId : !item.familyCacheViewerId && item.deviceId === deviceId;
}

export function belongsToInventoryScope(
  item: InventoryOwner,
  deviceId: string,
  context: LocalDataScopeContext,
): boolean {
  const ownsRecord = canWriteInventoryRecord(item, deviceId, context.ownerId ?? null);
  if (context.scope === "personal") {
    return !item.familyGroupId && ownsRecord;
  }
  return Boolean(
    context.familyGroupId &&
      item.familyGroupId === context.familyGroupId &&
      (ownsRecord || (context.ownerId && item.familyCacheViewerId === context.ownerId)),
  );
}
