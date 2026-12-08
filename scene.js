/* ==========================================================================
   3D LAYER  (three.js + hand-written GLSL, see shaders.js)

   One fixed WebGL canvas that sits above the hero's black backdrop but below
   every other section (so brutalist cards cover it like paper on a wall).

     CORE    a single toon-shaded form with ink outline, halftone shadow and a hard
             offset shadow. It waits in the right gutter (a </> cube), and is
             *scroll-morphed* inside the pinned "showcase" section (phone -> browser
             -> gem) by animating the uniforms of one shader, not by swapping meshes.
     AVATAR  avatar.js: a separate small canvas above the content with a 3D mascot
             of Haikal that reacts to the pointer, scroll and taps. This file only
             feeds it input and draws it in the same frame loop.
     DEBRIS  flat-faced solids drifting at different parallax depths; they get
             pulled into orbit around the core during the showcase, flee the
             pointer, and scatter on click.
     POST    multisampled render target + a pass for velocity RGB split, tear
             glitches on phase changes, and a little grain.

   Degradation: no WebGL / blocked CDN -> the canvas stays hidden and the page is
   exactly the static brutalist site; prefers-reduced-motion -> one static frame
   and an unpinned showcase; slow GPUs step down quality tiers automatically.
   ========================================================================== */
import * as THREE from 'three';
import {
    CORE_VERT, CORE_FRAG, DEBRIS_VERT, DEBRIS_FRAG, POST_VERT, POST_FRAG,
} from './shaders.js';
import { createAvatar } from './avatar.js';

THREE.ColorManagement.enabled = false;   // all colours are authored in sRGB and written as-is

const root = document.documentElement;
const canvas = document.getElementById('scene-canvas');

/* ---------- tiny helpers ---------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };

function mulberry32(a) {
    return function () {
        let t = (a += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* ---------- palettes (match the page: ink / cream / sky) ---------- */
const PAL = {
    dark: {
        ramp: ['#14222c', '#2f7a9c', '#7ec8e8', '#f2efe6'],
        line: '#f2efe6', shadow: '#f2efe6',
        tones: [
            ['#14222c', '#2f7a9c', '#7ec8e8', '#f2efe6'],   // sky
            ['#4b4a45', '#85827a', '#b8b4a8', '#e6e2d6'],   // cream
            ['#050505', '#1c1c1c', '#303030', '#4a4a4a'],   // ink
            ['#0d2a3a', '#1d5a78', '#2f7a9c', '#5db1d6'],   // deep sky
        ],
    },
    light: {
        ramp: ['#3f93b8', '#7ec8e8', '#bfe6f6', '#ffffff'],
        line: '#0a0a0a', shadow: '#0a0a0a',
        tones: [
            ['#3f93b8', '#7ec8e8', '#bfe6f6', '#ffffff'],
            ['#bdb9ad', '#e6e2d6', '#f7f4ea', '#ffffff'],
            ['#5a5a5a', '#7a7a7a', '#9a9a9a', '#bdbdbd'],
            ['#2b6f8f', '#3f93b8', '#5aaed4', '#8fcbe6'],
        ],
    },
};

/* ---------- morph presets (uniform sets for the core's shader) ---------- */
const PRESETS = {
    // hero: a chunky rounded cube with the </> mark on every face (reads as an app icon / die)
    hero:   { shape: [0.75, 0.75, 0.75, 6.5], amp: 0,    freq: 1.1, twist: 0.0,   spin: 0.30, face: 0.0,  screen: 0, glyph: 1, bevel: 1, flat: 0 },
    mobile: { shape: [0.56, 1, 0.19, 7],    amp: 0.006, freq: 2.0, twist: 0.12,  spin: 0.12, face: 1.0,  screen: 1, glyph: 0, bevel: 1, flat: 0 },
    web:    { shape: [1, 0.66, 0.14, 8],    amp: 0.006, freq: 1.8, twist: -0.08, spin: 0.12, face: 1.0,  screen: 1, glyph: 0, bevel: 1, flat: 0 },
    // qa: n = 1 turns the superellipsoid into an octahedron, flat-shaded like a cut gem
    qa:     { shape: [0.92, 0.92, 0.92, 1],         amp: 0,     freq: 1.1, twist: 0.0,   spin: 0.34, face: 0.35, screen: 0, glyph: 0, bevel: 0, flat: 1 },
};
const SHOW_SEQ = [PRESETS.mobile, PRESETS.web, PRESETS.qa];

