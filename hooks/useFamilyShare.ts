// 이 파일은 가족 냉장고 공유 MVP 상태를 localStorage 우선으로 관리합니다.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { v4 as uuidv4 } from "uuid";

import { useCloudOwner } from "@/hooks/useCloudOwner";
import { getDeviceId } from "@/lib/device-id";
import { createSessionSupabaseClient, getSupabaseClient } from "@/lib/supabase";
import { getMatchingSupabaseSession, isCurrentSupabaseOwner, isPermanentSupabaseUser } from "@/lib/supabase-session";
import type { FamilyGroupRecord, FamilyMemberRecord } from "@/types";

const STORAGE_KEY = "jipbab-note-family-group";
const MAX_MEMBERS = 4;
const INVITE_CODE_LENGTH = 8;
const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeInviteCode(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) {
    const values = new Uint8Array(INVITE_CODE_LENGTH);
    cryptoApi.getRandomValues(values);
    return Array.from(values, (value) => INVITE_CODE_ALPHABET[value % INVITE_CODE_ALPHABET.length]).join("");
  }

  return Array.from({ length: INVITE_CODE_LENGTH }, () => {
    return INVITE_CODE_ALPHABET[Math.floor(Math.random() * INVITE_CODE_ALPHABET.length)];
  }).join("");
}

function normalizeMemberName(value: string): string {
  return value.trim().slice(0, 24);
}

function safeReadFamilyGroup(key: string): FamilyGroupRecord | null | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<FamilyGroupRecord> | null;
    if (!parsed?.id || !parsed.name || !parsed.inviteCode || !Array.isArray(parsed.members)) {
      return null;
    }
    return {
      id: parsed.id,
      name: parsed.name,
      inviteCode: parsed.inviteCode,
      ownerName: parsed.ownerName || "나",
      members: parsed.members.filter((member): member is FamilyMemberRecord => {
        return Boolean(member && typeof member.id === "string" && typeof member.name === "string");
      }).slice(0, MAX_MEMBERS),
      createdAt: parsed.createdAt || new Date().toISOString(),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function buildFamilyRequestHeaders(ownerId: string | null): Promise<Record<string, string>> {
  const { data, error } = await getSupabaseClient().auth.getSession();
  const accessToken = data.session?.access_token?.trim();
  if (error || !accessToken || !ownerId || data.session?.user.id !== ownerId
    || !isPermanentSupabaseUser(data.session.user)) {
    throw new Error("permanent_session_required");
  }

  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
  };
}

async function readSignedFamilyGroup(ownerId: string): Promise<FamilyGroupRecord | null> {
  const authClient = getSupabaseClient();
  const session = await getMatchingSupabaseSession(authClient, ownerId);
  if (!session || !isPermanentSupabaseUser(session.user)) throw new Error("family_session_required");
  const client = createSessionSupabaseClient(session.access_token);
  const { data: group, error } = await client.from("family_groups")
    .select("id, name, invite_code, created_at, updated_at")
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!group) return null;

  const { data, error: memberError } = await client.rpc("get_family_group_members", { group_id_input: group.id });
  if (memberError) throw memberError;
  if (!await isCurrentSupabaseOwner(authClient, ownerId)) throw new Error("family_session_changed");
  const members: FamilyMemberRecord[] = (data ?? []).map((member: {
    member_id: string; display_name: string; role: FamilyMemberRecord["role"]; joined_at: string;
  }) => ({
    id: member.member_id,
    name: member.display_name,
    role: member.role,
    joinedAt: member.joined_at,
  }));
  return {
    id: group.id,
    name: group.name,
    inviteCode: group.invite_code,
    ownerName: members.find((member) => member.role === "owner")?.name ?? "나",
    members: members.slice(0, MAX_MEMBERS),
    createdAt: group.created_at,
    updatedAt: group.updated_at,
  };
}

