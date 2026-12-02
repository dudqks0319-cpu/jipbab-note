// 이 브라우저에 이미 있는 게스트 기록만 현재 인증 계정의 캐시로 옮깁니다.
import type { DeviceDataMigrationResult } from "@/types";

const LOCAL_STORAGE_KEYS = [
  "jipbab-note-ingredients",
  "jipbab-note-shopping-items",
  "jipbab-note-community-posts",
  "jipbab-note-community-comments",
  "jipbab-note-community-likes",
] as const;

function migrateLocalStorageKey(storageKey: string, deviceId: string, userId: string): number {
  if (typeof window === "undefined") {
    return 0;
  }

  const raw = window.localStorage.getItem(storageKey);
  if (!raw) {
    return 0;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return 0;
    }

    let migratedCount = 0;

    const nextItems = parsed.map((item) => {
      if (!item || typeof item !== "object") {
        return item;
      }

      const row = item as Record<string, unknown>;
      const rowDeviceId = typeof row.deviceId === "string" ? row.deviceId : null;
      const rowUserId = typeof row.userId === "string" ? row.userId : row.userId === null ? null : undefined;

      if (rowDeviceId === deviceId && (rowUserId === null || rowUserId === undefined || rowUserId === "")) {
        migratedCount += 1;
        return {
          ...row,
          userId,
        };
      }

      return row;
    });

    if (migratedCount > 0) {
      window.localStorage.setItem(storageKey, JSON.stringify(nextItems));
    }

    return migratedCount;
  } catch {
    return 0;
  }
}

export function migrateLocalDeviceData(deviceId: string, userId: string): DeviceDataMigrationResult {
  const count = LOCAL_STORAGE_KEYS.reduce(
    (total, key) => total + migrateLocalStorageKey(key, deviceId, userId), 0,
  );

  return { totalMigratedCount: count, localMigratedCount: count, tableResults: [] };
}
