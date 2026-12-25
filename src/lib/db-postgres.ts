import { neon } from '@neondatabase/serverless'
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
/* بک‌اند PostgreSQL — برای Vercel با Neon                             */
/* وقتی متغیر محیطی DATABASE_URL تنظیم باشد انتخاب می‌شود.            */
/* رابط: یکسان با بک‌اند SQLite ولی async (درایور serverless/HTTP).   */
/* تصاویر به‌صورت base64 داخل جدول uploads ذخیره می‌شوند.              */
/* ------------------------------------------------------------------ */

const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) {
  throw new Error('db-postgres: DATABASE_URL تنظیم نشده است')
}

const neonSql = neon(DATABASE_URL)

/** اجرای کوئری با پارامترهای شماره‌دار $1, $2, … */
async function q<R extends object = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<R[]> {
  return (await neonSql.query(text, params)) as unknown as R[]
}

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
    id: Number(row.id),
    stageId: Number(row.stage_id),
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
    id: Number(row.id),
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
/* طرح اولیه (schema)                                                  */
/* ------------------------------------------------------------------ */

const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS stages (
     id         BIGSERIAL PRIMARY KEY,
     "order"    INTEGER NOT NULL DEFAULT 1,
     icon       TEXT    NOT NULL DEFAULT '📘',
     title      TEXT    NOT NULL,
     subtitle   TEXT    NOT NULL DEFAULT '',
     pass_ratio DOUBLE PRECISION NOT NULL DEFAULT 0.5,
     review_image   TEXT    NOT NULL DEFAULT '',
     review_image_2 TEXT    NOT NULL DEFAULT '',
     review_text    TEXT    NOT NULL DEFAULT '',
     review_seconds INTEGER NOT NULL DEFAULT 120
   )`,
  `CREATE TABLE IF NOT EXISTS questions (
     id            BIGSERIAL PRIMARY KEY,
     stage_id      BIGINT NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
     prompt        TEXT   NOT NULL,
     explanation   TEXT   NOT NULL DEFAULT '',
     explanation_mode TEXT NOT NULL DEFAULT 'always',
     image         TEXT   NOT NULL DEFAULT '',
     image_width   INTEGER NOT NULL DEFAULT 0,
     image_height  INTEGER NOT NULL DEFAULT 0,
      zones         TEXT   NOT NULL DEFAULT '[]',
      labels        TEXT   NOT NULL DEFAULT '[]',
      image_texts   TEXT   NOT NULL DEFAULT '[]',
      type          TEXT   NOT NULL DEFAULT 'image',
     options       TEXT   NOT NULL DEFAULT '[]',
     correct_index INTEGER NOT NULL DEFAULT -1,
     video_url     TEXT   NOT NULL DEFAULT '',
     sort          INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS idx_questions_stage ON questions(stage_id)`,
  `CREATE TABLE IF NOT EXISTS uploads (
     id           BIGSERIAL PRIMARY KEY,
     data         TEXT NOT NULL, -- تصویر به‌صورت base64
     content_type TEXT NOT NULL DEFAULT 'image/jpeg',
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS meta (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  // جدول کاملاً تازهٔ برترین‌ها — هیچ جدول/سطر موجودی تغییر نمی‌کند.
  `CREATE TABLE IF NOT EXISTS leaderboard (
     id                 BIGSERIAL PRIMARY KEY,
     username           TEXT    NOT NULL,
     username_key       TEXT    NOT NULL UNIQUE,
     first_name         TEXT    NOT NULL DEFAULT '',
     last_name          TEXT    NOT NULL DEFAULT '',
     sex                TEXT    NOT NULL DEFAULT '',
     age                INTEGER NOT NULL DEFAULT 0,
     score              INTEGER NOT NULL DEFAULT 0,
     total              INTEGER NOT NULL DEFAULT 0,
     first_try_correct  INTEGER NOT NULL DEFAULT 0,
     second_try_correct INTEGER NOT NULL DEFAULT 0,
     mistakes           INTEGER NOT NULL DEFAULT 0,
     timed_out          INTEGER NOT NULL DEFAULT 0,
     attempts           INTEGER NOT NULL DEFAULT 1,
     finished_at        TEXT    NOT NULL,
     created_at         TEXT    NOT NULL,
     updated_at         TEXT    NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
     ON leaderboard(score DESC, first_try_correct DESC, finished_at ASC, id ASC)`,
]

async function ensureSchema(): Promise<void> {
  for (const ddl of DDL) await q(ddl)
  // ارتقای دیتابیس‌های قدیمی: ستون‌های انواع جدید سؤال
  const alters = [
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'image'`,
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS options TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS correct_index INTEGER NOT NULL DEFAULT -1`,
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT ''`,
    // برچسب‌های روی تصویر — افزودن ستون، بدون دست‌زدن به دادهٔ موجود
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS labels TEXT NOT NULL DEFAULT '[]'`,
    // متن ثابت روی تصویر — فقط یک ستون JSON خالی به سؤال‌های موجود اضافه می‌شود
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_texts TEXT NOT NULL DEFAULT '[]'`,
    // زمان نمایش توضیح آموزشی — پیش‌فرض «همیشه» = رفتار قبلی، بدون تغییر داده
    `ALTER TABLE questions ADD COLUMN IF NOT EXISTS explanation_mode TEXT NOT NULL DEFAULT 'always'`,
    // بازبینی پایان مرحله — ستون‌های تازه با مقدار پیش‌فرض خالی/۱۲۰ ثانیه.
    // مرحله‌های موجود بازبینی ندارند، پس رفتار بازی تا وقتی ادمین چیزی
    // نگذارد هیچ تغییری نمی‌کند. هیچ سطری بازنویسی یا پاک نمی‌شود.
    `ALTER TABLE stages ADD COLUMN IF NOT EXISTS review_image TEXT NOT NULL DEFAULT ''`,
    // تصویر دوم بازبینی — کنار تصویر اول نمایش داده می‌شود (حداکثر دو تصویر)
    `ALTER TABLE stages ADD COLUMN IF NOT EXISTS review_image_2 TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE stages ADD COLUMN IF NOT EXISTS review_text TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE stages ADD COLUMN IF NOT EXISTS review_seconds INTEGER NOT NULL DEFAULT 120`,
  ]
  // IF NOT EXISTS تکرار را بی‌خطر می‌کند؛ خطای واقعی migration نباید پنهان شود.
  for (const alter of alters) await q(alter)
}

/* ------------------------------------------------------------------ */
/* seed — یک‌بار، با قفل مشاوره‌ای تا بین چند instance رقابت نشود     */
/* ------------------------------------------------------------------ */

async function seedIfEmpty(): Promise<void> {
  await q('BEGIN')
  try {
    // قفل تراکنشی: هم‌زمان فقط یک فرایند می‌تواند seed کند
    await q('SELECT pg_advisory_xact_lock(7391442)')
    const flag = await q<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'seeded'",
    )
    if (flag.length === 0) {
      const saved = await saveUpload(demoImageBytes().toString('base64'), 'image/svg+xml')
      const stageRes = await q<{ id: number }>(
        `INSERT INTO stages ("order", icon, title, subtitle, pass_ratio)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [demoStage.order, demoStage.icon, demoStage.title, demoStage.subtitle, demoStage.passRatio],
      )
      const stageId = Number(stageRes[0].id)
      for (const dq of demoStage.questions) {
        await q(
          `INSERT INTO questions
             (stage_id, prompt, explanation, image, image_width, image_height, zones,
              labels, type, options, correct_index, video_url, sort)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            stageId,
            dq.prompt,
            dq.explanation,
            dq.type === 'image' || !dq.type ? saved.path : '',
            dq.type === 'image' || !dq.type ? 300 : 0,
            dq.type === 'image' || !dq.type ? 360 : 0,
            JSON.stringify(dq.zones),
            serializeLabels(dq.labels),
            dq.type ?? 'image',
            JSON.stringify(dq.options ?? []),
            dq.correctIndex ?? -1,
            dq.videoUrl ?? '',
            0,
          ],
        )
      }
      for (const s of demoSkeletonStages) {
        await q(
          `INSERT INTO stages ("order", icon, title, subtitle, pass_ratio) VALUES ($1, $2, $3, '', 0.5)`,
          [s.order, s.icon, s.title],
        )
      }
      await q("INSERT INTO meta (key, value) VALUES ('seeded', '1')")
    }
    await q('COMMIT')
  } catch (e) {
    try {
      await q('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw e
  }
}

let readyPromise: Promise<void> | null = null

/** یک‌بار: ساخت schema + seed در صورت خالی بودن */
export function ensureReady(): Promise<void> {
  readyPromise ??= (async () => {
    await ensureSchema()
    await seedIfEmpty()
  })()
  return readyPromise
}

/* ------------------------------------------------------------------ */
/* کوئری‌ها                                                           */
/* ------------------------------------------------------------------ */

export async function listStages(): Promise<Stage[]> {
  // یک snapshot مشترک: هنگام انتقال، هیچ سؤال موقتاً از پاسخ API گم یا دوبار دیده نمی‌شود.
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(`SELECT * FROM stages ORDER BY "order", id`),
      txn.query(`SELECT * FROM questions ORDER BY stage_id, sort, id`),
    ],
    { isolationLevel: 'RepeatableRead', readOnly: true },
  )
  const [stageRows, questionRows] = result as unknown as [DbStageRow[], DbQuestionRow[]]
  const byStage = new Map<number, Question[]>()
  for (const row of questionRows) {
    const stageId = Number(row.stage_id)
    const questions = byStage.get(stageId) ?? []
    questions.push(rowToQuestion(row))
    byStage.set(stageId, questions)
  }
  return stageRows.map((row) => ({
    ...rowToStage(row),
    questions: byStage.get(Number(row.id)) ?? [],
  }))
}

export async function getStage(stageId: number): Promise<Stage | null> {
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(`SELECT * FROM stages WHERE id = $1`, [stageId]),
      txn.query(`SELECT * FROM questions WHERE stage_id = $1 ORDER BY sort, id`, [stageId]),
    ],
    { isolationLevel: 'RepeatableRead', readOnly: true },
  )
  const [rows, qRows] = result as unknown as [DbStageRow[], DbQuestionRow[]]
  if (rows.length === 0) return null
  const sr = rows[0]
  return { ...rowToStage(sr), questions: qRows.map(rowToQuestion) }
}

export async function getQuestion(questionId: number): Promise<Question | null> {
  const rows = await q<DbQuestionRow>(`SELECT * FROM questions WHERE id = $1`, [questionId])
  return rows.length > 0 ? rowToQuestion(rows[0]) : null
}

export async function createStage(input: {
  order: number
  icon: string
  title: string
  subtitle: string
  passRatio: number
  reviewImage?: string
  reviewImage2?: string
  reviewText?: string
  reviewSeconds?: number
}): Promise<number> {
  const rows = await q<{ id: number }>(
    `INSERT INTO stages ("order", icon, title, subtitle, pass_ratio,
       review_image, review_image_2, review_text, review_seconds)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      input.order,
      input.icon,
      input.title,
      input.subtitle,
      input.passRatio,
      input.reviewImage ?? '',
      input.reviewImage2 ?? '',
      input.reviewText ?? '',
      input.reviewSeconds ?? DEFAULT_REVIEW_SECONDS,
    ],
  )
  return Number(rows[0].id)
}

export async function updateStage(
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
): Promise<void> {
  const prev = await getStage(stageId)
  await q(
    `UPDATE stages SET "order" = $1, icon = $2, title = $3, subtitle = $4, pass_ratio = $5,
       review_image = $6, review_image_2 = $7, review_text = $8, review_seconds = $9
     WHERE id = $10`,
    [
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
    ],
  )
  // تصویرهای بازبینیِ قبلی اگر دیگر جایی استفاده نمی‌شوند، پاک شوند
  const kept = new Set([input.reviewImage ?? '', input.reviewImage2 ?? ''])
  if (prev) await deleteUnusedReviewImages([prev.reviewImage, prev.reviewImage2], kept)
}

/**
 * همهٔ سؤال‌های مبدأ را در یک تراکنش اتمیک به انتهای مقصد می‌برد.
 * فقط stage_id و sort تغییر می‌کنند؛ تمام محتوای سؤال و تصویرها دست‌نخورده‌اند.
 */
export async function transferStageQuestions(
  sourceStageId: number,
  targetStageId: number,
  expectedSourceCount: number,
): Promise<{ moved: number; sourceQuestionCount: number; targetQuestionCount: number }> {
  if (sourceStageId === targetStageId) {
    return { moved: 0, sourceQuestionCount: expectedSourceCount, targetQuestionCount: 0 }
  }

  // قفل مرحله‌ها انتقال‌های هم‌زمان و حذف هم‌زمان را سری می‌کند. هر سه دستور در
  // یک transaction واقعی Neon اجرا می‌شوند و دستور دوم snapshot تازه‌ای دارد.
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(
        `SELECT id FROM stages WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`,
        [sourceStageId, targetStageId],
      ),
      txn.query(
        `WITH locked_source AS MATERIALIZED (
           SELECT id, sort
           FROM questions
           WHERE stage_id = $1
           ORDER BY sort, id
           FOR UPDATE
         ), source_questions AS MATERIALIZED (
           SELECT id, ROW_NUMBER() OVER (ORDER BY sort, id) AS position
           FROM locked_source
         ), source_total AS (
           SELECT COUNT(*) AS count FROM source_questions
         ), target_position AS (
           SELECT COALESCE(MAX(sort), 0) AS max_sort
           FROM questions
           WHERE stage_id = $2
         )
         UPDATE questions AS question
         SET stage_id = $2,
             sort = target_position.max_sort + source_questions.position
         FROM source_questions CROSS JOIN target_position
         WHERE question.id = source_questions.id
           AND question.stage_id = $1
           AND (SELECT count FROM source_total) = $3
           AND (SELECT COUNT(*) FROM stages WHERE id IN ($1, $2)) = 2
         RETURNING question.id`,
        [sourceStageId, targetStageId, expectedSourceCount],
      ),
      txn.query(
        `SELECT
           COUNT(*) FILTER (WHERE stage_id = $1) AS source_count,
           COUNT(*) FILTER (WHERE stage_id = $2) AS target_count
         FROM questions
         WHERE stage_id IN ($1, $2)`,
        [sourceStageId, targetStageId],
      ),
    ],
    { isolationLevel: 'ReadCommitted' },
  )
  const [lockedStages, movedRows, counts] = result as unknown as [
    Array<{ id: number }>,
    Array<{ id: number }>,
    Array<{ source_count: number; target_count: number }>,
  ]
  const count = counts[0]
  return {
    moved: lockedStages.length === 2 ? movedRows.length : 0,
    sourceQuestionCount: Number(count?.source_count ?? 0),
    targetQuestionCount: Number(count?.target_count ?? 0),
  }
}

