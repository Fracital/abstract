export type RoundTripSample = { nonce: number; started: number }

export const createRoundTripProbe = (now: () => number) => {
  const pending = new Map<number, RoundTripSample>()
  let nonce = 1

  const packet = (): Uint8Array => {
    nonce = (nonce + 1) >>> 0
    const data = new Uint8Array(10)
    const view = new DataView(data.buffer)
    view.setUint8(0, 6)
    view.setUint32(2, nonce, true)
    view.setUint32(6, nonce, true)
    pending.set(nonce, { nonce, started: now() })
    return data
  }

  return {
    packet,
    receive: (data: Uint8Array): number | null => {
      if (data.length !== 10 || data[0] !== 6 || data[1] !== 1) return null
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      const sequence = view.getUint32(2, true)
      if (sequence !== view.getUint32(6, true)) return null
      const sample = pending.get(sequence)
      if (!sample) return null
      pending.delete(sequence)
      return now() - sample.started
    },
    expire: (maxAge: number) => {
      const time = now()
      for (const [sequence, sample] of pending) {
        if (time - sample.started > maxAge) pending.delete(sequence)
      }
    },
    clear: () => pending.clear(),
  }
}
