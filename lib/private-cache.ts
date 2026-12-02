// 같은 브라우저에서도 개인 데이터 캐시는 계정 또는 로컬 게스트별로 읽습니다.
type CacheOwner = { userId?: string | null; deviceId?: string | null };

export function belongsToPrivateCache(record: CacheOwner, deviceId: string, userId: string | null) {
  const recordUserId = record.userId || null;
  return userId ? recordUserId === userId : recordUserId === null && (!record.deviceId || record.deviceId === deviceId);
}

export function replacePrivateCache<T extends CacheOwner>(
  records: T[], replacement: T[], deviceId: string, userId: string | null,
) {
  return [
    ...records.filter((record) => !belongsToPrivateCache(record, deviceId, userId)),
    ...replacement.filter((record) => belongsToPrivateCache(record, deviceId, userId)),
  ];
}
