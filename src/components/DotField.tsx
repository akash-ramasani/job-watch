"use client";

import { useEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from 'framer-motion';

// Ported as is from runnsmart-website (src/components/landing/DotField.tsx),
// the dots on runnsmart.com; JobWatch only adds the wrapper at the bottom
// (Ramp's fades, and a box for the canvas to fill).
//
// An interactive dot grid, after the hero background on ramp.com (its
// HomeRefreshHeroBackgroundDotShader, inspected with REA): dots on a 12px
// lattice that scatter away from the pointer and spring back, ripple out from
// a click, and twinkle gently while idle. Same constants as Ramp's; our own
// code.
//
// How it works: WebGL2 keeps every dot's offset and velocity in a float
// texture, one texel per dot. Each frame a simulation pass reads last frame's
// state and writes the next (spring home, pointer push, ripples, damping),
// ping-ponging between two textures; a draw pass then renders one round
// point per dot. Without WebGL2 float textures it falls back to static dots
// on a 2D canvas, as Ramp's does.
//
// The canvas fills its parent. Dots are laid out on the lattice of `anchor`
// (default: that parent), so a canvas that moves (stuck to the viewport over
// a tall section) keeps its dots fixed to the page; when the canvas moves by
// whole rows, the simulation shifts each dot's state with it.

const SPACING = 12;
const RADIUS = 150; // px around the pointer that feel the push
const FORCE = 10;
const SPRING = 0.018; // pull home, varied ±20% per dot
const DAMPING = 0.8;
const RIPPLE_SPEED = 420; // px/s
const RIPPLE_WIDTH = 500;
const RIPPLE_FORCE = 10;
const RIPPLE_DECAY = 2.2;
const RIPPLE_LIFE = 2; // s
const MAX_RIPPLES = 6;
const COLOR = [194 / 255, 194 / 255, 200 / 255];
const STATIC_FILL = 'rgba(194, 194, 200, 0.6)';
// The pointer stops counting over things people click or type into.
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="button"], form, video';

const QUAD_VS = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;

const SIM_FS = `#version 300 es
precision highp float;
uniform vec2 u_origin;
uniform float u_spacing;
uniform ivec2 u_gridSize;
uniform ivec2 u_shift;
uniform vec2 u_mouse;
uniform float u_mouseActive;
uniform float u_radius;
uniform float u_force;
uniform float u_spring;
uniform float u_damping;
uniform int u_rippleCount;
uniform vec3 u_ripples[${MAX_RIPPLES}];
uniform float u_rippleSpeed;
uniform float u_rippleWidth;
uniform float u_rippleF;
uniform float u_rippleDecay;
uniform sampler2D u_prev;
out vec4 fragColor;
const float TAU = 6.28318530718;
float hash11(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  ivec2 src = cell + u_shift;
  vec4 state = vec4(0.0);
  if (src.x >= 0 && src.y >= 0 && src.x < u_gridSize.x && src.y < u_gridSize.y) state = texelFetch(u_prev, src, 0);
  vec2 offset = state.xy;
  vec2 vel = state.zw;
  vec2 pos = u_origin + vec2(cell) * u_spacing + offset;
  float idHash = hash11(float(cell.x) * 1.7 + float(cell.y) * 73.0);
  vel += -offset * u_spring * (0.8 + idHash * 0.4);
  if (u_mouseActive > 0.001) {
    vec2 c = pos - u_mouse;
    float d2 = dot(c, c);
    if (d2 < u_radius * u_radius && d2 > 0.01) {
      float d = sqrt(d2);
      float k = 1.0 - d / u_radius;
      vel += (c / d) * k * k * u_force * u_mouseActive;
    }
  }
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    if (i >= u_rippleCount) break;
    vec3 rip = u_ripples[i];
    vec2 r = pos - rip.xy;
    float d = length(r);
    float diff = d - rip.z * u_rippleSpeed;
    float amp = exp(-(diff * diff) / u_rippleWidth) * exp(-rip.z * u_rippleDecay) * u_rippleF;
    if (d > 0.01) vel += (r / d) * amp;
    else { float a = hash11(idHash + float(i) * 7.0) * TAU; vel += vec2(cos(a), sin(a)) * amp; }
  }
  vel *= u_damping;
  offset += vel;
  fragColor = vec4(offset, vel);
}`;

