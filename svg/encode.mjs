// Regenerate the obfuscated mirror list for index.svg.
//   node svg/encode.mjs
// Copy the printed K and M into index.svg (the `var K=...,M=[...]` line).
// Mirrors must be https and end in "/". The loader iframes each mirror's root,
// so point them at the real Abstract app, not at this loader.

const K = '9f3c71a2d05e4b86c1f72a93' // change this to rotate the obfuscation
const MIRRORS = [
  'https://abstracteducation.loan/',
  'https://beta.abstracteducation.loan/',
  // add more mirror domains here
]

const enc = (u) => {
  let s = ''
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u.charCodeAt(i) ^ K.charCodeAt(i % K.length))
  return Buffer.from(s, 'latin1').toString('base64')
}
const dec = (e) => {
  const b = Buffer.from(e, 'base64').toString('latin1')
  let o = ''
  for (let i = 0; i < b.length; i++) o += String.fromCharCode(b.charCodeAt(i) ^ K.charCodeAt(i % K.length))
  return o
}

const M = MIRRORS.map(enc)
console.log(`var K="${K}",M=[${M.map((e) => JSON.stringify(e)).join(',')}]`)
console.log('\nround-trip check:')
M.forEach((e, i) => console.log(dec(e) === MIRRORS[i] ? '  ok   ' + dec(e) : '  FAIL ' + dec(e)))
