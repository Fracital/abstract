import { createScrypt, leadingZeroBits, powInput } from './pow.js'

self.onmessage = ({ data: { seed, count, bits } }) => {
  const salt = new TextEncoder().encode(seed)
  const scrypt = createScrypt(1024, 1)
  const answers = []
  for (let index = 0; index < count; index++) {
    let nonce = 0
    while (leadingZeroBits(scrypt(powInput(salt, index, nonce), salt)) < bits) nonce++
    answers.push(nonce)
  }
  self.postMessage(answers)
}
