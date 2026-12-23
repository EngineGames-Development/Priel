// Hintergrund der Startseite: domain-warped Rauschen mit leuchtenden Kanten, einmalig gerendert.
const FRAG = `precision highp float;
uniform vec2 r; uniform float seed;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float flow(vec2 p){ return noise(p) * .68 + noise(p * 1.9 + 7.) * .32; }
void main(){
  vec2 p = (gl_FragCoord.xy - r * .5) / r.y;
  p = mat2(.96, -.28, .28, .96) * p;
  p *= vec2(.62, 1.55);
  vec2 q = vec2(flow(p * .8 + seed), flow(p * .8 + seed + 5.2));
  float s = flow(p * .8 + 1.9 * q + 1.7);
  float v = flow(p * .55 + 1.5 * vec2(s, q.y)) * 5.2 + p.y * .5;
  float b = fract(v), big = noise(p * .9 + seed * 2.3);
  float wide = smoothstep(.4, .75, big);
  float edge = smoothstep(0., .1, b) * (1. - smoothstep(.1, .34 + .3 * wide, b));
  float body = smoothstep(.13, .26, b) * (1. - smoothstep(.36, .56, b)) * smoothstep(.5, .74, big);
  vec3 c = vec3(.03, .012, .09);
  c = mix(c, vec3(.17, .02, .55), pow(edge, .9) * .9);
  c = mix(c, vec3(.04, .56, .60), pow(edge, 4.) * (.35 + .6 * wide));
  c = mix(c, vec3(.72, .37, .13), body * .95);
  c *= .78 + .3 * noise(p * 2. + 3.);
  c += (hash(gl_FragCoord.xy) - .5) * .022;
  gl_FragColor = vec4(c, 1);
}`;

export function paintWallpaper(canvas) {
  const w = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio)), h = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  if (canvas.width === w && canvas.height === h && canvas._done) return;
  canvas.width = w; canvas.height = h;
  const g = canvas._gl ??= canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!g) { canvas.style.background = 'linear-gradient(160deg, #0a0620, #2a0a78 60%, #0b5a63)'; return; }
  if (!canvas._prog) {
    const p = canvas._prog = g.createProgram();
    for (const [t, s] of [[g.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0, 1); }'], [g.FRAGMENT_SHADER, FRAG]]) { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); g.attachShader(p, x); }
    g.linkProgram(p);
    g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    const a = g.getAttribLocation(p, 'a');
    g.enableVertexAttribArray(a);
    g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0);
  }
  g.viewport(0, 0, w, h);
  g.uniform2f(g.getUniformLocation(canvas._prog, 'r'), w, h);
  g.uniform1f(g.getUniformLocation(canvas._prog, 'seed'), 3.4);
  g.drawArrays(g.TRIANGLES, 0, 3);
  canvas._done = true;
}
