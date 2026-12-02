// 로그인 계정과 게스트가 서로 다른 인증 세션을 유지하도록 연결합니다.
import type { Session, SupabaseClient } from "@supabase/supabase-js";

import { getDeviceId } from "./device-id";
import { migrateLocalDeviceData } from "./migrate-device-data";
import { getGuestSupabaseClient, getSupabaseClient } from "./supabase";

let pendingGuestSession: Promise<Session> | undefined;

async function readSession(client: SupabaseClient): Promise<Session | null> {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function getCloudSession(createGuest = false) {
  const account = getSupabaseClient();
  const accountSession = await readSession(account);
  if (accountSession && !accountSession.user.is_anonymous) {
    return { client: account, session: accountSession };
  }

  const guest = getGuestSupabaseClient();
  if (!guest) return null;

  const guestSession = await readSession(guest);
  if (guestSession?.user.is_anonymous) return { client: guest, session: guestSession };
  if (!createGuest || guestSession) return null;

  pendingGuestSession ??= guest.auth.signInAnonymously().then(({ data, error }) => {
    if (error) throw error;
    if (!data.session?.user.is_anonymous) throw new Error("게스트 세션을 만들지 못했어요.");
    migrateLocalDeviceData(getDeviceId(), data.session.user.id);
    return data.session;
  }).finally(() => { pendingGuestSession = undefined; });

  return { client: guest, session: await pendingGuestSession };
}

export class NoCloudSessionError extends Error {
  constructor() {
    super("클라우드 세션이 없어요.");
  }
}

export async function requireCloudSession(createGuest = false) {
  const context = await getCloudSession(createGuest);
  if (!context) throw new NoCloudSessionError();
  return context;
}
