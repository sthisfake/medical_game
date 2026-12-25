/* ------------------------------------------------------------------ */
/* مدل دادهٔ سراسری — بین بازی، پنل مدیریت و پایگاه داده مشترک است     */
/* ------------------------------------------------------------------ */

export type ZoneKind = 'ellipse' | 'polygon'

/**
 * ناحیهٔ پاسخ درست — مختصات «نرمال» (۰ تا ۱ نسبت به عرض/ارتفاع تصویر)
 * تا مستقل از اندازهٔ عکس آپلودی ذخیره و استفاده شود.
 */
export interface EllipseZone {
  kind: 'ellipse'
  /** مرکز بیضی (۰..۱ از عرض/ارتفاع) */
  cx: number
  cy: number
  rx: number
  ry: number
  /** چرخش بر حسب درجه (اختیاری، برای عضلات مورب) */
  rotate?: number
  /**
   * آیا این ناحیه «پاسخ درست» است؟
   * فقط ناحیه‌هایی که correct !== false در بازی درست محسوب می‌شوند.
   * (داده‌های قدیمی بدون این فیلد = درست، برای سازگاری.)
   */
  correct?: boolean
}

export interface PolygonZone {
  kind: 'polygon'
  /** گوشه‌ها — [x, y] نرمال (۰..۱) */
  points: Array<[number, number]>
  /** همانند بیضی — پاسخ درست یا گزینهٔ نادرست */
  correct?: boolean
}

export type AnswerZone = EllipseZone | PolygonZone

/**
 * برچسب متنی روی تصویر — بعد از پاسخ‌دادن به سؤال (درست یا نادرست) روی
 * تصویر ظاهر می‌شود؛ مثل «عضلهٔ ماسِتر» با یک خط راهنما به همان نقطه.
 * مختصات «نرمال» (۰..۱ نسبت به عرض/ارتفاع تصویر).
 */
export interface ImageLabel {
  /** متن برچسب */
  text: string
  /** نقطهٔ روی تصویر — ۰..۱ از عرض */
  x: number
  /** نقطهٔ روی تصویر — ۰..۱ از ارتفاع */
  y: number
  /**
   * اگر true باشد، این برچسب در بازی سبز نشان داده می‌شود: یعنی متنِ همان
   * پاسخ درست است. مدیر می‌تواند یک یا چند برچسب را این‌طور علامت بزند.
   * نبودِ این کلید = برچسب معمولی؛ پس دادهٔ قدیمی دست‌نخورده می‌ماند.
   */
  correct?: boolean
}

export type ImageTextColor = 'black' | 'white'

/**
 * متن ثابت روی تصویر — برخلاف برچسب، از همان لحظهٔ نمایش سؤال دیده می‌شود و
 * بعد از آشکارشدن پاسخ هم باقی می‌ماند. مختصات نرمال‌اند تا جای متن با تغییر
 * اندازهٔ تصویر ثابت بماند.
 */
export interface ImageText {
  text: string
  x: number
  y: number
  color: ImageTextColor
}

/** نوع سؤال */
export type QuestionType = 'image' | 'mcq' | 'video'

/**
 * زمان نمایش «توضیح آموزشی»:
 *  - always: از لحظهٔ نمایش سؤال (نقش راهنما)
 *  - after:  فقط بعد از پاسخ‌دادن به سؤال — درست، نادرست یا اتمام زمان
 */
export type ExplanationMode = 'always' | 'after'

/**
 * یک سؤال (همان شکلی که از API/دیتابیس به کلاینت می‌رسد)
 *  - image: کلیک روی تصویر (ناحیه‌ها) — اگر چند ناحیهٔ درست باشد، باید همه کلیک شوند
 *  - mcq:   سه یا چهار گزینهٔ متنی، یک پاسخ درست
 *  - video: ویدیو + سه یا چهار گزینهٔ متنی، یک پاسخ درست
 */