/** مرحلهٔ دارای سؤال هرگز حذف نمی‌شود؛ ابتدا باید سؤال‌ها منتقل/حذف شوند. */
export async function deleteStage(stageId: number): Promise<boolean> {
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(
        `SELECT review_image, review_image_2 FROM stages WHERE id = $1 FOR UPDATE`,
        [stageId],
      ),
      txn.query(
        `DELETE FROM stages AS stage
         WHERE stage.id = $1
           AND NOT EXISTS (SELECT 1 FROM questions WHERE stage_id = stage.id)
         RETURNING stage.id`,
        [stageId],
      ),
    ],
    { isolationLevel: 'ReadCommitted' },
  )
  const [stageRows, deleted] = result as unknown as [
    Array<{ review_image: string; review_image_2: string }>,
    Array<{ id: number }>,
  ]
  if (deleted.length === 0) return false
  const row = stageRows[0]
  if (row) await deleteUnusedReviewImages([row.review_image, row.review_image_2])
  return true
}

export async function createQuestion(input: {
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
}): Promise<number> {
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(`SELECT id FROM stages WHERE id = $1 FOR UPDATE`, [input.stageId]),
      txn.query(
        `INSERT INTO questions
           (stage_id, prompt, explanation, explanation_mode, image, image_width, image_height,
            zones, labels, image_texts, type, options, correct_index, video_url, sort)
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
           COALESCE($15::integer, (
             SELECT COALESCE(MAX(existing.sort), 0) + 1
             FROM questions AS existing
             WHERE existing.stage_id = $1
           ))
         ) RETURNING id`,
        [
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
        ],
      ),
    ],
    { isolationLevel: 'ReadCommitted' },
  )
  const rows = result[1] as unknown as Array<{ id: number }>
  return Number(rows[0].id)
}

