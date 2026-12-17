import { SILK_COMPOSITE, SILK_FIELD, SILK_VERTEX } from './silk-shaders'

type RGB = readonly [number, number, number]

export type SilkSettings = {
  colors: readonly [RGB, RGB, RGB]
  lightMode: boolean
  paused: boolean
}

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  gl.deleteShader(shader)
  return null
}

function link(gl: WebGL2RenderingContext, source: string) {
  const vertex = compile(gl, gl.VERTEX_SHADER, SILK_VERTEX)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, source)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    gl.deleteProgram(program)
    return null
  }
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.bindAttribLocation(program, 0, 'aPosition')
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }

  const uniforms: Record<string, WebGLUniformLocation | null> = {}
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS)
  for (let index = 0; index < count; index++) {
    const info = gl.getActiveUniform(program, index)
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name)
  }
  return { program, uniforms }
}

export function mountSilk(canvas: HTMLCanvasElement, getSettings: () => SilkSettings) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  })
  if (!gl) return null

  const field = link(gl, SILK_FIELD)
  const composite = link(gl, SILK_COMPOSITE)
  const buffer = gl.createBuffer()
  const vao = gl.createVertexArray()
  const texture = gl.createTexture()
  const framebuffer = gl.createFramebuffer()

  const deleteResources = () => {
    gl.deleteProgram(field?.program ?? null)
    gl.deleteProgram(composite?.program ?? null)
    gl.deleteBuffer(buffer)
    gl.deleteVertexArray(vao)
    gl.deleteTexture(texture)
    gl.deleteFramebuffer(framebuffer)
  }

  if (!field || !composite || !buffer || !vao || !texture || !framebuffer) {
    deleteResources()
    return null
  }

  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  let fieldWidth = 0
  let fieldHeight = 0
  let time = 0
  let last = 0
  let frameId = 0
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  const render = (settings: SilkSettings) => {
    const width = canvas.width
    const height = canvas.height

    gl.bindVertexArray(vao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.viewport(0, 0, fieldWidth, fieldHeight)
    gl.useProgram(field.program)
    gl.uniform2f(field.uniforms.uView, fieldWidth, fieldHeight)
    gl.uniform1f(field.uniforms.uTime, time)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.generateMipmap(gl.TEXTURE_2D)

    const [shadow, body, sheen] = settings.colors
    const uniforms = composite.uniforms
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.useProgram(composite.program)
    gl.uniform2f(uniforms.uView, width, height)
    gl.uniform1f(uniforms.uTime, time)
    gl.uniform3f(uniforms.uColor, ...body)
    gl.uniform3f(uniforms.uShadowColor, ...shadow)
    gl.uniform3f(uniforms.uSheenColor, ...sheen)
    gl.uniform1f(uniforms.uLightMode, Number(settings.lightMode))
    gl.uniform1f(uniforms.uOpacity, settings.lightMode ? 0.32 : 0.48)
    gl.uniform2f(uniforms.uStep, 1 / width, 1 / height)
    gl.uniform1i(uniforms.uBloom, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const resize = () => {
    canvas.width = Math.max(1, canvas.clientWidth)
    canvas.height = Math.max(1, canvas.clientHeight)
    fieldWidth = Math.max(16, Math.round(canvas.width / 4))
    fieldHeight = Math.max(16, Math.round(canvas.height / 4))
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fieldWidth, fieldHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  }

  const frame = (now: number) => {
    frameId = 0
    const settings = getSettings()
    const moving = !settings.paused && !reduceMotion.matches
    if (moving && last) time += Math.min(0.05, (now - last) / 1000) * 0.5
    last = moving ? now : 0
    render(settings)
    if (moving) update()
  }

  function update() {
    if (!frameId && !document.hidden) frameId = requestAnimationFrame(frame)
  }

  const onVisibility = () => {
    last = 0
    if (document.hidden) {
      cancelAnimationFrame(frameId)
      frameId = 0
    } else {
      update()
    }
  }

  resize()
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    deleteResources()
    return null
  }
  render(getSettings())
  const observer = new ResizeObserver(() => { resize(); update() })
  observer.observe(canvas)
  reduceMotion.addEventListener('change', update)
  document.addEventListener('visibilitychange', onVisibility)
  update()

  return {
    update,
    dispose() {
      cancelAnimationFrame(frameId)
      observer.disconnect()
      reduceMotion.removeEventListener('change', update)
      document.removeEventListener('visibilitychange', onVisibility)
      deleteResources()
    },
  }
}