export interface Question {
  id: number
  stageId: number
  /** متن سؤال فارسی */
  prompt: string
  /** توضیح آموزشی */
  explanation: string
  /** چه زمانی نمایش داده شود: پیش از پاسخ (راهنما) یا فقط بعد از پاسخ */
  explanationMode: ExplanationMode
  /** آدرس تصویر، مثل /api/uploads/12 (تصویر در دیتابیس ذخیره می‌شود) — فقط برای نوع image */
  image: string
  imageWidth: number
  imageHeight: number
  /** ناحیه(های) پاسخ — برای نوع image؛ ناحیه‌های correct !== false پاسخِ درست‌اند */
  zones: AnswerZone[]
  /**
   * برچسب‌های متنی روی تصویر — اختیاری. اگر پر باشد، پس از پاسخ‌دادن به سؤال
   * (درست یا نادرست) روی تصویر نمایش داده می‌شوند. برای نوع image و mcq.
   */
  labels: ImageLabel[]
  /** متن‌های ثابت سیاه/سفید که همیشه روی تصویر دیده می‌شوند */
  imageTexts: ImageText[]
  type: QuestionType
  /** گزینه‌های متنی (برای mcq و video) */
  options: string[]
  /** اندیس گزینهٔ درست در options (برای mcq و video) */
  correctIndex: number
  /** آدرس ویدیو (mp4/webm یا لینک YouTube) — فقط برای نوع video */
  videoUrl: string
}

/** یک مرحله به همراه سؤال‌هایش */
export interface Stage {
  id: number
  order: number
  icon: string
  title: string
  subtitle: string
  /** نسبت درستِ تلاش اول لازم برای قبولی (مثلاً ۰.۵) */
  passRatio: number
  /** تصویر بازبینی پایان مرحله (اختیاری) — مثل تصاویر سؤال ذخیره می‌شود */
  reviewImage: string
  /**
   * تصویر دوم بازبینی (اختیاری) — اگر پر باشد، هر دو تصویر کنار هم نمایش
   * داده می‌شوند. حداکثر دو تصویر پشتیبانی می‌شود.
   */
  reviewImage2: string
  /** متن آموزشی بازبینی — دانشجو پس از قبولی مرحله می‌خواند */
  reviewText: string
  /** مدت نمایش بازبینی به ثانیه (پیش‌فرض ۱۲۰ = ۲ دقیقه) */
  reviewSeconds: number
  questions: Question[]
}

/** آمار یک مرحله یا کل بازی */
export interface StageStats {
  total: number
  firstTryCorrect: number
  secondTryCorrect: number
  mistakes: number
  timedOut: number
}

/** وضعیت لحظه‌ای سؤالِ در حال نمایش */
export interface ActiveQuestion {
  attemptsLeft: number
  status: 'open' | 'solved-first' | 'solved-second' | 'failed'
  failReason: 'none' | 'exhausted' | 'timeout'
  /**
   * تعداد ناحیه‌های درستی که تاکنون کلیک شده‌اند — برای سؤال‌های تصویریِ
   * چندپاسخه (مثلاً عضلهٔ دوطرفه) که باید همهٔ ناحیه‌های درست کلیک شوند.
   */
  foundCorrect: number
}

export type GamePhase = 'start' | 'play' | 'stage-result' | 'stage-review' | 'final'

export interface StageResult {
  stage: Stage
  passed: boolean
  required: number
  stats: StageStats
}

/* ---------- انواع پنل مدیریت ---------- */

/** فرم ذخیره/ایجاد سؤال (بدون شناسه برای ایجاد) */
export interface QuestionInput {
  stageId: number
  prompt: string
  explanation: string
  explanationMode: ExplanationMode
  image: string
  imageWidth: number
  imageHeight: number
  zones: AnswerZone[]
  labels: ImageLabel[]
  imageTexts: ImageText[]
  type: QuestionType
  options: string[]
  correctIndex: number
  videoUrl: string
}

