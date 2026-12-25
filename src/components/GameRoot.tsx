'use client'

import { useEffect, useRef, useState } from 'react'
import { useGameEngine } from '../hooks/useGameEngine'
import { formToStudent } from '../lib/player'
import type {
  LeaderboardEntry,
  ResultSubmission,
  Stage,
  StageReport,
  StudentForm,
  SubmitResponse,
} from '../types'
import { FinalScreen } from './FinalScreen'
import { QuestionScreen } from './QuestionScreen'
import { StageResultScreen } from './StageResultScreen'
import { StageReviewScreen } from './StageReviewScreen'
import { StartScreen } from './StartScreen'

/* ------------------------------------------------------------------ */
/* بدنهٔ بازی — دادهٔ مراحل از سرور (دیتابیس) به اینجا می‌رسد          */
/*                                                                     */
/* مشخصات کاربر تا شروع در حافظهٔ همین صفحه می‌ماند؛ هنگام رسیدن به     */
/* صفحهٔ پایان (گذراندن موفق همهٔ مراحل) یک‌بار به /api/submit فرستاده  */
/* می‌شود تا امتیاز در جدول برترین‌ها ثبت و کارنامه به ایمیل مدیر برود. */
/* ------------------------------------------------------------------ */

const EMPTY_STUDENT: StudentForm = {
  firstName: '',
  lastName: '',
  username: '',
  sex: '',
  age: '',
}

export function GameRoot({ stages }: { stages: Stage[] }) {
  const game = useGameEngine(stages)
  const [student, setStudent] = useState<StudentForm>(EMPTY_STUDENT)
  const [mailSent, setMailSent] = useState(false)
  const [leaderboardEntry, setLeaderboardEntry] = useState<LeaderboardEntry | null>(null)
  /** شمارهٔ اجرایی که کارنامه‌اش فرستاده شده — تا دوباره فرستاده نشود */
  const sentRunRef = useRef<number | null>(null)

  const { phase, runId, overall, answers, allStats } = game

  useEffect(() => {
    if (phase !== 'final' || !overall) return
    if (sentRunRef.current === runId) return // همین اجرا قبلاً فرستاده شده
    sentRunRef.current = runId
    setMailSent(false)
    setLeaderboardEntry(null)

    const stageReports: StageReport[] = stages
      .map((stage, i) => ({ stage, stats: allStats[i] }))
      .filter((x) => x.stage.questions.length > 0 && !!x.stats)
      .map((x) => ({ order: x.stage.order, title: x.stage.title, stats: x.stats }))

    const studentInfo = formToStudent(student)
    if (!studentInfo) return

    const payload: ResultSubmission = {
      student: studentInfo,
      runId: `${runId}-${Date.now()}`,
      overall,
      stages: stageReports,
      answers,
      finishedAt: new Date().toISOString(),
    }

    let cancelled = false
    fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SubmitResponse | null) => {
        if (cancelled) return
        if (data?.sent) setMailSent(true)
        if (data?.leaderboard) setLeaderboardEntry(data.leaderboard)
      })
      .catch(() => {
        /* ارسال ناموفق نباید تجربهٔ کاربر را خراب کند */
      })

    return () => {
      cancelled = true
    }
  }, [phase, runId, overall, answers, allStats, stages, student])

  switch (game.phase) {
    case 'start':
      return (
        <StartScreen
          stages={stages}
          totalQuestions={stages.reduce((n, s) => n + s.questions.length, 0)}
          student={student}
          onStudentChange={setStudent}
          onStart={game.startGame}
        />
      )

    case 'play':
      if (!game.stage || !game.question) return null
      return (
        <QuestionScreen
          /* کلید یکتا برای هر سؤال: با تغییر سؤال، نمونهٔ تازه‌ای ساخته
             می‌شود تا زمان و وضعیت سؤال پیشین باقی نماند. */
          key={`${game.stage.id}:${game.questionIndex}:${game.question.id}`}
          stage={game.stage}
          question={game.question}
          questionIndex={game.questionIndex}
          active={game.active}
          stats={game.stats}
          onAttemptCorrect={game.attempt}
          onExpire={game.expire}
          onNext={game.next}
          onExit={game.backToStart}
        />
      )

    case 'stage-result':
      if (!game.stageResult) return null
      return <StageResultScreen result={game.stageResult} onContinue={game.continueAfterStage} />

    case 'stage-review':
      if (!game.stage) return null
      // کلید یکتا: هر بار بازبینی، شمارش معکوس از صفر شروع می‌شود
      return (
        <StageReviewScreen
          key={`review-${runId}-${game.stage.id}`}
          stage={game.stage}
          onDone={game.reviewDone}
        />
      )

    case 'final':
      if (!game.overall) return null
      return (
        <FinalScreen
          overall={game.overall}
          username={student.username}
          mailSent={mailSent}
          leaderboardEntry={leaderboardEntry}
          onRestart={game.startGame}
          onHome={game.backToStart}
        />
      )
  }
}
