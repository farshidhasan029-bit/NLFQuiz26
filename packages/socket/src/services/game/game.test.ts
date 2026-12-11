import {
  EVENTS,
  NO_TIME_LIMIT,
  QUESTION_TYPES,
  QUIZZ_MODES,
  SCORING_MODES,
} from "@razzia/common/constants"
import type { GameSettings, Question, Quizz } from "@razzia/common/types/game"
import { STATUS } from "@razzia/common/types/game/status"
import {
  getPath,
  getResultById,
  getResultsMeta,
} from "@razzia/socket/services/config"
import Game from "@razzia/socket/services/game"
import { createFakeIo } from "@razzia/socket/test/fake-io"
import {
  createEstimationQuestion,
  createQuestion,
  createQuizz,
} from "@razzia/socket/test/fixtures"
import fs from "fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const FIRST_QUESTION_DELAY_MS = 8000
const NEXT_QUESTION_DELAY_MS = 2000
const TICK_MS = 1000

const MANAGER = "manager"

const setup = (
  quizz: Quizz,
  players = ["Alice", "Bob"],
  settings: Partial<GameSettings> = {
    hidePlayerResults: false,
    pauseOnDisconnect: false,
    selfPaced: false,
  },
) => {
  const fake = createFakeIo()
  const game = new Game(fake.io, MANAGER, quizz)
  game.updateSettings({
    hidePlayerResults: false,
    pauseOnDisconnect: false,
    selfPaced: false,
    ...settings,
  })
  const manager = fake.createSocket(MANAGER)

  game.reconnect(manager)

  const sockets = players.map((username) => {
    const socket = fake.createSocket(username.toLowerCase())

    game.join(socket, username)

    return socket
  })

  const status = (room: string) => fake.lastStatus(room)

  const reachAnswers = async (question: Question, first = true) => {
    await vi.advanceTimersByTimeAsync(
      (first ? FIRST_QUESTION_DELAY_MS : NEXT_QUESTION_DELAY_MS) +
        question.cooldown * 1000,
    )

    expect(status(game.gameId)?.name).toBe(STATUS.SELECT_ANSWER)
  }

  const start = async () => {
    void game.start(manager)
    await reachAnswers(quizz.questions[0])
  }

  return { ...fake, game, manager, sockets, status, start, reachAnswers }
}