export interface StageInput {
  order: number
  icon: string
  title: string
  subtitle: string
  passRatio: number
  reviewImage: string
  reviewImage2: string
  reviewText: string
  reviewSeconds: number
}

/* ---------- کارنامهٔ پایان آزمون و اطلاع‌رسانی ---------- */

/** سرانجام یک سؤال در کارنامهٔ پایان آزمون */
export type AnswerOutcome = 'first' | 'second' | 'wrong' | 'timeout'

/** یک ردیف از کارنامهٔ پاسخ‌های کاربر */
export interface AnswerLogEntry {
  questionId: number
  prompt: string
  outcome: AnswerOutcome
  /** تعداد تلاش‌های مصرف‌شده */
  attempts: number
}

/** جنسیت دانشجو — فقط یکی از این دو مقدار */
export type Sex = 'male' | 'female'

/**
 * اطلاعات دانشجو برای کارنامهٔ پایان آزمون و جدول برترین‌ها.
 * همهٔ فیلدها الزامی‌اند (اعتبارسنجی در کلاینت و سرور).
 */
export interface StudentName {
  firstName: string
  lastName: string
  /** نام کاربری یکتا در جدول برترین‌ها */
  username: string
  sex: Sex
  /** سن — عدد صحیح ۱ تا ۱۲۰ */
  age: number
}

/** حالت فرم صفحهٔ شروع (سن پیش از ارسال به‌صورت رشتهٔ رقمی نگه داشته می‌شود) */
export interface StudentForm {
  firstName: string
  lastName: string
  username: string
  sex: Sex | ''
  age: string
}

/** یک ردیف جدول برترین‌ها (خروجی عمومی — بدون نام/سن/جنسیت) */
export interface LeaderboardEntry {
  rank: number
  username: string
  /** امتیاز کلی: درصد پاسخ‌های درست در تلاش اول (۰ تا ۱۰۰) */
  score: number
  total: number
  firstTryCorrect: number
  secondTryCorrect: number
  mistakes: number
  timedOut: number
  /** تعداد بارهایی که این نام کاربری آزمون را کامل کرده است */
  attempts: number
  /** زمان ثبت بهترین امتیاز (ISO) */
  finishedAt: string
}

/** ورودی ثبت/به‌روزرسانی جدول برترین‌ها */
export interface LeaderboardInput {
  username: string
  firstName: string
  lastName: string
  sex: Sex
  age: number
  overall: StageStats
}

/** جمع‌بندی یک مرحله در کارنامه */
export interface StageReport {
  order: number
  title: string
  stats: StageStats
}

/** بدنهٔ ارسالی به /api/submit برای فرستادن ایمیل نتیجه */
export interface ResultSubmission {
  student: StudentName
  /** شناسهٔ یکتای این اجرا — برای جلوگیری از ارسال تکراری */
  runId: string
  overall: StageStats
  stages: StageReport[]
  answers: AnswerLogEntry[]
  /** زمان پایان آزمون (ISO) */
  finishedAt: string
}

/** پاسخ /api/submit */
export interface SubmitResponse {
  ok: boolean
  sent: boolean
  reason?: string
  /** ردیف به‌روزشدهٔ این نام کاربری در جدول برترین‌ها */
  leaderboard?: LeaderboardEntry
}

/** پاسخ /api/settings (فقط برای مدیر) */
export interface SettingsResponse {
  /** نشانی تنظیم‌شدهٔ گیرندهٔ نتیجه — خالی یعنی تنظیم نشده */
  notifyEmail: string
  /** آیا ارسال ایمیل روی سرور پیکربندی شده است (کلید API و نشانی فرستنده) */
  mailConfigured: boolean
  /** نتیجهٔ آخرین ارسال آزمایشی (برای نمایش در پنل) */
  lastTest: MailTestResult | null
}

/** نتیجهٔ آخرین ایمیل آزمایشی */
export interface MailTestResult {
  ok: boolean
  at: string
  detail: string
}