function mixPreset(out, a, b, t) {
    for (let i = 0; i < 4; i++) out.shape[i] = lerp(a.shape[i], b.shape[i], t);
    for (const k of ['amp', 'freq', 'twist', 'spin', 'face', 'screen', 'glyph', 'bevel', 'flat']) out[k] = lerp(a[k], b[k], t);
    return out;
}
const newPreset = () => ({ shape: [1, 1, 1, 2], amp: 0, freq: 1, twist: 0, spin: 0, face: 0, screen: 0, glyph: 0, bevel: 0, flat: 0 });

function init() {
    if (!canvas) return;

    /* ---------- environment ---------- */
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionQuery.matches;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const small = () => window.innerWidth < 768;

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({
            canvas, alpha: true, antialias: true, premultipliedAlpha: true,
            powerPreference: 'high-performance',
        });
    } catch (err) {
        root.classList.add('no-webgl');
        return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // shaders already output display values

    // Render-pixel budget. Integrated GPUs hold a 144 Hz display at roughly 1.4 M shaded pixels,
    // so large windows draw the scene at 1 px per CSS px (the browser upscales it; the thick ink
    // outlines hide that). Small windows / phones have headroom and get a sharper canvas.
    let dprCap = 1.5;
    const dpr = () => {
        const area = Math.max(1, window.innerWidth * window.innerHeight);
        return clamp(Math.sqrt(1.4e6 / area), 1, Math.min(window.devicePixelRatio || 1, dprCap));
    };

    /* ---------- camera: pixel space (1 unit = 1 CSS px on the z = 0 plane) ---------- */
    const FOV = 30;
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(FOV, 1, 10, 8000);
    let W = 1, H = 1, camZ = 1500;

    /* ---------- shared look uniforms ---------- */
    const col = () => ({ value: new THREE.Color() });
    const LOOK = {
        uLine: col(), uShadowCol: col(),
        uLight: { value: new THREE.Vector3(-0.45, 0.55, 0.7).normalize() },
        uShadowOff: { value: new THREE.Vector2(9, -9) },
        uOpacity: { value: 0 },
    };

    /* ===================================================================
       CORE
       =================================================================== */
    const U = {
        ...LOOK,
        uTime: { value: 0 }, uAmp: { value: 0 }, uFreq: { value: 1.1 }, uTwist: { value: 0 },
        uGlyph: { value: 1 }, uBevel: { value: 1 }, uFlat: { value: 0 },
        uOutline: { value: 0.02 }, uRipple: { value: 0 }, uRippleAmp: { value: 0 },
        uPointer: { value: new THREE.Vector3(0, 0, 1) }, uPointerStr: { value: 0 },
        uShape: { value: new THREE.Vector4(1, 1, 1, 2) },
        uC0: col(), uC1: col(), uC2: col(), uC3: col(),
        uScreen: { value: 0 }, uInk: { value: new THREE.Color('#0a0a0a') },
    };

    const segs = coarse || small() ? [112, 80] : [176, 120];
    const coreGeo = new THREE.SphereGeometry(1, segs[0], segs[1]);
    const coreMesh = (pass) => {
        const m = new THREE.Mesh(coreGeo, new THREE.ShaderMaterial({
            uniforms: U, vertexShader: CORE_VERT, fragmentShader: CORE_FRAG,
            defines: { PASS: pass },
            side: pass === 1 ? THREE.BackSide : THREE.FrontSide,
            transparent: true, premultipliedAlpha: true,
            depthTest: pass !== 2, depthWrite: pass !== 2,
        }));
        m.renderOrder = pass === 2 ? 0 : pass === 1 ? 1 : 2;
        m.frustumCulled = false;
        return m;
    };
    const core = new THREE.Group();
    core.add(coreMesh(2), coreMesh(1), coreMesh(0));
    scene.add(core);

    /* ===================================================================
       DEBRIS
       =================================================================== */
    const GEO = {
        ico: new THREE.IcosahedronGeometry(1, 0),
        octa: new THREE.OctahedronGeometry(1.1, 0),
        dodeca: new THREE.DodecahedronGeometry(1, 0),
        tetra: new THREE.TetrahedronGeometry(1.2, 0),
        cube: new THREE.BoxGeometry(1.45, 1.45, 1.45),
        prism: new THREE.CylinderGeometry(0.85, 0.85, 1.5, 6),
        cone: new THREE.ConeGeometry(0.95, 1.7, 5),
        torus: new THREE.TorusGeometry(0.95, 0.34, 10, 24),
        knot: new THREE.TorusKnotGeometry(0.7, 0.24, 72, 8, 2, 3),
    };
    for (const [name, g] of Object.entries(GEO)) {
        // outline direction: radial for convex solids, the surface normal for round ones
        const useNormal = name === 'torus' || name === 'knot';
        const p = g.attributes.position, nrm = g.attributes.normal;
        const out = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
            let x = useNormal ? nrm.getX(i) : p.getX(i);
            let y = useNormal ? nrm.getY(i) : p.getY(i);
            let z = useNormal ? nrm.getZ(i) : p.getZ(i);
            const l = Math.hypot(x, y, z) || 1;
            out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
        }
        g.setAttribute('aOut', new THREE.BufferAttribute(out, 3));
    }

    const TONE = [0, 1, 2, 3].map(() => ({ c0: col(), c1: col(), c2: col(), c3: col() }));
    const rand = mulberry32(20260913);
    const names = Object.keys(GEO);
    const debrisCount = small() || coarse ? 9 : 16;
    const debris = [];
    for (let i = 0; i < debrisCount; i++) {
        const geo = GEO[names[i % names.length]];
        const tone = [0, 1, 3, 2, 0, 1, 3, 0][i % 8];
        const uni = {
            ...LOOK,
            uOpacity: { value: 0 },          // per-debris so it can fade near text
            uOut: { value: 0.06 },
            uC0: TONE[tone].c0, uC1: TONE[tone].c1, uC2: TONE[tone].c2, uC3: TONE[tone].c3,
        };
        const grp = new THREE.Group();
        [2, 1, 0].forEach((pass) => {
            const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
                uniforms: uni, vertexShader: DEBRIS_VERT, fragmentShader: DEBRIS_FRAG,
                defines: { PASS: pass },
                side: pass === 1 ? THREE.BackSide : THREE.FrontSide,
                transparent: true, premultipliedAlpha: true,
                depthTest: pass !== 2, depthWrite: pass !== 2,
            }));
            m.renderOrder = pass === 2 ? 0 : pass === 1 ? 1 : 2;
            m.frustumCulled = false;
            grp.add(m);
        });
        scene.add(grp);
        const size = 26 + rand() * 40;
        debris.push({
            grp, uni, size,
            x0: rand(), y0: rand(),
            z: -520 + rand() * 640,
            par: 0.16 + rand() * 0.62,
            rx: rand() * 6.28, ry: rand() * 6.28, rz: rand() * 6.28,
            sx: (rand() - 0.5) * 0.9, sy: (rand() - 0.5) * 0.9, sz: (rand() - 0.5) * 0.5,
            ang: rand() * 6.28, orbSpeed: (0.12 + rand() * 0.22) * (rand() < 0.5 ? -1 : 1),
            rho: 1.25 + rand() * 0.75, tilt: (rand() - 0.5) * 1.2,
            px: 0, py: 0, vx: 0, vy: 0, vis: true, cx: -9999, cy: -9999, fade: 0,
        });
    }

    /* ===================================================================
       POST
       =================================================================== */
    // No MSAA here: the canvas itself is multisampled, and this target is only used while the
    // scroll / glitch effect is visible (edges are smeared by the colour split anyway).
    const rt = new THREE.WebGLRenderTarget(2, 2, { samples: 0, depthBuffer: true, stencilBuffer: false });
    const post = {
        uniforms: {
            tDiffuse: { value: rt.texture }, uRes: { value: new THREE.Vector2(2, 2) },
            uSplit: { value: 0 }, uGlitch: { value: 0 }, uTime: { value: 0 }, uGrain: { value: 0.05 },
        },
    };
    const postMat = new THREE.ShaderMaterial({
        uniforms: post.uniforms, vertexShader: POST_VERT, fragmentShader: POST_FRAG,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const postScene = new THREE.Scene();
    const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));
    let usePost = true;
    let needPost = false;

    /* ---------- theme ---------- */
    const tmp = new THREE.Color();
    const mixTo = (target, a, b, m) => target.value.set(a).lerp(tmp.set(b), m);
    let themeMix = 1;
    let paletteMix = themeMix;
    // the page behind the shapes is sky blue in both themes, so they always use the ink-outline palette
    const isDark = () => false;

    let lastPal = -1;
    function applyPalette(m) {
        if (Math.abs(m - lastPal) < 0.002) return;
        lastPal = m;
        const D = PAL.dark, L = PAL.light;
        mixTo(U.uC0, D.ramp[0], L.ramp[0], m); mixTo(U.uC1, D.ramp[1], L.ramp[1], m);
        mixTo(U.uC2, D.ramp[2], L.ramp[2], m); mixTo(U.uC3, D.ramp[3], L.ramp[3], m);
        mixTo(LOOK.uLine, D.line, L.line, m); mixTo(LOOK.uShadowCol, D.shadow, L.shadow, m);
        for (let t = 0; t < 4; t++) {
            mixTo(TONE[t].c0, D.tones[t][0], L.tones[t][0], m); mixTo(TONE[t].c1, D.tones[t][1], L.tones[t][1], m);
            mixTo(TONE[t].c2, D.tones[t][2], L.tones[t][2], m); mixTo(TONE[t].c3, D.tones[t][3], L.tones[t][3], m);
        }
    }
    applyPalette(paletteMix);

    new MutationObserver(() => { if (reduced) { themeMix = isDark() ? 0 : 1; paletteMix = themeMix; applyPalette(paletteMix); drawStatic(); } })
        .observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    /* ---------- layout metrics (page coordinates) ---------- */
    const heroEl = document.getElementById('home');
    const showEl = document.getElementById('showcase');
    const phaseEls = [...document.querySelectorAll('.showcase .phase')];
    const meterEls = [...document.querySelectorAll('.showcase-meter li')];
    // pages without a #home hero (case studies, 404) have no black hero block to account for
    const L = { heroH: heroEl ? 800 : 0, showTop: 1e9, showH: 0, tx0: 0, ty0: 0, tx1: 0, ty1: 0 };
    // <body data-scene="calm"> on text-heavy pages: debris stays, but quieter behind the copy
    const debrisGain = document.body.dataset.scene === 'calm' ? 0.34 : 1;
    const heroText = document.querySelector('.hero-content, [data-scene-text]');

    /* ---------- the mascot (second, small canvas; optional) ---------- */
    const avCanvas = document.getElementById('avatar-canvas');
    const avHit = document.getElementById('avatar-hit');
    let avatar = null;
    if (avCanvas) {
        try { avatar = createAvatar({ canvas: avCanvas, hit: avHit }); } catch (err) {
            console.warn('[avatar] disabled:', err);
            avCanvas.style.display = 'none';
            if (avHit) avHit.style.display = 'none';
        }
    }

    function measure() {
        if (heroEl) L.heroH = heroEl.offsetHeight;
        if (heroText) {
            const t = heroText.getBoundingClientRect();
            L.tx0 = t.left; L.tx1 = t.right; L.ty0 = t.top + window.scrollY; L.ty1 = t.bottom + window.scrollY;
        }
        if (showEl) {
            L.showTop = showEl.getBoundingClientRect().top + window.scrollY;
            L.showH = showEl.offsetHeight;
        }
    }

    /* ---------- sizing ---------- */
    function resize() {
        W = Math.max(1, canvas.clientWidth || window.innerWidth);
        H = Math.max(1, canvas.clientHeight || window.innerHeight);
        renderer.setPixelRatio(dpr());
        renderer.setSize(W, H, false);
        const v = renderer.getDrawingBufferSize(new THREE.Vector2());
        rt.setSize(v.x, v.y);
        post.uniforms.uRes.value.copy(v);
        camZ = (H / 2) / Math.tan((FOV * Math.PI) / 360);
        cam.aspect = W / H;
        cam.position.set(0, 0, camZ);
        cam.updateProjectionMatrix();
        avatar?.resize();
        measure();
        if (reduced) drawStatic();
    }

    /* ---------- pointer ---------- */
    const ptr = { x: -9999, y: -9999, nx: 0, ny: 0, lx: 0, ly: 0, speed: 0, active: false };
    window.addEventListener('pointermove', (e) => {
        ptr.x = e.clientX; ptr.y = e.clientY;
        ptr.nx = (e.clientX / W) * 2 - 1;
        ptr.ny = (e.clientY / H) * 2 - 1;
        ptr.active = e.pointerType !== 'touch';
    }, { passive: true });
    document.addEventListener('pointerleave', () => { ptr.active = false; });

    let rippleT = 99;            // seconds since the last core ripple
    let spinBoost = 0;
    let glitch = 0;
    let lastTick = -1;           // debris tumble is drawn "on twos" (12 poses a second)
    const SKIP_CLICK = 'a, button, input, textarea, select, label, summary, .project-card, .modal-container, .modal-overlay, nav, footer, iframe';
    window.addEventListener('pointerdown', (e) => {
        if (reduced) return;
        if (e.target !== avHit) avatar?.react('hop');          // any press makes the mascot jump
        if (e.target.closest?.(SKIP_CLICK)) return;
        // shockwave through the debris
        for (const d of debris) {
            if (!d.vis) continue;
            const dx = d.cx - e.clientX, dy = d.cy - e.clientY;
            const dist = Math.hypot(dx, dy) + 40;
            const f = 52000 / (dist * dist) * 10;
            d.vx += (dx / dist) * f * 40; d.vy += (dy / dist) * f * 40;
        }
        // ripple + spin kick if the click lands on the core
        if (Math.hypot(e.clientX - core.userData.cx, e.clientY - core.userData.cy) < core.userData.R * 1.25) {
            rippleT = 0; spinBoost = 3.5;
        }
    });

    /* ===================================================================
       FRAME
       =================================================================== */
    const cur = newPreset();
    const mid = newPreset();
    const qSpin = new THREE.Quaternion();
    const qFace = new THREE.Quaternion();
    const qTmp = new THREE.Quaternion();
    const eul = new THREE.Euler();
    const vTmp = new THREE.Vector3();
    const startAt = performance.now() + 900;      // after the preloader lifts
    core.userData = { cx: 0, cy: 0, R: 200 };

    let time = 0, prevS = window.scrollY, velS = 0, sm = window.scrollY;
    let spinY = 0.8, spinX = 0.3;
    let lastPhase = -1;
    let pStr = 0;
    const pDir = new THREE.Vector3(0, 0, 1);
    let tierScore = { frames: 0, accum: 0, tuning: true, tier: 0 };

    function updateScene(dt, now, staticFrame) {
        time += dt;
        const s = window.scrollY;
        const vel = dt > 0 ? (s - prevS) / dt : 0;
        prevS = s;
        velS = lerp(velS, vel, damp(10, dt));
        sm = staticFrame ? s : lerp(sm, s, damp(9, Math.max(dt, 0.001)));

        const intro = staticFrame ? 1 : clamp((now - startAt) / 1700, 0, 1);
        LOOK.uOpacity.value = smooth(0, 0.18, intro);
        const introScale = intro <= 0 ? 0.001 : intro < 1 ? easeOutBack(intro) : 1;

        /* ----- showcase progress ----- */
        const hasShow = !!showEl && root.classList.contains('scene-pinned') && L.showH > H * 1.5;
        const showStart = L.showTop, showEnd = L.showTop + L.showH - H;
        const approach = hasShow ? smooth(showStart - H * 1.1, showStart + H * 0.02, sm) : 0;
        const depart = hasShow ? smooth(showEnd - H * 0.02, showEnd + H * 0.95, sm) : 0;
        const pinP = hasShow ? clamp((s - showStart) / Math.max(1, showEnd - showStart), 0, 1) : 0;
        const N = SHOW_SEQ.length;
        const f = clamp(pinP * N, 0, N - 1e-4);
        const fi = Math.floor(f), fr = f - fi;
        const q = fi + (fi < N - 1 ? smooth(0.64, 0.96, fr) : 0);
        const qi = Math.floor(q), qf = q - qi;
        mixPreset(mid, SHOW_SEQ[qi], SHOW_SEQ[Math.min(qi + 1, N - 1)], qf);
        mixPreset(cur, PRESETS.hero, mid, approach);
        mixPreset(cur, cur, PRESETS.hero, depart);

        if (hasShow) {
            const live = s > showStart - H * 0.35 && s < showEnd + H * 0.35;
            const active = live ? clamp(Math.round(q), 0, N - 1) : -1;
            if (active !== lastPhase) {
                phaseEls.forEach((el, i) => { el.classList.toggle('is-active', i === active); el.setAttribute('aria-hidden', i === active ? 'false' : 'true'); });
                meterEls.forEach((el, i) => el.classList.toggle('is-on', i <= active && active >= 0));
                if (lastPhase !== -1 && active !== -1 && lastPhase !== -1) glitch = 1;
                lastPhase = active;
            }
            showEl.style.setProperty('--p', pinP.toFixed(4));
        }

        /* ----- position / size ----- */
        const mobile = W < 768;
        const parked = mobile
            ? { x: W * 0.86, y: H * 0.16, R: W * 0.16 }
            : { x: W * 0.9, y: H * 0.6, R: Math.min(W, H) * 0.115 };
        const stage = mobile
            ? { x: W * 0.5, y: H * 0.34, R: Math.min(W * 0.34, H * 0.2) }
            : { x: W * 0.69, y: H * 0.5, R: Math.min(W * 0.25, H * 0.36) };
        // the hero belongs to the mascot; the core waits in the gutter and pops in once you scroll away
        let cx = lerp(parked.x, stage.x, approach);
        let cy = lerp(parked.y, stage.y, approach);
        let R = lerp(parked.R, stage.R, approach);
        cx = lerp(cx, parked.x, depart); cy = lerp(cy, parked.y, depart); R = lerp(R, parked.R, depart);
        cx += ptr.nx * 10; cy += ptr.ny * 8;
        const coreVis = Math.max(smooth(H * 0.35, H * 0.95, sm), approach);
        R *= coreVis * introScale;
        core.visible = R > 2;
        core.userData.cx = cx; core.userData.cy = cy; core.userData.R = R;

        // the page behind the hero is always black: keep the dark palette while over it
        const heroBottom = L.heroH - s;
        const cover = smooth(cy - R * 0.4, cy + R * 0.4, heroBottom);
        themeMix = lerp(themeMix, isDark() ? 0 : 1, staticFrame ? 1 : damp(5, dt));
        const target = themeMix * (1 - cover);
        paletteMix = staticFrame ? target : lerp(paletteMix, target, damp(12, dt));
        applyPalette(paletteMix);

        /* ----- mascot ----- */
        if (avatar) {
            const avS = avCanvas.clientWidth || 200;
            // dark outline palette while the black hero is still behind the mascot's corner
            const avCover = smooth(H - avS * 0.9, H - avS * 0.1, heroBottom);
            const showcaseLook = approach * (1 - depart) > 0.25;
            avatar.update(dt, {
                reduced: staticFrame,
                intro,
                light: themeMix * (1 - avCover),
                ptrX: ptr.x, ptrY: ptr.y, ptrActive: ptr.active,
                vel: velS, scroll: s, maxScroll: Math.max(0, document.documentElement.scrollHeight - H),
                look: showcaseLook ? { x: cx, y: cy } : null,
            });
        }

        /* ----- squash with scroll velocity ----- */
        const a = clamp(Math.abs(velS) * 0.00028, 0, 0.3);
        core.position.set(cx - W / 2, -(cy - H / 2), 0);
        core.scale.set(R * (1 - a * 0.5), R * (1 + a), R * (1 - a * 0.5));

        /* ----- rotation: free spin in the hero, readable facing pose in the showcase ----- */
        spinBoost *= Math.exp(-1.6 * dt);
        spinY += (cur.spin + spinBoost + velS * 0.0004) * dt;
        spinX += (cur.spin * 0.35 + spinBoost * 0.3) * dt;
        spinY %= Math.PI * 2; spinX %= Math.PI * 2;
        eul.set(spinX, spinY, 0, 'YXZ'); qSpin.setFromEuler(eul);
        eul.set(Math.sin(time * 0.45) * 0.16 + ptr.ny * 0.25, Math.sin(time * 0.6) * 0.55 + ptr.nx * 0.45, 0, 'YXZ');
        qFace.setFromEuler(eul);
        core.quaternion.slerpQuaternions(qSpin, qFace, cur.face);

        /* ----- uniforms ----- */
        U.uTime.value = time;
        U.uAmp.value = cur.amp * (1 + (1 - intro) * 2.2) + Math.min(Math.abs(velS) * 0.00003, 0.035);
        U.uFreq.value = cur.freq; U.uTwist.value = cur.twist;
        U.uScreen.value = cur.screen;
        U.uGlyph.value = cur.glyph; U.uBevel.value = cur.bevel; U.uFlat.value = cur.flat;
        U.uShape.value.set(cur.shape[0], cur.shape[1], cur.shape[2], cur.shape[3]);
        U.uOutline.value = 4.2 / Math.max(R, 1);
        rippleT += dt;
        U.uRipple.value = rippleT; U.uRippleAmp.value = Math.exp(-rippleT * 1.7) * (rippleT < 6 ? 1 : 0);

        // pointer dent: project the pointer onto the form and rotate into object space
        const dx = (ptr.x - cx) / Math.max(R, 1), dy = -(ptr.y - cy) / Math.max(R, 1);
        const r = Math.hypot(dx, dy);
        const want = ptr.active && !staticFrame ? smooth(1.35, 0.55, r) : 0;
        pStr = lerp(pStr, want, damp(6, dt));
        vTmp.set(dx, dy, Math.sqrt(Math.max(0, 1 - Math.min(r * r, 1)))).normalize();
        qTmp.copy(core.quaternion).invert();
        vTmp.applyQuaternion(qTmp);
        pDir.lerp(vTmp, damp(10, dt)).normalize();
        U.uPointer.value.copy(pDir); U.uPointerStr.value = pStr;

        /* ----- debris ----- */
        const orbitK = approach * (1 - depart);
        const wrap = H + 360;
        const tick = Math.floor(time * 12);
        const newPose = staticFrame || tick !== lastTick;
        lastTick = tick;
        debris.forEach((d, i) => {
            const homeX = d.x0 * W + ptr.nx * (d.z * -0.03);
            const homeY = (((d.y0 * wrap - sm * d.par) % wrap) + wrap) % wrap - 180;
            d.ang += d.orbSpeed * dt;
            const ca = Math.cos(d.ang), sa = Math.sin(d.ang) * 0.62;
            const ct = Math.cos(d.tilt), st = Math.sin(d.tilt);
            const orbR = d.rho * stage.R;
            const orbX = stage.x + (ca * ct - sa * st) * orbR;
            const orbY = stage.y + (ca * st + sa * ct) * orbR;
            let tx = lerp(homeX, orbX, orbitK), ty = lerp(homeY, orbY, orbitK);

            // pointer flees / springs
            if (!staticFrame) {
                const pdx = (tx + d.px) - ptr.x, pdy = (ty + d.py) - ptr.y;
                const pd = Math.hypot(pdx, pdy);
                if (ptr.active && pd < 170) {
                    const push = (1 - pd / 170) * 900;
                    d.vx += (pdx / (pd + 1)) * push * dt; d.vy += (pdy / (pd + 1)) * push * dt;
                }
                d.vx += (-d.px * 28 - d.vx * 7) * dt; d.vy += (-d.py * 28 - d.vy * 7) * dt;
                d.px += d.vx * dt; d.py += d.vy * dt;
            }
            d.cx = tx + d.px; d.cy = ty + d.py;
            // keep the hero copy readable: debris dissolves as it crosses the text block
            const m = 70, pageY = d.cy + s;
            const inX = smooth(L.tx0 - m, L.tx0 + 10, d.cx) * (1 - smooth(L.tx1 - 10, L.tx1 + m, d.cx));
            const inY = smooth(L.ty0 - m, L.ty0 + 10, pageY) * (1 - smooth(L.ty1 - 10, L.ty1 + m, pageY));
            d.fade = lerp(d.fade, inX * inY * (L.tx1 > 0 ? 1 : 0), staticFrame ? 1 : damp(8, Math.max(dt, 0.001)));
            d.uni.uOpacity.value = LOOK.uOpacity.value * 0.88 * debrisGain * (1 - 0.92 * d.fade);
            d.vis = (tierScore.tier < 3 || i % 2 === 0) && d.cy > -140 && d.cy < H + 140 && d.cx > -140 && d.cx < W + 140;
            d.grp.visible = d.vis;
            if (!d.vis) return;

            const persp = (camZ - d.z) / camZ;
            d.grp.position.set((d.cx - W / 2) * persp, -(d.cy - H / 2) * persp, d.z);
            d.rx += d.sx * dt + velS * 0.0006 * d.sx; d.ry += d.sy * dt + velS * 0.0006 * d.sy; d.rz += d.sz * dt;
            // stop-motion: the pose only advances on a 12 fps clock, motion across the page stays smooth
            if (newPose || d.qx === undefined) { d.qx = d.rx; d.qy = d.ry; d.qz = d.rz; }
            d.grp.rotation.set(d.qx, d.qy, d.qz);
            const sz = d.size * lerp(1, 0.85, orbitK) * introScale;
            const stretch = 1 + clamp(Math.abs(velS) * 0.00012, 0, 0.35);
            d.grp.scale.set(sz, sz * stretch, sz);
            d.uni.uOut.value = 3.4 / Math.max(sz, 1);
        });

        /* ----- post ----- */
        glitch = Math.max(0, glitch - dt * 3.2);
        post.uniforms.uTime.value = time;
        post.uniforms.uSplit.value = clamp(Math.abs(velS) * 0.0022, 0, 5.5) + glitch * 4;
        post.uniforms.uGlitch.value = glitch;
        // the extra full-screen pass only runs while its effect can actually be seen
        needPost = usePost && !staticFrame && (post.uniforms.uSplit.value > 0.25 || glitch > 0.02);
    }

    function draw(force = false) {
        if (needPost) {
            renderer.setRenderTarget(rt);
            renderer.clear();
            renderer.render(scene, cam);
            renderer.setRenderTarget(null);
            renderer.clear();
            renderer.render(postScene, postCam);
        } else {
            renderer.setRenderTarget(null);
            renderer.clear();
            renderer.render(scene, cam);
        }
        avatar?.render(force);
    }

    function drawStatic() {
        updateScene(0, performance.now(), true);
        draw(true);
    }

    /* ---------- loop + adaptive quality ---------- */
    let last = performance.now();
    let raf = 0, running = false;
    function frame(now) {
        if (!running) return;
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        updateScene(dt, now, false);
        draw();

        tuneFrame(now);
    }

    /* Quality tuner. Judges frame pacing against the display's own refresh interval (the fastest
       frames seen), so a 144 Hz screen that only manages ~72 fps is caught, not just < 38 fps.
       Two bad 120-frame windows in a row step quality down one tier; it never steps back up. */
    const tune = { prev: 0, buf: [], bad: 0 };
    function tuneFrame(now) {
        const ms = now - tune.prev;
        tune.prev = now;
        if (!tierScore.tuning || now - startAt < 2000 || ms <= 0 || ms > 100) return;
        tune.buf.push(ms);
        if (tune.buf.length < 120) return;
        const sorted = tune.buf.slice().sort((a, b) => a - b);
        const avg = tune.buf.reduce((a, b) => a + b, 0) / tune.buf.length;
        const refresh = Math.min(sorted[Math.floor(sorted.length * 0.1)], 20);
        tune.buf.length = 0;
        tune.bad = avg > refresh * 1.3 ? tune.bad + 1 : 0;
        if (tune.bad < 2) return;
        tune.bad = 0;
        tierScore.tier++;
        if (tierScore.tier === 1) { dprCap = 1; resize(); avatar?.setQuality(1); }
        else if (tierScore.tier === 2) { usePost = false; }
        else { tierScore.tuning = false; }
    }
    function start() { if (running || reduced) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }

    /* ---------- wiring ---------- */
    let resizeRaf = 0;
    window.addEventListener('resize', () => { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(resize); });
    if ('ResizeObserver' in window) new ResizeObserver(() => { measure(); if (reduced) drawStatic(); }).observe(document.body);
    window.addEventListener('load', () => { measure(); if (reduced) drawStatic(); });
    document.fonts?.ready.then(() => { measure(); if (reduced) drawStatic(); });
    document.querySelector('.hero-image-wrapper')?.addEventListener('animationend', () => { measure(); if (reduced) drawStatic(); });
    setTimeout(measure, 1700);
    if (reduced) window.addEventListener('scroll', () => requestAnimationFrame(drawStatic), { passive: true });

    const syncMode = () => {
        root.classList.toggle('scene-pinned', !reduced);
        if (reduced) { stop(); lastPhase = -1; phaseEls.forEach((el) => { el.classList.remove('is-active'); el.removeAttribute('aria-hidden'); }); requestAnimationFrame(() => { measure(); drawStatic(); }); }
        else { measure(); start(); }
    };
    motionQuery.addEventListener?.('change', (e) => { reduced = e.matches; syncMode(); });

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stop(); });
    canvas.addEventListener('webglcontextrestored', () => { if (reduced) drawStatic(); else start(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });

    root.classList.toggle('scene-pinned', !reduced);
    resize();
    root.classList.add('scene-ready');
    // layout shifts when the showcase becomes pinned: re-measure once it has applied
    requestAnimationFrame(() => { measure(); if (reduced) drawStatic(); else start(); });
}

try {
    init();
} catch (err) {
    console.warn('[scene] disabled:', err);
    root.classList.add('no-webgl');
    root.classList.remove('scene-pinned', 'scene-ready');
}