beforeEach(() => {
  fs.rmSync(getPath("results"), { recursive: true, force: true })
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("joining a game", () => {
  it("requires a username unless usernames are generated", () => {
    const { game, createSocket } = setup(createQuizz([createQuestion()]), [])

    expect(game.join(createSocket("a"))).toBe("errors:auth.usernameTooShort")

    game.updateSettings({ generatedUsernames: true })

    expect(game.join(createSocket("b"), "Ignored")).toBeNull()
    expect(game.players[0].username).not.toBe("Ignored")
  })

  it("refuses players once the game is locked", () => {
    const { game, createSocket, lastEvent } = setup(
      createQuizz([createQuestion()]),
      [],
    )

    game.setLocked(true)

    expect(lastEvent(MANAGER, EVENTS.MANAGER.LOCK_UPDATED)?.data).toBe(true)
    expect(game.join(createSocket("a"), "Alice")).toBe("errors:game.locked")
  })

  it("re-join from the same clientId is treated as a reconnect (not an error)", () => {
    const { game, createSocket, lastEvent } = setup(createQuizz([createQuestion()]), [
      "Alice",
    ])

    // Same clientId "alice" but a new socket — should silently reconnect
    const newSocket = createSocket("other-socket", "alice")
    expect(game.join(newSocket, "Alice")).toBeNull()
    // The player should receive SUCCESS_RECONNECT (not a join error)
    expect(lastEvent(newSocket.id, EVENTS.PLAYER.SUCCESS_RECONNECT)).toBeTruthy()
  })

  it("notifies the manager and the players", () => {
    const { game, lastEvent } = setup(createQuizz([createQuestion()]))

    expect(lastEvent(MANAGER, EVENTS.MANAGER.NEW_PLAYER)?.data).toMatchObject({
      username: "Bob",
    })
    expect(lastEvent(game.gameId, EVENTS.GAME.TOTAL_PLAYERS)?.data).toBe(2)
  })

  it("lets the manager kick a player", () => {
    const { game, lastEvent } = setup(createQuizz([createQuestion()]))

    game.kickPlayer("alice")

    expect(game.players.map((p) => p.username)).toEqual(["Bob"])
    expect(lastEvent("alice", EVENTS.GAME.RESET)?.data).toBe(
      "errors:game.kickedByManager",
    )
  })

  it("automatically expels a player for cheating and blocks re-entry", () => {
    const { game, lastEvent, createSocket } = setup(createQuizz([createQuestion()]))
    const aliceSocket = createSocket("alice", "alice")

    game.expelCheater(aliceSocket, "screen_split")

    expect(game.players.map((p) => p.username)).toEqual(["Bob"])
    expect(lastEvent("alice", EVENTS.GAME.RESET)?.data).toBe(
      "errors:game.expelledForCheating",
    )
    expect(lastEvent(MANAGER, EVENTS.MANAGER.PLAYER_EXPELLED)?.data).toEqual({
      playerId: "alice",
      username: "Alice",
      reason: "screen_split",
    })

    // Cheater cannot rejoin or reconnect
    expect(game.isExpelled("alice")).toBe(true)
    expect(game.join(createSocket("alice-attempt", "alice"), "Alice")).toBe(
      "errors:game.expelledForCheating",
    )
    const newAliceSocket = createSocket("alice-reconnect", "alice")
    game.reconnect(newAliceSocket)
    expect(lastEvent("alice-reconnect", EVENTS.GAME.RESET)?.data).toBe(
      "errors:game.expelledForCheating",
    )
  })

  it("notifies manager when cheating detected (host decides to kick)", () => {
    const { game, lastEvent, createSocket } = setup(createQuizz([createQuestion()]))
    game.updateSettings({
      antiCheatMode: "penalty",
      antiCheatPenaltyPoints: 300,
    })

    const aliceSocket = createSocket("alice", "alice")
    const alicePlayer = game.players.find((p) => p.id === "alice")!
    alicePlayer.points = 1000

    game.handleCheatingDetected(aliceSocket, "tab_switch")

    // Alice is NOT expelled automatically
    expect(game.players.map((p) => p.username)).toContain("Alice")
    expect(game.isExpelled("alice")).toBe(false)

    // Alice points are NOT deducted automatically
    expect(alicePlayer.points).toBe(1000)

    // Manager is alerted so they can decide to kick
    expect(lastEvent(MANAGER, EVENTS.MANAGER.PLAYER_CHEAT_DETECTED)?.data).toEqual({
      playerId: "alice",
      username: "Alice",
      reason: "tab_switch",
      tabSwitchCount: 1,
      splitScreenCount: 0,
      screenshotCount: 0,
    })
  })
})

describe("quiz flow", () => {
  it("refuses to start without players", async () => {
    const { game, manager, lastEvent } = setup(
      createQuizz([createQuestion()]),
      [],
    )

    await game.start(manager)

    expect(game.started).toBe(false)
    expect(lastEvent(MANAGER, EVENTS.GAME.ERROR_MESSAGE)?.data).toBe(
      "errors:game.noPlayersConnected",
    )
  })

  it("refuses to start when every player is away", async () => {
    const { game, manager, sockets, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )

    for (const socket of sockets) {
      game.setPlayerDisconnected(socket.id)
    }

    await game.start(manager)

    expect(game.started).toBe(false)
    expect(game.players).toHaveLength(0)
    expect(lastEvent(MANAGER, EVENTS.GAME.ERROR_MESSAGE)?.data).toBe(
      "errors:game.noPlayersConnected",
    )
  })

  it("removes away players when the game starts", async () => {
    const { game, sockets, start, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice, bob] = sockets

    game.setPlayerDisconnected(bob.id)
    await start()

    expect(game.players.map((player) => player.id)).toEqual([alice.id])
    expect(lastEvent(MANAGER, EVENTS.MANAGER.REMOVE_PLAYER)?.data).toBe(bob.id)
  })

  it("plays a full game and saves the result", async () => {
    const questions = [
      createQuestion({ solutions: [0] }),
      createQuestion({ solutions: [1] }),
    ]
    const { game, sockets, status, start, reachAnswers } = setup(
      createQuizz(questions),
    )
    const [alice, bob] = sockets

    await start()

    expect(game.updateSettings({ answersOnly: true })).toBe(false)

    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(5000)
    game.selectAnswer(bob, [1])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("alice")).toMatchObject({
      name: STATUS.SHOW_RESULT,
      data: { correct: true, points: 1000, rank: 1, aheadOfMe: null },
    })
    expect(status("bob")).toMatchObject({
      name: STATUS.SHOW_RESULT,
      data: { correct: false, rank: 2, aheadOfMe: "Alice" },
    })
    expect(status(MANAGER)).toMatchObject({
      name: STATUS.SHOW_RESPONSES,
      data: { responses: { 0: 1, 1: 1 } },
    })

    game.advance()

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_LEADERBOARD)

    game.advance()
    await reachAnswers(questions[1], false)
    await vi.advanceTimersByTimeAsync(questions[1].time * 1000)

    expect(status("alice")?.data).toMatchObject({ correct: false })

    game.advance()

    expect(status(MANAGER)).toMatchObject({
      name: STATUS.FINISHED,
      data: { top: [{ username: "Alice", points: 1000 }, { username: "Bob" }] },
    })
    expect(status("bob")?.data).toMatchObject({ rank: 2 })
    expect(status("bob")?.data.top).toEqual([
      { username: "Alice", points: 1000 },
      { username: "Bob", points: 0 },
    ])
    expect(getResultsMeta().at(0)).toMatchObject({
      gameMode: QUIZZ_MODES.QUIZ,
      playerCount: 2,
    })
  })

  it("lets the manager skip the remaining answer time", async () => {
    const { game, status, start } = setup(createQuizz([createQuestion()]))

    await start()
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_RESPONSES)
  })

  it("ignores answers sent outside of the answer phase", async () => {
    const { game, sockets, status, manager } = setup(
      createQuizz([createQuestion({ time: NO_TIME_LIMIT })]),
    )
    const [alice, bob] = sockets

    game.selectAnswer(alice, [0])
    void game.start(manager)
    await vi.advanceTimersByTimeAsync(FIRST_QUESTION_DELAY_MS)

    expect(status(game.gameId)?.name).toBe(STATUS.SHOW_QUESTION)

    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(3000)

    expect(status(game.gameId)?.name).toBe(STATUS.SELECT_ANSWER)

    game.selectAnswer(bob, [0])
    game.advance()
    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("bob")?.data).toMatchObject({ correct: true, points: 1000 })
    expect(status("alice")?.data).toMatchObject({ correct: false })
  })

  it("ends the round once every connected player answered", async () => {
    const { game, sockets, status, start } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice, bob] = sockets

    await start()
    game.setPlayerDisconnected(bob.id)
    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_RESPONSES)
  })

  it("ends the round when the last player left to answer leaves", async () => {
    const { game, sockets, status, start } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)).toBeUndefined()

    game.setPlayerDisconnected(bob.id)
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_RESPONSES)
  })

  it("only counts the first answer of a player", async () => {
    const { game, sockets, status, start } = setup(
      createQuizz([createQuestion({ solutions: [0] })]),
      ["Alice", "Bob"],
    )
    const [alice] = sockets

    await start()
    game.selectAnswer(alice, [1])
    game.selectAnswer(alice, [0])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("alice")?.data).toMatchObject({ correct: false })
  })

  it("skips the leaderboard between questions of the same category", async () => {
    const questions = [
      createQuestion({ category: "Geography" }),
      createQuestion({ category: "Geography " }),
    ]
    const { game, status, start } = setup(createQuizz(questions))

    await start()
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)
    game.advance()

    expect(status(game.gameId)?.name).toBe(STATUS.SHOW_PREPARED)
  })

  it("shows the score movement of the whole round", async () => {
    const questions = [
      createQuestion({ category: "Round 1" }),
      createQuestion({ category: "Round 1" }),
      createQuestion({ category: "Round 2" }),
    ]
    const { game, sockets, status, start, reachAnswers } = setup(
      createQuizz(questions),
    )
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [0])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)
    game.advance()

    await reachAnswers(questions[1], false)
    game.selectAnswer(bob, [0])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)
    game.advance()

    expect(status(MANAGER)).toMatchObject({
      name: STATUS.SHOW_LEADERBOARD,
      data: {
        oldLeaderboard: [{ points: 0 }, { points: 0 }],
        leaderboard: [{ points: 1000 }, { points: 1000 }],
      },
    })
  })

  it("scores by answer order when there is no time limit", async () => {
    const { game, sockets, status, start } = setup(
      createQuizz([createQuestion({ time: NO_TIME_LIMIT })]),
    )
    const [alice, bob] = sockets

    await start()
    await vi.advanceTimersByTimeAsync(60_000)
    game.selectAnswer(bob, [0])
    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("bob")?.data).toMatchObject({ points: 1000 })
    expect(status("alice")?.data).toMatchObject({ points: 500 })
  })

  it("clamps estimations to the range and ignores invalid ones", async () => {
    const { game, sockets, status, start } = setup(
      createQuizz([createEstimationQuestion()]),
    )
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [500])
    game.selectAnswer(bob, [Number.NaN])

    expect(status("alice")?.name).toBe(STATUS.WAIT)
    expect(status("bob")).toBeUndefined()

    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)?.data).toMatchObject({ responses: { 100: 1 } })
  })

  it("advances automatically when enabled", async () => {
    const { game, status, start, events } = setup(
      createQuizz([createQuestion(), createQuestion()]),
    )

    game.updateSettings({
      autoAdvance: { enable: true, responsesDelay: 3, leaderboardDelay: 3 },
    })

    await start()
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_RESPONSES)
    expect(events(MANAGER, EVENTS.MANAGER.AUTO_ADVANCE).at(-1)?.data).toEqual({
      seconds: 3,
      total: 3,
    })

    await vi.advanceTimersByTimeAsync(3000)

    expect(status(MANAGER)?.name).toBe(STATUS.SHOW_LEADERBOARD)
  })
})

