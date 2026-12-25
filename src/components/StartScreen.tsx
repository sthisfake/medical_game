import { toFa, faPercent } from '../lib/format'
import { sanitizeAgeInput, studentFormIssue } from '../lib/player'
import type { Stage, StudentForm } from '../types'
import { Button } from './ui'

interface StartScreenProps {
  stages: Stage[]
  totalQuestions: number
  /** مشخصات دانشجو — برای کارنامه و ثبت امتیاز در جدول برترین‌ها */
  student: StudentForm
  onStudentChange: (value: StudentForm) => void
  onStart: () => void
}

/** صفحهٔ شروع: مشخصات کاربر + معرفی خودآزمایی + فهرست مراحل + راهنما */
export function StartScreen({
  stages,
  totalQuestions,
  student,
  onStudentChange,
  onStart,
}: StartScreenProps) {
  const playable = stages.filter((s) => s.questions.length > 0)
  const disabled = playable.length === 0
  const issue = studentFormIssue(student)
  const canStart = !disabled && issue === null

  const setField = <K extends keyof StudentForm>(key: K, value: StudentForm[K]) =>
    onStudentChange({ ...student, [key]: value })

  return (
    <div className="screen screen--start">
      <header className="hero">
        <h1 className="hero__title">آناتومی صورت</h1>

        <p className="hero__links">
          <a className="leaderboard-link" href="/leaderboard">
            <span aria-hidden="true">🏆</span>
            مشاهدهٔ جدول برترین‌ها
          </a>
        </p>

        <div className="hero__form">
          <label className="field">
            <span>نام</span>
            <input
              type="text"
              name="firstName"
              value={student.firstName}
              onChange={(e) => setField('firstName', e.target.value)}
              placeholder="مثلاً: سارا"
              maxLength={60}
              autoComplete="given-name"
              disabled={disabled}
            />
          </label>
          <label className="field">
            <span>نام خانوادگی</span>
            <input
              type="text"
              name="lastName"
              value={student.lastName}
              onChange={(e) => setField('lastName', e.target.value)}
              placeholder="مثلاً: محمدی"
              maxLength={60}
              autoComplete="family-name"
              disabled={disabled}
            />
          </label>

          <label className="field">
            <span>نام کاربری (یکتا)</span>
            <input
              type="text"
              name="username"
              value={student.username}
              onChange={(e) => setField('username', e.target.value)}
              placeholder="مثلاً: sara_m"
              maxLength={30}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              dir="auto"
              disabled={disabled}
            />
            <small className="field__note">
              با همین نام کاربری در جدول برترین‌ها ثبت می‌شوید؛ در بازی‌های بعدی بهترین
              امتیازتان به‌روز می‌شود.
            </small>
          </label>

          <div className="field">
            <span id="sex-label">جنسیت</span>
            <div className="sex-toggle" role="radiogroup" aria-labelledby="sex-label">
              <button
                type="button"
                role="radio"
                aria-checked={student.sex === 'female'}
                className={`sex-toggle__btn${student.sex === 'female' ? ' sex-toggle__btn--on' : ''}`}
                onClick={() => setField('sex', 'female')}
                disabled={disabled}
              >
                زن
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={student.sex === 'male'}
                className={`sex-toggle__btn${student.sex === 'male' ? ' sex-toggle__btn--on' : ''}`}
                onClick={() => setField('sex', 'male')}
                disabled={disabled}
              >
                مرد
              </button>
            </div>
          </div>

          <label className="field">
            <span>سن</span>
            <input
              type="text"
              name="age"
              value={student.age}
              onChange={(e) => setField('age', sanitizeAgeInput(e.target.value))}
              placeholder="مثلاً: ۲۲"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={3}
              autoComplete="off"
              disabled={disabled}
            />
            <small className="field__note">فقط عدد (۱ تا ۱۲۰)</small>
          </label>
        </div>

        <Button onClick={onStart} disabled={!canStart} className="btn--lg">
          شروع آزمون
        </Button>

        {disabled ? (
          <p className="hero__note">هنوز سؤالی ثبت نشده است — به‌زودی فعال می‌شود.</p>
        ) : (
          issue && <p className="hero__note">{issue}</p>
        )}

        <p className="hero__privacy">
          همهٔ فیلدها الزامی‌اند. مشخصات شما برای کارنامهٔ آزمون و ثبت امتیاز ذخیره می‌شود؛
          در جدول برترین‌ها فقط نام کاربری و امتیاز کلی نمایش داده می‌شود.
        </p>
      </header>

      <section aria-labelledby="stages-title">
        <h2 className="section-title" id="stages-title">
          مراحل آزمون
        </h2>
        <div className="stages">
          {stages.map((s) => {
            const ready = s.questions.length > 0
            return (
              <article key={s.id} className={`stage-row${ready ? '' : ' stage-row--locked'}`}>
                <span className="stage-row__order" aria-hidden="true">
                  {toFa(s.order)}
                </span>
                <div className="stage-row__body">
                  <h3>{s.title}</h3>
                  {s.subtitle && <p>{s.subtitle}</p>}
                </div>
                <div className="stage-row__chips">
                  {ready ? (
                    <>
                      <span className="chip">{toFa(s.questions.length)} سؤال</span>
                      <span className="chip chip--soft">
                        شرط عبور: حداقل {faPercent(s.passRatio)} در تلاش اول
                      </span>
                    </>
                  ) : (
                    <span className="chip chip--muted">در حال آماده‌سازی</span>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </section>

      <footer className="start-footer">
        مجموع {toFa(totalQuestions)} سؤال در {toFa(stages.length)} مرحله
      </footer>
    </div>
  )
}
