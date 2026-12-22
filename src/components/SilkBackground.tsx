import { useEffect, useMemo, useRef } from 'react'
import { mountSilk, type SilkSettings } from '../lib/silk'

function toRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255] as const
}

function isLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const cores = navigator.hardwareConcurrency ?? 8
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
  const isCrOS = /\bCrOS\b/i.test(navigator.userAgent)
  return cores <= 4 || mem <= 4 || (isCrOS && cores <= 6)
}

export function SilkBackground({ colors, lightMode, paused }: {
  colors: readonly [string, string, string]
  lightMode: boolean
  paused: boolean
}) {
  const palette = useMemo(() => [toRgb(colors[0]), toRgb(colors[1]), toRgb(colors[2])] as const, [colors])
  const settings = useRef<SilkSettings>({ colors: palette, lightMode, paused })
  settings.current = { colors: palette, lightMode, paused }
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<ReturnType<typeof mountSilk>>(null)
  const skipWebGL = useMemo(() => isLowEndDevice(), [])

  useEffect(() => {
    if (skipWebGL) return
    const canvas = canvasRef.current
    const background = canvas?.parentElement
    if (!canvas || !background) return

    const stop = () => {
      rendererRef.current?.dispose()
      rendererRef.current = null
      background.removeAttribute('data-rendered')
    }
    const start = () => {
      rendererRef.current = mountSilk(canvas, () => settings.current)
      background.toggleAttribute('data-rendered', Boolean(rendererRef.current))
    }
    const onContextLost = (event: Event) => {
      event.preventDefault()
      stop()
    }

    canvas.addEventListener('webglcontextlost', onContextLost)
    canvas.addEventListener('webglcontextrestored', start)
    start()
    return () => {
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', start)
      stop()
    }
  }, [skipWebGL])

  useEffect(() => { rendererRef.current?.update() }, [palette, lightMode, paused])

  return (
    <div className="app__background" aria-hidden="true">
      <canvas ref={canvasRef} className="app__silk" />
    </div>
  )
}