export async function updateQuestion(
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
): Promise<boolean> {
  const previousStageId = prev?.stageId ?? input.stageId
  const result = await neonSql.transaction(
    (txn) => [
      txn.query(
        `SELECT id FROM stages WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`,
        [previousStageId, input.stageId],
      ),
      txn.query(
        `UPDATE questions AS question
         SET stage_id = $1,
             sort = CASE
               WHEN question.stage_id <> $1 THEN (
                 SELECT COALESCE(MAX(existing.sort), 0) + 1
                 FROM questions AS existing
                 WHERE existing.stage_id = $1
               )
               ELSE question.sort
             END,
             prompt = $2, explanation = $3, explanation_mode = $4, image = $5,
             image_width = $6, image_height = $7, zones = $8, labels = $9,
             image_texts = $10, type = $11, options = $12, correct_index = $13,
             video_url = $14
         WHERE question.id = $15 AND question.stage_id = $16
         RETURNING question.id`,
        [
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
        ],
      ),
    ],
    { isolationLevel: 'ReadCommitted' },
  )
  const updated = result[1] as unknown as Array<{ id: number }>
  if (updated.length === 0) return false
  if (prev && prev.image !== input.image) await deleteUploadIfUnreferenced(prev.image)
  return true
}

export async function deleteQuestion(questionId: number): Promise<void> {
  const rows = await q<{ image: string }>(`SELECT image FROM questions WHERE id = $1`, [questionId])
  if (rows.length === 0) return
  await q(`DELETE FROM questions WHERE id = $1`, [questionId])
  await deleteUploadIfUnreferenced(rows[0].image)
}

