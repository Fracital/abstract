import { linkFluxLines, MAX_COLORS } from './fluxLinesShaders.js';

const INTRO_SECONDS = 1.8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createFluxLinesRenderer(container, canvas, getSettings) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false
  });
  if (!gl) return null;

  const program = linkFluxLines(gl);
  if (!program) return null;
  const u = program.uniforms;

  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  if (!buffer || !vao) {
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program.program);
    return null;
  }
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const parse = (value, fallback) => {
    if (!value) return fallback;
    const key = String(value);
    if (cache.has(key)) return cache.get(key);
    let rgb = fallback;
    if (probe) {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = '#000000';
      probe.fillStyle = key;
      probe.fillRect(0, 0, 1, 1);
      const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
      rgb = [r / 255, g / 255, b / 255];
    }
    cache.set(key, rgb);
    return rgb;
  };
  const palette = new Float32Array(MAX_COLORS * 3);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = { x: 0, y: 0, inside: false };
  const magnet = { x: 0, y: 0, active: 0 };
  const swirl = { x: 0, y: 0, age: 10 };
  let time = 0;
  let reveal = getSettings().intro && !reducedMotion.matches ? 0 : 1;
  let raf = 0;
  let last = 0;
  let visible = true;

  const render = () => {
    const s = getSettings();
    const ratio = canvas.width / Math.max(1, container.clientWidth);
    s.colors.forEach((value, index) => palette.set(parse(value, [1, 1, 1]), index * 3));
    const intro = Math.min(1, reveal);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program.program);
    gl.bindVertexArray(vao);
    gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    gl.uniform1f(u.uTime, time);
    gl.uniform2f(u.uFlow, s.flow[0], s.flow[1]);
    gl.uniform1f(u.uSpeed, s.speed);
    gl.uniform1f(u.uScale, s.scale);
    gl.uniform1f(u.uTurbulence, s.turbulence);
    gl.uniform1f(u.uFluidity, s.fluidity);
    gl.uniform1f(u.uRimWidth, s.rimWidth);
    gl.uniform1f(u.uSharpness, s.sharpness);
    gl.uniform1f(u.uShimmer, s.shimmer);
    gl.uniform1f(u.uGlow, s.glow);
    gl.uniform1f(u.uLine, s.lineWidth * ratio * 0.5);
    gl.uniform1f(u.uMaxHalf, 28 * ratio);
    gl.uniform3fv(u.uColors, palette);
    gl.uniform1i(u.uColorCount, s.colors.length);
    gl.uniform4f(u.uMagnet, magnet.x, magnet.y, magnet.active * s.mouseStrength, s.mouseRadius);
    const age = swirl.age;
    const twist = 1.9 * Math.min(1, age / 0.23) * Math.exp(-Math.max(0, age - 0.23) * 1.1);
    gl.uniform4f(u.uSwirl, swirl.x, swirl.y, canvas.height * 0.22 * (1 + age * 0.5), age < 6 ? twist : 0);
    gl.uniform1f(u.uReveal, intro * intro * (3 - 2 * intro));
    gl.uniform1f(u.uLight, s.lightMode ? 1 : 0);
    gl.uniform1f(u.uOpaque, s.transparent ? 0 : 1);
    gl.uniform3fv(u.uBackground, parse(s.backgroundColor, s.lightMode ? [1, 1, 1] : [0.0706, 0.0588, 0.0902]));
    gl.uniform1f(u.uOpacity, s.opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = now => {
    raf = 0;
    if (!visible || document.hidden) return;
    const s = getSettings();
    const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
    last = now;
    const moving = !s.paused && !reducedMotion.matches;
    if (moving) time += dt;
    swirl.age = s.clickSwirl && !reducedMotion.matches ? swirl.age + dt : 10;
    reveal = s.intro && moving ? Math.min(1, reveal + dt / INTRO_SECONDS) : 1;

    const interactive = s.mouseInteraction && !reducedMotion.matches;
    const engaged = interactive && pointer.inside;
    const follow = s.mouseDampening > 0 ? 1 - Math.exp(-dt / s.mouseDampening) : 1;
    if (engaged) {
      magnet.x += (pointer.x - magnet.x) * follow;
      magnet.y += (pointer.y - magnet.y) * follow;
    }
    const target = engaged ? 1 : 0;
    magnet.active = interactive ? magnet.active + (target - magnet.active) * (1 - Math.exp(-dt / 0.3)) : 0;
    if (Math.abs(target - magnet.active) < 0.001) magnet.active = target;

    render();
    const busy = moving || magnet.active !== target || swirl.age < 6;
    if (busy) raf = requestAnimationFrame(frame);
    else last = 0;
  };

  const wake = () => {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
  };

  const resize = () => {
    const s = getSettings();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    render();
    wake();
  };

  const locate = event => {
    const rect = container.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const ratio = canvas.width / Math.max(1, rect.width);
    pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    pointer.x = x * ratio;
    pointer.y = (rect.height - y) * ratio;
  };

  const onPointerMove = event => {
    if (!getSettings().mouseInteraction || reducedMotion.matches) return;
    const wasInside = pointer.inside;
    locate(event);
    if (pointer.inside && !wasInside && magnet.active < 0.05) {
      magnet.x = pointer.x;
      magnet.y = pointer.y;
    }
    wake();
  };

  const onPointerDown = event => {
    if (!getSettings().clickSwirl || reducedMotion.matches) return;
    locate(event);
    if (!pointer.inside) return;
    swirl.x = pointer.x;
    swirl.y = pointer.y;
    swirl.age = 0;
    wake();
  };

  const onPointerLeave = () => {
    if (!pointer.inside) return;
    pointer.inside = false;
    wake();
  };

  const onPointerUp = event => {
    if (event.pointerType !== 'mouse') onPointerLeave();
  };

  const onVisibility = () => {
    last = 0;
    wake();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  const intersection = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    if (visible) {
      last = 0;
      wake();
    }
  });
  intersection.observe(container);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('pointercancel', onPointerUp, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave);
  document.addEventListener('visibilitychange', onVisibility);
  reducedMotion.addEventListener('change', wake);
  resize();
  container.setAttribute('data-rendered', '');

  let lastDpr = getSettings().dpr;
  const update = () => {
    const s = getSettings();
    if (s.dpr !== lastDpr) {
      lastDpr = s.dpr;
      resize();
      return;
    }
    if (!raf) render();
    wake();
  };

  const dispose = () => {
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    intersection.disconnect();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    document.documentElement.removeEventListener('pointerleave', onPointerLeave);
    document.removeEventListener('visibilitychange', onVisibility);
    reducedMotion.removeEventListener('change', wake);
    gl.deleteProgram(program.program);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    container.removeAttribute('data-rendered');
  };
  return { update, dispose };
}
