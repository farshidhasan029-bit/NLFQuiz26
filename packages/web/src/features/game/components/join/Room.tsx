import { Capacitor } from "@capacitor/core"
import { BarcodeScanner } from "@capacitor-mlkit/barcode-scanning"
import Button from "@razzia/web/components/Button"
import { QrCode } from "lucide-react"
import Card from "@razzia/web/components/Card"
import PinInput from "@razzia/web/components/PinInput"
import { checkInviteCode } from "@razzia/web/features/game/queries"
import { usePlayerStore } from "@razzia/web/features/game/stores/player"
import { ApiError } from "@razzia/web/lib/api"
import { useMutation } from "@tanstack/react-query"
import { useSearch } from "@tanstack/react-router"
import { KeyRound } from "lucide-react"
import { type SubmitEvent, useEffect, useRef, useState } from "react"
import toast from "react-hot-toast"
import { useTranslation } from "react-i18next"

const Room = () => {
  const { updatePlayer } = usePlayerStore()
  const [invitation, setInvitation] = useState("")
  const { pin } = useSearch({ from: "/(auth)/" })
  // Store the last pin value that was auto-checked so we don't double-fire,
  // but also re-fire if the pin changes (e.g. different QR scan).
  const checkedPinRef = useRef<string | null>(null)
  const { t } = useTranslation()

  const { mutate: check, isPending } = useMutation({
    mutationFn: checkInviteCode,
    onSuccess: ({ generatedUsernames, segments }, code) => {
      updatePlayer({
        inviteCode: code,
        generatedUsernames,
        segments: segments ?? [],
      })
    },
    onError: (error) => {
      toast.error(
        t(error instanceof ApiError ? error.key : "errors:route.description"),
      )
    },
  })

  const handleJoin = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    check(invitation.replace(/\s/gu, ""))
  }

  const handleScanQr = async () => {
    try {
      const { camera } = await BarcodeScanner.requestPermissions()
      if (camera !== "granted" && camera !== "limited") {
        toast.error("Camera permission is required to scan QR codes.")
        return
      }
      if (Capacitor.getPlatform() === "android") {
        const { available } =
          await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable()
        if (!available) {
          toast("Installing QR scanner module...")
          await BarcodeScanner.installGoogleBarcodeScannerModule()
        }
      }
      const { barcodes } = await BarcodeScanner.scan()
      const raw = barcodes[0]?.rawValue?.trim()
      if (!raw) return
      let pin = raw
      try {
        const url = new URL(raw)
        pin = url.searchParams.get("pin") ?? raw
      } catch {
        // Not a URL, use raw value as PIN
      }
      const cleaned = pin.replace(/\s/gu, "")
      if (cleaned) {
        setInvitation(cleaned)
        check(cleaned)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not scan QR code."
      toast.error(msg || "Could not scan QR code.")
    }
  }

  useEffect(() => {
    // Auto-join when ?pin= is in the URL (e.g. from a QR code scan).
    // Track by value so a new QR code (different pin) is always re-checked.
    if (!pin || checkedPinRef.current === pin) return
    checkedPinRef.current = pin
    check(pin)
  }, [pin, check])

  return (
    <Card className="w-full max-w-[92vw] sm:max-w-[440px]">
      <form onSubmit={handleJoin} className="flex flex-col">
        <div className="mb-4 flex items-center justify-center">
          <div className="flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-1.5 border border-primary/25 shadow-sm">
            <KeyRound className="size-4 text-primary" />
            <p className="text-sm font-extrabold text-primary tracking-wide">
              {t("game:pinLabel")}
            </p>
          </div>
        </div>
        <PinInput value={invitation} onChange={setInvitation} />
        <Button type="submit" className="mt-5" disabled={isPending}>
          {t("common:submit")}
        </Button>
        {Capacitor.isNativePlatform() && (
          <Button
            type="button"
            onClick={handleScanQr}
            disabled={isPending}
            className="mt-2.5 flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 text-white"
          >
            <QrCode className="size-4" />
            <span>Scan QR Code</span>
          </Button>
        )}
      </form>
    </Card>
  )
}

export default Room
