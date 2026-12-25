import type { StageStats } from '../types'

/* ------------------------------------------------------------------ */
/* جدول برترین‌ها — قواعد مشترک نمایش/امتیاز                         */
/* ------------------------------------------------------------------ */

/** تعداد ردیف‌های نمایش‌داده‌شده در صفحه و API عمومی */
export const LEADERBOARD_LIMIT = 50
/** سقف سخت‌گیرانه برای پارامتر limit (جلوگیری از کوئری سنگین) */
export const LEADERBOARD_MAX_LIMIT = 200

export function clampLeaderboardLimit(value: number): number {
  if (!Number.isFinite(value)) return LEADERBOARD_LIMIT
  return Math.max(1, Math.min(LEADERBOARD_MAX_LIMIT, Math.trunc(value)))
}

/**
 * «امتیاز کلی» = درصد پاسخ‌های درست در تلاش اول از کل سؤال‌ها (۰ تا ۱۰۰).
 * همان معیار «درصد موفقیت کلی» در کارنامهٔ پایان آزمون است.
 */
export function computeGlobalScore(overall: StageStats): number {
  if (!overall || !Number.isFinite(overall.total) || overall.total <= 0) return 0
  const ratio = overall.firstTryCorrect / overall.total
  return Math.max(0, Math.min(100, Math.round(ratio * 100)))
}
