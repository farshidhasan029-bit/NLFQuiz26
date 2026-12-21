import type {
  Player,
  QuestionMedia,
  QuestionOptions,
  QuestionType,
  SanitizedQuestion,
} from "@razzia/common/types/game"

export const STATUS = {
  SHOW_ROOM: "SHOW_ROOM",
  SHOW_START: "SHOW_START",
  SHOW_PREPARED: "SHOW_PREPARED",
  SHOW_QUESTION: "SHOW_QUESTION",
  SELECT_ANSWER: "SELECT_ANSWER",
  SHOW_RESULT: "SHOW_RESULT",
  SHOW_RESPONSES: "SHOW_RESPONSES",
  SHOW_LEADERBOARD: "SHOW_LEADERBOARD",
  FINISHED: "FINISHED",
  SUMMARY: "SUMMARY",
  WAIT: "WAIT",
  SELF_PACED_QUIZ: "SELF_PACED_QUIZ",
} as const

export type Status = (typeof STATUS)[keyof typeof STATUS]

export interface CommonStatusDataMap {
  SELF_PACED_QUIZ: {
    subject: string
    questions: SanitizedQuestion[]
    totalQuestions: number
    detectScreenSplit?: boolean
    hidePlayerResults?: boolean
    savedAnswers?: Record<number, number[]>
  }
  SHOW_START: { time: number; subject: string }
  SHOW_PREPARED: {
    totalAnswers: number
    questionNumber: number
    questionType: QuestionType
  }
  SHOW_QUESTION: {
    question: string
    media?: QuestionMedia
    cooldown: number
  }
  SELECT_ANSWER: {
    question: string
    answers: string[]
    media?: QuestionMedia
    time: number
    totalPlayer: number
    questionType: QuestionType
    options?: QuestionOptions
    answersOnly: boolean
    detectScreenSplit?: boolean
    antiCheatMode?: "kick" | "penalty"
    antiCheatPenaltyPoints?: number
  }
  SHOW_RESULT: {
    correct: boolean
    message: string
    points: number
    myPoints: number
    rank: number
    aheadOfMe: string | null
  }
  WAIT: { text: string }
  FINISHED: {
    subject: string
    top: Array<Pick<Player, "username" | "points">>
    rank?: number
    segmentWinners?: Array<{
      segment: string
      username: string
      points: number
      answeredCount: number
      totalQuestions: number
      timeTakenSeconds?: number
    }>
    segmentLeaderboards?: Array<{
      segment: string
      totalQuestions: number
      top: Array<{
        username: string
        points: number
        answeredCount: number
        timeTakenSeconds?: number
      }>
    }>
  }
  SUMMARY: { subject: string; totalPlayers: number; totalQuestions: number }
}

interface ManagerExtraStatus {
  SHOW_ROOM: { text: string; inviteCode?: string }
  SHOW_RESPONSES: {
    question: string
    responses: Record<number, number>
    solutions?: number[]
    answers: string[]
    media?: QuestionMedia
    type: QuestionType
    options?: QuestionOptions
    note?: string
  }
  SHOW_LEADERBOARD: { oldLeaderboard: Player[]; leaderboard: Player[] }
}

export type PlayerStatusDataMap = CommonStatusDataMap

export type ManagerStatusDataMap = CommonStatusDataMap & ManagerExtraStatus

export type StatusDataMap = PlayerStatusDataMap & ManagerStatusDataMap
