// 이 파일은 홈 추천과 레시피 상세 사이의 재료 상태와 이동 경로를 검증합니다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { homeRecipeAction, partitionHomeInventory } from "../lib/home-recipe.ts";
import { calculateRecipeIngredientMatch, getEssentialMissingIngredients } from "../lib/matching.ts";

function decision(names: string[], recipe: string) {
  const { matchedIngredients, missingIngredients } = calculateRecipeIngredientMatch(names, recipe);
  return homeRecipeAction(matchedIngredients, missingIngredients, getEssentialMissingIngredients(missingIngredients));
}

test("지난 재료는 빼고 오늘부터 3일 이내만 임박으로 집계한다", () => {
  const items = ["-2", "-1", "0", "1", "3", "4", "unknown", null].map(expiryDate => ({ expiryDate }));
  const result = partitionHomeInventory(items, Number);
  assert.equal(result.overdue, 2);
  assert.equal(result.dueSoon, 3);
  assert.deepEqual(result.available, items.slice(2));
  assert.equal(items.length, 8);
});

test("같은 재료의 지난 묶음만 제외하고 실제 남은 재료로 판단한다", () => {
  const items = [{ name: "두부", expiryDate: "-1" }, { name: "두부", expiryDate: "2" }];
  const names = partitionHomeInventory(items, Number).available.map(item => item.name);
  assert.deepEqual(names, ["두부"]);
  assert.equal(decision(names, "두부").anchor, "#cook-mode");
  assert.equal(decision([], "두부").anchor, "#shopping-assistant");
});

test("재료 정보 없음은 바로 조리할 수 있다는 뜻이 아니다", () => {
  assert.equal(decision(["두부"], "").badge, "재료 미확인");
  assert.equal(decision(["두부"], "").anchor, "");
});

test("기본 재료만 빠질 때는 이름을 보여주고 확인을 요청한다", () => {
  const action = decision(["두부"], "두부, 간장");
  assert.equal(action.badge, "기본 재료 확인");
  assert.match(action.detail, /간장/);
  assert.equal(action.anchor, "#shopping-assistant");
});

test("꼭 필요한 품목과 기본 재료를 나누고 긴 목록을 요약한다", () => {
  const action = decision(["계란"], "달걀, 두부, 양파, 애호박, 배추, 간장");
  assert.equal(action.badge, "부족 5개");
  assert.match(action.detail, /두부, 양파, 애호박 외 1개/);
  assert.match(action.detail, /기본 재료 1개/);
});

test("홈 링크가 실제 레시피 상세의 장보기와 조리 영역을 가리킨다", () => {
  const home = readFileSync("app/page.tsx", "utf8");
  assert.ok(home.includes("/recipe/${topRecipe.id}${topRecipe.action.anchor}"));
  for (const [component, anchor] of [["RecipeShoppingAssistant", "shopping-assistant"], ["RecipeCookMode", "cook-mode"]]) {
    const source = readFileSync(`components/recipe/${component}.tsx`, "utf8");
    assert.ok(source.includes(`id="${anchor}"`));
  }
});
