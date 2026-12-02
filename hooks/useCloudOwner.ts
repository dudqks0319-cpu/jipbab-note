"use client";

import { useEffect, useState } from "react";
import { getGuestSupabaseClient, getSupabaseClient } from "@/lib/supabase";

export function useCloudOwner() {
  const [ownerId, setOwnerId] = useState<string | null>(null);
  useEffect(() => {
    let accountId: string | null = null;
    let guestId: string | null = null;
    try {
      const account = getSupabaseClient();
      const guest = getGuestSupabaseClient();
      const accountEvents = account.auth.onAuthStateChange((_event, session) => {
        accountId = session?.user && !session.user.is_anonymous ? session.user.id : null;
        setOwnerId(accountId ?? guestId);
      });
      const guestEvents = guest?.auth.onAuthStateChange((_event, session) => {
        guestId = session?.user.is_anonymous ? session.user.id : null;
        setOwnerId(accountId ?? guestId);
      });
      return () => {
        accountEvents.data.subscription.unsubscribe();
        guestEvents?.data.subscription.unsubscribe();
      };
    } catch {
      // 클라우드 구성이 없는 환경에서는 로컬 게스트만 사용합니다.
    }
  }, []);
  return ownerId;
}
