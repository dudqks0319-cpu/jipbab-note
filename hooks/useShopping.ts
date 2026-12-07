// 이 파일은 장보기 목록 CRUD를 Supabase 우선 + localStorage 폴백으로 제공합니다.
"use client";

import { useCallback } from "react";
import { v4 as uuidv4 } from "uuid";

import { useInventory, type InventoryConfig } from "./useInventory";
import type { IngredientCategory, ShoppingItem, ShoppingItemDraft } from "@/types";

const STORAGE_KEY = "jipbab-note-shopping-items";

type ShoppingQuerySource = "supabase" | "local";

type ShoppingQueryError = {
  message: string;
  source: ShoppingQuerySource;
};

type RawShoppingRow = {
  id: string;
  device_id: string;
  user_id: string | null;
  name: string;
  quantity: string | null;
  category: IngredientCategory | null;
  checked: boolean;
  source_recipe_id: string | null;
  source_recipe_name: string | null;
  created_at: string;
  updated_at: string;
};

function normalizeDraft(draft: ShoppingItemDraft): ShoppingItemDraft {
  return {
    name: draft.name.trim(),
    quantity: draft.quantity?.trim() || null,
    category: draft.category ?? null,
    sourceRecipeId: draft.sourceRecipeId?.trim() || null,
    sourceRecipeName: draft.sourceRecipeName?.trim() || null,
  };
}

function rowToItem(row: RawShoppingRow): ShoppingItem {
  return {
    id: row.id,
    deviceId: row.device_id,
    userId: row.user_id,
    name: row.name,
    quantity: row.quantity,
    category: row.category,
    checked: row.checked,
    sourceRecipeId: row.source_recipe_id,
    sourceRecipeName: row.source_recipe_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function makeLocalItem(
  deviceId: string,
  userId: string | null,
  draft: ShoppingItemDraft,
): ShoppingItem {
  const normalized = normalizeDraft(draft);
  const now = new Date().toISOString();

  return {
    id: uuidv4(),
    deviceId,
    userId,
    name: normalized.name,
    quantity: normalized.quantity ?? null,
    category: normalized.category ?? null,
    checked: false,
    sourceRecipeId: normalized.sourceRecipeId ?? null,
    sourceRecipeName: normalized.sourceRecipeName ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

function toInsertPayload(deviceId: string, userId: string | null, draft: ShoppingItemDraft) {
  const normalized = normalizeDraft(draft);

  return {
    device_id: deviceId,
    user_id: userId,
    name: normalized.name,
    quantity: normalized.quantity,
    category: normalized.category,
    checked: false,
    source_recipe_id: normalized.sourceRecipeId,
    source_recipe_name: normalized.sourceRecipeName,
  };
}

export interface UseShoppingResult {
  items: ShoppingItem[];
  uncheckedCount: number;
  checkedCount: number;
  loading: boolean;
  error: ShoppingQueryError | null;
  source: ShoppingQuerySource;
  recoverableCount: number;
  recoverLocalItems: () => Promise<void>;
  addItem: (draft: ShoppingItemDraft) => Promise<void>;
  addItems: (drafts: ShoppingItemDraft[]) => Promise<void>;
  toggleItem: (itemId: string) => Promise<void>;
  removeItem: (itemId: string) => Promise<void>;
  clearCheckedItems: () => Promise<void>;
  listItems: () => Promise<ShoppingItem[]>;
}

const shoppingConfig: InventoryConfig<ShoppingItem> = {
  key: STORAGE_KEY,
  table: "shopping_items",
  fromRow: row => rowToItem(row as unknown as RawShoppingRow),
  toRow: record => ({ ...toInsertPayload(record.deviceId, record.userId, record), checked: record.checked }),
};

export function useShopping(): UseShoppingResult {
  const inventory = useInventory(shoppingConfig);
  const addItems = useCallback(async (drafts: ShoppingItemDraft[]) => {
    const scope = inventory.requireScope();
    const names = new Set(inventory.readCurrent().map(item => item.name.trim().toLowerCase()));
    const records: ShoppingItem[] = [];
    for (const input of drafts) {
      const draft = normalizeDraft(input);
      if (!draft.name || names.has(draft.name.toLowerCase())) continue;
      names.add(draft.name.toLowerCase());
      records.push(makeLocalItem(scope.deviceId, scope.userId, draft));
    }
    if (records.length) await inventory.putMany(records, true);
  }, [inventory.readCurrent, inventory.requireScope, inventory.putMany]);
  const addItem = useCallback(async (draft: ShoppingItemDraft) => { await addItems([draft]); }, [addItems]);
  const toggleItem = useCallback(async (id: string) => {
    const target = inventory.readCurrent().find(item => item.id === id);
    if (!target) return;
    await inventory.put({ ...target, checked: !target.checked, updatedAt: new Date().toISOString() });
  }, [inventory.readCurrent, inventory.put]);
  const removeItem = useCallback(async (id: string) => { await inventory.remove([id]); }, [inventory.remove]);
  const clearCheckedItems = useCallback(async () => {
    await inventory.remove(inventory.readCurrent().filter(item => item.checked).map(item => item.id));
  }, [inventory.readCurrent, inventory.remove]);
  return {
    items: inventory.records,
    uncheckedCount: inventory.records.filter(item => !item.checked).length,
    checkedCount: inventory.records.filter(item => item.checked).length,
    loading: inventory.loading,
    error: inventory.error,
    source: inventory.source,
    recoverableCount: inventory.recoveryCount,
    recoverLocalItems: inventory.recover,
    addItem,
    addItems,
    toggleItem,
    removeItem,
    clearCheckedItems,
    listItems: inventory.refresh,
  };
}
