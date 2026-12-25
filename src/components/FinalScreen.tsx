import { toFa } from '../lib/format'
import { computeGlobalScore } from '../lib/leaderboard'
import type { LeaderboardEntry, StageStats } from '../types'
import { Button } from './ui'

interface FinalScreenProps {
  overall: StageStats
  /** نام کاربری ثبت‌شده در جدول برترین‌ها */
  username: string
  /** آیا کارنامه با ایمیل به مسئول آزمون فرستاده شد */
  mailSent?: boolean
  /** ردیف به‌روزشدهٔ کاربر در جدول برترین‌ها (اگر ثبت شده باشد) */
  leaderboardEntry?: LeaderboardEntry | null
  onRestart: () => void
  onHome: () => void
}

/** صفحهٔ پایان: پس از گذراندن موفق همهٔ مراحل */
export function FinalScreen({
  overall,
  username,
  mailSent = false,
  leaderboardEntry = null,
  onRestart,
  onHome,
}: FinalScreenProps) {
  const pct = computeGlobalScore(overall)

  return (
    <div className="screen screen--result">
      <div className="result card">
        <div className="result__icon result__icon--ok" aria-hidden="true">
          ✓
        </div>

        <p className="result__kicker">پایان آزمون</p>
        <h1 className="result__title">همهٔ مراحل با موفقیت به پایان رسید</h1>
        <p className="result__lead">نتیجهٔ نهایی خودآزمایی:</p>

        <div className="stat-grid">
          <div className="stat">
            <b className="stat__num stat__num--ok">{toFa(overall.firstTryCorrect)}</b>
            <span>پاسخِ درست در تلاش اول</span>
          </div>
          <div className="stat">
            <b className="stat__num">{toFa(overall.secondTryCorrect)}</b>
            <span>پاسخِ درست در تلاش دوم</span>
          </div>
          <div className="stat">
            <b className="stat__num stat__num--bad">{toFa(overall.mistakes)}</b>
            <span>پاسخ نادرست</span>
          </div>
          <div className="stat">
            <b className="stat__num">{toFa(pct)}٪</b>
            <span>درصد موفقیت کلی</span>
          </div>
        </div>

        <p className="result__note">
          از مجموع {toFa(overall.total)} سؤال، {toFa(overall.firstTryCorrect)} سؤال در تلاش اول
          به‌درستی پاسخ داده شد.
        </p>

        {leaderboardEntry && (
          <p className="result__leaderboard">
            <span aria-hidden="true">🏆</span> امتیاز شما با نام کاربری «{leaderboardEntry.username}»
            در جدول برترین‌ها ثبت شد — رتبهٔ {toFa(leaderboardEntry.rank)} با{' '}
            {toFa(leaderboardEntry.score)}٪
          </p>
        )}

        {mailSent && (
          <p className="result__mail">✓ کارنامهٔ شما برای مسئول آزمون ایمیل شد.</p>
        )}

        <p className="result__rule-note">نام کاربری ثبت‌شده: {username || '—'}</p>

        <div className="result__actions result__actions--row">
          <Button onClick={onRestart} className="btn--lg">
            شروع مجدد آزمون
          </Button>
          <a className="btn btn--ghost" href="/leaderboard">
            مشاهدهٔ جدول برترین‌ها
          </a>
          <Button variant="ghost" onClick={onHome}>
            بازگشت به صفحهٔ نخست
          </Button>
        </div>
      </div>
    </div>
  )
}