const DRAW_VS = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_origin;
uniform vec2 u_lattice;
uniform float u_spacing;
uniform int u_cols;
uniform float u_time;
uniform float u_dotSize;
uniform float u_still;
uniform sampler2D u_state;
out float v_alpha;
const vec3 WAVE_KX = vec3(0.018, -0.012, 0.006);
const vec3 WAVE_KY = vec3(0.009, 0.016, -0.014);
const vec3 WAVE_SPEED = vec3(0.55, 0.38, 0.22);
void main() {
  int row = gl_VertexID / u_cols;
  int col = gl_VertexID - row * u_cols;
  vec2 home = u_origin + vec2(float(col), float(row)) * u_spacing;
  vec2 pos = home + texelFetch(u_state, ivec2(col, row), 0).xy;
  vec2 clip = (pos / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = u_dotSize;
  if (u_still > 0.5) { v_alpha = 0.6; return; }
  // The twinkle is keyed to the page lattice, so it does not slide on scroll.
  vec2 p = home + u_lattice;
  vec3 phase = vec3(p.x * WAVE_KX.x + p.y * WAVE_KY.x, p.x * WAVE_KX.y + p.y * WAVE_KY.y, p.x * WAVE_KX.z + p.y * WAVE_KY.z) + u_time * WAVE_SPEED;
  v_alpha = 0.35 + 0.65 * (0.5 + 0.5 * (sin(phase.x) + sin(phase.y) + sin(phase.z)) / 3.0);
}`;

const DRAW_FS = `#version 300 es
precision highp float;
uniform vec3 u_color;
in float v_alpha;
out vec4 fragColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float mask = 1.0 - smoothstep(0.1225, 0.25, dot(c, c));
  if (mask <= 0.0) discard;
  float a = v_alpha * mask;
  fragColor = vec4(u_color * a, a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
  return s;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
  return p;
}

function stateTarget(gl: WebGL2RenderingContext, w: number, h: number) {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, null);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb };
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

// Where the lattice falls on the canvas: the first column/row starts just off
// the top-left edge, and `rowBase` counts lattice rows from the anchor's top.
function layout(canvasRect: DOMRect, anchorRect: DOMRect) {
  const dy = canvasRect.top - anchorRect.top;
  const rowBase = Math.floor(dy / SPACING) - 1;
  const originY = rowBase * SPACING + SPACING / 2 - dy;
  const originX = mod(anchorRect.left - canvasRect.left + SPACING / 2, SPACING) - SPACING;
  return { rowBase, originX, originY };
}

function drawStatic(canvas: HTMLCanvasElement, anchor: HTMLElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = STATIC_FILL;
  ctx.beginPath();
  const { originX, originY } = layout(rect, anchor.getBoundingClientRect());
  for (let y = originY; y < rect.height + SPACING; y += SPACING)
    for (let x = originX; x < rect.width + SPACING; x += SPACING) {
      ctx.moveTo(x + 1, y);
      ctx.arc(x, y, 1, 0, Math.PI * 2);
    }
  ctx.fill();
}

