import type { CapacitorConfig } from "@capacitor/cli"

const config: CapacitorConfig = {
  appId: "com.nlfquiz.app",
  appName: "NLFQuiz",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
}

export default config
