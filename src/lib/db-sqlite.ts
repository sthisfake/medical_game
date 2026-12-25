import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  AnswerZone,
  ExplanationMode,
  ImageLabel,
  ImageText,
  LeaderboardEntry,
  LeaderboardInput,
  Question,
  Stage,
} from '../types'
import { parseExplanationMode, DEFAULT_EXPLANATION_MODE } from './explanation'
import { demoImageBytes, demoStage, demoSkeletonStages } from './seed-content'
import { parseLabels, serializeLabels } from './labels'
import { parseImageTexts, serializeImageTexts } from './image-texts'
import { DEFAULT_REVIEW_SECONDS } from './review'
import { clampLeaderboardLimit, computeGlobalScore } from './leaderboard'
import { usernameKeyOf } from './player'

/* ------------------------------------------------------------------ */
/* بک‌اند SQLite (محلی) — فقط وقتی DATABASE_URL تنظیم نشده استفاده می‌شود */
/* فایل دیتابیس: data/game.db                                          */
/* ------------------------------------------------------------------ */

const DATA_DIR = path.join(process.cwd(), 'data')
const DB_PATH = path.join(DATA_DIR, 'game.db')

interface DbStageRow {
  id: number
  order: number
  icon: string
  title: string
  subtitle: string
  pass_ratio: number
  review_image: string
  review_image_2: string
  review_text: string
  review_seconds: number
}

interface DbQuestionRow {
  id: number
  stage_id: number
  prompt: string
  explanation: string
  explanation_mode: string
  image: string
  image_width: number
  image_height: number
  zones: string
  labels: string
  image_texts: string
  type: string
  options: string
  correct_index: number
  video_url: string
  sort: number
}

// سینگلتون برای جلوگیری از اتصال مجدد در hot-reload توسعه
const globalForDb = globalThis as unknown as { __gameDb?: DatabaseSync }

