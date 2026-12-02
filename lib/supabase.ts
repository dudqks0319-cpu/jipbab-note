// Supabase 클라이언트를 환경변수 기반으로 초기화하는 유틸리티입니다.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function getRequiredSupabaseEnv() {
  if (!PUBLIC_SUPABASE_URL) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL 환경변수가 설정되어 있지 않습니다.");
  }

  if (!PUBLIC_SUPABASE_ANON_KEY) {
    throw new Error("NEXT_PUBLIC_SUPABASE_ANON_KEY 환경변수가 설정되어 있지 않습니다.");
  }

  return {
    supabaseUrl: PUBLIC_SUPABASE_URL,
    supabaseAnonKey: PUBLIC_SUPABASE_ANON_KEY,
  };
}

let accountClient: SupabaseClient | undefined;
let guestClient: SupabaseClient | undefined;

export function getSupabaseClient(): SupabaseClient {
  if (!accountClient) {
    const { supabaseUrl, supabaseAnonKey } = getRequiredSupabaseEnv();
    accountClient = createClient(supabaseUrl, supabaseAnonKey);
  }
  return accountClient;
}

export function getGuestSupabaseClient(): SupabaseClient | null {
  if (process.env.NEXT_PUBLIC_SUPABASE_GUEST_SYNC_ENABLED !== "true") return null;
  if (!guestClient) {
    const { supabaseUrl, supabaseAnonKey } = getRequiredSupabaseEnv();
    const host = new URL(supabaseUrl).host;
    guestClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { storageKey: `jipbab-guest-${host}`, detectSessionInUrl: false },
    });
  }
  return guestClient;
}
