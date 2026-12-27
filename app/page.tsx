// 이 파일은 냉장고 상태에 맞춰 홈의 추천 요리와 다음 행동을 보여줍니다.
'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { useMemo } from 'react'
import {
  Bell,
  Plus,
  Refrigerator,
  Search,
  Star,
  Utensils,
} from 'lucide-react'

import { useDemoMode } from '@/hooks/useDemoMode'
import { useIngredients } from '@/hooks/useIngredients'
import { useRecipeCatalog } from '@/hooks/useRecipes'
import { useShopping } from '@/hooks/useShopping'
import {
  getEssentialMissingIngredients,
  rankRecipeRecommendations,
} from '@/lib/matching'
import { APPSTORE_DEMO_INGREDIENTS, APPSTORE_DEMO_RECIPES, APPSTORE_DEMO_SHOPPING_ITEMS } from '@/lib/demo-state'
import { STARTER_INGREDIENT_NAMES, buildStarterIngredientPayloads } from '@/lib/starter-ingredients'
import { homeRecipeAction, partitionHomeInventory } from '@/lib/home-recipe'
import { getDday } from '@/lib/utils'

const FALLBACK_RECIPE_IMAGE =
  '/images/recipes/kimchi-fried-rice.png'

export default function HomePage() {
  const isAppStoreDemo = useDemoMode()
  const { ingredients, loading: ingredientsLoading, addIngredient } = useIngredients()
  const { recipes: recipeCatalog, loading: recipesLoading } = useRecipeCatalog(12)
  const { uncheckedCount } = useShopping()

  const displayIngredients = isAppStoreDemo ? APPSTORE_DEMO_INGREDIENTS : ingredients
  const displayRecipeCatalog = isAppStoreDemo ? APPSTORE_DEMO_RECIPES : recipeCatalog
  const displayUncheckedCount = isAppStoreDemo
    ? APPSTORE_DEMO_SHOPPING_ITEMS.filter((item) => !item.checked).length
    : uncheckedCount

  const activeDisplayIngredients = useMemo(
    () => displayIngredients.filter((item) => !item.consumedAt && !item.discardedAt),
    [displayIngredients],
  )

  // 지난 날짜를 오늘까지로 표시하거나 홈 추천의 보유 재료로 세지 않아요.
  const inventory = useMemo(() => partitionHomeInventory(activeDisplayIngredients, getDday), [activeDisplayIngredients])
  const recommendedRecipes = useMemo(() => rankRecipeRecommendations(displayRecipeCatalog, inventory.available)
    .slice(0, 3)
    .map(({ recipe, match }) => ({
      ...recipe,
      ...match,
      action: homeRecipeAction(
        match.matchedIngredients,
        match.missingIngredients,
        getEssentialMissingIngredients(match.missingIngredients),
      ),
    })), [displayRecipeCatalog, inventory.available])

  const topRecipe = recommendedRecipes[0]
  const isLoading = ingredientsLoading || recipesLoading
  const addStarterIngredients = async () => {
    const payloads = buildStarterIngredientPayloads(ingredients.map((item) => item.name))
    await Promise.all(payloads.map((payload) => addIngredient(payload)))
  }

  return (
    <div className="min-h-full bg-[#fbf6ee] pb-5">
      <section className="mobile-safe-top px-5">
        <div className="flex items-center justify-between">
        <div>
            <p className="text-[11px] font-semibold text-[#9b8979]">소진임박 재료부터</p>
            <h1 className="mt-1 text-[20px] font-black text-[#ea5a1f]">집밥노트</h1>
          </div>
          <Link
            href="/settings#notifications"
            aria-label="알림 설정으로 이동"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-[#eadcc9] bg-[#fffaf3]"
          >
            <Bell size={18} className="text-[#3c2b1e]" />
          </Link>
        </div>
      </section>

      <section className="px-5 pt-5">
        {inventory.overdue > 0 ? (
          <Link href="/fridge" className="mb-3 block rounded-2xl bg-[#ffede4] px-4 py-3 text-sm font-bold text-[#893311]">
            기한이 지난 재료 {inventory.overdue}개는 홈 추천에서 제외했어요. 냉장고에서 확인하기
          </Link>
        ) : null}
        {isLoading && !isAppStoreDemo ? (
          <p role="status" className="mb-4 rounded-2xl bg-white px-4 py-5 text-sm text-[#5d493a]">
            냉장고에 맞는 메뉴를 찾고 있어요.
          </p>
        ) : topRecipe && inventory.available.length > 0 ? (
          <article className="mb-4 rounded-2xl bg-[#2f2117] p-4 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[#ffd8a8]">
              <p>오늘 뭐 먹지?</p>
              <span className="rounded-full bg-white/10 px-3 py-1">{topRecipe.action.badge}</span>
            </div>
            <h2 className="mt-2 break-words text-[22px] font-black">{topRecipe.name}</h2>
            {topRecipe.matchedIngredients.length > 0 ? (
              <p className="mt-2 break-words text-sm leading-6 text-[#f4dfc8]">
                냉장고에 있어요 · {topRecipe.matchedIngredients.slice(0, 3).join(', ')}
                {topRecipe.matchedIngredients.length > 3 ? ` 외 ${topRecipe.matchedIngredients.length - 3}개` : ''}
              </p>
            ) : null}
            <p className="mt-1 break-words text-sm leading-6">{topRecipe.action.detail}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Link
                href={`/recipe/${topRecipe.id}${topRecipe.action.anchor}`}
                className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-[#ffdeb5] px-3 py-2 text-center text-sm font-black text-[#2f2117]"
              >
                {topRecipe.action.label}
              </Link>
              {topRecipe.action.anchor ? (
                <Link href={`/recipe/${topRecipe.id}`} className="flex min-h-12 items-center justify-center rounded-xl border border-white/40 px-3 text-sm font-bold">
                  레시피 보기
                </Link>
              ) : null}
            </div>
          </article>
        ) : (
          <Link href={inventory.available.length === 0 ? '/fridge?add=1' : '/recipe'} className="mb-4 block rounded-2xl bg-white p-4 text-sm font-bold text-[#603719]">
            {inventory.available.length === 0 ? '재료 하나를 등록하고 오늘의 추천을 받아보세요.' : '메뉴를 불러오지 못했어요. 레시피 목록에서 다시 확인해 보세요.'}
          </Link>
        )}
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-black text-[#2f2117]">냉장고 요약</h2>
          <span className="text-[11px] font-semibold text-[#8f7f70]">
            {isLoading ? '동기화 중' : `보관 ${activeDisplayIngredients.length}개`}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <SummaryBox label="보관" value={`${activeDisplayIngredients.length}개`} tone="bg-[#fff3d8] text-[#a66a17]" />
          <SummaryBox label="기한 지남" value={`${inventory.overdue}개`} tone="bg-[#f7ede5] text-[#7c3a18]" />
          <SummaryBox label="3일 이내" value={`${inventory.dueSoon}개`} tone="bg-[#ffede4] text-[#d64b25]" />
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2 px-5 pt-4">
        <Link href="/meal-plan" className="jipbab-panel rounded-[16px] px-3 py-3">
          <p className="text-[12px] font-bold text-[#8f7f70]">이번 주</p>
          <p className="mt-1 text-[15px] font-black text-[#2f2117]">식단 계획</p>
        </Link>
        <Link href="/recipe/import" className="jipbab-panel rounded-[16px] px-3 py-3">
          <p className="text-[12px] font-bold text-[#8f7f70]">외부 링크</p>
          <p className="mt-1 text-[15px] font-black text-[#2f2117]">레시피 저장</p>
        </Link>
      </section>

      <section className="px-5 pt-4">
        <div className="jipbab-panel rounded-[20px] px-4 py-4">
          <div>
            <p className="text-[13px] font-black text-[#2f2117]">냉장고 재료로 오늘 메뉴 찾기</p>
            <p className="mt-1 text-[12px] leading-5 text-[#7d6d5f]">
              재료를 빠르게 등록하면 부족한 재료와 바로 만들 수 있는 레시피가 함께 보입니다.
            </p>
          </div>
          {!isAppStoreDemo && !ingredientsLoading && activeDisplayIngredients.length === 0 ? (
            <div className="mt-3 rounded-[14px] bg-[#fff7ed] px-3 py-3">
              <p className="text-[12px] font-black text-[#4b3929]">처음이면 국민 재료부터 담아보세요.</p>
              <p className="mt-1 text-[11px] font-semibold text-[#8f7f70]">
                {STARTER_INGREDIENT_NAMES.join(' · ')}
              </p>
              <button
                type="button"
                onClick={() => {
                  void addStarterIngredients()
                }}
                className="mt-2 rounded-full bg-[#ea5a1f] px-4 py-2 text-[12px] font-black text-white"
              >
                5개 바로 담기
              </button>
            </div>
          ) : null}
          <div className="mt-3 grid grid-cols-[1fr_1fr] gap-2">
            <Link
              href="/fridge"
              className="flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-[#2f2117] text-[13px] font-black text-white"
            >
              <Refrigerator size={16} />
              냉장고 보기
            </Link>
            <Link
              href="/fridge?add=1"
              className="flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-[#ea5a1f] text-[13px] font-black text-white"
            >
              <Plus size={16} />
              재료 바로 추가
            </Link>
          </div>
        </div>
      </section>

      <section className="px-5 pt-5">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-black text-[#2f2117]">{inventory.available.length > 0 ? '오늘의 추천 레시피' : '레시피 둘러보기'}</h2>
          <Link href="/recipe" className="text-[12px] font-bold text-[#8f7f70]">
            더보기
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {recommendedRecipes.map((recipe) => (
            <Link key={recipe.id} href={`/recipe/${recipe.id}`} className="jipbab-pressable min-w-0">
              <article className="overflow-hidden rounded-[16px] bg-[#fffaf3] shadow-[0_8px_22px_rgba(76,51,28,0.08)]">
                <div className="relative h-20 overflow-hidden bg-[#ecd5bd]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={recipe.thumbnailUrl || FALLBACK_RECIPE_IMAGE}
                    alt={recipe.name}
                    onError={(event) => {
                      event.currentTarget.src = FALLBACK_RECIPE_IMAGE
                    }}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="px-2.5 py-2">
                  <h3 className="line-clamp-1 text-[12px] font-black text-[#2f2117]">{recipe.name}</h3>
                  <div className="mt-1 flex items-center gap-1 text-[10px] font-bold text-[#a66a17]">
                    <Star size={10} className="fill-[#f0a51c] text-[#f0a51c]" />
                    {recipe.action.badge}
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-3 gap-2 px-5 pt-5">
        <QuickLink href="/fridge" icon={<Refrigerator size={18} />} label="냉장고" value={`${activeDisplayIngredients.length}개`} />
        <QuickLink href="/recipe" icon={<Utensils size={18} />} label="레시피" value={`${displayRecipeCatalog.length}개`} />
        <QuickLink href="/shopping" icon={<Search size={18} />} label="장보기" value={`${displayUncheckedCount}개`} />
      </section>
    </div>
  )
}

function SummaryBox({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className={`rounded-[12px] px-3 py-3 ${tone}`}>
      <p className="text-[11px] font-bold">{label}</p>
      <p className="mt-1 text-[14px] font-black">{value}</p>
    </div>
  )
}

function QuickLink({
  href,
  icon,
  label,
  value,
}: {
  href: string
  icon: ReactNode
  label: string
  value: string
}) {
  return (
    <Link href={href} className="jipbab-panel flex flex-col items-center rounded-[16px] px-2 py-3 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#fff0e4] text-[#ea5a1f]">{icon}</span>
      <span className="mt-2 text-[11px] font-bold text-[#7d6d5f]">{label}</span>
      <span className="mt-0.5 text-[13px] font-black text-[#2f2117]">{value}</span>
    </Link>
  )
}
