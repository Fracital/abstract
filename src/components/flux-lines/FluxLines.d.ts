import type { ComponentPropsWithoutRef, CSSProperties, ReactElement } from 'react'

export interface FluxLinesProps extends ComponentPropsWithoutRef<'div'> {
  colors?: readonly string[]
  speed?: number
  scale?: number
  turbulence?: number
  fluidity?: number
  rimWidth?: number
  sharpness?: number
  shimmer?: number
  glow?: number
  lineWidth?: number
  flowDirection?: 'up' | 'down' | 'left' | 'right'
  opacity?: number
  mouseInteraction?: boolean
  mouseStrength?: number
  mouseRadius?: number
  mouseDampening?: number
  clickSwirl?: boolean
  intro?: boolean
  lightMode?: boolean
  transparent?: boolean
  backgroundColor?: string
  paused?: boolean
  dpr?: number
  mixBlendMode?: CSSProperties['mixBlendMode']
}

export default function FluxLines(props: FluxLinesProps): ReactElement
