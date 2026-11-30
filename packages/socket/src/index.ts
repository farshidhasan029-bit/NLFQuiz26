import { createAdaptorServer } from "@hono/node-server"
import { app, createSocketServer } from "@razzia/socket/app"
import { initConfig } from "@razzia/socket/services/config"
import Registry from "@razzia/socket/services/registry"

const WS_PORT = Number(process.env.SOCKET_PORT) || 3001
const APP_URL = process.env.APP_URL || `http://localhost:${WS_PORT}`
const KEEPALIVE_INTERVAL_MS = 14 * 60 * 1000 // 14 minutes (Render sleeps after 15)

initConfig()

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error)
})

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason)
})

const server = createAdaptorServer({ fetch: app.fetch })

createSocketServer(server)

server.listen(WS_PORT, () => {
  console.log(`Server running on port ${WS_PORT}`)

  // Keep Render free tier awake — ping /api/health every 14 minutes
  setInterval(() => {
    fetch(`${APP_URL}/api/health`)
      .then(() => console.log("[keepalive] ping ok"))
      .catch((err) => console.warn("[keepalive] ping failed:", err.message))
  }, KEEPALIVE_INTERVAL_MS)
})

process.on("SIGINT", () => {
  Registry.getInstance().cleanup()
  process.exit(0)
})

process.on("SIGTERM", () => {
  Registry.getInstance().cleanup()
  process.exit(0)
})