describe("game result", () => {
  it("records the real correctness and points of every answer", async () => {
    const question = createQuestion({
      type: QUESTION_TYPES.MULTI,
      solutions: [0, 1],
      penalty: 100,
      options: { scoringMode: SCORING_MODES.STRICT },
    })
    const { game, sockets, start } = setup(createQuizz([question]), [
      "Alice",
      "Bob",
      "Carol",
    ])
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [0])
    game.selectAnswer(bob, [0, 1])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)
    game.advance()

    const [meta] = getResultsMeta()

    expect(getResultById(meta.id).questions[0].playerAnswers).toEqual([
      { playerName: "Alice", answerIds: [0], correct: false, points: -100 },
      { playerName: "Bob", answerIds: [0, 1], correct: true, points: 1000 },
      { playerName: "Carol", answerIds: null, correct: false, points: 0 },
    ])
  })
})

describe("survey flow", () => {
  it("collects answers without scoring them", async () => {
    const quizz = createQuizz(
      [createQuestion({ solutions: undefined })],
      QUIZZ_MODES.SURVEY,
    )
    const { game, sockets, status, start } = setup(quizz)
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [2])
    game.selectAnswer(bob, [2])
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("alice")?.name).toBe(STATUS.WAIT)
    expect(status(MANAGER)).toMatchObject({
      name: STATUS.SHOW_RESPONSES,
      data: { responses: { 2: 2 } },
    })

    game.advance()

    expect(status(MANAGER)).toMatchObject({
      name: STATUS.SUMMARY,
      data: { totalPlayers: 2, totalQuestions: 1 },
    })
    expect(getResultsMeta().at(0)?.gameMode).toBe(QUIZZ_MODES.SURVEY)
  })
})

