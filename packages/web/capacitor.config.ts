import type { CapacitorConfig } from "@capacitor/cli"

const config: CapacitorConfig = {
  appId: "com.nlfquiz.app",
  appName: "NLFQuiz",
  webDir: "dist",
  server: {
    url: "https://nlfquiz26.onrender.com",
    cleartext: false,
    androidScheme: "https",
  },
}

export default config
