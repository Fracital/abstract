import { useEffect, useRef } from 'react'
import { useV3Settings, type BackgroundId } from '../store/settings'
import { DotGrid } from './DotGrid'

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '')
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ]
  }
  return [228, 228, 231]
}

function CanvasBg({ kind }: { kind: Exclude<BackgroundId, 'dotgrid' | 'minimal'> }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { appearance, accent } = useV3Settings()

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const style = getComputedStyle(document.documentElement)
    const [cr, cg, cb] = hexToRgb(style.getPropertyValue('--accent') || '#f4f4f5')
    const isLight = document.documentElement.dataset.theme === 'light'
    const alphaMult = isLight ? 1.45 : 1

    let w = 0
    let h = 0
    let mx = -9999
    let my = -9999
    let raf = 0
    let t = 0

    type Star = { x: number; y: number; z: number; r: number }
    let stars: Star[] = []

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = window.innerWidth
      h = window.innerHeight
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      if (kind === 'starfield') {
        const count = Math.min(140, Math.floor((w * h) / 11000))
        stars = Array.from({ length: count }, () => ({
          x: Math.random() * w,
          y: Math.random() * h,
          z: 0.25 + Math.random() * 0.9,
          r: 0.7 + Math.random() * 1.4,
        }))
      }
    }

    const onMove = (e: PointerEvent) => {
      mx = e.clientX
      my = e.clientY
    }

    const draw = () => {
      raf = requestAnimationFrame(draw)
      t += 0.012
      ctx.clearRect(0, 0, w, h)

      if (kind === 'starfield') {
        for (const s of stars) {
          s.y -= s.z * 0.45
          s.x += Math.sin(t + s.y * 0.01) * 0.12
          if (s.y < -4) {
            s.y = h + 4
            s.x = Math.random() * w
          }
          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${Math.min(0.85, (0.18 + s.z * 0.5) * alphaMult).toFixed(2)})`
          ctx.beginPath()
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
          ctx.fill()
        }
      } else if (kind === 'waves') {
        for (let line = 0; line < 6; line++) {
          ctx.beginPath()
          const baseY = h * (0.28 + line * 0.1)
          for (let x = 0; x <= w; x += 18) {
            const y =
              baseY +
              Math.sin(x * 0.0045 + t * (1 + line * 0.12) + line) * 26 +
              Math.cos(x * 0.002 - t * 0.7) * 14
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${Math.min(0.5, (0.06 + line * 0.022) * alphaMult).toFixed(3)})`
          ctx.lineWidth = 1.25
          ctx.stroke()
        }
      } else if (kind === 'mesh') {
        const orbs = [
          { x: w * (0.25 + Math.sin(t * 0.4) * 0.12), y: h * (0.35 + Math.cos(t * 0.3) * 0.1), r: Math.max(w, h) * 0.34, a: 0.11 },
          { x: w * (0.75 + Math.cos(t * 0.35) * 0.12), y: h * (0.65 + Math.sin(t * 0.45) * 0.1), r: Math.max(w, h) * 0.38, a: 0.09 },
          { x: w * (0.5 + Math.sin(t * 0.25) * 0.15), y: h * (0.5 + Math.cos(t * 0.28) * 0.12), r: Math.max(w, h) * 0.28, a: 0.08 },
        ]
        for (const o of orbs) {
          const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r)
          g.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${(o.a * alphaMult).toFixed(3)})`)
          g.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`)
          ctx.fillStyle = g
          ctx.fillRect(0, 0, w, h)
        }
      } else if (kind === 'gridlines') {
        const step = 44
        ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(0.07 * alphaMult).toFixed(3)})`
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let x = 0; x < w; x += step) {
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)
        }
        for (let y = 0; y < h; y += step) {
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
        }
        ctx.stroke()
        if (mx > -999) {
          const g = ctx.createRadialGradient(mx, my, 0, mx, my, 220)
          g.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${(0.12 * alphaMult).toFixed(3)})`)
          g.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`)
          ctx.fillStyle = g
          ctx.fillRect(0, 0, w, h)
        }
      }
    }

    resize()
    window.addEventListener('resize', resize, { passive: true })
    window.addEventListener('pointermove', onMove, { passive: true })
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
    }
  }, [kind, appearance, accent])

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }}
    />
  )
}

export function BackgroundLayer() {
  const { background, reduceMotion } = useV3Settings()
  if (background === 'minimal' || reduceMotion) return null
  if (background === 'dotgrid') return <DotGrid />
  return <CanvasBg key={background} kind={background} />
}
