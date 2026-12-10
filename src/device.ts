// A stable per-device WebGL + Canvas fingerprint for anti-abuse (one account per device).
// Hashes WebGL GPU/shader rendering + 2D canvas signals that survive clearing site data.

async function sha256hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function canvas2dSignal(): string {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 60
    const ctx = canvas.getContext('2d')
    if (!ctx) return ''
    ctx.textBaseline = 'top'
    ctx.font = "14px 'Arial'"
    ctx.fillStyle = '#f60'
    ctx.fillRect(1, 1, 62, 20)
    ctx.fillStyle = '#069'
    ctx.fillText('abstract-wgl-\u{1F512}', 2, 15)
    ctx.fillStyle = 'rgba(102, 204, 0, 0.7)'
    ctx.fillText('abstract-wgl-\u{1F512}', 4, 17)
    return canvas.toDataURL()
  } catch {
    return ''
  }
}

function webglSignal(): string {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null
    if (!gl) return ''

    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? '') : ''
    const renderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '') : ''
    const params = [
      vendor,
      renderer,
      String(gl.getParameter(gl.VENDOR) ?? ''),
      String(gl.getParameter(gl.RENDERER) ?? ''),
      String(gl.getParameter(gl.VERSION) ?? ''),
      String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? ''),
      String(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? ''),
      String(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) ?? ''),
      String(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) ?? ''),
      (gl.getSupportedExtensions() ?? []).slice(0, 32).join(','),
    ]

    // Render a small gradient triangle to capture GPU rasterization differences.
    const vs = gl.createShader(gl.VERTEX_SHADER)
    const fs = gl.createShader(gl.FRAGMENT_SHADER)
    const prog = gl.createProgram()
    if (vs && fs && prog) {
      gl.shaderSource(vs, 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}')
      gl.compileShader(vs)
      gl.shaderSource(fs, 'precision mediump float;varying vec2 v;void main(){gl_FragColor=vec4(v.x*.5+.5,v.y*.5+.5,0.6,1.);}')
      gl.compileShader(fs)
      gl.attachShader(prog, vs)
      gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      gl.useProgram(prog)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8, -0.8, 0.8, -0.6, 0.0, 0.85]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(prog, 'p')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      gl.clearColor(0.1, 0.2, 0.3, 1.0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      params.push(canvas.toDataURL())
    }

    return params.join('|')
  } catch {
    return ''
  }
}

let cached = ''

export async function deviceId(): Promise<string> {
  if (cached) return cached
  const signals = [webglSignal(), canvas2dSignal()].join('||')
  if (!signals || signals === '||') return ''
  cached = `wgl:${(await sha256hex(signals)).slice(0, 28)}`
  return cached
}
