/* ==========================================================================
   GLSL for the portfolio's 3D layer. Everything is hand-written shaders: the
   look is "neo-brutalist toon": flat colour bands, halftone shadows, contour
   lines, thick ink outlines and a hard offset shadow, all drawn in screen space
   to match the 3px borders and offset box-shadows used by the page's UI.
   ========================================================================== */

/* Ashima/Stefan Gustavson 3D simplex noise (MIT) */
export const NOISE = /* glsl */ `
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

/* --------------------------------------------------------------------------
   THE CORE: one mesh, three passes (PASS 0 = body, 1 = ink outline hull,
   2 = hard offset shadow). The vertex shader builds the whole form:

     superellipsoid radius  (sphere <-> rounded slab <-> rounded box, one formula)
     + 2 octaves of simplex noise
     + terraced "ribs" (stacked slices, a nod to the sites I admire)
     + pointer dent + click ripple
     + twist about the vertical axis

   Normals are rebuilt by finite differences on that same function, so the toon
   bands follow every dent. All of it is driven by uniforms, so scroll can morph
   the shape continuously instead of swapping meshes.
   -------------------------------------------------------------------------- */
export const CORE_VERT = /* glsl */ `
uniform float uTime, uAmp, uFreq, uTwist, uOutline, uRipple, uRippleAmp, uPointerStr;
uniform vec4 uShape;       // superellipsoid: a, b, c half-extents and exponent n
uniform vec3 uPointer;     // pointer direction in object space
uniform vec2 uShadowOff;   // hard shadow offset, view-space px

varying vec3 vN;
varying vec3 vObj;
varying vec3 vObjN;
varying vec3 vView;

${NOISE}

float superR(vec3 d){
  vec3 q = abs(d) / uShape.xyz;
  float s = pow(pow(q.x, uShape.w) + pow(q.y, uShape.w) + pow(q.z, uShape.w), 1.0 / uShape.w);
  return 1.0 / max(s, 0.0001);
}

vec3 P(vec3 d){
  float r = superR(d);
  float n = snoise(d * uFreq + vec3(0.0, uTime * 0.22, uTime * 0.1));
  n += 0.35 * snoise(d * uFreq * 2.3 - vec3(uTime * 0.17));
  r *= 1.0 + uAmp * n;
  float c = clamp(dot(d, uPointer), -1.0, 1.0);
  r -= uPointerStr * 0.22 * pow(max(c, 0.0), 10.0);        // pointer dent
  float ang = acos(c);
  r += uRippleAmp * 0.07 * sin(ang * 16.0 - uRipple * 18.0) * exp(-ang * 2.2);  // click ripple
  vec3 p = d * r;
  float a = p.y * uTwist;
  float cs = cos(a), sn = sin(a);
  return vec3(cs * p.x - sn * p.z, p.y, sn * p.x + cs * p.z);
}