describe("player connection updates", () => {
  it("tells the manager when a player's connection times out", () => {
    const { game, sockets, lastEvent } = setup(createQuizz([createQuestion()]))
    const [alice] = sockets

    game.setPlayerDisconnected(alice.id, true)

    expect(
      lastEvent(MANAGER, EVENTS.MANAGER.PLAYER_UPDATED)?.data,
    ).toMatchObject({
      previousId: alice.id,
      player: { id: alice.id, connected: false },
      timedOut: true,
    })
  })

  it("tells the manager when a player comes back on a new socket", () => {
    const { game, sockets, createSocket, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice] = sockets

    game.setPlayerDisconnected(alice.id)
    game.reconnect(createSocket("alice-new", "alice"))

    expect(
      lastEvent(MANAGER, EVENTS.MANAGER.PLAYER_UPDATED)?.data,
    ).toMatchObject({
      previousId: alice.id,
      player: { id: "alice-new", connected: true },
      timedOut: false,
    })
  })

  it("only counts connected players in the lobby", () => {
    const { game, sockets, createSocket, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice] = sockets

    game.setPlayerDisconnected(alice.id)

    expect(lastEvent(game.gameId, EVENTS.GAME.TOTAL_PLAYERS)?.data).toBe(1)

    game.reconnect(createSocket("alice-new", "alice"))

    expect(lastEvent(game.gameId, EVENTS.GAME.TOTAL_PLAYERS)?.data).toBe(2)
  })

  it("keeps counting away players once the game started", async () => {
    const { game, sockets, start, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice] = sockets

    await start()
    game.setPlayerDisconnected(alice.id)

    expect(lastEvent(game.gameId, EVENTS.GAME.TOTAL_PLAYERS)?.data).toBe(2)
  })
})

describe("reconnection", () => {
  it("restores a disconnected player on a new socket", async () => {
    const { game, sockets, start, createSocket, lastEvent } = setup(
      createQuizz([createQuestion()]),
    )
    const [alice] = sockets

    await start()
    game.setPlayerDisconnected(alice.id)

    const newSocket = createSocket("alice-new", "alice")

    game.reconnect(newSocket)

    expect(game.players[0]).toMatchObject({ id: "alice-new", connected: true })
    expect(
      lastEvent("alice-new", EVENTS.PLAYER.SUCCESS_RECONNECT)?.data,
    ).toMatchObject({
      currentQuestion: { current: 1, total: 1 },
      status: { name: STATUS.SELECT_ANSWER },
    })
  })

  it("lets a player take over a connection not closed yet", async () => {
    const { game, sockets, start, createSocket, lastEvent, disconnected } =
      setup(createQuizz([createQuestion()]))
    const [alice] = sockets

    await start()
    game.reconnect(createSocket("alice-new", "alice"))

    expect(game.players[0]).toMatchObject({ id: "alice-new", connected: true })
    expect(
      lastEvent("alice-new", EVENTS.PLAYER.SUCCESS_RECONNECT),
    ).toBeDefined()
    expect(disconnected).toEqual([alice.id])
  })

  it("keeps the answer of a player who reconnects before the result", async () => {
    const { game, sockets, start, createSocket, status } = setup(
      createQuizz([createQuestion({ solutions: [0] })]),
    )
    const [alice] = sockets

    await start()
    game.selectAnswer(alice, [0])
    game.setPlayerDisconnected(alice.id)
    game.reconnect(createSocket("alice-new", "alice"))
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("alice-new")?.data).toMatchObject({ correct: true })
  })

  it("refuses a second answer after a reconnection", async () => {
    const { game, sockets, start, createSocket, status } = setup(
      createQuizz([createQuestion({ solutions: [0] })]),
    )
    const [alice] = sockets

    await start()
    game.selectAnswer(alice, [0])

    const aliceNew = createSocket("alice-new", "alice")

    game.reconnect(aliceNew)
    game.selectAnswer(aliceNew, [1])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(status("alice-new")?.data).toMatchObject({ correct: true })
  })

  it("hands the game over to the latest manager connection", () => {
    const { game, createSocket, lastEvent, disconnected } = setup(
      createQuizz([createQuestion()]),
    )

    game.reconnect(createSocket("manager-tab-2", MANAGER))

    expect(game.manager).toMatchObject({ id: "manager-tab-2", connected: true })
    expect(
      lastEvent("manager-tab-2", EVENTS.MANAGER.SUCCESS_RECONNECT),
    ).toBeDefined()
    expect(lastEvent(MANAGER, EVENTS.GAME.RESET)?.data).toBe(
      "errors:game.managerAlreadyConnected",
    )
    expect(disconnected).toEqual([MANAGER])
  })
})

