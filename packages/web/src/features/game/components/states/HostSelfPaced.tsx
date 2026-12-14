import { EVENTS } from "@razzia/common/constants"
import type { ManagerStatusDataMap } from "@razzia/common/types/game/status"
import { useEvent, useSocket } from "@razzia/web/features/game/contexts/socket-context"
import { useManagerStore } from "@razzia/web/features/game/stores/manager"
import Button from "@razzia/web/components/Button"
import type { PlayerFullEvaluation } from "@razzia/common/types/game"
import PlayerEvaluationModal from "@razzia/web/features/game/components/states/PlayerEvaluationModal"
import { AlertDialog as RadixAlertDialog } from "radix-ui"
import clsx from "clsx"
import { Award, CheckCircle2, FastForward, Flag, Hourglass, UserX, Users } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

interface Props {
  data: ManagerStatusDataMap["SELF_PACED_QUIZ"]
}

interface PlayerProgress {
  playerId: string
  username: string
  answeredCount: number
  skippedCount: number
  totalQuestions: number
  completed: boolean
  timeTakenSeconds?: number
  segment?: string
  connected?: boolean
  timedOut?: boolean
  tabSwitchCount?: number
  splitScreenCount?: number
  screenshotCount?: number
}

const formatDuration = (seconds: number): string => {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

const HostSelfPaced = ({ data: { questions, totalQuestions } }: Props) => {
  const { gameId, players, settings } = useManagerStore()
  const { socket } = useSocket()
  const { t } = useTranslation()

  const getSegmentTotal = (segment?: string) => {
    if (!segment) return totalQuestions || questions.length
    const count = questions.filter((q) => q.category?.trim() === segment).length
    return count > 0 ? count : totalQuestions || questions.length
  }

  const [confirmEndOpen, setConfirmEndOpen] = useState(false)
  const [selectedEvaluation, setSelectedEvaluation] =
    useState<PlayerFullEvaluation | null>(null)
  const [loadingPlayerId, setLoadingPlayerId] = useState<string | null>(null)
  const [progressMap, setProgressMap] = useState<Map<string, PlayerProgress>>(() => {
    const init = new Map<string, PlayerProgress>()
    for (const p of players) {
      init.set(p.id, {
        playerId: p.id,
        username: p.username,
        answeredCount: 0,
        skippedCount: 0,
        totalQuestions: getSegmentTotal(p.segment),
        completed: false,
        segment: p.segment,
        connected: p.connected ?? true,
        timedOut: false,
      })
    }
    return init
  })

  // Listen for progress updates from the server
  useEvent(
    EVENTS.GAME.PLAYER_PROGRESS_UPDATE,
    (data: PlayerProgress) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        let prevConnected = true
        let prevTimedOut = false
        let prevSegment: string | undefined
        for (const [key, val] of next.entries()) {
          if (val.username === data.username && key !== data.playerId) {
            prevConnected = val.connected ?? true
            prevTimedOut = val.timedOut ?? false
            prevSegment = val.segment
            next.delete(key)
          } else if (key === data.playerId) {
            prevConnected = val.connected ?? true
            prevTimedOut = val.timedOut ?? false
            prevSegment = val.segment
          }
        }
        next.set(data.playerId, {
          ...data,
          segment: data.segment ?? prevSegment,
          connected: data.connected ?? prevConnected,
          timedOut: data.timedOut ?? prevTimedOut,
        })
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_UPDATED,
    ({ previousId, player, timedOut }) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        const existing = next.get(previousId) ?? next.get(player.id)
        if (previousId !== player.id) {
          next.delete(previousId)
        }
        for (const [key, val] of next.entries()) {
          if (val.username === player.username && key !== player.id) {
            next.delete(key)
          }
        }
        next.set(player.id, {
          playerId: player.id,
          username: player.username,
          answeredCount: existing?.answeredCount ?? 0,
          skippedCount: existing?.skippedCount ?? 0,
          totalQuestions:
            existing?.totalQuestions ??
            getSegmentTotal(player.segment ?? existing?.segment),
          completed: existing?.completed ?? false,
          segment: player.segment ?? existing?.segment,
          connected: player.connected,
          timedOut: !player.connected && timedOut,
        })
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.NEW_PLAYER,
    (player) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        if (!next.has(player.id)) {
          next.set(player.id, {
            playerId: player.id,
            username: player.username,
            answeredCount: 0,
            skippedCount: 0,
            totalQuestions: getSegmentTotal(player.segment),
            completed: false,
            segment: player.segment,
            connected: player.connected ?? true,
            timedOut: false,
          })
        }
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.REMOVE_PLAYER,
    (playerId: string) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        next.delete(playerId)
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_CHEAT_DETECTED,
    ({
      playerId,
      username,
      tabSwitchCount,
      splitScreenCount,
      screenshotCount,
    }: {
      playerId: string
      username: string
      reason: string
      tabSwitchCount?: number
      splitScreenCount?: number
      screenshotCount?: number
    }) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        const existing = next.get(playerId)
        if (existing) {
          next.set(playerId, {
            ...existing,
            tabSwitchCount: tabSwitchCount ?? existing.tabSwitchCount ?? 0,
            splitScreenCount: splitScreenCount ?? existing.splitScreenCount ?? 0,
            screenshotCount: screenshotCount ?? existing.screenshotCount ?? 0,
          })
        } else {
          for (const [key, val] of next.entries()) {
            if (val.username === username) {
              next.set(key, {
                ...val,
                tabSwitchCount: tabSwitchCount ?? val.tabSwitchCount ?? 0,
                splitScreenCount: splitScreenCount ?? val.splitScreenCount ?? 0,
                screenshotCount: screenshotCount ?? val.screenshotCount ?? 0,
              })
              break
            }
          }
        }
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_EXPELLED,
    ({ playerId }: { playerId: string }) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        next.delete(playerId)
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_PENALIZED,
    ({
      playerId,
      currentPoints,
    }: {
      playerId: string
      currentPoints: number
    }) => {
      setProgressMap((prev) => {
        const existing = prev.get(playerId)
        if (!existing) return prev
        const next = new Map(prev)
        next.set(playerId, { ...existing, points: currentPoints })
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_KICKED,
    (kickedPlayerId: string) => {
      setProgressMap((prev) => {
        const next = new Map(prev)
        next.delete(kickedPlayerId)
        return next
      })
    },
    [socket],
  )

  useEvent(
    EVENTS.MANAGER.PLAYER_EVALUATION,
    (data) => {
      if (data?.evaluation) {
        setSelectedEvaluation(data.evaluation)
      }
      setLoadingPlayerId(null)
    },
    [socket],
  )

  const handleViewPlayerProgress = (playerId: string) => {
    if (!gameId) return
    setLoadingPlayerId(playerId)
    socket.emit(EVENTS.MANAGER.GET_PLAYER_EVALUATION, {
      gameId,
      playerId,
    })
  }

  const handleFinishQuiz = () => {
    setConfirmEndOpen(false)
    if (socket && gameId) {
      socket.emit(EVENTS.MANAGER.ADVANCE, { gameId })
    }
  }

  const progressList = Array.from(progressMap.values())
  const totalSubmissions = progressList.filter((p) => p.completed).length
  const totalParticipants = progressList.length

  return (
    <div className="flex h-full w-full flex-col justify-between overflow-y-auto px-4 py-4 sm:px-8 sm:py-6">
      {/* Header Info */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-black/40 p-5 shadow-2xl backdrop-blur-md border border-white/20">
        <div>
          <span className="text-xs font-black uppercase tracking-widest text-primary">
            {t("game:selfPacedExamTitle")}
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-white drop-shadow-md">
            {t("game:examInProgress")}
          </h1>
          <p className="text-sm font-medium text-white/70">
            {totalQuestions || questions.length} {t("game:questionsTotal")} • {totalSubmissions} / {totalParticipants} {t("game:submitted")}
          </p>
        </div>

        {/* Action button to end quiz */}
        <RadixAlertDialog.Root open={confirmEndOpen} onOpenChange={setConfirmEndOpen}>
          <RadixAlertDialog.Trigger asChild>
            <button
              type="button"
              className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-red-600 to-rose-600 px-6 py-3.5 text-base font-black text-white shadow-xl transition-all hover:scale-105 active:scale-95"
            >
              <Flag className="size-5" />
              <span>{t("game:finishAndReveal")}</span>
            </button>
          </RadixAlertDialog.Trigger>

          <RadixAlertDialog.Portal>
            <RadixAlertDialog.Overlay className="data-[state=open]:animate-fade fixed inset-0 z-50 bg-black/60 backdrop-blur-xs" />
            <RadixAlertDialog.Content className="bg-background fixed top-1/2 left-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl p-6 shadow-2xl border border-white/20">
              <RadixAlertDialog.Title className="text-foreground text-xl font-bold flex items-center gap-2">
                <Flag className="size-5 text-red-500" />
                {t("game:finishQuizConfirmTitle")}
              </RadixAlertDialog.Title>

              <RadixAlertDialog.Description className="text-muted-foreground mt-3 text-sm">
                {t("game:finishQuizConfirmDesc", {
                  submitted: totalSubmissions,
                  total: totalParticipants,
                })}
              </RadixAlertDialog.Description>

              <div className="mt-6 flex justify-end gap-2">
                <RadixAlertDialog.Cancel asChild>
                  <Button className="bg-accent text-accent-foreground px-4 py-2 text-sm font-semibold">
                    {t("common:cancel")}
                  </Button>
                </RadixAlertDialog.Cancel>

                <RadixAlertDialog.Action asChild>
                  <Button
                    className="bg-red-600 px-5 py-2 text-sm font-bold text-white hover:bg-red-500"
                    onClick={handleFinishQuiz}
                  >
                    {t("game:finishQuizNow")}
                  </Button>
                </RadixAlertDialog.Action>
              </div>
            </RadixAlertDialog.Content>
          </RadixAlertDialog.Portal>
        </RadixAlertDialog.Root>
      </div>

      {/* Participants Live Grid */}
      <div className="my-6 grid flex-1 auto-rows-max grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {progressList.map((prog) => {
          const totalQ = prog.totalQuestions || totalQuestions || questions.length || 1
          const percent = Math.min(100, Math.round((prog.answeredCount / totalQ) * 100))

          return (
            <div
              key={prog.playerId}
              role="button"
              tabIndex={0}
              onClick={() => handleViewPlayerProgress(prog.playerId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  handleViewPlayerProgress(prog.playerId)
                }
              }}
              className={clsx(
                "flex cursor-pointer flex-col justify-between rounded-2xl p-4 shadow-xl backdrop-blur-md transition-all border hover:scale-[1.01] hover:border-primary/60 active:scale-[0.99]",
                loadingPlayerId === prog.playerId && "opacity-75",
                prog.completed
                  ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-100"
                  : "bg-black/40 border-white/20 text-white",
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-base font-extrabold">{prog.username}</h3>
                  {prog.completed ? (
                    <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-300">
                      <CheckCircle2 className="size-3" />
                      <span>
                        {t("game:submittedBadge")}
                        {prog.timeTakenSeconds !== undefined
                          ? ` (${formatDuration(prog.timeTakenSeconds)})`
                          : ""}
                      </span>
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                      {t("game:inProgressBadge")}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-white/70">
                  <span>
                    {prog.segment ? (
                      <span className="mr-1.5 rounded bg-indigo-500/80 px-1.5 py-0.5 text-[11px] font-bold text-white">
                        {prog.segment}
                      </span>
                    ) : null}
                    {prog.answeredCount} / {totalQ} {t("game:answered")}
                  </span>
                  {prog.skippedCount > 0 && (
                    <span className="flex items-center gap-1 text-amber-300">
                      <FastForward className="size-3" />
                      <span>{prog.skippedCount} {t("game:skippedBadge")}</span>
                    </span>
                  )}
                </div>

                {/* Progress bar */}
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={clsx(
                      "h-full rounded-full transition-all duration-300",
                      prog.completed ? "bg-emerald-400" : "bg-primary",
                    )}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 text-xs font-bold">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={clsx(
                      "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5",
                      prog.connected !== false
                        ? "bg-emerald-500/15 text-emerald-300"
                        : prog.timedOut
                          ? "bg-amber-500/15 text-amber-300 animate-pulse"
                          : "bg-red-500/15 text-red-300",
                    )}
                  >
                    <span
                      className={clsx(
                        "size-1.5 rounded-full",
                        prog.connected !== false
                          ? "bg-emerald-400"
                          : prog.timedOut
                            ? "bg-amber-400"
                            : "bg-red-400",
                      )}
                    />
                    <span>
                      {prog.connected !== false
                        ? t("game:statusConnected", "Connected")
                        : prog.timedOut
                          ? t("game:statusReconnecting", "Reconnecting...")
                          : t("game:statusDisconnected", "Disconnected")}
                    </span>
                  </span>
                  {(prog.tabSwitchCount ?? 0) > 0 && (
                    <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-bold text-rose-300">
                      Tab: {prog.tabSwitchCount}
                    </span>
                  )}
                  {(prog.splitScreenCount ?? 0) > 0 && (
                    <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-[11px] font-bold text-orange-300">
                      Split: {prog.splitScreenCount}
                    </span>
                  )}
                  {(prog.screenshotCount ?? 0) > 0 && (
                    <span className="rounded-full bg-purple-500/20 px-2 py-0.5 text-[11px] font-bold text-purple-300">
                      Shot: {prog.screenshotCount}
                    </span>
                  )}
                  {prog.segment && (
                    <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[11px] font-bold text-indigo-300">
                      {prog.segment}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      if (socket && gameId) {
                        socket.emit(EVENTS.MANAGER.KICK_PLAYER, {
                          gameId,
                          playerId: prog.playerId,
                        })
                      }
                    }}
                    title="Kick participant"
                    className="inline-flex items-center gap-1 rounded-full bg-red-500/20 hover:bg-red-500/40 px-2 py-0.5 text-[11px] font-bold text-red-300 transition-colors cursor-pointer"
                  >
                    <UserX className="size-3" />
                    <span>Kick</span>
                  </button>
                  <span className="font-black text-white/50">{percent}%</span>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {selectedEvaluation && (
        <PlayerEvaluationModal
          evaluation={selectedEvaluation}
          onClose={() => setSelectedEvaluation(null)}
        />
      )}
    </div>
  )
}

export default HostSelfPaced