function DotCanvas({ anchor }: { anchor?: RefObject<HTMLElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion() ?? false;

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = canvas?.parentElement;
    if (!canvas || !box) return;
    const anchorEl = () => anchor?.current ?? box;

    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      // No float render targets: plain dots, redrawn when anything moves.
      const redraw = () => drawStatic(canvas, anchorEl());
      redraw();
      const ro = new ResizeObserver(redraw);
      ro.observe(box);
      window.addEventListener('scroll', redraw, { passive: true });
      return () => {
        ro.disconnect();
        window.removeEventListener('scroll', redraw);
      };
    }

    const sim = program(gl, QUAD_VS, SIM_FS);
    const draw = program(gl, DRAW_VS, DRAW_FS);
    const u = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
    const S = Object.fromEntries(
      ['u_origin', 'u_spacing', 'u_gridSize', 'u_shift', 'u_mouse', 'u_mouseActive', 'u_radius', 'u_force', 'u_spring', 'u_damping', 'u_rippleCount', 'u_ripples', 'u_rippleSpeed', 'u_rippleWidth', 'u_rippleF', 'u_rippleDecay', 'u_prev'].map((n) => [n, u(sim, n)])
    );
    const D = Object.fromEntries(
      ['u_resolution', 'u_origin', 'u_lattice', 'u_spacing', 'u_cols', 'u_time', 'u_dotSize', 'u_still', 'u_state', 'u_color'].map((n) => [n, u(draw, n)])
    );

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const quadVao = gl.createVertexArray();
    gl.bindVertexArray(quadVao);
    const loc = gl.getAttribLocation(sim, 'a_position');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    const pointsVao = gl.createVertexArray();

    gl.useProgram(sim);
    gl.uniform1i(S.u_prev, 0);
    gl.uniform1f(S.u_spacing, SPACING);
    gl.uniform1f(S.u_radius, RADIUS);
    gl.uniform1f(S.u_force, FORCE);
    gl.uniform1f(S.u_spring, SPRING);
    gl.uniform1f(S.u_damping, DAMPING);
    gl.uniform1f(S.u_rippleSpeed, RIPPLE_SPEED);
    gl.uniform1f(S.u_rippleWidth, RIPPLE_WIDTH);
    gl.uniform1f(S.u_rippleF, RIPPLE_FORCE);
    gl.uniform1f(S.u_rippleDecay, RIPPLE_DECAY);
    gl.useProgram(draw);
    gl.uniform1i(D.u_state, 0);
    gl.uniform1f(D.u_spacing, SPACING);
    gl.uniform3f(D.u_color, COLOR[0], COLOR[1], COLOR[2]);
    gl.uniform1f(D.u_still, still ? 1 : 0);

    // Size and lattice.
    let cssW = 0;
    let cssH = 0;
    let cols = 1;
    let rows = 1;
    let targets: ReturnType<typeof stateTarget>[] | null = null;
    let front = 0;
    let rect = canvas.getBoundingClientRect();
    let lay = layout(rect, anchorEl().getBoundingClientRect());
    let lastRowBase = lay.rowBase;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = box.getBoundingClientRect();
      cssW = r.width;
      cssH = r.height;
      canvas.width = Math.max(1, Math.floor(cssW * dpr));
      canvas.height = Math.max(1, Math.floor(cssH * dpr));
      cols = Math.max(1, Math.ceil(cssW / SPACING) + 2);
      rows = Math.max(1, Math.ceil(cssH / SPACING) + 3);
      if (targets) for (const t of targets) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
      targets = [stateTarget(gl, cols, rows), stateTarget(gl, cols, rows)];
      front = 0;
      gl.useProgram(sim);
      gl.uniform2i(S.u_gridSize, cols, rows);
      gl.useProgram(draw);
      gl.uniform2f(D.u_resolution, cssW, cssH);
      gl.uniform1i(D.u_cols, cols);
      gl.uniform1f(D.u_dotSize, 2 * dpr + 0.5);
    };
    resize();

    // Pointer, ripples, visibility.
    const mouse = { x: -9999, y: -9999 };
    const eased = { x: -9999, y: -9999 };
    let inside = false;
    let overUi = false;
    let uiCheckedAt = 0;
    let lastMove = -10;
    let lastActivity = -100;
    let clock = 0;
    const ripples: { x: number; y: number; born: number }[] = [];
    const rippleData = new Float32Array(MAX_RIPPLES * 3);
    let visible = true;
    let forceFrame = true;

    const onMove = (e: PointerEvent) => {
      if (still) return;
      if (e.clientY < rect.top - RADIUS || e.clientY > rect.bottom + RADIUS) {
        inside = false;
        return;
      }
      if (e.timeStamp - uiCheckedAt > 100) {
        overUi = e.target instanceof Element && !!e.target.closest(INTERACTIVE);
        uiCheckedAt = e.timeStamp;
      }
      if (overUi) {
        inside = false;
        return;
      }
      mouse.x = e.clientX - rect.left;
      mouse.y = e.clientY - rect.top;
      if (eased.x < -9000) Object.assign(eased, mouse);
      inside = true;
      lastMove = clock;
      lastActivity = clock;
    };
    const onLeave = () => { inside = false; overUi = false; };
    const onDown = (e: PointerEvent) => {
      if (still || !e.isPrimary || overUi) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      ripples.push({ x, y, born: clock });
      if (ripples.length > MAX_RIPPLES) ripples.shift();
      lastActivity = clock;
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerleave', onLeave);
    document.addEventListener('pointerdown', onDown);
    const io = new IntersectionObserver(([entry]) => {
      const now = entry?.isIntersecting ?? false;
      if (now && !visible) forceFrame = true;
      visible = now;
    });
    io.observe(box);

    const render = () => {
      if (!targets) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(draw);
      gl.uniform2f(D.u_origin, lay.originX, lay.originY);
      gl.uniform2f(D.u_lattice, 0, lay.rowBase * SPACING - lay.originY + SPACING / 2);
      gl.uniform1f(D.u_time, still ? 0 : clock);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets[front].tex);
      gl.bindVertexArray(pointsVao);
      gl.drawArrays(gl.POINTS, 0, cols * rows);
      gl.bindVertexArray(null);
    };

    let raf = 0;
    let lastFrame = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!visible || !targets) return;
      rect = canvas.getBoundingClientRect();
      lay = layout(rect, anchorEl().getBoundingClientRect());
      const shift = lay.rowBase - lastRowBase;
      const rippling = ripples.some((r) => clock - r.born < RIPPLE_LIFE);
      const active = !still && (inside || rippling || clock - lastActivity < 2.5);
      // Idle frames run at 30fps (only the twinkle moves); anything that
      // moves the dots, including scrolling the canvas, runs every frame.
      if (!forceFrame && !active && shift === 0 && now - lastFrame < 1000 / 30) return;
      const dt = forceFrame ? 0 : Math.min((now - lastFrame) / 1000, 0.05);
      forceFrame = false;
      lastFrame = now;
      clock += dt;

      if (active || shift !== 0) {
        if (inside) {
          eased.x += (mouse.x - eased.x) * 0.8;
          eased.y += (mouse.y - eased.y) * 0.8;
        } else {
          eased.x += (-9999 - eased.x) * 0.08;
          eased.y += (-9999 - eased.y) * 0.08;
        }
        const sinceMove = clock - lastMove;
        const push = inside && sinceMove <= 1 ? Math.exp(-7 * sinceMove) : 0;
        let n = 0;
        for (const r of ripples) {
          const age = clock - r.born;
          if (age >= RIPPLE_LIFE) continue;
          ripples[n] = r;
          rippleData.set([r.x, r.y, age], n * 3);
          n++;
        }
        ripples.length = n;
        rippleData.fill(0, n * 3);

        const read = targets[front];
        const write = targets[1 - front];
        gl.bindFramebuffer(gl.FRAMEBUFFER, write.fb);
        gl.viewport(0, 0, cols, rows);
        gl.disable(gl.BLEND);
        gl.useProgram(sim);
        gl.uniform2f(S.u_origin, lay.originX, lay.originY);
        gl.uniform2i(S.u_shift, 0, shift);
        gl.uniform2f(S.u_mouse, eased.x, eased.y);
        gl.uniform1f(S.u_mouseActive, push);
        gl.uniform1i(S.u_rippleCount, n);
        gl.uniform3fv(S.u_ripples, rippleData);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, read.tex);
        gl.bindVertexArray(quadVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        front = 1 - front;
        lastRowBase = lay.rowBase;
      }
      render();
    };

    let pending = false;
    const ro = new ResizeObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        resize();
        forceFrame = true;
      });
    });
    ro.observe(box);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('pointerdown', onDown);
      if (targets) for (const t of targets) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
      gl.deleteProgram(sim);
      gl.deleteProgram(draw);
      gl.deleteBuffer(quad);
      gl.deleteVertexArray(quadVao);
      gl.deleteVertexArray(pointsVao);
    };
  }, [anchor, still]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block h-full w-full"
    />
  );
}

/** The hero background: the dot canvas in a box that fills its parent, faded in
 *  from the top and out at the bottom like ramp.com's hero. */
export default function DotField({ anchor }: { anchor?: RefObject<HTMLElement | null> }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <div className="absolute inset-0 [mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.35)_18%,#000_45%)]">
        <DotCanvas anchor={anchor} />
      </div>
      <div className="absolute inset-x-0 bottom-0 h-[200px] bg-[linear-gradient(0deg,#fff_10.91%,rgba(255,255,255,0)_45%)]" />
    </div>
  );
}
