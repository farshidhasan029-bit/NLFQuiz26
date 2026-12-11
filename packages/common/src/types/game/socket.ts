import { EVENTS } from "@razzia/common/constants"
import type { SessionRole } from "@razzia/common/types/auth"
import type {
  GameSettings,
  GameUpdateQuestion,
  Player,
  PlayerFullEvaluation,
  QuizzMode,
  ResultQueryRequest,
} from "@razzia/common/types/game"
import type { Status, StatusDataMap } from "@razzia/common/types/game/status"
import type { clientEventValidators } from "@razzia/common/validators/socket"
import {
  Server as ServerIO,
  Socket as SocketIO,
  type DefaultEventsMap,
} from "socket.io"
import type { z } from "zod"

export interface SocketData {
  clientId: string
  role: SessionRole
}

export type Server = ServerIO<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>

export type Socket = SocketIO<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>

export interface ServerToClientEvents {
  connect: () => void

  // Game events
  [EVENTS.GAME.STATUS]: (_data: {
    name: Status
    data: StatusDataMap[Status]
  }) => void
  [EVENTS.GAME.SUCCESS_JOIN]: (_data: {
    gameId: string
    username: string
    gameMode: QuizzMode
    detectScreenSplit?: boolean
    antiCheatMode?: "kick" | "penalty"
    antiCheatPenaltyPoints?: number
    hidePlayerResults?: boolean
    status?: {
      name: Status
      data: StatusDataMap[Status]
    }
    currentQuestion?: GameUpdateQuestion | null
  }) => void
  [EVENTS.GAME.TOTAL_PLAYERS]: (_count: number) => void
  [EVENTS.GAME.ERROR_MESSAGE]: (_message: string) => void
  [EVENTS.GAME.START_COOLDOWN]: () => void
  [EVENTS.GAME.COOLDOWN]: (_count: number) => void
  [EVENTS.GAME.RESET]: (_message: string) => void
  [EVENTS.GAME.UPDATE_QUESTION]: (_data: {
    current: number
    total: number
  }) => void
  [EVENTS.GAME.PLAYER_ANSWER]: (_count: number) => void
  [EVENTS.GAME.PAUSE_UPDATE]: (_data: boolean | { paused: boolean; reason?: string; username?: string }) => void
  [EVENTS.GAME.ULTIMATE_TIMER_UPDATE]: (_data: {
    remaining: number
    total: number
    active: boolean
    paused: boolean
  }) => void
  [EVENTS.GAME.ULTIMATE_TIMER_EXPIRED]: () => void
  [EVENTS.GAME.PLAYER_PROGRESS_UPDATE]: (_data: {
    playerId: string
    username: string
    answeredCount: number
    skippedCount: number
    totalQuestions: number
    completed: boolean
    timeTakenSeconds?: number
    segment?: string
  }) => void

  // Player events
  [EVENTS.PLAYER.SUCCESS_RECONNECT]: (_data: {
    gameId: string
    gameMode: QuizzMode
    detectScreenSplit?: boolean
    antiCheatMode?: "kick" | "penalty"
    antiCheatPenaltyPoints?: number
    hidePlayerResults?: boolean
    status: { name: Status; data: StatusDataMap[Status] }
    player: { username: string; points: number }
    currentQuestion: GameUpdateQuestion | null
  }) => void
  [EVENTS.PLAYER.CHEATING_PENALTY]: (_data: {
    penaltyPoints: number
    currentPoints: number
    reason?: string
  }) => void
  [EVENTS.PLAYER.CHEATING_WARNING]: (_data: {
    reason: string
  }) => void
  [EVENTS.PLAYER.OFFLINE_WARNING]: (_data: {
    disconnectCount: number
  }) => void
  [EVENTS.PLAYER.UPDATE_LEADERBOARD]: (_data: { leaderboard: Player[] }) => void
  [EVENTS.PLAYER.RESULTS_EVALUATION]: (_data: {
    approved: boolean
    message?: string
    evaluation?: PlayerFullEvaluation
  }) => void

  // Manager events
  [EVENTS.MANAGER.SUCCESS_RECONNECT]: (_data: {
    gameId: string
    inviteCode: string
    settings: GameSettings
    locked: boolean
    status: { name: Status; data: StatusDataMap[Status] }
    players: Player[]
    currentQuestion: GameUpdateQuestion | null
  }) => void
  [EVENTS.MANAGER.STATUS_UPDATE]: (_data: {
    status: Status
    data: StatusDataMap[Status]
  }) => void
  [EVENTS.MANAGER.AUTO_ADVANCE]: (
    _state: { seconds: number; total: number } | null,
  ) => void
  [EVENTS.MANAGER.NEW_PLAYER]: (_player: Player) => void
  [EVENTS.MANAGER.REMOVE_PLAYER]: (_playerId: string) => void
  [EVENTS.MANAGER.PLAYER_KICKED]: (_playerId: string) => void
  [EVENTS.MANAGER.PLAYER_EXPELLED]: (_data: {
    playerId: string
    username: string
    reason: string
  }) => void
  [EVENTS.MANAGER.PLAYER_UPDATED]: (_update: {
    previousId: string
    player: Player
    timedOut: boolean
  }) => void
  [EVENTS.MANAGER.LOCK_UPDATED]: (_locked: boolean) => void
  [EVENTS.MANAGER.RESULT_REQUESTS_UPDATE]: (
    _requests: ResultQueryRequest[],
  ) => void
  [EVENTS.MANAGER.PLAYER_EVALUATION]: (_data: {
    playerId: string
    evaluation: PlayerFullEvaluation | null
  }) => void
  [EVENTS.MANAGER.PLAYER_CHEAT_DETECTED]: (_data: {
    playerId: string
    username: string
    reason: string
    tabSwitchCount?: number
    splitScreenCount?: number
    screenshotCount?: number
  }) => void
  [EVENTS.MANAGER.PLAYER_OFFLINE_WARNING]: (_data: {
    playerId: string
    username: string
    disconnectCount: number
  }) => void
  [EVENTS.MANAGER.PLAYER_PENALIZED]: (_data: {
    playerId: string
    username: string
    penaltyPoints: number
    currentPoints: number
    reason?: string
  }) => void
  [EVENTS.MANAGER.DUPLICATE_DEVICE_SUBMIT]: (_data: {
    deviceId: string
    firstUsername: string
    duplicateUsername: string
  }) => void
  [EVENTS.GAME.REACTION]: (_data: {
    id: string
    emoji: string
    x: number
  }) => void
}

type ClientEventValidators = typeof clientEventValidators

export type ClientToServerEvents = {
  [E in keyof ClientEventValidators]: (
    _message: z.infer<ClientEventValidators[E]>,
  ) => void
} & {
  disconnect: () => void
}