function openDb(): DatabaseSync {
  fs.mkdirSync(DATA_DIR, { recursive: true })

  // پشتیبان خودکار روزانه — تا اگر دیتابیس پاک/بازنویسی شد، یک نسخه از روز موجود باشد
  if (fs.existsSync(DB_PATH)) {
    try {
      const now = new Date()
      const day =
        `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
      const backupDir = path.join(DATA_DIR, 'backups')
      fs.mkdirSync(backupDir, { recursive: true })
      const backupPath = path.join(backupDir, `game-${day}.db`)
      if (!fs.existsSync(backupPath)) fs.copyFileSync(DB_PATH, backupPath)
    } catch {
      /* پشتیبان‌گیری نباید اجرای برنامه را متوقف کند */
    }
  }

  const db = new DatabaseSync(DB_PATH)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  // چند فرایند (مثلاً در حین build) ممکن است هم‌زمان باز شوند
  db.exec('PRAGMA busy_timeout = 8000;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS stages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      "order"    INTEGER NOT NULL DEFAULT 1,
      icon       TEXT    NOT NULL DEFAULT '📘',
      title      TEXT    NOT NULL,
      subtitle   TEXT    NOT NULL DEFAULT '',
      pass_ratio REAL    NOT NULL DEFAULT 0.5,
      review_image   TEXT    NOT NULL DEFAULT '',
      review_image_2 TEXT    NOT NULL DEFAULT '',
      review_text    TEXT    NOT NULL DEFAULT '',
      review_seconds INTEGER NOT NULL DEFAULT 120
    );

    CREATE TABLE IF NOT EXISTS questions (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_id      INTEGER NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
      prompt        TEXT    NOT NULL,
      explanation   TEXT    NOT NULL DEFAULT '',
      explanation_mode TEXT NOT NULL DEFAULT 'always',
      image         TEXT    NOT NULL DEFAULT '',
      image_width   INTEGER NOT NULL DEFAULT 0,
      image_height  INTEGER NOT NULL DEFAULT 0,
      zones         TEXT    NOT NULL DEFAULT '[]',
      labels        TEXT    NOT NULL DEFAULT '[]',
      image_texts   TEXT    NOT NULL DEFAULT '[]',
      type          TEXT    NOT NULL DEFAULT 'image',
      options       TEXT    NOT NULL DEFAULT '[]',
      correct_index INTEGER NOT NULL DEFAULT -1,
      video_url     TEXT    NOT NULL DEFAULT '',
      sort          INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS uploads (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      data         TEXT    NOT NULL, -- تصویر به‌صورت base64
      content_type TEXT    NOT NULL DEFAULT 'image/jpeg',
      created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- تنظیمات کلید/مقدار (همتای جدول meta در PostgreSQL).
    -- جدول تازه و خالی است؛ ساختنش به دادهٔ موجود کاری ندارد.
    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- جدول برترین‌ها — جدول کاملاً تازه؛ هیچ جدول/سطر موجودی تغییر نمی‌کند.
    -- username_key یکتاست تا هر نام کاربری فقط یک ردیف داشته باشد.
    CREATE TABLE IF NOT EXISTS leaderboard (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      username          TEXT    NOT NULL,
      username_key      TEXT    NOT NULL UNIQUE,
      first_name        TEXT    NOT NULL DEFAULT '',
      last_name         TEXT    NOT NULL DEFAULT '',
      sex               TEXT    NOT NULL DEFAULT '',
      age               INTEGER NOT NULL DEFAULT 0,
      score             INTEGER NOT NULL DEFAULT 0,
      total             INTEGER NOT NULL DEFAULT 0,
      first_try_correct INTEGER NOT NULL DEFAULT 0,
      second_try_correct INTEGER NOT NULL DEFAULT 0,
      mistakes          INTEGER NOT NULL DEFAULT 0,
      timed_out         INTEGER NOT NULL DEFAULT 0,
      attempts          INTEGER NOT NULL DEFAULT 1,
      finished_at       TEXT    NOT NULL,
      created_at        TEXT    NOT NULL,
      updated_at        TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
      ON leaderboard(score DESC, first_try_correct DESC, finished_at ASC, id ASC);
  `)

  // ارتقای دیتابیس‌های قدیمی: ستون‌های انواع جدید سؤال
  const qCols = db.prepare('PRAGMA table_info(questions)').all() as unknown as { name: string }[]
  const hasCol = (name: string) => qCols.some((c) => c.name === name)
  if (!hasCol('type')) db.exec(`ALTER TABLE questions ADD COLUMN type TEXT NOT NULL DEFAULT 'image'`)
  if (!hasCol('options')) db.exec(`ALTER TABLE questions ADD COLUMN options TEXT NOT NULL DEFAULT '[]'`)
  if (!hasCol('correct_index'))
    db.exec(`ALTER TABLE questions ADD COLUMN correct_index INTEGER NOT NULL DEFAULT -1`)
  if (!hasCol('video_url')) db.exec(`ALTER TABLE questions ADD COLUMN video_url TEXT NOT NULL DEFAULT ''`)
  if (!hasCol('labels')) db.exec(`ALTER TABLE questions ADD COLUMN labels TEXT NOT NULL DEFAULT '[]'`)
  if (!hasCol('image_texts'))
    db.exec(`ALTER TABLE questions ADD COLUMN image_texts TEXT NOT NULL DEFAULT '[]'`)
  if (!hasCol('explanation_mode'))
    db.exec(`ALTER TABLE questions ADD COLUMN explanation_mode TEXT NOT NULL DEFAULT 'always'`)

  // بازبینی پایان مرحله — ستون‌های تازه با پیش‌فرض خالی/۱۲۰ ثانیه.
  // مرحله‌های موجود بازبینی ندارند، پس رفتار بازی تا وقتی ادمین چیزی نگذارد
  // هیچ تغییری نمی‌کند. هیچ سطری بازنویسی یا پاک نمی‌شود.
  const sCols = db.prepare('PRAGMA table_info(stages)').all() as unknown as { name: string }[]
  const hasStageCol = (name: string) => sCols.some((c) => c.name === name)
  if (!hasStageCol('review_image'))
    db.exec(`ALTER TABLE stages ADD COLUMN review_image TEXT NOT NULL DEFAULT ''`)
  // تصویر دوم بازبینی — کنار تصویر اول نمایش داده می‌شود (حداکثر دو تصویر)
  if (!hasStageCol('review_image_2'))
    db.exec(`ALTER TABLE stages ADD COLUMN review_image_2 TEXT NOT NULL DEFAULT ''`)
  if (!hasStageCol('review_text'))
    db.exec(`ALTER TABLE stages ADD COLUMN review_text TEXT NOT NULL DEFAULT ''`)
  if (!hasStageCol('review_seconds'))
    db.exec(`ALTER TABLE stages ADD COLUMN review_seconds INTEGER NOT NULL DEFAULT 120`)

  return db
}

export const db = globalForDb.__gameDb ??= openDb()

/* ------------------------------------------------------------------ */
/* نگاشت ردیف → شیء                                                  */
/* ------------------------------------------------------------------ */

function parseZones(raw: string): AnswerZone[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as AnswerZone[]
  } catch {
    return []
  }
}

