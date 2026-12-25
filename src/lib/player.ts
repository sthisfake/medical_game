import type { Sex, StudentForm, StudentName } from '../types'
import { toFa } from './format'

/* ------------------------------------------------------------------ */
/* قواعد مشترک اطلاعات دانشجو — هم در فرم بازی و هم در سرور           */
/* ------------------------------------------------------------------ */

export const SEX_LABEL: Record<Sex, string> = {
  male: 'مرد',
  female: 'زن',
}

export const NAME_MAX = 60
export const USERNAME_MIN = 3
export const USERNAME_MAX = 30
export const AGE_MIN = 1
export const AGE_MAX = 120

/** تنها نویسه‌های مجاز نام کاربری: حروف (فارسی/لاتین)، رقم، نقطه، خط تیره، زیرخط */
const USERNAME_RE = /^[\p{L}\p{N}_.-]+$/u

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩'

/** تبدیل ارقام فارسی/عربی به لاتین */
export function normalizeDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (ch) => {
    const fa = FA_DIGITS.indexOf(ch)
    if (fa >= 0) return String(fa)
    return String(AR_DIGITS.indexOf(ch))
  })
}

/**
 * پاک‌سازی ورودی سن هنگام تایپ — فقط رقم می‌ماند (ارقام فارسی هم پذیرفته
 * و به لاتین تبدیل می‌شوند). حداکثر ۳ رقم چون سقف سن ۱۲۰ است.
 */
export function sanitizeAgeInput(value: string): string {
  return normalizeDigits(value).replace(/[^0-9]/g, '').slice(0, 3)
}

/** اعتبارسنجی سن به‌صورت عدد (برای سرور/ارسال نهایی) */
export function isValidAgeNumber(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= AGE_MIN &&
    value <= AGE_MAX
  )
}

/** رشتهٔ رقمی سن (فرم) → عدد معتبر یا null */
export function ageStringToNumber(value: string): number | null {
  const digits = normalizeDigits(value).trim()
  if (!/^[0-9]+$/.test(digits)) return null
  const age = Number(digits)
  return isValidAgeNumber(age) ? age : null
}

export function isSex(value: unknown): value is Sex {
  return value === 'male' || value === 'female'
}

/** شکل نمایشی نام کاربری (حذف فاصله‌های دو سر) */
export function normalizeUsername(raw: string): string {
  return raw.normalize('NFKC').trim()
}

/**
 * کلید یکتای نام کاربری — برای مقایسهٔ بدون حساسیت به بزرگ/کوچک بودن
 * حروف لاتین (مثلاً Sara و sara یک نام کاربری حساب می‌شوند).
 */
export function usernameKeyOf(raw: string): string {
  return normalizeUsername(raw).toLowerCase()
}

/** اعتبارسنجی نام کاربری؛ خروجی null یعنی معتبر است */
export function validateUsername(raw: string): string | null {
  const value = normalizeUsername(raw)
  if (!value) return 'نام کاربری را وارد کنید.'
  const chars = Array.from(value).length
  if (chars < USERNAME_MIN || chars > USERNAME_MAX) {
    return `نام کاربری باید بین ${toFa(USERNAME_MIN)} و ${toFa(USERNAME_MAX)} نویسه باشد.`
  }
  if (!USERNAME_RE.test(value)) {
    return 'نام کاربری فقط می‌تواند حروف، رقم، نقطه (.)، خط تیره (-) و زیرخط (_) داشته باشد؛ بدون فاصله.'
  }
  return null
}

/** اعتبارسنجی نام/نام خانوادگی؛ خروجی null یعنی معتبر است */
export function validateNamePart(raw: string, label: string): string | null {
  const value = raw.trim()
  if (!value) return `${label} را وارد کنید.`
  if (value.length > NAME_MAX) return `${label} نباید بیشتر از ${toFa(NAME_MAX)} نویسه باشد.`
  return null
}

/** نخستین مشکل فرم (یا null اگر همه‌چیز معتبر باشد) */
export function studentFormIssue(form: StudentForm): string | null {
  const firstIssue = validateNamePart(form.firstName, 'نام')
  if (firstIssue) return firstIssue
  const lastIssue = validateNamePart(form.lastName, 'نام خانوادگی')
  if (lastIssue) return lastIssue
  const usernameIssue = validateUsername(form.username)
  if (usernameIssue) return usernameIssue
  if (!isSex(form.sex)) return 'جنسیت را انتخاب کنید (مرد یا زن).'
  if (ageStringToNumber(form.age) === null) {
    return `سن را به‌صورت عدد صحیح بین ${toFa(AGE_MIN)} تا ${toFa(AGE_MAX)} وارد کنید.`
  }
  return null
}

/** فرم معتبر → شیء دانشجو برای ارسال به /api/submit (یا null) */
export function formToStudent(form: StudentForm): StudentName | null {
  if (studentFormIssue(form) !== null) return null
  return {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    username: normalizeUsername(form.username),
    sex: form.sex as Sex,
    age: ageStringToNumber(form.age) as number,
  }
}