/* ------------------------------------------------------------------ */
/* تصویر (ذخیره در دیتابیس)                                            */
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

export async function deleteUploadedImage(imagePath: string): Promise<void> {
  const id = parseUploadId(imagePath)
  if (id === null) return
  await q(`DELETE FROM uploads WHERE id = $1`, [id])
}

/**
 * پاک‌کردن تصویر فقط اگر هیچ سؤال و هیچ بازبینیِ مرحله‌ای به آن ارجاع نداشته
 * باشد. برای تصویر بازبینی از این استفاده می‌کنیم تا هرگز تصویری که هنوز
 * جایی استفاده می‌شود پاک نشود.
 */
async function deleteUploadIfUnreferenced(imagePath: string): Promise<void> {
  const id = parseUploadId(imagePath)
  if (id === null) return
  const used = await q<{ one: number }>(
    `SELECT 1 AS one FROM questions WHERE image = $1
     UNION ALL
     SELECT 1 AS one FROM stages WHERE review_image = $1
     UNION ALL
     SELECT 1 AS one FROM stages WHERE review_image_2 = $1
     LIMIT 1`,
    [imagePath],
  )
  if (used.length === 0) await deleteUploadedImage(imagePath)
}

/**
 * پاک‌کردن تصویرهای بازبینیِ کنارگذاشته‌شده. تصویری که هنوز در یکی از جای‌های
 * همان مرحله مانده (`kept`) دست‌نخورده می‌ماند.
 */