function parseOptions(raw: string): string[] {
  // ممکن است مقدار یک یا دو بار کدگذاری شده باشد (باگ قدیمی اسکریپت انتقال داده)
  let value: unknown = raw
  for (let depth = 0; depth < 2; depth += 1) {
    if (typeof value !== 'string') break
    try {
      value = JSON.parse(value)
    } catch {
      return []
    }
    if (Array.isArray(value)) return value.filter((o): o is string => typeof o === 'string')
  }
  return []
}

function rowToQuestion(row: DbQuestionRow): Question {
  return {
    id: row.id,
    stageId: row.stage_id,
    prompt: row.prompt,
    explanation: row.explanation,
    explanationMode: parseExplanationMode(row.explanation_mode),
    image: row.image,
    imageWidth: row.image_width,
    imageHeight: row.image_height,
    zones: parseZones(row.zones),
    labels: parseLabels(row.labels),
    imageTexts: parseImageTexts(row.image_texts),
    type: row.type === 'mcq' || row.type === 'video' ? row.type : 'image',
    options: parseOptions(row.options),
    correctIndex: Number(row.correct_index ?? -1),
    videoUrl: row.video_url ?? '',
  }
}

function rowToStage(row: DbStageRow): Omit<Stage, 'questions'> {
  return {
    id: row.id,
    order: row.order,
    icon: row.icon,
    title: row.title,
    subtitle: row.subtitle,
    passRatio: row.pass_ratio,
    reviewImage: row.review_image ?? '',
    reviewImage2: row.review_image_2 ?? '',
    reviewText: row.review_text ?? '',
    reviewSeconds: row.review_seconds ?? DEFAULT_REVIEW_SECONDS,
  }
}

/* ------------------------------------------------------------------ */
/* کوئری‌ها                                                           */
/* ------------------------------------------------------------------ */

export function listStages(): Stage[] {
  const stageRows = db.prepare('SELECT * FROM stages ORDER BY "order", id').all() as unknown as DbStageRow[]
  return stageRows.map((sr) => {
    const qRows = db
      .prepare('SELECT * FROM questions WHERE stage_id = ? ORDER BY sort, id')
      .all(sr.id) as unknown as DbQuestionRow[]
    return { ...rowToStage(sr), questions: qRows.map(rowToQuestion) }
  })
}

export function getStage(stageId: number): Stage | null {
  const sr = db.prepare('SELECT * FROM stages WHERE id = ?').get(stageId) as unknown as
    | DbStageRow
    | undefined
  if (!sr) return null
  const qRows = db
    .prepare('SELECT * FROM questions WHERE stage_id = ? ORDER BY sort, id')
    .all(sr.id) as unknown as DbQuestionRow[]
  return { ...rowToStage(sr), questions: qRows.map(rowToQuestion) }
}

