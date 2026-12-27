// 이 파일은 홈에서 지난 재료를 구분하고 추천에 맞는 다음 행동을 고릅니다.
export function partitionHomeInventory<T extends { expiryDate?: string | null }>(
  items: T[],
  daysLeft: (date: string) => number,
) {
  const available: T[] = []
  let overdue = 0
  let dueSoon = 0
  for (const item of items) {
    const days = item.expiryDate ? daysLeft(item.expiryDate) : null
    if (days !== null && days < 0) {
      overdue += 1
      continue
    }
    available.push(item)
    if (days !== null && days <= 3) dueSoon += 1
  }
  return { available, overdue, dueSoon }
}

function listPreview(names: string[]) {
  const first = names.slice(0, 3).join(', ')
  return names.length > 3 ? first + ' 외 ' + (names.length - 3) + '개' : first
}

// 매칭 정보가 없을 때는 재료가 모두 있다고 단정하지 않습니다.
export function homeRecipeAction(matched: string[], missing: string[], essential: string[]) {
  if (matched.length === 0 && missing.length === 0) {
    return { badge: '재료 미확인', detail: '레시피에서 재료와 분량을 확인하세요.', anchor: '', label: '레시피 보기' }
  }
  if (missing.length === 0) {
    return { badge: '재료 일치', detail: '등록한 재료와 이름이 맞아요. 양과 상태를 확인하세요.', anchor: '#cook-mode', label: '조리 순서 보기' }
  }
  if (essential.length === 0) {
    return { badge: '기본 재료 확인', detail: '집에 있는지 확인해 보세요. ' + listPreview(missing), anchor: '#shopping-assistant', label: '기본 재료 확인하기' }
  }
  return {
    badge: '부족 ' + missing.length + '개',
    detail: '필요한 재료 · ' + listPreview(essential) + (missing.length > essential.length ? ' · 기본 재료 ' + (missing.length - essential.length) + '개도 확인하세요.' : ''),
    anchor: '#shopping-assistant',
    label: '부족 재료 확인하기',
  }
}