describe("manager grace period", () => {
  const GRACE_MS = 30_000

  it("closes the lobby when the manager does not come back in time", async () => {
    const { game } = setup(createQuizz([createQuestion()]))
    const onTimeout = vi.fn()

    game.setManagerDisconnected()
    game.waitForManager(onTimeout)
    await vi.advanceTimersByTimeAsync(GRACE_MS - TICK_MS)

    expect(onTimeout).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(TICK_MS)

    expect(onTimeout).toHaveBeenCalledOnce()
  })

  it("keeps the lobby when the manager comes back in time", async () => {
    const { game, createSocket } = setup(createQuizz([createQuestion()]))
    const onTimeout = vi.fn()

    game.setManagerDisconnected()
    game.waitForManager(onTimeout)
    await vi.advanceTimersByTimeAsync(GRACE_MS / 2)
    game.reconnect(createSocket("manager-new", MANAGER))
    await vi.advanceTimersByTimeAsync(GRACE_MS)

    expect(onTimeout).not.toHaveBeenCalled()
  })
})

describe("hidePlayerResults (blind / competition mode)", () => {
  it("hides question correctness, points, and rank from participants", async () => {
    const question = createQuestion({ solutions: [0] })
    const { game, sockets, status, start } = setup(
      createQuizz([question]),
      ["Alice", "Bob"],
      { hidePlayerResults: true, pauseOnDisconnect: false },
    )
    const [alice, bob] = sockets

    await start()
    game.selectAnswer(alice, [0])
    game.selectAnswer(bob, [1])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    // Participants receive generic waiting state with no answer correctness or ranking
    expect(status("alice")).toMatchObject({
      name: STATUS.WAIT,
      data: { text: "game:answerRecordedWaitHost" },
    })
    expect(status("bob")).toMatchObject({
      name: STATUS.WAIT,
      data: { text: "game:answerRecordedWaitHost" },
    })

    // Manager still receives full responses with solution counts
    expect(status(MANAGER)).toMatchObject({
      name: STATUS.SHOW_RESPONSES,
      data: { responses: { 0: 1, 1: 1 } },
    })
  })

  it("hides podium ranks from participants upon quiz finish", async () => {
    const question = createQuestion({ solutions: [0] })
    const { game, sockets, status, start } = setup(
      createQuizz([question]),
      ["Alice", "Bob"],
      { hidePlayerResults: true, pauseOnDisconnect: false },
    )
    const [alice] = sockets

    await start()
    game.selectAnswer(alice, [0])
    game.advance()
    await vi.advanceTimersByTimeAsync(TICK_MS)

    // Move to finish
    game.advance()

    // Host receives full top 3 podium
    expect(status(MANAGER)).toMatchObject({
      name: STATUS.FINISHED,
      data: {
        top: [{ username: "Alice", points: 1000 }, { username: "Bob" }],
      },
    })

    // Participant receives FINISHED without rank or top list
    expect(status("alice")).toMatchObject({
      name: STATUS.FINISHED,
      data: {
        rank: undefined,
        top: [],
      },
    })
  })
})

describe("pauseOnDisconnect (offline timer freeze)", () => {
  it("pauses the round timer when an unanswered player disconnects during question", async () => {
    const { game, sockets, start, lastEvent } = setup(
      createQuizz([createQuestion()]),
      ["Alice", "Bob"],
      { pauseOnDisconnect: true },
    )
    const [alice, bob] = sockets

    await start()
    expect(game.isPaused).toBe(false)

    // Bob disconnects before answering
    game.setPlayerDisconnected(bob.id)

    expect(game.isPaused).toBe(true)
    expect(lastEvent(game.gameId, EVENTS.GAME.PAUSE_UPDATE)?.data).toMatchObject({
      paused: true,
      reason: "player_offline",
      username: "Bob",
    })

    // Alice answering does NOT end the round prematurely while game is paused and Bob is offline
    game.selectAnswer(alice, [0])
    await vi.advanceTimersByTimeAsync(TICK_MS)
    expect(game.isPaused).toBe(true)
  })

  it("auto-resumes the round timer when the offline player reconnects", async () => {
    const { game, sockets, start, createSocket, lastEvent } = setup(
      createQuizz([createQuestion()]),
      ["Alice", "Bob"],
      { pauseOnDisconnect: true },
    )
    const [alice, bob] = sockets

    await start()
    game.setPlayerDisconnected(bob.id)
    expect(game.isPaused).toBe(true)

    // Bob reconnects
    game.reconnect(createSocket("bob-new", "bob"))

    expect(game.isPaused).toBe(false)
    expect(lastEvent(game.gameId, EVENTS.GAME.PAUSE_UPDATE)?.data).toMatchObject({
      paused: false,
    })
  })
})

describe("ultimateTimer (overall quiz time limit)", () => {
  it("counts down and force-finishes the quiz when timer reaches 0", async () => {
    const { game, start, lastEvent } = setup(
      createQuizz([createQuestion({ time: 60 })]),
      ["Alice", "Bob"],
      {
        ultimateTimer: {
          enable: true,
          duration: 30, // 30 seconds limit
        },
      },
    )

    await start()

    // Timer starts and emits initial update
    const initialEvent = lastEvent(game.gameId, EVENTS.GAME.ULTIMATE_TIMER_UPDATE)
    expect(initialEvent?.data).toMatchObject({
      active: true,
      remaining: expect.any(Number),
      total: 30,
    })

    // Advance 30 seconds
    await vi.advanceTimersByTimeAsync(30 * TICK_MS)

    // Quiz has expired and finished
    expect(lastEvent(game.gameId, EVENTS.GAME.ULTIMATE_TIMER_EXPIRED)).toBeDefined()
    expect(game.started).toBe(false)
  })
})