export function getQuestion(questionId: number): Question | null {
  const row = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId) as unknown as
    | DbQuestionRow
    | undefined
  return row ? rowToQuestion(row) : null
}

export function createStage(input: {
  order: number
  icon: string
  title: string
  subtitle: string
  passRatio: number
  reviewImage?: string
  reviewImage2?: string
  reviewText?: string
  reviewSeconds?: number
}): number {
  const res = db
    .prepare(
      `INSERT INTO stages ("order", icon, title, subtitle, pass_ratio,
         review_image, review_image_2, review_text, review_seconds)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.order,
      input.icon,
      input.title,
      input.subtitle,
      input.passRatio,
      input.reviewImage ?? '',
      input.reviewImage2 ?? '',
      input.reviewText ?? '',
      input.reviewSeconds ?? DEFAULT_REVIEW_SECONDS,
    )
  return Number(res.lastInsertRowid)
}

export function updateStage(
  stageId: number,
  input: {
    order: number
    icon: string
    title: string
    subtitle: string
    passRatio: number
    reviewImage?: string
    reviewImage2?: string
    reviewText?: string
    reviewSeconds?: number
  },
): void {
  const prev = getStage(stageId)
  db.prepare(
    `UPDATE stages SET "order" = ?, icon = ?, title = ?, subtitle = ?, pass_ratio = ?,
       review_image = ?, review_image_2 = ?, review_text = ?, review_seconds = ?
     WHERE id = ?`,
  ).run(
    input.order,
    input.icon,
    input.title,
    input.subtitle,
    input.passRatio,
    input.reviewImage ?? '',
    input.reviewImage2 ?? '',
    input.reviewText ?? '',
    input.reviewSeconds ?? DEFAULT_REVIEW_SECONDS,
    stageId,
  )
  // تصویرهای بازبینیِ قبلی اگر دیگر جایی استفاده نمی‌شوند، پاک شوند
  const kept = new Set([input.reviewImage ?? '', input.reviewImage2 ?? ''])
  if (prev) deleteUnusedReviewImages([prev.reviewImage, prev.reviewImage2], kept)
}

/**
 * انتقال در یک تراکنش انجام می‌شود؛ مقصد قبلی جلو می‌ماند و ترتیب مبدأ حفظ می‌شود.
 * هیچ ستون محتوایی یا رکورد آپلودی تغییر نمی‌کند.
 */
export function transferStageQuestions(
  sourceStageId: number,
  targetStageId: number,
  expectedSourceCount: number,
): { moved: number; sourceQuestionCount: number; targetQuestionCount: number } {
  if (sourceStageId === targetStageId) {
    return { moved: 0, sourceQuestionCount: expectedSourceCount, targetQuestionCount: 0 }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const stageCount = db
      .prepare('SELECT COUNT(*) AS count FROM stages WHERE id IN (?, ?)')
      .get(sourceStageId, targetStageId) as unknown as { count: number }
    const source = db
      .prepare('SELECT id FROM questions WHERE stage_id = ? ORDER BY sort, id')
      .all(sourceStageId) as unknown as { id: number }[]
    const target = db
      .prepare('SELECT COALESCE(MAX(sort), 0) AS max_sort FROM questions WHERE stage_id = ?')
      .get(targetStageId) as unknown as { max_sort: number }
    if (Number(stageCount.count) !== 2 || source.length !== expectedSourceCount) {
      const targetCount = db
        .prepare('SELECT COUNT(*) AS count FROM questions WHERE stage_id = ?')
        .get(targetStageId) as unknown as { count: number }
      db.exec('COMMIT')
      return {
        moved: 0,
        sourceQuestionCount: source.length,
        targetQuestionCount: Number(targetCount.count),
      }
    }
    const update = db.prepare(
      'UPDATE questions SET stage_id = ?, sort = ? WHERE id = ? AND stage_id = ?',
    )
    source.forEach((question, index) => {
      const result = update.run(targetStageId, target.max_sort + index + 1, question.id, sourceStageId)
      if (Number(result.changes) !== 1) throw new Error('question transfer conflict')
    })
    const targetCount = db
      .prepare('SELECT COUNT(*) AS count FROM questions WHERE stage_id = ?')
      .get(targetStageId) as unknown as { count: number }
    db.exec('COMMIT')
    return {
      moved: source.length,
      sourceQuestionCount: 0,
      targetQuestionCount: Number(targetCount.count),
    }
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore rollback failure */
    }
    throw error
  }
}

/** مرحلهٔ دارای سؤال هرگز حذف نمی‌شود؛ ابتدا باید سؤال‌ها منتقل/حذف شوند. */
export function deleteStage(stageId: number): boolean {
  const stageRow = db
    .prepare('SELECT review_image, review_image_2 FROM stages WHERE id = ?')
    .get(stageId) as { review_image: string; review_image_2: string } | undefined
  const result = db
    .prepare(
      `DELETE FROM stages
       WHERE id = ? AND NOT EXISTS (SELECT 1 FROM questions WHERE stage_id = ?)`,
    )
    .run(stageId, stageId)
  if (Number(result.changes) === 0) return false
  if (stageRow) deleteUnusedReviewImages([stageRow.review_image, stageRow.review_image_2])
  return true
}

export function createQuestion(input: {
  stageId: number
  prompt: string
  explanation: string
  explanationMode?: ExplanationMode
  image: string
  imageWidth: number
  imageHeight: number
  zones: AnswerZone[]
  labels?: ImageLabel[]
  imageTexts?: ImageText[]
  type?: Question['type']
  options?: string[]
  correctIndex?: number
  videoUrl?: string
  sort?: number
}): number {
  const res = db
    .prepare(
      `INSERT INTO questions
         (stage_id, prompt, explanation, explanation_mode, image, image_width, image_height,
           zones, labels, image_texts, type, options, correct_index, video_url, sort)
        VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          COALESCE(?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM questions WHERE stage_id = ?))
        )`,
    )
    .run(
      input.stageId,
      input.prompt,
      input.explanation,
      input.explanationMode ?? DEFAULT_EXPLANATION_MODE,
      input.image,
      input.imageWidth,
      input.imageHeight,
      JSON.stringify(input.zones),
      serializeLabels(input.labels),
      serializeImageTexts(input.imageTexts),
      input.type ?? 'image',
      JSON.stringify(input.options ?? []),
      input.correctIndex ?? -1,
      input.videoUrl ?? '',
      input.sort ?? null,
      input.stageId,
    )
  return Number(res.lastInsertRowid)
}

export function updateQuestion(
  questionId: number,
  input: {
    stageId: number
    prompt: string
    explanation: string
    explanationMode?: ExplanationMode
    image: string
    imageWidth: number
    imageHeight: number
    zones: AnswerZone[]
    labels?: ImageLabel[]
    imageTexts?: ImageText[]
    type?: Question['type']
    options?: string[]
    correctIndex?: number
    videoUrl?: string
  },
  prev: Question | null,
): boolean {
  const previousStageId = prev?.stageId ?? input.stageId
  const result = db.prepare(
    `UPDATE questions
     SET sort = CASE
           WHEN stage_id <> ? THEN (
             SELECT COALESCE(MAX(existing.sort), 0) + 1
             FROM questions AS existing
             WHERE existing.stage_id = ?
           )
           ELSE sort
         END,
         stage_id = ?, prompt = ?, explanation = ?, explanation_mode = ?, image = ?,
          image_width = ?, image_height = ?, zones = ?, labels = ?, image_texts = ?,
          type = ?, options = ?, correct_index = ?, video_url = ?
       WHERE id = ? AND stage_id = ?`,
  ).run(
    input.stageId,
    input.stageId,
    input.stageId,
    input.prompt,
    input.explanation,
    input.explanationMode ?? DEFAULT_EXPLANATION_MODE,
    input.image,
    input.imageWidth,
    input.imageHeight,
    JSON.stringify(input.zones),
    serializeLabels(input.labels),
    serializeImageTexts(input.imageTexts),
    input.type ?? 'image',
    JSON.stringify(input.options ?? []),
    input.correctIndex ?? -1,
    input.videoUrl ?? '',
    questionId,
    previousStageId,
  )
  if (Number(result.changes) === 0) return false
  if (prev && prev.image !== input.image) deleteUploadIfUnreferenced(prev.image)
  return true
}

export function deleteQuestion(questionId: number): void {
  const row = db.prepare('SELECT image FROM questions WHERE id = ?').get(questionId) as unknown as
    | { image: string }
    | undefined
  if (!row) return
  db.prepare('DELETE FROM questions WHERE id = ?').run(questionId)
  deleteUploadIfUnreferenced(row.image)
}

/* ------------------------------------------------------------------ */
/* تصویر — در خودِ دیتابیس ذخیره می‌شود (روی Vercel فایل‌سیستم ماندگار  */
/* نیست) و از مسیر /api/uploads/:id سرو می‌شود                        */
/* ------------------------------------------------------------------ */

export interface StoredUpload {
  id: number
  /** base64 */
  data: string
  contentType: string
}

export interface SavedUpload extends StoredUpload {
  path: string
}

export function parseUploadId(imagePath: string): number | null {
  const m = /^\/api\/uploads\/(\d+)$/.exec(imagePath)
  return m ? Number(m[1]) : null
}

/** آپلودهای مربوط به یک مسیر تصویر را از دیتابیس حذف می‌کند */
export function deleteUploadedImage(imagePath: string): void {
  const id = parseUploadId(imagePath)
  if (id === null) return
  db.prepare('DELETE FROM uploads WHERE id = ?').run(id)
}

/**
 * پاک‌کردن تصویر فقط اگر هیچ سؤال و هیچ بازبینیِ مرحله‌ای به آن ارجاع نداشته
 * باشد. برای تصویر بازبینی از این استفاده می‌کنیم تا هرگز تصویری که هنوز
 * جایی استفاده می‌شود پاک نشود.
 */
export function deleteUploadIfUnreferenced(imagePath: string): void {
  const id = parseUploadId(imagePath)
  if (id === null) return
  const usedByQuestion = db.prepare('SELECT 1 FROM questions WHERE image = ? LIMIT 1').get(imagePath)
  const usedByStage = db
    .prepare('SELECT 1 FROM stages WHERE review_image = ? OR review_image_2 = ? LIMIT 1')
    .get(imagePath, imagePath)
  if (!usedByQuestion && !usedByStage) deleteUploadedImage(imagePath)
}

/**
 * پاک‌کردن تصویرهای بازبینیِ کنارگذاشته‌شده. تصویری که هنوز در یکی از جای‌های
 * همان مرحله مانده (`kept`) دست‌نخورده می‌ماند.
 */
export function deleteUnusedReviewImages(
  previous: Array<string | null | undefined>,
  kept: Set<string> = new Set(),
): void {
  const candidates = new Set(previous.filter((p): p is string => !!p && !kept.has(p)))
  for (const path of candidates) deleteUploadIfUnreferenced(path)
}

export function saveUpload(dataBase64: string, contentType: string): SavedUpload {
  const res = db
    .prepare('INSERT INTO uploads (data, content_type) VALUES (?, ?)')
    .run(dataBase64, contentType)
  const id = Number(res.lastInsertRowid)
  return { id, data: dataBase64, contentType, path: `/api/uploads/${id}` }
}

export function getUpload(uploadId: number): StoredUpload | null {
  const row = db
    .prepare('SELECT id, data, content_type FROM uploads WHERE id = ?')
    .get(uploadId) as unknown as { id: number; data: string; content_type: string } | undefined
  return row ? { id: row.id, data: row.data, contentType: row.content_type } : null
}

/* ------------------------------------------------------------------ */
/* دادهٔ نمونه (seed) — فقط بار اول، وقتی دیتابیس خالی است            */
/* ------------------------------------------------------------------ */

const SEED_LOCK = path.join(DATA_DIR, 'seed.lock')

/** خوابِ هم‌زمانِ کوتاه (بدون async) */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** قفل انحصاری seed بین چند فرایند (مثلاً workerهای build) */
function tryLockSeed(): boolean {
  for (let i = 0; i < 60; i++) {
    try {
      fs.writeFileSync(SEED_LOCK, '', { flag: 'wx' })
      return true
    } catch {
      sleepSync(250)
    }
  }
  return false
}

function seedIfEmpty(): void {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM stages').get() as unknown as { n: number }
  if (n > 0) return

  if (!tryLockSeed()) return // فرایند دیگری در حال seed کردن است
  try {
    const again = db.prepare('SELECT COUNT(*) AS n FROM stages').get() as unknown as { n: number }
    if (again.n > 0) return
    runSeed()
  } finally {
    try {
      fs.unlinkSync(SEED_LOCK)
    } catch {
      /* ignore */
    }
  }
}

function runSeed(): void {
  db.exec('BEGIN')
  try {
    const saved = saveUpload(demoImageBytes().toString('base64'), 'image/svg+xml')
    const IMAGE = saved.path

    const stage1 = createStage({
      order: demoStage.order,
      icon: demoStage.icon,
      title: demoStage.title,
      subtitle: demoStage.subtitle,
      passRatio: demoStage.passRatio,
    })

    for (const dq of demoStage.questions) {
      createQuestion({
        stageId: stage1,
        prompt: dq.prompt,
        explanation: dq.explanation,
        image: dq.type === 'image' || !dq.type ? IMAGE : '',
        imageWidth: dq.type === 'image' || !dq.type ? 300 : 0,
        imageHeight: dq.type === 'image' || !dq.type ? 360 : 0,
        zones: dq.zones,
        labels: dq.labels,
        type: dq.type ?? 'image',
        options: dq.options,
        correctIndex: dq.correctIndex,
        videoUrl: dq.videoUrl,
      })
    }

    // اسکلت مراحل بعدی — مدیریت از پنل ادمین پر/ویرایش می‌شوند
    for (const s of demoSkeletonStages) {
      createStage({ order: s.order, icon: s.icon, title: s.title, subtitle: '', passRatio: 0.5 })
    }

    db.exec('COMMIT')
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw e
  }
}

/* ------------------------------------------------------------------ */
/* تنظیمات — جدول کلید/مقدار meta                                     */
/* فقط همان یک کلید خوانده/نوشته می‌شود؛ هیچ سطر دیگری دست نمی‌خورد.   */
/* ------------------------------------------------------------------ */

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as unknown as
    | { value: string }
    | undefined
  return row ? row.value : null
}

export function setSetting(key: string, value: string): void {
  // upsert روی یک کلید — بقیهٔ کلیدها دست‌نخورده می‌مانند
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value)
}

/* ------------------------------------------------------------------ */
/* جدول برترین‌ها — جدول تازه؛ فقط ردیف‌های خودِ همین جدول نوشته می‌شوند */
/* ------------------------------------------------------------------ */

interface DbLeaderboardRow {
  id: number
  username: string
  username_key: string
  first_name: string
  last_name: string
  sex: string
  age: number
  score: number
  total: number
  first_try_correct: number
  second_try_correct: number
  mistakes: number
  timed_out: number
  attempts: number
  finished_at: string
  created_at: string
  updated_at: string
  rank_pos?: number
}

function rowToLeaderboardEntry(row: DbLeaderboardRow): LeaderboardEntry {
  return {
    rank: Number(row.rank_pos ?? 0),
    username: row.username,
    score: Number(row.score),
    total: Number(row.total),
    firstTryCorrect: Number(row.first_try_correct),
    secondTryCorrect: Number(row.second_try_correct),
    mistakes: Number(row.mistakes),
    timedOut: Number(row.timed_out),
    attempts: Number(row.attempts),
    finishedAt: row.finished_at,
  }
}

const LEADERBOARD_ORDER = `score DESC, first_try_correct DESC, finished_at ASC, id ASC`

/**
 * ثبت یا به‌روزرسانی ردیف یک نام کاربری.
 * هر نام کاربری فقط یک ردیف دارد؛ بهترین امتیاز (و آمار همان اجرا) نگه
 * داشته می‌شود و تعداد تلاش‌ها بالا می‌رود. داخل تراکنش انجام می‌شود و
 * فقط جدول تازهٔ leaderboard را تغییر می‌دهد.
 */
export function upsertLeaderboard(input: LeaderboardInput): LeaderboardEntry {
  const username = input.username.trim()
  const usernameKey = usernameKeyOf(username)
  const score = computeGlobalScore(input.overall)
  const now = new Date().toISOString()

  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db
      .prepare('SELECT * FROM leaderboard WHERE username_key = ?')
      .get(usernameKey) as unknown as DbLeaderboardRow | undefined

    let id: number
    if (!existing) {
      const res = db
        .prepare(
          `INSERT INTO leaderboard
             (username, username_key, first_name, last_name, sex, age,
              score, total, first_try_correct, second_try_correct, mistakes, timed_out,
              attempts, finished_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          username,
          usernameKey,
          input.firstName,
          input.lastName,
          input.sex,
          input.age,
          score,
          input.overall.total,
          input.overall.firstTryCorrect,
          input.overall.secondTryCorrect,
          input.overall.mistakes,
          input.overall.timedOut,
          now,
          now,
          now,
        )
      id = Number(res.lastInsertRowid)
    } else {
      id = existing.id
      const better =
        score > existing.score ||
        (score === existing.score &&
          input.overall.firstTryCorrect > existing.first_try_correct)
      if (better) {
        db.prepare(
          `UPDATE leaderboard
           SET username = ?, first_name = ?, last_name = ?, sex = ?, age = ?,
               score = ?, total = ?, first_try_correct = ?, second_try_correct = ?,
               mistakes = ?, timed_out = ?, attempts = attempts + 1,
               finished_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          username,
          input.firstName,
          input.lastName,
          input.sex,
          input.age,
          score,
          input.overall.total,
          input.overall.firstTryCorrect,
          input.overall.secondTryCorrect,
          input.overall.mistakes,
          input.overall.timedOut,
          now,
          now,
          id,
        )
      } else {
        // امتیاز بهتر نشده: فقط مشخصات و شمار تلاش‌ها به‌روز می‌شوند
        db.prepare(
          `UPDATE leaderboard
           SET username = ?, first_name = ?, last_name = ?, sex = ?, age = ?,
               attempts = attempts + 1, updated_at = ?
           WHERE id = ?`,
        ).run(
          username,
          input.firstName,
          input.lastName,
          input.sex,
          input.age,
          now,
          id,
        )
      }
    }

    const ranked = db
      .prepare(
        `SELECT * FROM (
           SELECT leaderboard.*,
                  ROW_NUMBER() OVER (ORDER BY ${LEADERBOARD_ORDER}) AS rank_pos
           FROM leaderboard
         ) WHERE id = ?`,
      )
      .get(id) as unknown as DbLeaderboardRow
    db.exec('COMMIT')
    return rowToLeaderboardEntry(ranked)
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw error
  }
}

export function listLeaderboard(limit: number): LeaderboardEntry[] {
  const max = clampLeaderboardLimit(limit)
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT leaderboard.*,
                ROW_NUMBER() OVER (ORDER BY ${LEADERBOARD_ORDER}) AS rank_pos
         FROM leaderboard
       )
       ORDER BY ${LEADERBOARD_ORDER}
       LIMIT ?`,
    )
    .all(max) as unknown as DbLeaderboardRow[]
  return rows.map(rowToLeaderboardEntry)
}

seedIfEmpty()
