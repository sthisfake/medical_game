import type { Metadata } from 'next'
import { listLeaderboard } from '@/lib/db'
import { toFa } from '@/lib/format'
import { LEADERBOARD_LIMIT } from '@/lib/leaderboard'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'جدول برترین‌ها | آناتومی صورت',
  description: 'برترین دانشجوها بر اساس نام کاربری و امتیاز کلی آزمون آناتومی صورت',
}

/** جدول برترین‌ها — بر اساس نام کاربری و امتیاز کلی (درصد تلاش اول) */
export default async function LeaderboardPage() {
  const entries = await listLeaderboard(LEADERBOARD_LIMIT)

  return (
    <div className="screen leaderboard">
      <header className="leaderboard__head">
        <div>
          <p className="leaderboard__kicker">نتایج آزمون آناتومی صورت</p>
          <h1 className="leaderboard__title">جدول برترین‌ها</h1>
          <p className="leaderboard__lead">
            رتبه‌بندی بر اساس بالاترین امتیاز کلی (درصد پاسخ‌های درست در تلاش اول).
            با هر بار کامل‌کردن آزمون، رکورد نام کاربری شما به‌روز می‌شود.
          </p>
        </div>
        <a className="btn btn--ghost" href="/">
          بازگشت به آزمون
        </a>
      </header>

      {entries.length === 0 ? (
        <div className="leaderboard__empty card">
          <span aria-hidden="true">🏆</span>
          <p>هنوز کسی آزمون را کامل نکرده است. اولین نفر باشید!</p>
          <a className="btn btn--primary" href="/">
            شروع آزمون
          </a>
        </div>
      ) : (
        <div className="leaderboard__table-wrap card">
          <table className="leaderboard__table">
            <thead>
              <tr>
                <th scope="col">رتبه</th>
                <th scope="col">نام کاربری</th>
                <th scope="col">امتیاز کلی</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={`${entry.rank}:${entry.username}`}>
                  <td>
                    <span
                      className={`leaderboard__rank${
                        entry.rank <= 3 ? ` leaderboard__rank--top leaderboard__rank--${entry.rank}` : ''
                      }`}
                    >
                      {toFa(entry.rank)}
                    </span>
                  </td>
                  <td className="leaderboard__username" dir="auto">
                    {entry.username}
                  </td>
                  <td>
                    <span className="leaderboard__score">
                      <b>{toFa(entry.score)}٪</b>
                      <small>
                        {toFa(entry.firstTryCorrect)} از {toFa(entry.total)} درست
                      </small>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="leaderboard__note">
        فقط نام کاربری و امتیاز به‌صورت عمومی نمایش داده می‌شود؛ نام، سن و جنسیت
        شما در این صفحه دیده نمی‌شوند.
      </p>
    </div>
  )
}