describe("device tracking (same-device join records)", () => {
  it("records device join count when deviceId is provided", () => {
    const fake = createFakeIo()
    const game = new Game(fake.io, "manager", createQuizz([createQuestion()]))
    const socket1 = fake.createSocket("client1")
    const socket2 = fake.createSocket("client2")

    // First join from device "dev_phone_1"
    game.join(socket1, "Alice", "dev_phone_1")
    expect(game.players[0].deviceId).toBe("dev_phone_1")
    expect(game.players[0].deviceJoinCount).toBe(1)

    // Second join from same device "dev_phone_1"
    game.join(socket2, "Bob", "dev_phone_1")
    expect(game.players[1].deviceId).toBe("dev_phone_1")
    expect(game.players[1].deviceJoinCount).toBe(2)
  })
})

describe("maxParticipants (host participant capacity limit)", () => {
  it("rejects joins when room capacity is reached", () => {
    const fake = createFakeIo()
    const game = new Game(fake.io, "manager", createQuizz([createQuestion()]))
    game.updateSettings({ maxParticipants: 2 })

    const socket1 = fake.createSocket("client1")
    const socket2 = fake.createSocket("client2")
    const socket3 = fake.createSocket("client3")

    expect(game.join(socket1, "Alice")).toBeNull()
    expect(game.join(socket2, "Bob")).toBeNull()
    expect(game.players).toHaveLength(2)

    // Third participant exceeds limit
    const error = game.join(socket3, "Charlie")
    expect(error).toBe("errors:game.roomFull")
    expect(game.players).toHaveLength(2)
  })
})