async function deleteUnusedReviewImages(
  previous: Array<string | null | undefined>,
  kept: Set<string> = new Set(),
): Promise<void> {
  const candidates = new Set(previous.filter((p): p is string => !!p && !kept.has(p)))
  for (const path of candidates) await deleteUploadIfUnreferenced(path)
}

export async function saveUpload(dataBase64: string, contentType: string): Promise<SavedUpload> {
  const rows = await q<{ id: number }>(
    `INSERT INTO uploads (data, content_type) VALUES ($1, $2) RETURNING id`,
    [dataBase64, contentType],
  )
  const id = Number(rows[0].id)
  return { id, data: dataBase64, contentType, path: `/api/uploads/${id}` }
}

export async function getUpload(uploadId: number): Promise<StoredUpload | null> {
  const rows = await q<{ id: number; data: string; content_type: string }>(
    `SELECT id, data, content_type FROM uploads WHERE id = $1`,
    [uploadId],
  )
  return rows.length > 0
    ? { id: Number(rows[0].id), data: rows[0].data, contentType: rows[0].content_type }
    : null
}

/* ------------------------------------------------------------------ */
/* تنظیمات — جدول کلید/مقدار meta                                     */
/*                                                                     */
/* فقط همان یک کلید خوانده/نوشته می‌شود؛ هیچ جدول یا سطر دیگری دست     */
/* نمی‌خورد و مقدار پیش‌فرضی هم تحمیل نمی‌شود تا رفتار فعلی حفظ شود.   */
/* ------------------------------------------------------------------ */