export function useFamilyShare() {
  const deviceId = useMemo(() => getDeviceId(), []);
  const ownerId = useCloudOwner(true);
  const storageKey = ownerId ? `${STORAGE_KEY}:user:${ownerId}` : `${STORAGE_KEY}:device:${deviceId}`;
  const [cachedGroup, setCachedGroup] = useState<{ key: string; group: FamilyGroupRecord | null } | null>(null);
  const storedGroup = cachedGroup?.key === storageKey ? cachedGroup.group : safeReadFamilyGroup(storageKey);
  const previousLocalGroup = !ownerId && storedGroup === undefined ? safeReadFamilyGroup(STORAGE_KEY) : null;
  const group = storedGroup !== undefined ? storedGroup
    : previousLocalGroup?.members.some((member) => member.role === "owner" && member.id === deviceId)
      ? previousLocalGroup : null;
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");

  const saveGroup = useCallback((nextGroup: FamilyGroupRecord | null) => {
    setCachedGroup({ key: storageKey, group: nextGroup });
    window.localStorage.setItem(storageKey, JSON.stringify(nextGroup));
  }, [storageKey]);

  useEffect(() => {
    if (!ownerId || storedGroup !== undefined) return;
    let active = true;
    void readSignedFamilyGroup(ownerId).then((nextGroup) => {
      if (active) saveGroup(nextGroup);
    }).catch(() => {});
    return () => { active = false; };
  }, [ownerId, saveGroup, storedGroup]);

  const createGroup = useCallback(async (groupName: string, ownerName: string) => {
    const now = new Date().toISOString();
    const owner = normalizeMemberName(ownerName) || "나";
    const nextGroup: FamilyGroupRecord = {
      id: uuidv4(),
      name: groupName.trim().slice(0, 40) || "우리 가족 냉장고",
      inviteCode: makeInviteCode(),
      ownerName: owner,
      members: [{ id: deviceId, name: owner, role: "owner", joinedAt: now }],
      createdAt: now,
      updatedAt: now,
    };

    saveGroup(nextGroup);
    setStatusMessage("가족 냉장고를 만들었어요. 초대코드를 가족에게 보내세요.");
    setError("");

    try {
      const response = await fetch("/api/family-groups", {
        method: "POST",
        headers: await buildFamilyRequestHeaders(ownerId),
        body: JSON.stringify({
          action: "create",
          groupId: nextGroup.id,
          groupName: nextGroup.name,
          inviteCode: nextGroup.inviteCode,
          displayName: owner,
        }),
      });

      if (!response.ok) throw new Error("family_create_failed");

      const payload = await response.json() as { group?: FamilyGroupRecord };
      if (payload.group) {
        saveGroup(payload.group);
      }
    } catch {
      setStatusMessage("로컬 가족 냉장고로 먼저 저장했어요. 로그인/DB 적용 후 클라우드 공유됩니다.");
    }
  }, [deviceId, ownerId, saveGroup]);

  const joinGroup = useCallback(async (inviteCode: string, memberName: string) => {
    const normalizedCode = inviteCode.trim().toUpperCase();
    const name = normalizeMemberName(memberName) || "가족";

    if (!normalizedCode) {
      setStatusMessage("");
      setError("초대코드를 입력해 주세요.");
      return;
    }

    setStatusMessage("초대코드를 확인하고 있어요.");
    setError("");

    try {
      const response = await fetch("/api/family-groups", {
        method: "POST",
        headers: await buildFamilyRequestHeaders(ownerId),
        body: JSON.stringify({
          action: "join",
          inviteCode: normalizedCode,
          displayName: name,
        }),
      });

      if (!response.ok) throw new Error("family_join_failed");

      const payload = await response.json() as { group?: FamilyGroupRecord };
      if (!payload.group) throw new Error("family_join_empty_response");

      saveGroup(payload.group);
      setStatusMessage("초대코드로 가족 냉장고에 참여했어요.");
      setError("");
    } catch {
      setStatusMessage("");
      setError("초대코드를 확인하지 못했어요. 코드, 로그인, 네트워크 상태를 확인해 주세요.");
    }
  }, [ownerId, saveGroup]);

  const addLocalMember = useCallback((memberName: string) => {
    if (!group) return;
    const name = normalizeMemberName(memberName);
    if (!name) return;
    if (group.members.length >= MAX_MEMBERS) {
      setError("가족 공유는 최대 4명까지 가능합니다.");
      return;
    }
    const now = new Date().toISOString();
    saveGroup({
      ...group,
      members: [...group.members, { id: uuidv4(), name, role: "member", joinedAt: now }],
      updatedAt: now,
    });
    setStatusMessage(`${name}님을 가족 보드에 추가했어요.`);
    setError("");
  }, [group, saveGroup]);

  const removeMember = useCallback((memberId: string) => {
    if (!group) return;
    saveGroup({
      ...group,
      members: group.members.filter((member) => member.id !== memberId || member.role === "owner"),
      updatedAt: new Date().toISOString(),
    });
  }, [group, saveGroup]);

  const leaveGroup = useCallback(() => {
    saveGroup(null);
    setStatusMessage("가족 공유를 해제했어요.");
    setError("");
  }, [saveGroup]);

  return {
    group,
    maxMembers: MAX_MEMBERS,
    statusMessage,
    error,
    createGroup,
    joinGroup,
    addLocalMember,
    removeMember,
    leaveGroup,
  };
}
