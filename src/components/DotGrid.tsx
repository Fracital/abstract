import { useEffect, useRef } from 'react'
import { useV3Settings } from '../store/settings'

type Dot = {
  bx: number
  by: number
  ox: number
  oy: number
  vx: number
  vy: number
}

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

// React Bits–inspired interactive DotGrid synced with active theme & accent
export function DotGrid() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { appearance, accent } = useV3Settings()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const style = getComputedStyle(document.documentElement)
    const [r, g, b] = hexToRgb(style.getPropertyValue('--accent') || '#f4f4f5')
    const isLight = document.documentElement.dataset.theme === 'light'

    const gap = 28
    const radius = 1.35
    const proximity = 135
    let width = 0
    let height = 0
    let dots: Dot[] = []
    let mx = -9999
    let my = -9999
    let raf = 0

    const build = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      dots = []
      const cols = Math.ceil(width / gap) + 1
      const rows = Math.ceil(height / gap) + 1
      const offsetX = (width - (cols - 1) * gap) / 2
      const offsetY = (height - (rows - 1) * gap) / 2
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          dots.push({
            bx: offsetX + col * gap,
            by: offsetY + row * gap,
            ox: 0,
            oy: 0,
            vx: 0,
            vy: 0,
          })
        }
      }
    }

    const onMove = (e: PointerEvent) => {
      mx = e.clientX
      my = e.clientY
    }

    const onLeave = () => {
      mx = -9999
      my = -9999
    }

    const render = () => {
      raf = requestAnimationFrame(render)
      ctx.clearRect(0, 0, width, height)

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i]
        const dx = d.bx - mx
        const dy = d.by - my
        const dist = Math.hypot(dx, dy)
        let boost = 0

        if (dist < proximity && dist > 0.01) {
          boost = 1 - dist / proximity
          const push = boost * boost * 10
          d.vx += ((dx / dist) * push - d.ox) * 0.16
          d.vy += ((dy / dist) * push - d.oy) * 0.16
        } else {
          d.vx += -d.ox * 0.12
          d.vy += -d.oy * 0.12
        }

        d.vx *= 0.78
        d.vy *= 0.78
        d.ox += d.vx
        d.oy += d.vy

        const baseAlpha = isLight ? 0.22 : 0.15
        const alpha = baseAlpha + boost * 0.65
        const dotR = radius + boost * 1.15
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(d.bx + d.ox, d.by + d.oy, dotR, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    build()
    window.addEventListener('resize', build, { passive: true })
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerleave', onLeave)
    raf = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', build)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerleave', onLeave)
    }
  }, [appearance, accent])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
      }}
    />
  )
}