export async function getSetting(key: string): Promise<string | null> {
  const rows = await q<{ value: string }>(`SELECT value FROM meta WHERE key = $1`, [key])
  return rows.length > 0 ? rows[0].value : null
}

export async function setSetting(key: string, value: string): Promise<void> {
  // upsert روی یک کلید — بقیهٔ کلیدها (مثل seeded) دست‌نخورده می‌مانند
  await q(
    `INSERT INTO meta (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value],
  )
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
  rank_pos?: number | string
}

const LEADERBOARD_ORDER = `score DESC, first_try_correct DESC, finished_at ASC, id ASC`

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

/**
 * ثبت یا به‌روزرسانی اتمیک ردیف یک نام کاربری (ON CONFLICT روی username_key).
 * بهترین امتیاز نگه داشته می‌شود؛ تعداد تلاش‌ها بالا می‌رود.
 */
export async function upsertLeaderboard(input: LeaderboardInput): Promise<LeaderboardEntry> {
  const username = input.username.trim()
  const usernameKey = usernameKeyOf(username)
  const score = computeGlobalScore(input.overall)
  const now = new Date().toISOString()

  const better = `(EXCLUDED.score > leaderboard.score OR (EXCLUDED.score = leaderboard.score AND EXCLUDED.first_try_correct > leaderboard.first_try_correct))`

  const rows = await q<{ id: number }>(
    `INSERT INTO leaderboard
       (username, username_key, first_name, last_name, sex, age,
        score, total, first_try_correct, second_try_correct, mistakes, timed_out,
        attempts, finished_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13, $14, $15)
     ON CONFLICT (username_key) DO UPDATE SET
       username = EXCLUDED.username,
       first_name = EXCLUDED.first_name,
       last_name = EXCLUDED.last_name,
       sex = EXCLUDED.sex,
       age = EXCLUDED.age,
       attempts = leaderboard.attempts + 1,
       score = CASE WHEN ${better} THEN EXCLUDED.score ELSE leaderboard.score END,
       total = CASE WHEN ${better} THEN EXCLUDED.total ELSE leaderboard.total END,
       first_try_correct = CASE WHEN ${better} THEN EXCLUDED.first_try_correct ELSE leaderboard.first_try_correct END,
       second_try_correct = CASE WHEN ${better} THEN EXCLUDED.second_try_correct ELSE leaderboard.second_try_correct END,
       mistakes = CASE WHEN ${better} THEN EXCLUDED.mistakes ELSE leaderboard.mistakes END,
       timed_out = CASE WHEN ${better} THEN EXCLUDED.timed_out ELSE leaderboard.timed_out END,
       finished_at = CASE WHEN ${better} THEN EXCLUDED.finished_at ELSE leaderboard.finished_at END,
       updated_at = EXCLUDED.updated_at
     RETURNING id`,
    [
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
    ],
  )
  const id = Number(rows[0].id)

  const ranked = await q<DbLeaderboardRow>(
    `SELECT * FROM (
       SELECT leaderboard.*,
              ROW_NUMBER() OVER (ORDER BY ${LEADERBOARD_ORDER}) AS rank_pos
       FROM leaderboard
     ) ranked
     WHERE id = $1`,
    [id],
  )
  return rowToLeaderboardEntry(ranked[0])
}

export async function listLeaderboard(limit: number): Promise<LeaderboardEntry[]> {
  const max = clampLeaderboardLimit(limit)
  const rows = await q<DbLeaderboardRow>(
    `SELECT * FROM (
       SELECT leaderboard.*,
              ROW_NUMBER() OVER (ORDER BY ${LEADERBOARD_ORDER}) AS rank_pos
       FROM leaderboard
     ) ranked
     ORDER BY ${LEADERBOARD_ORDER}
     LIMIT $1`,
    [max],
  )
  return rows.map(rowToLeaderboardEntry)
}
