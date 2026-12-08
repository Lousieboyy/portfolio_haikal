/* ==========================================================================
   AVATAR  (a 3D mascot of Haikal that lives in the bottom-left corner)

   Built from toon-shaded superellipsoid parts (see AVATAR_* in shaders.js) on its
   own small canvas that sits above the page content, so cards never hide it.
   It was modelled from the portrait: warm tan skin, thick black hair swept to one
   side with a fringe, ears showing, black blazer over a blue button-down shirt.

   It reacts to:
     pointer    eyes follow it, the head turns towards it, it waves on hover
     scroll     eyes and head follow the scroll direction, it ducks when you
                scroll fast and peeks back up when you stop, brows jump with speed
     click/tap  anywhere on the page: a hop with a surprised face; on the mascot
                itself: a full head-spin and a wave
     idle       breathing, sway, blinking, wandering glances
   ========================================================================== */
import * as THREE from 'three';
import { AVATAR_VERT, AVATAR_FRAG } from './shaders.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const easeOutBack = (t) => { const c1 = 1.7, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };

/* colours (sRGB, sampled by eye from the portrait) */
const C = {
    skin: '#c28a63', skinDark: '#a9744f', hair: '#17110e', blazer: '#28282d', lapel: '#35353c',
    shirt: '#47699f', collar: '#5a7ab3', white: '#f4efe4', pupil: '#1b120e', mouth: '#4d241d',
    ink: '#0a0a0a', cream: '#f2efe6',
};

const spring = (s, target, k, c, dt) => {
    s.v += ((target - s.x) * k - s.v * c) * dt;
    s.x += s.v * dt;
};