describe("selfPaced (exam mode with question skipping & revisiting)", () => {
  it("broadcasts sanitized questions and allows answering, skipping, and submitting", async () => {
    const q1 = createQuestion({ question: "Question 1", solutions: [1] })
    const q2 = createQuestion({ question: "Question 2", solutions: [2] })
    const quizz = createQuizz([q1, q2])

    const fake = createFakeIo()
    const game = new Game(fake.io, MANAGER, quizz)
    game.updateSettings({ selfPaced: true, hidePlayerResults: false })
    const manager = fake.createSocket(MANAGER)
    game.reconnect(manager)

    const alice = fake.createSocket("alice")
    const bob = fake.createSocket("bob")
    game.join(alice, "Alice")
    game.join(bob, "Bob")

    // Start quiz
    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)

    const quizStatus = fake.lastStatus(alice.id)
    expect(quizStatus?.name).toBe(STATUS.SELF_PACED_QUIZ)
    const data = quizStatus?.data as any
    expect(data.questions).toHaveLength(2)
    // Check solutions are stripped for security
    expect(data.questions[0].solutions).toBeUndefined()
    expect(data.questions[1].solutions).toBeUndefined()

    // Alice skips question 0 and answers question 1
    game.skipQuestion(alice, 0)
    let lastProgress = fake.lastEvent(manager.id, EVENTS.GAME.PLAYER_PROGRESS_UPDATE)
    expect(lastProgress?.data).toMatchObject({
      username: "Alice",
      skippedCount: 1,
      answeredCount: 0,
    })

    game.selectAnswer(alice, [2], 1)
    lastProgress = fake.lastEvent(manager.id, EVENTS.GAME.PLAYER_PROGRESS_UPDATE)
    expect(lastProgress?.data).toMatchObject({
      username: "Alice",
      skippedCount: 1,
      answeredCount: 1,
    })

    // Alice revisits question 0 and answers it
    game.selectAnswer(alice, [1], 0)
    lastProgress = fake.lastEvent(manager.id, EVENTS.GAME.PLAYER_PROGRESS_UPDATE)
    expect(lastProgress?.data).toMatchObject({
      username: "Alice",
      skippedCount: 0,
      answeredCount: 2,
    })

    // Bob answers question 0 and submits
    game.selectAnswer(bob, [1], 0)
    game.submitQuiz(bob)

    // Alice submits
    game.submitQuiz(alice)

    // Both submitted, but game stays active until host ends it or ultimate timer expires
    expect(game.started).toBe(true)

    // Host ends the quiz manually
    game.advance()

    expect(game.started).toBe(false)
    const finishedStatus = fake.lastStatus(manager.id)
    expect(finishedStatus?.name).toBe(STATUS.FINISHED)

    // Alice queries the host to see her result and evaluation
    game.requestPlayerResults(alice)
    const requestUpdate = fake.lastEvent(manager.id, EVENTS.MANAGER.RESULT_REQUESTS_UPDATE)
    const requestUpdateData = requestUpdate?.data as Array<{ playerId: string; username: string }> | undefined
    expect(requestUpdateData).toHaveLength(1)
    expect(requestUpdateData?.[0]).toMatchObject({
      playerId: alice.id,
      username: "Alice",
    })

    // Host approves Alice's request
    game.respondResultRequest(manager, { playerId: alice.id, approved: true })
    const aliceEvaluation = fake.lastEvent(alice.id, EVENTS.PLAYER.RESULTS_EVALUATION)
    const aliceEvalData = aliceEvaluation?.data as { approved: boolean; evaluation: { username: string; totalQuestions: number; rank: number; questions: unknown[] } } | undefined
    expect(aliceEvalData).toMatchObject({
      approved: true,
      evaluation: {
        username: "Alice",
        totalQuestions: 2,
        rank: 1,
      },
    })
    expect(aliceEvalData?.evaluation.questions).toHaveLength(2)

    // Bob queries the host and host denies
    game.requestPlayerResults(bob)
    game.respondResultRequest(manager, { playerId: bob.id, approved: false })
    const bobEvaluation = fake.lastEvent(bob.id, EVENTS.PLAYER.RESULTS_EVALUATION)
    expect(bobEvaluation?.data).toMatchObject({
      approved: false,
    })
  })

  it("allows participants to join and answer questions smoothly while host is offline / disconnected after starting", async () => {
    const q1 = createQuestion()
    const q2 = createQuestion()
    const quizz = createQuizz([q1, q2])
    const { game, manager, sockets, createSocket, lastEvent, lastStatus } =
      setup(quizz, ["Alice"], {
        selfPaced: true,
        autoAdvance: {
          enable: true,
          responsesDelay: 0,
          leaderboardDelay: 0,
        },
      })

    const alice = sockets[0]

    // Start game
    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)
    expect(game.started).toBe(true)
    expect(lastStatus(alice.id)?.name).toBe(STATUS.SELF_PACED_QUIZ)

    // Host goes offline / switches app
    game.setManagerDisconnected()
    expect(game.manager.connected).toBe(false)

    // Bob joins AFTER game has started and while host is offline
    const bob = createSocket("bob")
    const joinError = game.join(bob, "Bob")
    expect(joinError).toBeNull()

    // Bob should immediately receive active status SELF_PACED_QUIZ with questions
    const bobJoinEvent = lastEvent(bob.id, EVENTS.GAME.SUCCESS_JOIN)
    const bobJoinData = bobJoinEvent?.data as { username: string; status: { name: string; data: { questions: unknown[] } } } | undefined
    expect(bobJoinData).toMatchObject({
      username: "Bob",
      status: {
        name: STATUS.SELF_PACED_QUIZ,
      },
    })
    expect(bobJoinData?.status.data.questions).toHaveLength(2)

    // Both Alice and Bob answer and submit questions smoothly without host
    game.selectAnswer(alice, [0], 0)
    game.selectAnswer(alice, [1], 1)
    game.submitQuiz(alice)

    game.selectAnswer(bob, [1], 0)
    game.selectAnswer(bob, [0], 1)
    game.submitQuiz(bob)

    // Game stays open until host reconnects and ends it (or ultimate timer expires)
    expect(game.started).toBe(true)

    // Host reconnects and receives in-progress SELF_PACED_QUIZ state
    const managerNew = createSocket("manager-reconnected", "manager")
    game.reconnect(managerNew)
    expect(game.manager.connected).toBe(true)
    const hostReconnectEvent = lastEvent(
      managerNew.id,
      EVENTS.MANAGER.SUCCESS_RECONNECT,
    )
    const hostReconnectData = hostReconnectEvent?.data as { status: { name: string } } | undefined
    expect(hostReconnectData?.status.name).toBe(STATUS.SELF_PACED_QUIZ)

    // Host commands the quiz to finish
    game.advance()
    expect(game.started).toBe(false)
    expect(lastStatus(alice.id)?.name).toBe(STATUS.FINISHED)
    expect(lastStatus(bob.id)?.name).toBe(STATUS.FINISHED)
    expect(lastStatus(managerNew.id)?.name).toBe(STATUS.FINISHED)
  })

  it("ends self-paced quiz automatically when the ultimate timer hits 0", async () => {
    const q1 = createQuestion({ solutions: [1] })
    const quizz = createQuizz([q1])
    const { game, manager, sockets, lastStatus } = setup(quizz, ["Alice", "Bob"], {
      selfPaced: true,
      ultimateTimer: {
        enable: true,
        duration: 10,
      },
    })

    const [alice] = sockets

    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)
    expect(game.started).toBe(true)

    // Alice answers and submits; Bob has not submitted yet
    game.selectAnswer(alice, [1], 0)
    game.submitQuiz(alice)
    expect(game.started).toBe(true)

    // Advance 10s so the ultimate timer expires
    await vi.advanceTimersByTimeAsync(10000)

    expect(game.started).toBe(false)
    expect(lastStatus(manager.id)?.name).toBe(STATUS.FINISHED)
    expect(lastStatus(alice.id)?.name).toBe(STATUS.FINISHED)
  })

  it("restores savedAnswers when a self-paced participant disconnects and reconnects", async () => {
    const q1 = createQuestion({ solutions: [1] })
    const q2 = createQuestion({ solutions: [2] })
    const quizz = createQuizz([q1, q2])
    const { game, manager, sockets, createSocket, lastEvent } = setup(
      quizz,
      ["Alice", "Bob"],
      { selfPaced: true },
    )

    const [alice] = sockets

    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)

    // Alice answers question 0
    game.selectAnswer(alice, [1], 0)

    // Alice disconnects and reconnects with a new socket
    game.setPlayerDisconnected(alice.id)
    const aliceNew = createSocket("alice-reconnected", alice.id)
    game.reconnect(aliceNew)

    const reconnectEvent = lastEvent(aliceNew.id, EVENTS.PLAYER.SUCCESS_RECONNECT)
    const reconnectData = reconnectEvent?.data as
      | {
          status: {
            name: string
            data: { savedAnswers?: Record<number, number[]> }
          }
        }
      | undefined

    expect(reconnectData?.status.name).toBe(STATUS.SELF_PACED_QUIZ)
    expect(reconnectData?.status.data.savedAnswers).toEqual({ 0: [1] })
  })

  it("warns participant and notifies host when participant goes offline more than 2 times", async () => {
    const q1 = createQuestion({ solutions: [1] })
    const quizz = createQuizz([q1])
    const { game, manager, sockets, createSocket, lastEvent } = setup(
      quizz,
      ["Alice", "Bob"],
      { selfPaced: true },
    )

    const [alice] = sockets
    const clientId = alice.id

    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)

    // 1st and 2nd disconnects: no warning yet
    game.setPlayerDisconnected(alice.id)
    expect(lastEvent(manager.id, EVENTS.MANAGER.PLAYER_OFFLINE_WARNING)).toBeUndefined()
    const alice2 = createSocket("alice-2", clientId)
    game.reconnect(alice2)

    game.setPlayerDisconnected(alice2.id)
    expect(lastEvent(manager.id, EVENTS.MANAGER.PLAYER_OFFLINE_WARNING)).toBeUndefined()
    const alice3 = createSocket("alice-3", clientId)
    game.reconnect(alice3)

    // 3rd disconnect (> 2): host gets PLAYER_OFFLINE_WARNING, participant gets OFFLINE_WARNING on reconnect
    game.setPlayerDisconnected(alice3.id)
    const hostWarn = lastEvent(manager.id, EVENTS.MANAGER.PLAYER_OFFLINE_WARNING)
    expect(hostWarn?.data).toMatchObject({
      playerId: alice3.id,
      username: "Alice",
      disconnectCount: 3,
    })

    const alice4 = createSocket("alice-4", clientId)
    game.reconnect(alice4)
    const playerWarn = lastEvent(alice4.id, EVENTS.PLAYER.OFFLINE_WARNING)
    expect(playerWarn?.data).toEqual({ disconnectCount: 3 })
  })

  it("breaks ties in self-paced mode by earliest submission time", async () => {
    const q1 = createQuestion({ solutions: [1] })
    const quizz = createQuizz([q1])
    const { game, manager, sockets, lastStatus } = setup(
      quizz,
      ["Alice", "Bob"],
      { selfPaced: true },
    )

    const [alice, bob] = sockets

    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)

    // Bob answers correctly and submits FIRST
    game.selectAnswer(bob, [1], 0)
    game.submitQuiz(bob)

    await vi.advanceTimersByTimeAsync(2000)

    // Alice answers correctly (same points) and submits SECOND
    game.selectAnswer(alice, [1], 0)
    game.submitQuiz(alice)

    game.advance()

    const finished = lastStatus(manager.id)?.data as
      | { top: Array<{ username: string; points: number }> }
      | undefined
    expect(finished?.top[0]?.username).toBe("Bob")
    expect(finished?.top[1]?.username).toBe("Alice")
    expect(finished?.top[0]?.points).toBe(finished?.top[1]?.points)
  })

  it("sends only the chosen segment questions to each participant", async () => {
    const q1 = createQuestion({ question: "Seg A Q1", category: "Seg A", solutions: [0] })
    const q2 = createQuestion({ question: "Seg B Q1", category: "Seg B", solutions: [1] })
    const q3 = createQuestion({ question: "Seg A Q2", category: "Seg A", solutions: [2] })
    const quizz = createQuizz([q1, q2, q3])

    const fake = createFakeIo()
    const game = new Game(fake.io, MANAGER, quizz)
    game.updateSettings({ selfPaced: true })
    const manager = fake.createSocket(MANAGER)
    game.reconnect(manager)

    const alice = fake.createSocket("alice")
    const bob = fake.createSocket("bob")
    game.join(alice, "Alice", undefined, "Seg A")
    game.join(bob, "Bob", undefined, "Seg B")

    void game.start(manager)
    await vi.advanceTimersByTimeAsync(6000)

    const aliceData = fake.lastStatus(alice.id)?.data as
      | { questions: Array<{ question: string; originalIndex?: number }> }
      | undefined
    const bobData = fake.lastStatus(bob.id)?.data as
      | { questions: Array<{ question: string; originalIndex?: number }> }
      | undefined

    expect(aliceData?.questions.map((q) => q.question)).toEqual(["Seg A Q1", "Seg A Q2"])
    expect(aliceData?.questions.map((q) => q.originalIndex)).toEqual([0, 2])
    expect(bobData?.questions.map((q) => q.question)).toEqual(["Seg B Q1"])
    expect(bobData?.questions.map((q) => q.originalIndex)).toEqual([1])
  })
})
