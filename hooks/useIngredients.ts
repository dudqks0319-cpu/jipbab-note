// 재료 목록 CRUD를 Supabase 우선 + localStorage 폴백으로 제공하는 훅입니다.
"use client";

import { useCallback } from "react";
import { v4 as uuidv4 } from "uuid";

import { useInventory, type InventoryConfig } from "./useInventory";
import { toDateOnlyString } from "@/lib/utils";
import type {
  IngredientFormPayload,
  IngredientInsertPayload,
  IngredientQueryError,
  IngredientRecord,
  IngredientStorageType,
} from "@/types";

const STORAGE_KEY = "jipbab-note-ingredients";
const DEFAULT_STORAGE_TYPE: IngredientStorageType = "냉장";
type IngredientDataSource = "supabase" | "local";

type RawIngredientRow = {
  id: string;
  device_id: string;
  user_id: string | null;
  name: string;
  category: IngredientRecord["category"];
  storage_type: IngredientStorageType;
  quantity: string | null;
  expiry_date: string | null;
  purchase_date: string | null;
  opened_at: string | null;
  storage_location: string | null;
  unit_price: number | null;
  purchase_place: string | null;
  consumed_at: string | null;
  discarded_at: string | null;
  repeat_purchase: boolean | null;
  barcode: string | null;
  image_url: string | null;
  memo: string | null;
  created_at: string;
  updated_at: string;
};

function normalizeFormPayload(payload: IngredientFormPayload): IngredientFormPayload {
  return {
    name: payload.name.trim(),
    category: payload.category ?? null,
    storageType: payload.storageType ?? DEFAULT_STORAGE_TYPE,
    quantity: payload.quantity?.trim() || null,
    expiryDate: toDateOnlyString(payload.expiryDate) ?? null,
    purchaseDate: toDateOnlyString(payload.purchaseDate) ?? null,
    openedAt: payload.openedAt?.trim() || null,
    storageLocation: payload.storageLocation?.trim() || null,
    unitPrice: typeof payload.unitPrice === "number" && Number.isFinite(payload.unitPrice) && payload.unitPrice >= 0
      ? payload.unitPrice
      : null,
    purchasePlace: payload.purchasePlace?.trim() || null,
    consumedAt: payload.consumedAt?.trim() || null,
    discardedAt: payload.discardedAt?.trim() || null,
    repeatPurchase: payload.repeatPurchase ?? false,
    barcode: payload.barcode?.trim() || null,
    imageUrl: payload.imageUrl?.trim() || null,
    memo: payload.memo?.trim() || null,
  };
}