export function createAvatar({ canvas, hit }) {
    const renderer = new THREE.WebGLRenderer({
        canvas, alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power',
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    const scene = new THREE.Scene();
    const FOV = 30;
    const cam = new THREE.PerspectiveCamera(FOV, 1, 10, 4000);
    let S = 300, R = 90, camZ = 560;

    /* ---------- shared look uniforms ---------- */
    const LOOK = {
        uLine: { value: new THREE.Color(C.cream) },
        uShadowCol: { value: new THREE.Color(C.cream) },
        uInk: { value: new THREE.Color(C.ink) },
        uLight: { value: new THREE.Vector3(-0.5, 0.6, 0.55).normalize() },
        uShadowOff: { value: new THREE.Vector2(6, -6) },
        uOpacity: { value: 0 },
        uOut: { value: 0.02 },
        uDot: { value: 5 },
    };

    /* ---------- part factory ---------- */
    const sphere = new THREE.SphereGeometry(1, 40, 28);
    const mouthGeo = new THREE.TorusGeometry(0.13, 0.024, 8, 24, Math.PI);
    const ORDER = { 2: 0, 3: 1, 1: 2, 0: 3 };

    function part(parent, o) {
        const uni = {
            ...LOOK,
            uBase: { value: new THREE.Color(o.color) },
            uShade: { value: o.shade ?? 1 },
            uShape: { value: new THREE.Vector4(...(o.shape || [1, 1, 1, 2])) },
        };
        const g = new THREE.Group();
        const passes = o.outline ? [2, 3, 1, 0] : [0];
        for (const pass of passes) {
            const defines = { PASS: pass };
            if (!o.geo) defines.SUPER = 1;
            const m = new THREE.Mesh(o.geo || sphere, new THREE.ShaderMaterial({
                uniforms: uni, vertexShader: AVATAR_VERT, fragmentShader: AVATAR_FRAG, defines,
                side: pass === 1 || pass === 3 ? THREE.BackSide : THREE.FrontSide,
                transparent: true, premultipliedAlpha: true,
                depthTest: pass !== 2, depthWrite: pass !== 2,
            }));
            m.renderOrder = ORDER[pass];
            m.frustumCulled = false;
            g.add(m);
        }
        if (o.pos) g.position.set(...o.pos);
        if (o.rot) g.rotation.set(...o.rot);
        if (o.scale) g.scale.set(...o.scale);
        parent.add(g);
        return g;
    }

    /* ---------- rig ---------- */
    const root = new THREE.Group();            // position / squash, scaled by R
    const body = new THREE.Group();            // breathing + body yaw
    const neck = new THREE.Group();            // head pivot
    const head = new THREE.Group();
    root.add(body);
    neck.position.set(0, -0.5, 0);
    head.position.set(0, 0.68, 0);
    body.add(neck);
    neck.add(head);
    scene.add(root);

    // body
    part(body, { shape: [0.22, 0.3, 0.2, 2.4], pos: [0, -0.74, 0], color: C.skinDark, outline: true });
    part(body, { shape: [1.05, 0.62, 0.6, 2.8], pos: [0, -1.55, -0.05], color: C.blazer, outline: true });
    part(body, { shape: [0.4, 0.58, 0.3, 2.4], pos: [0, -1.28, 0.44], color: C.shirt, shade: 0.9 });
    part(body, { shape: [0.15, 0.52, 0.09, 2.4], pos: [0.5, -1.3, 0.58], rot: [0, 0, 0.36], color: C.lapel });
    part(body, { shape: [0.15, 0.52, 0.09, 2.4], pos: [-0.5, -1.3, 0.58], rot: [0, 0, -0.36], color: C.lapel });
    part(body, { shape: [0.19, 0.1, 0.1, 2.4], pos: [0.2, -0.98, 0.42], rot: [0, 0, 0.55], color: C.collar });
    part(body, { shape: [0.19, 0.1, 0.1, 2.4], pos: [-0.2, -0.98, 0.42], rot: [0, 0, -0.55], color: C.collar });

    // waving arm (viewer's right): pivots at the shoulder, only visible while waving
    const arm = new THREE.Group();
    arm.position.set(0.95, -1.28, 0.12);
    body.add(arm);
    part(arm, { shape: [0.2, 0.58, 0.2, 2.4], pos: [0, 0.58, 0], color: C.blazer, outline: true });
    const hand = part(arm, { shape: [0.17, 0.21, 0.12, 2.2], pos: [0, 1.2, 0], color: C.skin, outline: true });
    arm.visible = false;

    // head
    part(head, { shape: [0.62, 0.72, 0.6, 2.6], color: C.skin, outline: true });
    part(head, { shape: [0.075, 0.13, 0.06, 2.2], pos: [0.62, 0.0, -0.02], rot: [0, 0, 0.1], color: C.skin, outline: true });
    part(head, { shape: [0.075, 0.13, 0.06, 2.2], pos: [-0.62, 0.0, -0.02], rot: [0, 0, -0.1], color: C.skin, outline: true });
    // hair: cap + quiff + a fringe that sweeps low on the viewer's right + sideburns
    part(head, { shape: [0.65, 0.44, 0.62, 2.5], pos: [0, 0.8, -0.12], color: C.hair, outline: true });
    part(head, { shape: [0.5, 0.19, 0.34, 2.2], pos: [0.1, 0.9, 0.24], rot: [0.3, 0, -0.2], color: C.hair, outline: true });
    part(head, { shape: [0.25, 0.09, 0.19, 2.2], pos: [0.26, 0.6, 0.38], rot: [0, 0, -0.45], color: C.hair, outline: true });
    part(head, { shape: [0.06, 0.15, 0.1, 2.2], pos: [0.585, 0.3, 0.02], color: C.hair });
    part(head, { shape: [0.06, 0.15, 0.1, 2.2], pos: [-0.585, 0.3, 0.02], color: C.hair });
    // face
    part(head, { shape: [0.085, 0.11, 0.09, 2.2], pos: [0, -0.12, 0.55], color: C.skinDark, shade: 0.6 });
    const smile = part(head, { geo: mouthGeo, pos: [0, -0.31, 0.565], rot: [0, 0, Math.PI], scale: [1, 0.45, 1], color: C.mouth, shade: 0.2 });
    const mouthO = part(head, { shape: [0.07, 0.09, 0.04, 2], pos: [0, -0.34, 0.545], color: C.mouth, shade: 0.2 });
    mouthO.visible = false;

    const eyes = [-1, 1].map((side) => {
        const g = new THREE.Group();
        g.position.set(side * 0.22, 0.04, 0.55);
        head.add(g);
        part(g, { shape: [0.12, 0.105, 0.06, 2.3], color: C.white, shade: 0.2 });
        const pupil = new THREE.Group();
        pupil.position.set(0, 0, 0.045);
        g.add(pupil);
        part(pupil, { shape: [0.062, 0.07, 0.03, 2], color: C.pupil, shade: 0.1 });
        part(pupil, { shape: [0.018, 0.018, 0.012, 2], pos: [0.02, 0.026, 0.028], color: C.white, shade: 0 });
        const lid = part(g, { shape: [0.13, 0.115, 0.07, 2.4], pos: [0, 0.105, 0.012], color: C.skin, shade: 0.9 });
        lid.scale.y = 0.001;
        lid.visible = false;
        return { g, pupil, lid, side };
    });
    const brows = [-1, 1].map((side) => {
        const g = part(head, { shape: [0.15, 0.052, 0.07, 2.4], pos: [side * 0.235, 0.27, 0.54], rot: [0, 0, side * 0.1], color: C.hair, shade: 0.15 });
        return { g, side };
    });

    /* ---------- state ---------- */
    const st = {
        yaw: { x: 0, v: 0 }, pitch: { x: 0, v: 0 }, roll: { x: 0, v: 0 },
        ex: { x: 0, v: 0 }, ey: { x: 0, v: 0 },
        rise: { x: 0, v: 0 },
        hopH: 0, hopV: 0, land: 0,
        surprise: 0, smile: 0.45, wave: 0, spin: -1,
        blinkAt: 2.2, blink: -1, brow: 0,
        hover: false, greeted: false, waveHold: 0,
        light: 0, lastLight: -1,
        cheer: 0,
    };

    function react(kind) {
        if (kind === 'hop') {
            if (st.hopH < 4) { st.hopV = 520; }
            st.surprise = Math.max(st.surprise, 1);
        } else if (kind === 'spin') {
            if (st.spin < 0) st.spin = 0;
            st.hopV = 620; st.waveHold = 1.8; st.surprise = 0.6; st.smile = 1;
        }
    }

    if (hit) {
        hit.addEventListener('pointerenter', () => { st.hover = true; });
        hit.addEventListener('pointerleave', () => { st.hover = false; });
        hit.addEventListener('pointerdown', () => react('spin'));
    }

    /* ---------- sizing ---------- */
    function resize() {
        S = Math.max(64, canvas.clientWidth || 300);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(S, S, false);
        camZ = (S / 2) / Math.tan((FOV * Math.PI) / 360);
        cam.position.set(0, 0, camZ);
        cam.updateProjectionMatrix();
        R = S * 0.3;
        LOOK.uOut.value = 1.8 / R;
        LOOK.uShadowOff.value.set(S * 0.02, -S * 0.02);
        LOOK.uDot.value = 4.6 * renderer.getPixelRatio();
    }

    const cream = new THREE.Color(C.cream), ink = new THREE.Color(C.ink);

    /* ---------- per-frame ---------- */
    let t = 0;
    function update(dt, inp) {
        const reduced = !!inp.reduced;
        t += dt;
        LOOK.uOpacity.value = smooth(0, 0.25, inp.intro);

        // palette: cream outline on dark pages, ink on light ones
        if (Math.abs(inp.light - st.lastLight) > 0.002) {
            st.lastLight = inp.light;
            LOOK.uLine.value.copy(cream).lerp(ink, inp.light);
            LOOK.uShadowCol.value.copy(cream).lerp(ink, inp.light);
        }

        const rect = canvas.getBoundingClientRect();
        const vel = reduced ? 0 : inp.vel;
        const fast = smooth(500, 2800, Math.abs(vel));

        // ----- rise / duck -----
        const introRise = smooth(0.15, 1, inp.intro);
        const riseT = reduced ? 1 : introRise * clamp(1 - fast * 0.72, 0.18, 1);
        if (reduced) { st.rise.x = riseT; st.rise.v = 0; } else spring(st.rise, riseT, 70, 11, dt);
        const rise = clamp(st.rise.x, 0, 1.08);

        // ----- hop (vertical physics in px) -----
        if (st.hopH > 0 || st.hopV !== 0) {
            st.hopV -= 2900 * dt;
            st.hopH += st.hopV * dt;
            if (st.hopH <= 0) {
                if (st.hopV < -240) st.land = 1;
                st.hopH = 0; st.hopV = 0;
            }
        }
        st.land = Math.max(0, st.land - dt * 5);

        // ----- where the head is, and where it should look -----
        const hx = rect.left + S * 0.5;
        const originY = lerp(S + 1.25 * R, S - 1.45 * R, rise) - st.hopH;
        const hy = rect.top + originY - 0.18 * R;
        let tx = 0, ty = 0;
        if (!reduced) {
            if (inp.ptrActive) {
                tx = clamp((inp.ptrX - hx) / (window.innerWidth * 0.38), -1, 1);
                ty = clamp((inp.ptrY - hy) / (window.innerHeight * 0.38), -1, 1);
            } else if (inp.look) {
                tx = clamp((inp.look.x - hx) / (window.innerWidth * 0.5), -1, 1);
                ty = clamp((inp.look.y - hy) / (window.innerHeight * 0.5), -1, 1) * 0.6;
            }
            // idle glances + scroll direction pulls the eyes (down when scrolling down)
            tx += Math.sin(t * 0.55) * 0.12 + Math.sin(t * 1.3) * 0.05;
            ty += Math.sin(t * 0.41) * 0.06 + clamp(vel * 0.0005, -0.7, 0.7);
            tx = clamp(tx, -1, 1); ty = clamp(ty, -1, 1);
        }

        // spin: a full head turn when the mascot itself is clicked
        let spinYaw = 0;
        if (st.spin >= 0) {
            st.spin += dt / 0.95;
            spinYaw = easeOutBack(clamp(st.spin, 0, 1)) * Math.PI * 2;
            if (st.spin >= 1) st.spin = -1;
        }

        const hover = st.hover && !reduced;
        spring(st.yaw, tx * 0.5 + (hover ? 0.12 : 0), 90, 12, dt);
        spring(st.pitch, ty * 0.3 + clamp(vel * 0.00016, -0.3, 0.3) + st.land * 0.1, 90, 12, dt);
        spring(st.roll, -tx * 0.09 + (reduced ? 0 : Math.sin(t * 0.9) * 0.035), 60, 9, dt);
        spring(st.ex, tx, 220, 24, dt);
        spring(st.ey, ty, 220, 24, dt);

        // ----- face -----
        st.surprise = Math.max(0, st.surprise - dt * 1.5);
        const speedBrow = fast * 0.8;
        st.brow = lerp(st.brow, Math.max(st.surprise, speedBrow, hover ? 0.5 : 0), damp(14, dt));
        const cheerTarget = inp.maxScroll > 0 && inp.scroll > inp.maxScroll - 140 ? 1 : 0;
        st.cheer = lerp(st.cheer, cheerTarget, damp(4, dt));
        const smileT = Math.max(hover ? 1 : 0.42, st.cheer, st.waveHold > 0 ? 1 : 0);
        st.smile = lerp(st.smile, reduced ? 0.6 : smileT, damp(8, dt));

        // blink
        if (!reduced) {
            if (st.blink < 0 && t > st.blinkAt) st.blink = 0;
            if (st.blink >= 0) {
                st.blink += dt / 0.17;
                if (st.blink >= 1) {
                    st.blink = -1;
                    st.blinkAt = t + (Math.random() < 0.22 ? 0.18 : 2.4 + Math.random() * 3.2);
                }
            }
        }
        const blink = st.blink >= 0 ? Math.sin(st.blink * Math.PI) : 0;
        for (const e of eyes) {
            const wide = 1 + 0.2 * st.surprise;
            e.g.scale.set(wide, wide * (1 - 0.15 * st.cheer), 1);
            e.pupil.position.set(st.ex.x * 0.05, -st.ey.x * 0.04, 0.045);
            e.lid.visible = blink > 0.04;
            e.lid.scale.y = Math.max(blink, 0.001);
            e.lid.position.y = 0.105 * (1 - blink);
        }
        for (const b of brows) {
            b.g.position.y = 0.27 + st.brow * 0.085;
            b.g.rotation.z = b.side * (0.1 + st.brow * 0.16);
        }
        const open = st.surprise > 0.55;
        smile.visible = !open;
        mouthO.visible = open;
        smile.scale.set(0.86 + 0.3 * st.smile, 0.18 + 0.6 * st.smile, 1);

        // ----- wave (greet once on entry, again on hover / click on the mascot) -----
        if (!reduced && !st.greeted && inp.intro > 0.7) { st.greeted = true; st.waveHold = 2.2; }
        st.waveHold = Math.max(0, st.waveHold - dt);
        const waveT = st.waveHold > 0 || hover ? 1 : 0;
        st.wave = lerp(st.wave, reduced ? 0 : waveT, damp(7, dt));
        arm.visible = st.wave > 0.03;
        if (arm.visible) {
            const phi = lerp(Math.PI, 0.45, smooth(0, 1, st.wave)) + Math.sin(t * 11) * 0.22 * st.wave;
            arm.rotation.z = -phi;
            hand.rotation.z = Math.sin(t * 11 + 1) * 0.35 * st.wave;
        }

        // ----- apply the rig -----
        const breathe = reduced ? 0 : Math.sin(t * 1.9) * 0.012;
        const stretch = clamp(st.hopV * 0.00028, -0.12, 0.16) - st.land * 0.12;
        root.position.set(0, -(originY - S / 2), 0);
        root.scale.set(R * (1 - stretch * 0.5 - breathe * 0.4), R * (1 + stretch + breathe), R * (1 - stretch * 0.5));
        body.rotation.set(0, st.yaw.x * 0.3 + spinYaw * 0.5, clamp(-vel * 0.00004, -0.08, 0.08));
        neck.rotation.set(st.pitch.x, st.yaw.x * 0.7 + spinYaw * 0.5, st.roll.x);

        // the click target only exists while the mascot is actually up
        const hitOn = rise > 0.6 && !reduced;
        if (hit && hitOn !== st.hitOn) { st.hitOn = hitOn; hit.style.pointerEvents = hitOn ? 'auto' : 'none'; }
    }

    function render() {
        renderer.render(scene, cam);
    }

    return { update, render, resize, react, canvas };
}
