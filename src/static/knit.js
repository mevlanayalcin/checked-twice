(() => {
  const body = document.body;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const btn = document.getElementById('ugly-toggle');
  const thread = document.getElementById('thread');
  let audioCtx = null;

  function jingle() {
    if (reduce) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const notes = [659.25, 659.25, 659.25, 523.25, 659.25, 783.99, 392.0];
      const t0 = audioCtx.currentTime;
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'triangle';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + i * 0.16);
        g.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.15);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + i * 0.16);
        o.stop(t0 + i * 0.16 + 0.16);
      });
    } catch (e) { /* audio is a bonus, never a blocker */ }
  }

  function ensureSnow() {
    const holder = document.querySelector('.snow');
    if (!holder || holder.childElementCount) return;
    const colors = ['#ffffff', '#ffe600', '#7dff00', '#ff2bd6', '#00e5ff'];
    for (let i = 0; i < 42; i++) {
      const flake = document.createElement('i');
      flake.style.left = Math.random() * 100 + 'vw';
      flake.style.background = colors[i % colors.length];
      flake.style.animationDuration = (3.5 + Math.random() * 5) + 's';
      flake.style.animationDelay = (Math.random() * 5) + 's';
      flake.style.width = flake.style.height = (4 + Math.random() * 6) + 'px';
      holder.appendChild(flake);
    }
  }

  function setUgly(on, { play = false } = {}) {
    body.classList.toggle('ugly', on);
    if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    try { history.replaceState(null, '', on ? '?ugly=1' : location.pathname); } catch (e) {}
    if (on) { ensureSnow(); if (play) jingle(); }
  }

  if (body.classList.contains('ugly')) ensureSnow();
  if (btn) btn.addEventListener('click', () => setUgly(!body.classList.contains('ugly'), { play: true }));

  // pull the thread: drag it down/left, or click / tap it
  if (thread) {
    let startY = null, startX = null, dragged = false;
    const down = (e) => { const p = e.touches ? e.touches[0] : e; startY = p.clientY; startX = p.clientX; dragged = false; };
    const move = (e) => {
      if (startY == null) return;
      const p = e.touches ? e.touches[0] : e;
      const dy = p.clientY - startY;
      const dx = startX - p.clientX;
      if (dy + dx > 70 && !dragged) {
        dragged = true;
        setUgly(!body.classList.contains('ugly'), { play: true });
      }
    };
    const up = () => { if (!dragged) setUgly(!body.classList.contains('ugly'), { play: true }); startY = null; };
    thread.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    thread.addEventListener('touchstart', down, { passive: true });
    thread.addEventListener('touchmove', move, { passive: true });
    thread.addEventListener('touchend', up);
  }

  // keyboard: U toggles Ugly Mode
  window.addEventListener('keydown', (e) => {
    if (e.key === 'u' || e.key === 'U') {
      if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      setUgly(!body.classList.contains('ugly'), { play: true });
    }
  });

  // Hear Santa read the charge (audio starts only after this click)
  let currentAudio = null;
  document.querySelectorAll('.speak-btn').forEach((b) => {
    b.addEventListener('click', () => {
      if (currentAudio) { currentAudio.pause(); }
      b.disabled = true;
      const old = b.textContent;
      b.textContent = 'Reading…';
      currentAudio = new Audio(b.dataset.audio + '?t=' + Date.now());
      currentAudio.onended = () => { b.disabled = false; b.textContent = old; };
      currentAudio.onerror = () => { b.disabled = false; b.textContent = old; };
      currentAudio.play().catch(() => { b.disabled = false; b.textContent = old; });
    });
  });

  // copy buttons for SHA hashes
  document.querySelectorAll('code.sha').forEach((el) => {
    el.style.cursor = 'copy';
    el.title = 'Click to copy';
    el.addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText(el.textContent));
  });
})();