void main(){
  vec3 d = normalize(position);
  vec3 up = abs(d.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 ta = normalize(cross(d, up));
  vec3 tb = cross(d, ta);
  const float e = 0.012;
  vec3 p0 = P(d);
  vec3 p1 = P(normalize(d + ta * e));
  vec3 p2 = P(normalize(d + tb * e));
  vec3 n = normalize(cross(p1 - p0, p2 - p0));
  if (dot(n, p0) < 0.0) n = -n;

  vec3 pos = p0;
  #if PASS != 0
    pos += n * uOutline;
  #endif

  vObj = p0;
  vObjN = n;
  vN = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vView = -mv.xyz;
  #if PASS == 2
    mv.xy += uShadowOff;
  #endif
  gl_Position = projectionMatrix * mv;
}
`;

export const CORE_FRAG = /* glsl */ `
uniform vec3 uC0, uC1, uC2, uC3, uLine, uShadowCol, uLight, uInk;
uniform float uOpacity, uScreen, uGlyph, uBevel, uFlat;
uniform vec4 uShape;

varying vec3 vN;
varying vec3 vObj;
varying vec3 vObjN;
varying vec3 vView;

float seg(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

void main(){
  #if PASS == 1
    gl_FragColor = vec4(uLine, 1.0) * uOpacity;
  #elif PASS == 2
    gl_FragColor = vec4(uShadowCol, 1.0) * uOpacity;
  #else
    vec3 N = normalize(vN);
    vec3 V = normalize(vView);
    if (uFlat > 0.001) {
      // faceted forms (the gem): shade from the true triangle plane so creases stay razor sharp
      vec3 fN = normalize(cross(dFdx(vView), dFdy(vView)));
      if (dot(fN, V) < 0.0) fN = -fN;
      N = normalize(mix(N, fN, uFlat));
    }
    float lit = dot(N, normalize(uLight)) * 0.5 + 0.5;
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6);

    // four hard bands; the darkest is a halftone dot screen (print look)
    vec2 g = gl_FragCoord.xy / 6.5;
    float dotD = length(fract(g) - 0.5);
    vec3 col;
    if (lit < 0.30) {
      float rad = clamp((0.30 - lit) / 0.30, 0.0, 1.0) * 0.62;
      col = dotD < rad ? uC0 : uC1;
    } else if (lit < 0.56) {
      col = uC1;
    } else if (lit < 0.80) {
      col = uC2;
    } else {
      col = uC3;
    }
    col = mix(col, uC3, step(0.74, rim));

    // box forms: a bright bevel strip where the surface turns away from its face plane
    vec3 aN = abs(vObjN);
    float mx = max(aN.x, max(aN.y, aN.z));
    col = mix(col, uC3, step(mx, 0.935) * uBevel);

    // the </> mark, printed on every face of the cube (un-mirrored on all six)
    if (uGlyph > 0.01) {
      vec3 sg = sign(vObjN);
      vec3 qq = vObj / max(uShape.xyz, 0.001);
      vec2 uv = (aN.z >= aN.x && aN.z >= aN.y) ? vec2(qq.x * sg.z, qq.y)
              : (aN.x >= aN.y)                 ? vec2(-qq.z * sg.x, qq.y)
                                               : vec2(qq.x, -qq.z * sg.y);
      float d = min(min(seg(uv, vec2(-0.30, 0.30), vec2(-0.58, 0.0)), seg(uv, vec2(-0.58, 0.0), vec2(-0.30, -0.30))),
                min(seg(uv, vec2(-0.10, -0.36), vec2(0.10, 0.36)),
                min(seg(uv, vec2(0.30, 0.30), vec2(0.58, 0.0)), seg(uv, vec2(0.58, 0.0), vec2(0.30, -0.30)))));
      float aa = max(fwidth(d), 0.002);
      float mark = (1.0 - smoothstep(0.085 - aa, 0.085 + aa, d)) * smoothstep(0.945, 0.975, mx) * uGlyph;
      col = mix(col, lit < 0.30 ? uC3 : uInk, mark);   // cream on the shadow face, ink elsewhere
    }

    // procedural "screen" on the flat faces of the slab forms: a phone / browser mock-up
    float face = smoothstep(0.80, 0.95, abs(vObjN.z)) * uScreen;
    vec2 q = vObj.xy / max(uShape.xy, 0.001);              // -1..1 across the face
    float inside = step(abs(q.x), 0.80) * step(abs(q.y), 0.88);
    if (face * inside > 0.5) {
      vec3 scr = uInk;
      float rows = step(0.5, fract(q.y * 4.5 + 0.25));
      scr = mix(scr, uC2, rows * step(abs(q.x), 0.60) * step(q.y, 0.52) * 0.95);      // list rows
      scr = mix(scr, uC3, step(0.66, q.y) * step(abs(q.x), 0.80) * step(q.y, 0.78));  // header bar
      scr = mix(scr, uC1, step(q.y, -0.62) * step(abs(q.x), 0.80));                    // footer bar
      col = scr;
    }

    gl_FragColor = vec4(col, 1.0) * uOpacity;
  #endif
}
`;

/* --------------------------------------------------------------------------
   DEBRIS: flat-faced toon solids that share the three-pass recipe.
   -------------------------------------------------------------------------- */
export const DEBRIS_VERT = /* glsl */ `
attribute vec3 aOut;
uniform float uOut;
uniform vec2 uShadowOff;
varying vec3 vView;

void main(){
  vec3 pos = position;
  #if PASS != 0
    pos += aOut * uOut;
  #endif
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vView = mv.xyz;
  #if PASS == 2
    mv.xy += uShadowOff;
  #endif
  gl_Position = projectionMatrix * mv;
}
`;

export const DEBRIS_FRAG = /* glsl */ `
uniform vec3 uC0, uC1, uC2, uC3, uLine, uShadowCol, uLight;
uniform float uOpacity;
varying vec3 vView;

void main(){
  #if PASS == 1
    gl_FragColor = vec4(uLine, 1.0) * uOpacity;
  #elif PASS == 2
    gl_FragColor = vec4(uShadowCol, 1.0) * uOpacity;
  #else
    vec3 N = normalize(cross(dFdx(vView), dFdy(vView)));
    if (dot(N, -vView) < 0.0) N = -N;
    float lit = dot(N, normalize(uLight)) * 0.5 + 0.5;
    vec2 g = gl_FragCoord.xy / 6.5;
    float dotD = length(fract(g) - 0.5);
    vec3 col;
    if (lit < 0.34) {
      float rad = clamp((0.34 - lit) / 0.34, 0.0, 1.0) * 0.62;
      col = dotD < rad ? uC0 : uC1;
    } else if (lit < 0.62) {
      col = uC1;
    } else if (lit < 0.84) {
      col = uC2;
    } else {
      col = uC3;
    }
    gl_FragColor = vec4(col, 1.0) * uOpacity;
  #endif
}
`;

/* --------------------------------------------------------------------------
   AVATAR: the mascot is built from superellipsoid parts (or plain geometry for the
   mouth). Four passes per part, drawn back to front:
     2  hard offset shadow     3  wide halo (the cream "die-cut sticker" border)
     1  thin ink hull          0  toon body: base colour in four hard bands, the
                                  darkest band is a halftone dot screen
   -------------------------------------------------------------------------- */
export const AVATAR_VERT = /* glsl */ `
uniform float uOut;
uniform vec4 uShape;
uniform vec2 uShadowOff;
varying vec3 vN;
varying vec3 vView;

#ifdef SUPER
float superR(vec3 d){
  vec3 q = abs(d) / uShape.xyz;
  float s = pow(pow(q.x, uShape.w) + pow(q.y, uShape.w) + pow(q.z, uShape.w), 1.0 / uShape.w);
  return 1.0 / max(s, 0.0001);
}
vec3 P(vec3 d){ return d * superR(d); }
#endif

void main(){
  vec3 p0, n;
  #ifdef SUPER
    vec3 d = normalize(position);
    vec3 up = abs(d.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 ta = normalize(cross(d, up));
    vec3 tb = cross(d, ta);
    const float e = 0.02;
    p0 = P(d);
    vec3 p1 = P(normalize(d + ta * e));
    vec3 p2 = P(normalize(d + tb * e));
    n = normalize(cross(p1 - p0, p2 - p0));
    if (dot(n, p0) < 0.0) n = -n;
  #else
    p0 = position;
    n = normal;
  #endif

  float ext = 0.0;
  #if PASS == 1
    ext = uOut;
  #elif PASS == 2 || PASS == 3
    ext = uOut * 2.4;
  #endif

  vN = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(p0 + n * ext, 1.0);
  vView = -mv.xyz;
  #if PASS == 2
    mv.xy += uShadowOff;
  #endif
  gl_Position = projectionMatrix * mv;
}
`;

export const AVATAR_FRAG = /* glsl */ `
uniform vec3 uBase, uLine, uInk, uShadowCol, uLight;
uniform float uOpacity, uShade, uDot;
varying vec3 vN;
varying vec3 vView;

void main(){
  #if PASS == 1
    gl_FragColor = vec4(uInk, 1.0) * uOpacity;
  #elif PASS == 2
    gl_FragColor = vec4(uShadowCol, 1.0) * uOpacity;
  #elif PASS == 3
    gl_FragColor = vec4(uLine, 1.0) * uOpacity;
  #else
    vec3 N = normalize(vN);
    float lit = dot(N, normalize(uLight)) * 0.5 + 0.5;
    vec3 c0 = uBase * 0.42;
    vec3 c1 = uBase * 0.72;
    vec3 c3 = mix(uBase, vec3(1.0), 0.30);
    float dd = length(fract(gl_FragCoord.xy / uDot) - 0.5);
    vec3 col;
    if (lit < 0.30) {
      float rad = clamp((0.30 - lit) / 0.30, 0.0, 1.0) * 0.62;
      col = dd < rad ? c0 : c1;
    } else if (lit < 0.58) {
      col = c1;
    } else if (lit < 0.84) {
      col = uBase;
    } else {
      col = c3;
    }
    col = mix(uBase, col, uShade);
    gl_FragColor = vec4(col, 1.0) * uOpacity;
  #endif
}
`;

/* --------------------------------------------------------------------------
   POST: the scene is drawn to a multisampled target, then this pass adds
   scroll-velocity RGB split, "tear" glitch slices on phase changes, and a little
   paper grain (inside the shapes only).
   -------------------------------------------------------------------------- */
export const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const POST_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uRes;
uniform float uSplit, uGlitch, uTime, uGrain;
varying vec2 vUv;

float hash(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main(){
  vec2 uv = vUv;
  float tick = floor(uTime * 16.0);
  float band = floor(uv.y * 16.0 + tick * 3.7);
  float on = step(0.74, hash(vec2(band, tick))) * uGlitch;
  uv.x += on * (hash(vec2(band, tick + 9.0)) - 0.5) * 0.07;

  vec2 off = vec2(uSplit / uRes.x, 0.0);
  vec4 cr = texture2D(tDiffuse, uv + off);
  vec4 cg = texture2D(tDiffuse, uv);
  vec4 cb = texture2D(tDiffuse, uv - off);
  vec4 c = vec4(cr.r, cg.g, cb.b, max(max(cr.a, cg.a), cb.a));

  float gr = (hash(gl_FragCoord.xy + tick) - 0.5) * uGrain;
  c.rgb += gr * c.a;
  gl_FragColor = c;
}
`;
