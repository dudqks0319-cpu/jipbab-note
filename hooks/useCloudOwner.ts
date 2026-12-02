// 기기 캐시를 현재 Supabase 세션의 사용자 ID에 맞춰 표시합니다.
"use client";

import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";

export function useCloudOwner(registeredOnly = false): string | null {
  const [ownerId, setOwnerId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const { data } = getSupabaseClient().auth.onAuthStateChange((_event, session) => {
        const user = session?.user;
        setOwnerId(user && !(registeredOnly && user.is_anonymous) ? user.id : null);
      });
      return () => data.subscription.unsubscribe();
    } catch {
      // Supabase 없이 실행하면 기기 전용 기록만 읽습니다.
      return undefined;
    }
  }, [registeredOnly]);

  return ownerId;
}
