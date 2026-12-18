import { useRef, useState } from "react"
import toast, { ToastBar, Toaster as ToasterRaw, type Toast } from "react-hot-toast"

const SwipeableToast = ({ t }: { t: Toast }) => {
  const startXRef = useRef<number | null>(null)
  const [offsetX, setOffsetX] = useState(0)

  const handlePointerDown = (e: React.PointerEvent) => {
    startXRef.current = e.clientX
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (startXRef.current === null) return
    setOffsetX(e.clientX - startXRef.current)
  }

  const handlePointerEnd = () => {
    if (startXRef.current === null) return
    if (Math.abs(offsetX) > 60) {
      toast.dismiss(t.id)
    } else {
      setOffsetX(0)
    }
    startXRef.current = null
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      style={{
        transform: `translateX(${offsetX}px)`,
        opacity: Math.max(0.2, 1 - Math.abs(offsetX) / 150),
        transition: startXRef.current === null ? "transform 150ms ease, opacity 150ms ease" : "none",
        touchAction: "pan-y",
        cursor: "grab",
      }}
    >
      <ToastBar
        toast={t}
        style={{
          ...t.style,
          fontWeight: 700,
        }}
      >
        {({ icon, message }) => (
          <>
            {icon}
            {message}
          </>
        )}
      </ToastBar>
    </div>
  )
}

const Toaster = () => (
  <ToasterRaw position="top-right">
    {(t) => <SwipeableToast t={t} />}
  </ToasterRaw>
)

export default Toaster
