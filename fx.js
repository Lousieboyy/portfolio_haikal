/* ==========================================================================
   DOM-side 3D motion that pairs with the WebGL layer (scene.js):
     1. headings split into letters that get stamped in one at a time, in hard steps
     2. cards tilt toward the pointer with a hard shadow that swings opposite
   Everything is progressive enhancement: with no JS, or with reduced motion,
   headings and cards are simply the static brutalist versions.
   ========================================================================== */
(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    /* ---------- 1. letter-stamp headings ---------- */
    function splitLetters(el) {
        if (el.dataset.split || el.children.length) return false;
        const text = el.textContent.trim();
        if (!text) return false;
        el.setAttribute('aria-label', text);
        el.textContent = '';
        let n = 0;
        text.split(/(\s+)/).forEach((tok) => {
            if (!tok) return;
            if (/^\s+$/.test(tok)) { el.appendChild(document.createTextNode(' ')); return; }
            const word = document.createElement('span');
            word.className = 'wd';
            word.setAttribute('aria-hidden', 'true');
            for (const ch of tok) {
                const c = document.createElement('span');
                c.className = 'ch';
                c.textContent = ch;
                c.style.setProperty('--i', n++);
                word.appendChild(c);
            }
            el.appendChild(word);
        });
        el.dataset.split = '1';
        el.classList.add('split');
        return true;
    }

    if (!reduced) {
        const titles = [...document.querySelectorAll('.section-title, .cs-section-title, .nf-title')].filter(splitLetters);
        const io = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) { entry.target.classList.add('in'); io.unobserve(entry.target); }
            });
        }, { threshold: 0.6 });
        titles.forEach((t) => io.observe(t));

        // showcase phase titles are flipped by scene.js toggling .is-active on the phase
        document.querySelectorAll('.phase-title').forEach(splitLetters);
    }

    /* ---------- 2. pointer tilt cards ---------- */
    if (!reduced && finePointer) {
        const sel = '.project-card, .service-card, .stat-card, .exp-card, .testimonial-card, .skill-category, .cert-card';
        document.querySelectorAll(sel).forEach((card) => {
            card.classList.add('tilt');
            // One write per frame, and the hard shadow only moves in whole-pixel steps: a box-shadow
            // change repaints the card, so doing it on every pointer event is what made big cards heavy.
            let raf = 0;
            let pe = null;
            let lastSx = null;
            let lastSy = null;
            const apply = () => {
                raf = 0;
                if (!pe) return;
                const r = card.getBoundingClientRect();
                const px = (pe.clientX - r.left) / r.width - 0.5;
                const py = (pe.clientY - r.top) / r.height - 0.5;
                // big cards tilt less so text stays steady
                const max = Math.max(1.6, Math.min(7, 3600 / Math.max(r.width, r.height)));
                card.style.setProperty('--ry', `${(px * max).toFixed(2)}deg`);
                card.style.setProperty('--rx', `${(-py * max).toFixed(2)}deg`);
                const sx = Math.round(-px * 10 + 2);
                const sy = Math.round(-py * 10 + 2);
                if (sx !== lastSx) { lastSx = sx; card.style.setProperty('--sx', `${sx}px`); }
                if (sy !== lastSy) { lastSy = sy; card.style.setProperty('--sy', `${sy}px`); }
            };
            card.addEventListener('pointerenter', () => card.classList.add('tilting'));
            card.addEventListener('pointermove', (e) => {
                pe = e;
                if (!raf) raf = requestAnimationFrame(apply);
            }, { passive: true });
            card.addEventListener('pointerleave', () => {
                pe = null;
                if (raf) { cancelAnimationFrame(raf); raf = 0; }
                lastSx = lastSy = null;
                card.classList.remove('tilting');
                card.style.removeProperty('--ry'); card.style.removeProperty('--rx');
                card.style.removeProperty('--sx'); card.style.removeProperty('--sy');
            });
        });
    }
})();
