import { useEffect, useMemo, useRef } from 'react'
import { mountSilk, type SilkSettings } from '../lib/silk'

function toRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255] as const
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

  useEffect(() => {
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
  }, [])

  useEffect(() => { rendererRef.current?.update() }, [palette, lightMode, paused])

  return (
    <div className="app__background" aria-hidden="true">
      <canvas ref={canvasRef} className="app__silk" />
    </div>
  )
}
