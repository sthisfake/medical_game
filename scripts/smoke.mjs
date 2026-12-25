/* Smoke test برای پنل مدیریت و API — بدون وابستگی خارجی */
import fs from 'node:fs'

const base = process.env.SMOKE_BASE ?? 'http://localhost:3000'
const results = []

const check = (name, ok, detail) =>
  results.push([detail === undefined ? name : `${name} — ${detail}`, ok])

// اعتبارنامهٔ پنل مدیریت (پیش‌فرض admin/admin — قابل تغییر با متغیرهای محیطی)
const ADMIN_USER = process.env.ADMIN_USER ?? 'admin'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin'
const authHeader = `Basic ${Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64')}`

async function json(url, init) {
  const headers = new Headers(init?.headers)
  if (init?.body) headers.set('Content-Type', 'application/json')
  // اعتبارنامه همیشه فرستاده می‌شود: مسیرهای عمومی با fetch خام آزموده می‌شوند
  headers.set('Authorization', authHeader)
  const res = await fetch(base + url, { ...init, headers, redirect: 'follow' })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}: ${String(text).slice(0, 200)}`)
  return data
}

/** نشانی گیرندهٔ نتیجه پیش از آزمون — برای بازگرداندن دقیق در پایان */
let originalNotifyEmail = null

try {
  // 0) محافظت از پنل مدیریت و تغییرات داده
  const adminNoAuth = await fetch(base + '/admin', { redirect: 'manual' })
  check('admin page requires auth (401)', adminNoAuth.status === 401)
  const adminWithAuth = await fetch(base + '/admin', { headers: { Authorization: authHeader } })
  check('admin page opens with auth (200)', adminWithAuth.status === 200)
  const writeNoAuth = await fetch(base + '/api/stages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'smoke-unauthorized' }),
  })
  check('write API blocked without auth (401)', writeNoAuth.status === 401)
  const readPublic = await fetch(base + '/api/stages')
  check('read API stays public (200)', readPublic.status === 200)

  // 1) ساختار دادهٔ موجود (ممکن است محتوای واقعی جای دادهٔ نمونه را گرفته باشد)
  const all = await json('/api/stages')
  const stage1 = all.stages.find((s) => s.id === 1)
  check('database has stages', all.stages.length > 0, `${all.stages.length} stages`)
  check(
    'stage 1 has questions with zones',
    !!stage1 && stage1.questions.length > 0 && stage1.questions.some((q) => q.zones.length > 0),
  )
  const existing = all.stages.flatMap((s) => s.questions)
  const mcqQ = existing.find((q) => q.type === 'mcq')
  const vidQ = existing.find((q) => q.type === 'video')
  check(
    'existing mcq questions are well-formed',
    !mcqQ || (mcqQ.correctIndex >= 0 && mcqQ.options.length >= 3),
  )
  check(
    'existing video questions are well-formed',
    !vidQ || (!!vidQ.videoUrl && vidQ.options.length >= 3),
  )
  // ستون تازهٔ زمان نمایش توضیح: دادهٔ قدیمی باید «همیشه» بماند (بدون تغییر رفتار)
  const badMode = existing.filter(
    (q) => q.explanationMode !== 'always' && q.explanationMode !== 'after',
  )
  check(
    'every question has a valid explanation mode',
    existing.length > 0 && badMode.length === 0,
    badMode.length ? `${badMode.length} سؤال نامعتبر` : `${existing.length} سؤال`,
  )
  check(
    'existing questions default to «always» (behaviour unchanged)',
    existing.every((q) => q.explanationMode === 'always'),
  )
  check(
    'existing questions receive an empty/valid fixed-text list without data loss',
    existing.every((q) => Array.isArray(q.imageTexts)),
  )
  console.log(
    `— محتوا: ${all.stages.length} مرحله، ${existing.length} سؤال ` +
      `(mcq: ${existing.filter((q) => q.type === 'mcq').length}، ` +
      `video: ${existing.filter((q) => q.type === 'video').length})`,
  )

  // 2) آپلود تصویر (multipart)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
  const uploadPng = async (fileName) => {
    const fd = new FormData()
    fd.append('file', new Blob([png], { type: 'image/png' }), fileName)
    const res = await fetch(base + '/api/upload', {
      method: 'POST',
      body: fd,
      headers: { Authorization: authHeader },
    })
    return { status: res.status, body: await res.json() }
  }
  const upRes = await uploadPng('smoke.png')
  const up = upRes.body
  check('upload image', upRes.status === 200 && up.ok === true && /^\/api\/uploads\/\d+$/.test(up.path))

  // سرو تصویر از دیتابیس
  const imgRes = await fetch(base + up.path)
  const imgType = imgRes.headers.get('content-type') ?? ''
  check('serve uploaded image', imgRes.status === 200 && imgType.startsWith('image/png'))

  // 3) ساخت مرحله
  const stage = await json('/api/stages', {
    method: 'POST',
    body: JSON.stringify({ order: 9, icon: 'T', title: 'Smoke Test Stage', subtitle: '', passRatio: 0.5 }),
  })
  check('create stage', stage.ok === true && stage.id > 0)

  // 3b) بازبینی پایان مرحله — تا دو تصویر، متن و مدت زمان
  const freshStage = (await json(`/api/stages/${stage.id}`)).stage
  check(
    'a new stage has an empty review with the default time',
    freshStage.reviewImage === '' &&
      freshStage.reviewImage2 === '' &&
      freshStage.reviewText === '' &&
      freshStage.reviewSeconds === 120,
    JSON.stringify({
      img: freshStage.reviewImage,
      img2: freshStage.reviewImage2,
      txt: freshStage.reviewText,
      sec: freshStage.reviewSeconds,
    }),
  )

  const putStage = (extra) =>
    json(`/api/stages/${stage.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        order: 9,
        icon: 'T',
        title: 'Smoke Test Stage',
        subtitle: '',
        passRatio: 0.5,
        reviewImage: '',
        reviewImage2: '',
        reviewText: '',
        reviewSeconds: 120,
        ...extra,
      }),
    })

  const up2 = (await uploadPng('smoke-2.png')).body
  // تصویر اختصاصی برای جای اول بازبینی — تا با تصویر مشترکِ سؤال‌ها قاطی نشود
  const up3 = (await uploadPng('smoke-3.png')).body

  await putStage({
    reviewImage: up3.path,
    reviewImage2: up2.path,
    reviewText: 'خط اول\nخط دوم',
    reviewSeconds: 45,
  })
  const withReview = (await json(`/api/stages/${stage.id}`)).stage
  check(
    'both review images, text and seconds round-trip',
    withReview.reviewImage === up3.path &&
      withReview.reviewImage2 === up2.path &&
      withReview.reviewText === 'خط اول\nخط دوم' &&
      withReview.reviewSeconds === 45,
    JSON.stringify({
      img: withReview.reviewImage,
      img2: withReview.reviewImage2,
      txt: withReview.reviewText,
      sec: withReview.reviewSeconds,
    }),
  )

  // فقط تصویر دوم (جای اول خالی) هم باید درست بماند
  await putStage({ reviewImage2: up2.path })
  const onlySecond = (await json(`/api/stages/${stage.id}`)).stage
  check(
    'the second image can be used on its own',
    onlySecond.reviewImage === '' && onlySecond.reviewImage2 === up2.path,
    JSON.stringify({ img: onlySecond.reviewImage, img2: onlySecond.reviewImage2 }),
  )

  // یک تصویر (بدون جای دوم)
  await putStage({ reviewImage: up3.path })
  const onlyFirst = (await json(`/api/stages/${stage.id}`)).stage
  check(
    'a single review image still works',
    onlyFirst.reviewImage === up3.path && onlyFirst.reviewImage2 === '',
    JSON.stringify({ img: onlyFirst.reviewImage, img2: onlyFirst.reviewImage2 }),
  )

  // مدت زمان خیلی بزرگ به سقف محدود می‌شود
  await putStage({ reviewSeconds: 99999 })
  const clamped = (await json(`/api/stages/${stage.id}`)).stage
  check('review seconds are clamped to the maximum', clamped.reviewSeconds === 900, `${clamped.reviewSeconds}`)

  // مقدار نامعتبر → مقدار پیش‌فرض
  await putStage({ reviewSeconds: 'not-a-number' })
  const fallback = (await json(`/api/stages/${stage.id}`)).stage
  check(
    'invalid review seconds fall back to the default',
    fallback.reviewSeconds === 120,
    `${fallback.reviewSeconds}`,
  )
  check(
    'clearing the review empties both images and the text',
    fallback.reviewImage === '' && fallback.reviewImage2 === '' && fallback.reviewText === '',
    JSON.stringify({ img: fallback.reviewImage, img2: fallback.reviewImage2, txt: fallback.reviewText }),
  )

  // 4) ساخت سؤال با دو گزینه: یکی پاسخِ درست، یکی نادرست
  const q1 = {
    stageId: stage.id,
    prompt: 'Smoke question?',
    explanation: 'expl',
    image: up.path,
    imageWidth: 1,
    imageHeight: 1,
    zones: [
      { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.1, correct: true },
      { kind: 'ellipse', cx: 0.2, cy: 0.2, rx: 0.1, ry: 0.1, correct: false },
    ],
  }
  const created = await json('/api/questions', { method: 'POST', body: JSON.stringify(q1) })
  check('create question', created.ok === true && created.id > 0)

  // 5) ویرایش سؤال: تبدیل ناحیه به چندضلعی + تغییر متن
  const q2 = {
    ...q1,
    prompt: 'Smoke question edited?',
    zones: [{ kind: 'polygon', points: [[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]], correct: true }],
  }
  const updated = await json(`/api/questions/${created.id}`, { method: 'PUT', body: JSON.stringify(q2) })
  check('update question', updated.ok === true)

  const detail = await json(`/api/stages/${stage.id}`)
  const got = detail.stage.questions[0]
  check('question reflected with polygon zone', got && got.prompt.includes('edited') && got.zones[0].kind === 'polygon')
  check('correct flag round-trips', got.zones[0].correct === true)

  // 6) سؤال چهارگزینه‌ای (mcq) — با تصویر نمایشی (غیرقابل کلیک)
  const mcq = await json('/api/questions', {
    method: 'POST',
    body: JSON.stringify({
      stageId: stage.id,
      prompt: 'Smoke mcq?',
      explanation: 'e',
      image: up.path,
      imageWidth: 1,
      imageHeight: 1,
      zones: [],
      type: 'mcq',
      options: ['a', 'b', 'c', 'd'],
      correctIndex: 2,
    }),
  })
  check('create mcq question', mcq.ok === true && mcq.id > 0)
  const mcqDetail = await json(`/api/questions/${mcq.id}`)
  check(
    'mcq round-trips options + correctIndex',
    mcqDetail.question.type === 'mcq' &&
      mcqDetail.question.options.length === 4 &&
      mcqDetail.question.correctIndex === 2,
  )
  check('mcq carries display image', mcqDetail.question.image === up.path)
  check('a question without fixed text defaults to an empty list', mcqDetail.question.imageTexts.length === 0)

  // 6b) برچسب‌های روی تصویر — ذخیره، خواندن، ویرایش و پاک‌کردن
  const withLabels = await json(`/api/questions/${mcq.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      stageId: stage.id,
      prompt: 'Smoke mcq?',
      explanation: 'e',
      image: up.path,
      imageWidth: 1,
      imageHeight: 1,
      zones: [],
      labels: [
        { text: 'عضلهٔ ماسِتر', x: 0.25, y: 0.4 },
        { text: 'فک پایین', x: 0.6, y: 0.75 },
      ],
      type: 'mcq',
      options: ['a', 'b', 'c', 'd'],
      correctIndex: 2,
    }),
  })
  check('update question with image labels', withLabels.ok === true)
  const labDetail = await json(`/api/questions/${mcq.id}`)
  check(
    'labels round-trip text + normalized coords',
    labDetail.question.labels.length === 2 &&
      labDetail.question.labels[0].text === 'عضلهٔ ماسِتر' &&
      labDetail.question.labels[1].x === 0.6 &&
      labDetail.question.labels[1].y === 0.75,
  )

  const dirty = await json(`/api/questions/${mcq.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      stageId: stage.id,
      prompt: 'Smoke mcq?',
      explanation: 'e',
      image: up.path,
      imageWidth: 1,
      imageHeight: 1,
      zones: [],
      // متن خالی و مختصات بیرون از بازه باید پاک‌سازی شوند
      labels: [
        { text: '  ', x: 0.2, y: 0.2 },
        { text: 'درست', x: 5, y: -3 },
        'not-an-object',
      ],
      type: 'mcq',
      options: ['a', 'b', 'c', 'd'],
      correctIndex: 2,
    }),
  })
  check('update with dirty labels', dirty.ok === true)
  const cleaned = await json(`/api/questions/${mcq.id}`)
  check(
    'dirty labels sanitized (empty dropped, coords clamped)',
    cleaned.question.labels.length === 1 &&
      cleaned.question.labels[0].text === 'درست' &&
      cleaned.question.labels[0].x === 1 &&
      cleaned.question.labels[0].y === 0,
  )

  // 6b-2) نشانهٔ «پاسخ درست» روی برچسب — همان برچسبی که در بازی سبز می‌شود
  const putLabels = (labels) =>
    json(`/api/questions/${mcq.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        stageId: stage.id,
        prompt: 'Smoke mcq?',
        explanation: 'e',
        image: up.path,
        imageWidth: 1,
        imageHeight: 1,
        zones: [],
        labels,
        type: 'mcq',
        options: ['a', 'b', 'c', 'd'],
        correctIndex: 2,
      }),
    })

  const flagged = await putLabels([
    { text: 'عضلهٔ ماسِتر', x: 0.25, y: 0.4, correct: true },
    { text: 'فک پایین', x: 0.6, y: 0.75 },
  ])
  check('save labels with a correct-answer flag', flagged.ok === true)
  const flaggedBack = await json(`/api/questions/${mcq.id}`)
  check(
    'correct flag round-trips on the marked label only',
    flaggedBack.question.labels.length === 2 &&
      flaggedBack.question.labels[0].correct === true &&
      !('correct' in flaggedBack.question.labels[1]),
  )

  // مقدار غیربولی نباید برچسب را سبز کند
  await putLabels([{ text: 'مشکوک', x: 0.1, y: 0.1, correct: 'yes' }])
  const notBoolean = await json(`/api/questions/${mcq.id}`)
  check(
    'a non-boolean flag is dropped (label stays normal)',
    notBoolean.question.labels.length === 1 && !('correct' in notBoolean.question.labels[0]),
  )

  // برداشتن نشانه باید کلید را کامل حذف کند (دادهٔ قدیمی دست‌نخورده بماند)
  await putLabels([{ text: 'عضلهٔ ماسِتر', x: 0.25, y: 0.4 }])
  const unflagged = await json(`/api/questions/${mcq.id}`)
  check(
    'removing the flag removes the key entirely',
    unflagged.question.labels.length === 1 && !('correct' in unflagged.question.labels[0]),
  )

  // 6b-3) متن ثابت روی تصویر — از برچسب جداست، با رنگ سیاه/سفید
  const putImageTexts = (imageTexts) =>
    json(`/api/questions/${mcq.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        stageId: stage.id,
        prompt: 'Smoke mcq?',
        explanation: 'e',
        image: up.path,
        imageWidth: 1,
        imageHeight: 1,
        zones: [],
        labels: [],
        imageTexts,
        type: 'mcq',
        options: ['a', 'b', 'c', 'd'],
        correctIndex: 2,
      }),
    })

  const fixedTextSaved = await putImageTexts([
    { text: 'متن سیاه', x: 0.25, y: 0.4, color: 'black' },
    { text: 'متن سفید', x: 0.75, y: 0.6, color: 'white' },
  ])
  check('save black/white fixed image text', fixedTextSaved.ok === true)
  const fixedTextBack = await json(`/api/questions/${mcq.id}`)
  check(
    'fixed image text round-trips separately from reveal labels',
    fixedTextBack.question.labels.length === 0 &&
      fixedTextBack.question.imageTexts.length === 2 &&
      fixedTextBack.question.imageTexts[0].color === 'black' &&
      fixedTextBack.question.imageTexts[1].color === 'white' &&
      fixedTextBack.question.imageTexts[1].x === 0.75,
  )

  await putImageTexts([
    { text: '  ', x: 0.2, y: 0.2, color: 'white' },
    { text: ' پاک‌سازی ', x: 5, y: -3, color: 'red' },
  ])
  const fixedTextCleaned = await json(`/api/questions/${mcq.id}`)
  check(
    'fixed image text is sanitized and invalid color falls back to black',
    fixedTextCleaned.question.imageTexts.length === 1 &&
      fixedTextCleaned.question.imageTexts[0].text === 'پاک‌سازی' &&
      fixedTextCleaned.question.imageTexts[0].x === 1 &&
      fixedTextCleaned.question.imageTexts[0].y === 0 &&
      fixedTextCleaned.question.imageTexts[0].color === 'black',
  )

  // تبِ قدیمی پنل imageTexts را نمی‌فرستد؛ ذخیرهٔ فیلد دیگری نباید متن را پاک کند.
  await json(`/api/questions/${mcq.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      stageId: stage.id,
      prompt: 'Smoke mcq edited by old tab?',
      explanation: 'e',
      image: up.path,
      imageWidth: 1,
      imageHeight: 1,
      zones: [],
      labels: [],
      type: 'mcq',
      options: ['a', 'b', 'c', 'd'],
      correctIndex: 2,
    }),
  })
  const oldTabBack = await json(`/api/questions/${mcq.id}`)
  check(
    'an older client that omits imageTexts preserves stored fixed text',
    oldTabBack.question.imageTexts.length === 1 &&
      oldTabBack.question.imageTexts[0].text === 'پاک‌سازی',
  )

  await putImageTexts([])
  const clearedFixedText = await json(`/api/questions/${mcq.id}`)
  check('an explicit empty fixed-text list clears it', clearedFixedText.question.imageTexts.length === 0)

  // 6c) زمان نمایش توضیح آموزشی — ذخیره، خواندن و مقدار نامعتبر
  const baseMcq = {
    stageId: stage.id,
    prompt: 'Smoke mcq?',
    explanation: 'توضیح آزمایشی',
    image: up.path,
    imageWidth: 1,
    imageHeight: 1,
    zones: [],
    type: 'mcq',
    options: ['a', 'b', 'c', 'd'],
    correctIndex: 2,
  }
  const afterRes = await json(`/api/questions/${mcq.id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...baseMcq, explanationMode: 'after' }),
  })
  check('update question with explanationMode=after', afterRes.ok === true)
  const modeDetail = await json(`/api/questions/${mcq.id}`)
  check(
    'explanationMode round-trips as «after»',
    modeDetail.question.explanationMode === 'after' &&
      modeDetail.question.explanation === 'توضیح آزمایشی',
  )

  await json(`/api/questions/${mcq.id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...baseMcq, explanationMode: 'whenever' }),
  })
  const junkDetail = await json(`/api/questions/${mcq.id}`)
  check(
    'unknown explanationMode falls back to «always»',
    junkDetail.question.explanationMode === 'always',
    junkDetail.question.explanationMode,
  )

  // 7) سؤال ویدیویی (video)
  const vid = await json('/api/questions', {
    method: 'POST',
    body: JSON.stringify({
      stageId: stage.id,
      prompt: 'Smoke video?',
      explanation: 'e',
      image: '',
      imageWidth: 0,
      imageHeight: 0,
      zones: [],
      type: 'video',
      options: ['x', 'y', 'z'],
      correctIndex: 1,
      videoUrl: 'https://example.com/video.mp4',
    }),
  })
  check('create video question', vid.ok === true && vid.id > 0)
  const vidDetail = await json(`/api/questions/${vid.id}`)
  check(
    'video round-trips url + options',
    vidDetail.question.type === 'video' &&
      vidDetail.question.videoUrl.includes('video.mp4') &&
      vidDetail.question.options.length === 3,
  )

  // دقیقاً سناریوی تولید: ۷ سؤال مبدأ، شامل داده‌های غنی که نباید تغییر کنند.
  await json(`/api/questions/${created.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...q2,
      explanation: 'rich transfer content',
      explanationMode: 'after',
      labels: [{ text: 'برچسب انتقال', x: 0.2, y: 0.3, correct: true }],
      imageTexts: [{ text: 'متن ثابت انتقال', x: 0.7, y: 0.6, color: 'white' }],
      type: 'image',
      options: [],
      correctIndex: -1,
      videoUrl: '',
    }),
  })
  for (let i = 1; i <= 4; i += 1) {
    await json('/api/questions', {
      method: 'POST',
      body: JSON.stringify({
        stageId: stage.id,
        prompt: `Source transfer question ${i}`,
        explanation: `source-${i}`,
        image: '',
        imageWidth: 0,
        imageHeight: 0,
        zones: [],
        type: 'mcq',
        options: ['a', 'b', 'c'],
        correctIndex: i % 3,
      }),
    })
  }

  // 7b) انتقال امن همهٔ سؤال‌های یک مرحله به مرحلهٔ دیگر
  const targetStage = await json('/api/stages', {
    method: 'POST',
    body: JSON.stringify({
      order: 10,
      icon: 'D',
      title: 'Smoke Transfer Destination',
      subtitle: '',
      passRatio: 0.5,
    }),
  })
  const destinationQuestion = await json('/api/questions', {
    method: 'POST',
    body: JSON.stringify({
      stageId: targetStage.id,
      prompt: 'Destination question stays first',
      explanation: 'destination',
      image: '',
      imageWidth: 0,
      imageHeight: 0,
      zones: [],
      type: 'mcq',
      options: ['a', 'b', 'c'],
      correctIndex: 0,
    }),
  })
  const destinationQuestionIds = [destinationQuestion.id]
  for (let i = 2; i <= 3; i += 1) {
    const extra = await json('/api/questions', {
      method: 'POST',
      body: JSON.stringify({
        stageId: targetStage.id,
        prompt: `Destination question ${i}`,
        explanation: `destination-${i}`,
        image: '',
        imageWidth: 0,
        imageHeight: 0,
        zones: [],
        type: 'mcq',
        options: ['a', 'b', 'c'],
        correctIndex: 0,
      }),
    })
    destinationQuestionIds.push(extra.id)
  }

  const sourceBeforeTransfer = (await json(`/api/stages/${stage.id}`)).stage
  const targetBeforeTransfer = (await json(`/api/stages/${targetStage.id}`)).stage
  const sourceQuestionIds = sourceBeforeTransfer.questions.map((q) => q.id)
  const questionContent = (q) => {
    const { stageId: _stageId, ...content } = q
    return content
  }
  check(
    'transfer fixture matches production shape (7 into 3)',
    sourceBeforeTransfer.questions.length === 7 && targetBeforeTransfer.questions.length === 3,
  )
  const richSource = sourceBeforeTransfer.questions.find((q) => q.id === created.id)
  check(
    'transfer fixture includes labels and fixed text',
    richSource?.labels.length === 1 && richSource?.imageTexts.length === 1,
  )

  // محافظ حذف: مرحلهٔ دارای سؤال نباید حتی با DELETE مستقیم پاک شود.
  const blockedDelete = await fetch(`${base}/api/stages/${stage.id}`, {
    method: 'DELETE',
    headers: { Authorization: authHeader },
  })
  check('a non-empty stage cannot be deleted', blockedDelete.status === 409, `HTTP ${blockedDelete.status}`)

  const transfer = await json(`/api/stages/${stage.id}/transfer`, {
    method: 'POST',
    body: JSON.stringify({ targetStageId: targetStage.id }),
  })
  check(
    'bulk transfer reports every moved question',
    transfer.ok === true &&
      transfer.moved === sourceBeforeTransfer.questions.length &&
      transfer.targetQuestionCount === targetBeforeTransfer.questions.length + sourceBeforeTransfer.questions.length,
  )

  const sourceAfterTransfer = (await json(`/api/stages/${stage.id}`)).stage
  const targetAfterTransfer = (await json(`/api/stages/${targetStage.id}`)).stage
  check(
    'source stage remains present and empty for verification',
    sourceAfterTransfer.id === stage.id && sourceAfterTransfer.questions.length === 0,
  )
  check(
    'destination questions stay first and source order is preserved',
    targetAfterTransfer.questions
      .slice(0, destinationQuestionIds.length)
      .map((q) => q.id)
      .join(',') === destinationQuestionIds.join(',') &&
      targetAfterTransfer.questions
        .slice(destinationQuestionIds.length)
        .map((q) => q.id)
        .join(',') === sourceQuestionIds.join(','),
    targetAfterTransfer.questions.map((q) => q.id).join(','),
  )
  check(
    'all transferred question IDs and content remain unchanged',
    JSON.stringify(
      targetAfterTransfer.questions.slice(destinationQuestionIds.length).map(questionContent),
    ) ===
      JSON.stringify(sourceBeforeTransfer.questions.map(questionContent)),
  )
  check(
    'transfer does not change source or destination stage metadata',
    sourceAfterTransfer.title === sourceBeforeTransfer.title &&
      sourceAfterTransfer.reviewText === sourceBeforeTransfer.reviewText &&
      targetAfterTransfer.title === targetBeforeTransfer.title,
  )
  const imageAfterTransfer = await fetch(base + up.path)
  check('transferred question images remain available', imageAfterTransfer.status === 200)

  // سؤال تازه و انتقال تک‌سؤال نیز باید بعد از هر ۱۰ سؤال ادغام‌شده قرار بگیرند.
  const appendedQuestion = await json('/api/questions', {
    method: 'POST',
    body: JSON.stringify({
      stageId: targetStage.id,
      prompt: 'Question created after merge',
      explanation: '',
      image: '',
      imageWidth: 0,
      imageHeight: 0,
      zones: [],
      type: 'mcq',
      options: ['a', 'b', 'c'],
      correctIndex: 0,
    }),
  })
  const singleMovePayload = {
    stageId: stage.id,
    prompt: 'Single question moved after merge',
    explanation: '',
    image: '',
    imageWidth: 0,
    imageHeight: 0,
    zones: [],
    type: 'mcq',
    options: ['a', 'b', 'c'],
    correctIndex: 0,
  }
  const singleMovedQuestion = await json('/api/questions', {
    method: 'POST',
    body: JSON.stringify(singleMovePayload),
  })
  await json(`/api/questions/${singleMovedQuestion.id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...singleMovePayload, stageId: targetStage.id }),
  })
  const sourceAfterSingleMove = (await json(`/api/stages/${stage.id}`)).stage
  const targetForCleanup = (await json(`/api/stages/${targetStage.id}`)).stage
  check(
    'new and individually moved questions append after the merged order',
    sourceAfterSingleMove.questions.length === 0 &&
      targetForCleanup.questions.at(-2)?.id === appendedQuestion.id &&
      targetForCleanup.questions.at(-1)?.id === singleMovedQuestion.id,
  )

  const emptyTransfer = await fetch(`${base}/api/stages/${stage.id}/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authHeader },
    body: JSON.stringify({ targetStageId: targetStage.id }),
  })
  check('an empty source cannot be transferred again', emptyTransfer.status === 409)

  // 7c) پاک‌سازی ایمن تصویر بازبینی
  const orphan = (await uploadPng('smoke-review-orphan.png')).body
  await putStage({ reviewImage: orphan.path, reviewImage2: up.path })
  // حالا هر دو جای بازبینی را خالی می‌کنیم: تصویرِ بی‌استفاده باید پاک شود، ولی
  // تصویری که هنوز در یک سؤال استفاده می‌شود نباید پاک شود.
  await putStage({ reviewImage: '', reviewImage2: '' })
  const orphanGone = await fetch(base + orphan.path)
  const stillUsed = await fetch(base + up.path)
  check(
    'an unused review image is cleaned up when it is removed',
    orphanGone.status === 404,
    `HTTP ${orphanGone.status}`,
  )
  check(
    'an image still used by a question is never deleted',
    stillUsed.status === 200,
    `HTTP ${stillUsed.status}`,
  )

  // 8) فقط مرحلهٔ خالی حذف می‌شود؛ مقصد تا وقتی سؤال دارد محافظت می‌شود
  await json(`/api/stages/${stage.id}`, { method: 'DELETE' })
  const protectedTargetDelete = await fetch(`${base}/api/stages/${targetStage.id}`, {
    method: 'DELETE',
    headers: { Authorization: authHeader },
  })
  check(
    'destination stage stays protected while transferred questions are present',
    protectedTargetDelete.status === 409,
  )

  for (const question of targetForCleanup.questions) {
    await json(`/api/questions/${question.id}`, { method: 'DELETE' })
  }
  await json(`/api/stages/${targetStage.id}`, { method: 'DELETE' })
  const after = await json('/api/stages')
  check(
    'verified empty source and destination stages can be deleted',
    !after.stages.some((s) => s.id === stage.id || s.id === targetStage.id),
  )
  const goneImg = await fetch(base + up.path)
  check('uploaded image is removed only after its final question is deleted', goneImg.status === 404)
  // 9) تنظیمات اطلاع‌رسانی — خواندن و نوشتن فقط با ورود مدیر
  const settingsNoAuth = await fetch(base + '/api/settings')
  check('settings GET requires auth (401)', settingsNoAuth.status === 401)

  const settingsPutNoAuth = await fetch(base + '/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notifyEmail: 'attacker@example.com' }),
  })
  check('settings PUT blocked without auth (401)', settingsPutNoAuth.status === 401)

  const settingsBefore = await json('/api/settings')
  originalNotifyEmail = settingsBefore.notifyEmail
  check(
    'settings expose notifyEmail + mailConfigured',
    typeof settingsBefore.notifyEmail === 'string' &&
      typeof settingsBefore.mailConfigured === 'boolean',
  )

  const badEmail = await fetch(base + '/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: authHeader },
    body: JSON.stringify({ notifyEmail: 'not-an-email' }),
  })
  check('invalid notify email rejected (400)', badEmail.status === 400)

  const savedSettings = await json('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ notifyEmail: 'smoke@example.com' }),
  })
  check('valid notify email saved', savedSettings.notifyEmail === 'smoke@example.com')
  const rereadSettings = await json('/api/settings')
  check('notify email persists in meta', rereadSettings.notifyEmail === 'smoke@example.com')
  // وجود کلید در محیط سرور تعیین می‌کند؛ پیش‌فرض = بدون کلید
  const expectConfigured = process.env.EXPECT_MAIL_CONFIGURED === '1'
  check(
    `mailConfigured گزارش درست می‌دهد (${expectConfigured ? 'با کلید' : 'بدون کلید'})`,
    rereadSettings.mailConfigured === expectConfigured,
    String(rereadSettings.mailConfigured),
  )

  // بازگرداندن مقدار اولیه (ممکن است نشانی واقعیِ کاربر باشد)
  const restoredSettings = await json('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ notifyEmail: originalNotifyEmail }),
  })
  check('notify email restored to original', restoredSettings.notifyEmail === originalNotifyEmail)

  // از اینجا تا پایان بخش ۱۰ نشانی خالی می‌ماند تا هیچ ایمیلی بیرون نرود
  await json('/api/settings', { method: 'PUT', body: JSON.stringify({ notifyEmail: '' }) })

  // 10) /api/submit — تنها نوشتنِ عمومی برنامه (بدون ورود مدیر)
  const firstQ = all.stages.flatMap((s) => s.questions)[0]
  const s0 = { total: 1, firstTryCorrect: 1, secondTryCorrect: 0, mistakes: 0, timedOut: 0 }
  const submitPayload = (over = {}) => ({
    student: {
      firstName: 'آزمون',
      lastName: 'سنجش',
      username: 'smoke_user',
      sex: 'female',
      age: 22,
    },
    runId: `smoke-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    overall: s0,
    stages: [{ order: 1, title: 'مرحلهٔ آزمایشی', stats: s0 }],
    answers: [{ questionId: firstQ.id, prompt: firstQ.prompt, outcome: 'first', attempts: 1 }],
    finishedAt: new Date().toISOString(),
    ...over,
  })
  const post = (body, headers = {}) =>
    fetch(base + '/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })

  const emptySubmit = await post({})
  check(
    'submit is public (400 from validation, not 401)',
    emptySubmit.status === 400,
    emptySubmit.status,
  )

  // فیلدهای تازه الزامی‌اند: نام کاربری، جنسیت و سن
  const baseStudent = {
    firstName: 'آزمون',
    lastName: 'سنجش',
    username: 'smoke_invalid',
    sex: 'female',
    age: 22,
  }
  const missingAge = await post(
    submitPayload({ student: { ...baseStudent, age: undefined } }),
  )
  check('submit rejects missing age (400)', missingAge.status === 400, missingAge.status)
  const stringAge = await post(submitPayload({ student: { ...baseStudent, age: '22' } }))
  check('submit rejects non-numeric age (400)', stringAge.status === 400, stringAge.status)
  const badSex = await post(submitPayload({ student: { ...baseStudent, sex: 'other' } }))
  check('submit rejects sex other than male/female (400)', badSex.status === 400, badSex.status)
  const badUsername = await post(
    submitPayload({ student: { ...baseStudent, username: 'bad user!' } }),
  )
  check('submit rejects invalid username (400)', badUsername.status === 400, badUsername.status)
  const missingUser = await post(
    submitPayload({ student: { ...baseStudent, username: '' } }),
  )
  check('submit rejects missing username (400)', missingUser.status === 400, missingUser.status)

  // جدول برترین‌ها: عمومی است، با هر پایان آزمون به‌روز می‌شود و هر نام
  // کاربری فقط یک ردیف دارد (بهترین امتیاز نگه داشته می‌شود).
  const lbInitial = await json('/api/leaderboard')
  check('leaderboard API is public and lists entries', Array.isArray(lbInitial.entries))
  const rankUser = `smoke_rank_${Date.now()}`
  const scoreStudent = { ...baseStudent, username: rankUser }
  const twoQs = all.stages.flatMap((s) => s.questions).slice(0, 2)
  const scorePayload = (firstCount, outcomes) =>
    submitPayload({
      student: scoreStudent,
      overall: {
        total: 2,
        firstTryCorrect: firstCount,
        secondTryCorrect: 0,
        mistakes: 2 - firstCount,
        timedOut: 0,
      },
      answers: twoQs.map((q, i) => ({
        questionId: q.id,
        prompt: q.prompt,
        outcome: outcomes[i],
        attempts: outcomes[i] === 'first' ? 1 : 2,
      })),
    })
  const firstScore = await (await post(scorePayload(1, ['first', 'wrong']))).json()
  check(
    'first finished run is saved to leaderboard with the global score',
    firstScore.ok === true &&
      firstScore.leaderboard?.username === rankUser &&
      firstScore.leaderboard?.score === 50 &&
      firstScore.leaderboard?.attempts === 1,
    JSON.stringify(firstScore.leaderboard),
  )
  const betterScore = await (await post(scorePayload(2, ['first', 'first']))).json()
  check(
    'a better score updates the same unique username row',
    betterScore.leaderboard?.score === 100 && betterScore.leaderboard?.attempts === 2,
    JSON.stringify(betterScore.leaderboard),
  )
  const worseScore = await (await post(scorePayload(0, ['wrong', 'wrong']))).json()
  check(
    'a lower later score does not replace the best score',
    worseScore.leaderboard?.score === 100 && worseScore.leaderboard?.attempts === 3,
    JSON.stringify(worseScore.leaderboard),
  )
  const lbAfterRank = await json('/api/leaderboard')
  const rankRows = lbAfterRank.entries.filter(
    (e) => e.username.toLowerCase() === rankUser.toLowerCase(),
  )
  check(
    'leaderboard has exactly one row per unique username and exposes only public fields',
    rankRows.length === 1 &&
      rankRows[0].score === 100 &&
      rankRows[0].attempts === 3 &&
      !('firstName' in rankRows[0]) &&
      !('lastName' in rankRows[0]) &&
      !('sex' in rankRows[0]) &&
      !('age' in rankRows[0]),
    JSON.stringify(rankRows),
  )

  const badOutcome = await post(
    submitPayload({
      answers: [{ questionId: firstQ.id, prompt: 'p', outcome: 'maybe', attempts: 1 }],
    }),
  )
  check('submit rejects unknown outcome (400)', badOutcome.status === 400)

  const unknownId = await post(
    submitPayload({
      answers: [{ questionId: 99999999, prompt: 'p', outcome: 'first', attempts: 1 }],
    }),
  )
  check('submit rejects unknown question id (400)', unknownId.status === 400)

  const dupe = submitPayload()
  await post(dupe)
  const dupeSecond = await (await post(dupe)).json()
  check(
    'the same run is not emailed twice',
    dupeSecond.sent === false && dupeSecond.reason === 'duplicate',
  )

  const okSubmit = await post(submitPayload())
  const okBody = await okSubmit.json()
  check(
    'valid payload accepted; no recipient so nothing is sent',
    okSubmit.status === 200 && okBody.ok === true && okBody.sent === false && okBody.reason === 'no-recipient',
    JSON.stringify(okBody),
  )

  // محدودکنندهٔ نرخ با IP جعلیِ یکتا آزموده می‌شود تا سبد بقیه خراب نشود
  const fakeIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
  let lastStatus = 0
  for (let i = 0; i < 31; i += 1) {
    const r = await post(submitPayload(), { 'x-real-ip': fakeIp })
    lastStatus = r.status
  }
  check('submit rate limits a single IP (429)', lastStatus === 429, lastStatus)
} catch (e) {
  check(`unexpected: ${e.message}`, false)
}

// بازگرداندن تنظیمات به حالت اولیه — حتی اگر آزمون نیمه‌کاره ماند
try {
  if (typeof originalNotifyEmail === 'string') {
    await fetch(base + '/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ notifyEmail: originalNotifyEmail }),
    })
  }
} catch {
  /* ignore */
}

for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'} : ${name}`)
process.exit(results.every(([, ok]) => ok) ? 0 : 1)
