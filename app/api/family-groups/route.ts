import { NextResponse } from "next/server";

import { isUuidLike, noStoreHeaders } from "@/lib/request-security";
import {
  getServerSupabaseAdminClient,
  getServerSupabaseUserClient,
  isMissingServerSupabaseConfigError,
} from "@/lib/supabase-server";
import type { FamilyGroupRecord } from "@/types";

const MAX_BODY_BYTES = 2_048;
const MAX_REQUESTS_PER_MINUTE = 30;
const INVITE_CODE_PATTERN = /^[A-Z0-9]{4,12}$/;

function jsonError(message: string, status: number) {
  return NextResponse.json({ message }, { status, headers: noStoreHeaders() });
}

function normalizeText(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

async function readFamilyRequest(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;

  const timeout = setTimeout(() => { void reader.cancel().catch(() => {}); }, 5_000);
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function POST(request: Request) {
  const credential = /^Bearer ([^\s]{1,8192})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!credential) return jsonError("로그인 또는 게스트 세션이 필요해요.", 401);

  const body = await readFamilyRequest(request);
  if (!body || (body.action !== "create" && body.action !== "join")) {
    return jsonError("요청 정보를 확인해 주세요.", 400);
  }

  try {
    const auth = getServerSupabaseUserClient();
    const { data, error } = await auth.auth.getUser(credential);
    if (error || !data.user) return jsonError("세션을 확인해 주세요.", 401);

    const inviteCode = typeof body.inviteCode === "string" ? body.inviteCode.trim().toUpperCase() : "";
    if (body.action === "join" && !INVITE_CODE_PATTERN.test(inviteCode)) {
      return jsonError("초대코드를 확인해 주세요.", 400);
    }

    const groupId = typeof body.groupId === "string" ? body.groupId : null;
    if (body.action === "create" && !isUuidLike(groupId)) {
      return jsonError("가족 냉장고 정보를 확인해 주세요.", 400);
    }

    const admin = getServerSupabaseAdminClient();
    const { data: allowed, error: limitError } = await admin.rpc("allow_family_group_request", {
      actor_id: data.user.id,
      max_attempts: MAX_REQUESTS_PER_MINUTE,
    });
    if (limitError) return jsonError("요청을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.", 503);
    if (!allowed) return jsonError("요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429);

    const actor = { actor_id: data.user.id };
    const displayName = normalizeText(body.displayName, 24);
    const { data: group, error: groupError } = await (body.action === "create"
      ? admin.rpc("create_family_group", {
        ...actor,
        group_id_input: groupId,
        group_name_input: normalizeText(body.groupName, 40),
        owner_display_name_input: displayName,
      })
      : admin.rpc("join_family_group_by_invite_code", {
        ...actor,
        invite_code_input: inviteCode,
        display_name_input: displayName,
      })).single<{
        group_id: string; group_name: string; invite_code: string; owner_name: string;
        created_at: string; updated_at: string;
      }>();

    if (groupError || !group) {
      if (groupError?.message === "family_group_full") return jsonError("가족 공유는 최대 4명까지 가능합니다.", 409);
      if (groupError?.message === "invalid_invite_code") return jsonError("초대코드를 확인해 주세요.", 404);
      return jsonError("가족 냉장고를 저장하지 못했습니다.", 500);
    }

    const { data: members, error: memberError } = await admin
      .from("family_members")
      .select("id, display_name, role, created_at")
      .eq("family_group_id", group.group_id)
      .order("created_at", { ascending: true })
      .limit(4);
    if (memberError) return jsonError("가족 구성원을 불러오지 못했어요.", 500);

    const response: FamilyGroupRecord = {
      id: group.group_id,
      name: group.group_name,
      inviteCode: group.invite_code,
      ownerName: group.owner_name,
      createdAt: group.created_at,
      updatedAt: group.updated_at,
      members: (members ?? []).map((member) => ({
        id: member.id,
        name: member.display_name,
        role: member.role === "owner" ? "owner" : "member",
        joinedAt: member.created_at,
      })),
    };
    return NextResponse.json({ group: response }, { headers: noStoreHeaders() });
  } catch (error) {
    const status = isMissingServerSupabaseConfigError(error) ? 503 : 500;
    return jsonError("가족 공유 요청을 처리하지 못했어요.", status);
  }
}
