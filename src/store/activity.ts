import { useSyncExternalStore } from 'react'
import type { LuminGame } from '../lib/lumin'

export interface ActiveGameSession {
  game: LuminGame
  url: string
  coverUrl?: string
  startedAt: number
}

interface ActivityState {
  activeGame: ActiveGameSession | null
}

let state: ActivityState = {
  activeGame: null,
}

let gameFullscreenFn: (() => void) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())

export const activityActions = {
  startGame(game: LuminGame, url: string, coverUrl?: string) {
    state = { ...state, activeGame: { game, url, coverUrl, startedAt: Date.now() } }
    emit()
  },
  stopGame() {
    if (!state.activeGame) return
    state = { ...state, activeGame: null }
    gameFullscreenFn = null
    emit()
  },
  setGameFullscreenHandler(fn: (() => void) | null) {
    gameFullscreenFn = fn
  },
  requestGameFullscreen() {
    gameFullscreenFn?.()
  },
}

export function useActivityStore(): ActivityState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}
