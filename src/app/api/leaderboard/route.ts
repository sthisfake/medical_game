import { NextResponse } from 'next/server'
import { listLeaderboard } from '@/lib/db'
import { LEADERBOARD_LIMIT } from '@/lib/leaderboard'

export const dynamic = 'force-dynamic'

/**
 * جدول برترین‌ها (عمومی، فقط خواندنی).
 * فقط نام کاربری و امتیاز کلی برمی‌گردد؛ نام/سن/جنسیت هرگز در پاسخ عمومی نیست.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const raw = Number(url.searchParams.get('limit'))
  const limit = Number.isFinite(raw) && raw > 0 ? raw : LEADERBOARD_LIMIT
  const entries = await listLeaderboard(limit)
  return NextResponse.json(
    { ok: true, entries },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