function rowToRecord(row: RawIngredientRow): IngredientRecord {
  return {
    id: row.id,
    deviceId: row.device_id,
    userId: row.user_id,
    name: row.name,
    category: row.category,
    storageType: row.storage_type,
    quantity: row.quantity,
    expiryDate: row.expiry_date,
    purchaseDate: row.purchase_date,
    openedAt: row.opened_at,
    storageLocation: row.storage_location,
    unitPrice: row.unit_price,
    purchasePlace: row.purchase_place,
    consumedAt: row.consumed_at,
    discardedAt: row.discarded_at,
    repeatPurchase: row.repeat_purchase ?? false,
    barcode: row.barcode,
    imageUrl: row.image_url,
    memo: row.memo,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toInsertPayload(
  deviceId: string,
  payload: IngredientFormPayload,
  userId: string | null,
): IngredientInsertPayload {
  const normalized = normalizeFormPayload(payload);

  return {
    device_id: deviceId,
    user_id: userId,
    name: normalized.name,
    category: normalized.category,
    storage_type: normalized.storageType,
    quantity: normalized.quantity,
    expiry_date: normalized.expiryDate,
    purchase_date: normalized.purchaseDate,
    opened_at: normalized.openedAt,
    storage_location: normalized.storageLocation,
    unit_price: normalized.unitPrice,
    purchase_place: normalized.purchasePlace,
    consumed_at: normalized.consumedAt,
    discarded_at: normalized.discardedAt,
    repeat_purchase: normalized.repeatPurchase,
    barcode: normalized.barcode,
    image_url: normalized.imageUrl,
    memo: normalized.memo,
  };
}

function makeLocalRecord(
  deviceId: string,
  payload: IngredientFormPayload,
  userId: string | null,
): IngredientRecord {
  const normalized = normalizeFormPayload(payload);
  const now = new Date().toISOString();

  return {
    id: uuidv4(),
    deviceId,
    userId,
    name: normalized.name,
    category: normalized.category ?? null,
    storageType: normalized.storageType ?? DEFAULT_STORAGE_TYPE,
    quantity: normalized.quantity ?? null,
    expiryDate: normalized.expiryDate ?? null,
    purchaseDate: normalized.purchaseDate ?? null,
    openedAt: normalized.openedAt ?? null,
    storageLocation: normalized.storageLocation ?? null,
    unitPrice: normalized.unitPrice ?? null,
    purchasePlace: normalized.purchasePlace ?? null,
    consumedAt: normalized.consumedAt ?? null,
    discardedAt: normalized.discardedAt ?? null,
    repeatPurchase: normalized.repeatPurchase ?? false,
    barcode: normalized.barcode ?? null,
    imageUrl: normalized.imageUrl ?? null,
    memo: normalized.memo ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export interface UseIngredientsResult {
  ingredients: IngredientRecord[];
  loading: boolean;
  error: IngredientQueryError | null;
  source: IngredientDataSource;
  recoverableCount: number;
  recoverLocalIngredients: () => Promise<void>;
  listIngredients: () => Promise<IngredientRecord[]>;
  fetchIngredient: (ingredientId: string) => Promise<IngredientRecord | null>;
  addIngredient: (payload: IngredientFormPayload) => Promise<IngredientRecord>;
  updateIngredient: (ingredientId: string, payload: IngredientFormPayload) => Promise<IngredientRecord | null>;
  deleteIngredient: (ingredientId: string) => Promise<boolean>;
}

function normalizeIngredientKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "");
}

const ingredientConfig: InventoryConfig<IngredientRecord> = {
  key: STORAGE_KEY,
  table: "ingredients",
  fromRow: row => rowToRecord(row as unknown as RawIngredientRow),
  toRow: record => ({ ...toInsertPayload(record.deviceId, record, record.userId) }),
};

export function useIngredients(): UseIngredientsResult {
  const inventory = useInventory(ingredientConfig);
  const addIngredient = useCallback(async (payload: IngredientFormPayload) => {
    const scope = inventory.requireScope();
    const record = makeLocalRecord(scope.deviceId, payload, scope.userId);
    return await inventory.put(record, true) ?? record;
  }, [inventory.requireScope, inventory.put]);
  const updateIngredient = useCallback(async (id: string, payload: IngredientFormPayload): Promise<IngredientRecord | null> => {
    const current = inventory.readCurrent().find(row => row.id === id);
    if (!current) return null;
    const next = { ...current, ...normalizeFormPayload(payload), updatedAt: new Date().toISOString() };
    return inventory.put(next);
  }, [inventory.readCurrent, inventory.put]);
  const deleteIngredient = useCallback(async (id: string) => {
    await inventory.remove([id]);
    return true;
  }, [inventory.remove]);
  const fetchIngredient = useCallback(async (id: string) => {
    const records = await inventory.refresh();
    return records.find(row => row.id === id) ?? null;
  }, [inventory.refresh]);
  return {
    ingredients: inventory.records.filter((item, index, list) =>
      list.findIndex(target => normalizeIngredientKey(target.name) === normalizeIngredientKey(item.name)) === index),
    loading: inventory.loading,
    error: inventory.error,
    source: inventory.source,
    recoverableCount: inventory.recoveryCount,
    recoverLocalIngredients: inventory.recover,
    listIngredients: inventory.refresh,
    fetchIngredient,
    addIngredient,
    updateIngredient,
    deleteIngredient,
  };
}
