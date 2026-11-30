import { EVENTS, MAX_ANSWERS } from "@razzia/common/constants"
import { z } from "zod"

const gameMessageValidator = z.object({ gameId: z.string().min(1) })

const answerKeysValidator = z
  .array(z.number())
  .max(MAX_ANSWERS)
  .refine((keys) => new Set(keys).size === keys.length)

export const clientEventValidators = {
  [EVENTS.MANAGER.RECONNECT]: gameMessageValidator,
  [EVENTS.MANAGER.LEAVE]: gameMessageValidator,
  [EVENTS.MANAGER.KICK_PLAYER]: gameMessageValidator.extend({
    playerId: z.string().min(1),
  }),
  [EVENTS.MANAGER.START_GAME]: gameMessageValidator,
  [EVENTS.MANAGER.ADVANCE]: gameMessageValidator,
  [EVENTS.MANAGER.SET_LOCK]: gameMessageValidator.extend({
    locked: z.boolean(),
  }),
  [EVENTS.PLAYER.LOGIN]: z.object({ ticket: z.string().min(1) }),
  [EVENTS.PLAYER.RECONNECT]: gameMessageValidator,
  [EVENTS.PLAYER.LEAVE]: gameMessageValidator,
  [EVENTS.PLAYER.SELECTED_ANSWER]: gameMessageValidator.extend({
    data: z.object({
      answerKeys: answerKeysValidator,
      questionIndex: z.number().int().min(0).optional(),
    }),
  }),
  [EVENTS.PLAYER.SKIP_QUESTION]: gameMessageValidator.extend({
    questionIndex: z.number().int().min(0),
  }),
  [EVENTS.PLAYER.SUBMIT_QUIZ]: gameMessageValidator,
  [EVENTS.PLAYER.CHEATING_DETECTED]: gameMessageValidator.extend({
    reason: z.string().optional(),
  }),
  [EVENTS.PLAYER.REQUEST_RESULTS]: gameMessageValidator,
  [EVENTS.MANAGER.RESPOND_RESULT_REQUEST]: gameMessageValidator.extend({
    playerId: z.string().optional(),
    allowAll: z.boolean().optional(),
    approved: z.boolean(),
  }),
  [EVENTS.MANAGER.GET_PLAYER_EVALUATION]: gameMessageValidator.extend({
    playerId: z.string().min(1),
  }),
  [EVENTS.PLAYER.SEND_REACTION]: gameMessageValidator.extend({
    emoji: z.string().max(8),
  }),
  [EVENTS.MANAGER.PAUSE_GAME]: gameMessageValidator,
  [EVENTS.MANAGER.RESUME_GAME]: gameMessageValidator,
}
