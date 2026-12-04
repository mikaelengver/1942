/*
 * THUNDERWING – Lasereskadern
 * Ett vertikalt scrollande flygskjutspel med moderna vapen.
 * Ren HTML5 Canvas + Web Audio, inga beroenden.
 */
'use strict';
(() => {
  // ------------------------------------------------------------------
  // Grund
  // ------------------------------------------------------------------
  const W = 480, H = 720;
  const cv = document.getElementById('game');
  const ctx = cv.getContext('2d');
  const FONT = '"Russo One", "Arial Black", Impact, sans-serif';
  const TAU = Math.PI * 2;

  function resize() {
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.style.width = Math.floor(W * s) + 'px';
    cv.style.height = Math.floor(H * s) + 'px';
    cv.width = Math.round(W * s * dpr);
    cv.height = Math.round(H * s * dpr);
    ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  const rand = (a, b) => a + Math.random() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b + 1));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const d2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };
  const midiHz = (n) => 440 * Math.pow(2, (n - 69) / 12);

  function loadHi() { try { return parseInt(localStorage.getItem('thunderwing_hi') || '0', 10) || 0; } catch (e) { return 0; } }
  function saveHi() { try { localStorage.setItem('thunderwing_hi', String(G.hi)); } catch (e) { /* ignorera */ } }

  // ------------------------------------------------------------------
  // Ljud (Web Audio, allt syntetiserat)
  // ------------------------------------------------------------------
  const AU = { ctx: null, master: null, sfx: null, music: null, noise: null, muted: false, laserGain: null, laserOn: false, lastShot: -99, lastHit: -99 };
  const Music = { song: null, want: null, step: 0, nextTime: 0, timer: null };

  function initAudio() {
    if (AU.ctx) {
      if (AU.ctx.state === 'suspended' && G.state !== 'paused') AU.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const a = (AU.ctx = new AC());
    AU.master = a.createGain(); AU.master.gain.value = AU.muted ? 0 : 0.6; AU.master.connect(a.destination);
    AU.sfx = a.createGain(); AU.sfx.gain.value = 0.55; AU.sfx.connect(AU.master);
    AU.music = a.createGain(); AU.music.gain.value = 0.3; AU.music.connect(AU.master);
    const len = a.sampleRate;
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    AU.noise = buf;
    // Laserbrum: några sågtandsvågor genom ett vibrerande lågpassfilter
    const lg = (AU.laserGain = a.createGain()); lg.gain.value = 0;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400; lp.Q.value = 6;
    lp.connect(lg); lg.connect(AU.sfx);
    for (const f of [92, 184.7, 277.5]) {
      const o = a.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const gg = a.createGain(); gg.gain.value = f < 100 ? 0.6 : 0.22;
      o.connect(gg); gg.connect(lp); o.start();
    }
    const lfo = a.createOscillator(); lfo.frequency.value = 13;
    const lfoG = a.createGain(); lfoG.gain.value = 600;
    lfo.connect(lfoG); lfoG.connect(lp.frequency); lfo.start();
    if (Music.want) playSong(Music.want);
  }

  function tone(f, dur, type = 'square', vol = 0.15, f2 = null, delay = 0, dest = null) {
    const a = AU.ctx; if (!a) return;
    const t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(dest || AU.sfx); o.start(t); o.stop(t + dur + 0.02);
  }

  function noiseHit(dur, vol, freq, type = 'lowpass', delay = 0, dest = null, f2 = null, when = null) {
    const a = AU.ctx; if (!a) return;
    const t = when != null ? when : a.currentTime + delay;
    const s = a.createBufferSource(); s.buffer = AU.noise;
    const fl = a.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(freq, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = a.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(fl); fl.connect(g); g.connect(dest || AU.sfx);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  const sfx = {
    shoot() { if (G.t - AU.lastShot < 5) return; AU.lastShot = G.t; tone(900, 0.05, 'square', 0.035, 450); },
    missile() { noiseHit(0.25, 0.07, 1200, 'bandpass', 0, null, 400); },
    plasma() { tone(320, 0.25, 'sine', 0.14, 90); tone(640, 0.16, 'triangle', 0.05, 1300); },
    plasmaBoom() { noiseHit(0.3, 0.12, 2500, 'lowpass', 0, null, 200); tone(180, 0.25, 'sine', 0.12, 50); },
    zap() { noiseHit(0.12, 0.09, 4000, 'highpass'); tone(1700, 0.08, 'sawtooth', 0.035, 300); },
    hit() { if (G.t - AU.lastHit < 4) return; AU.lastHit = G.t; tone(220, 0.04, 'square', 0.025, 120); },
    boom(s = 1) { noiseHit(0.25 + s * 0.25, 0.16 + s * 0.07, 1600 - s * 300, 'lowpass', 0, null, 80); tone(120, 0.3 + s * 0.2, 'sine', 0.18 + s * 0.05, 30); },
    pickup() { [0, 4, 7, 12].forEach((n, i) => tone(523 * Math.pow(2, n / 12), 0.08, 'square', 0.06, null, i * 0.05)); },
    power() { [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => tone(392 * Math.pow(2, n / 12), 0.07, 'square', 0.06, null, i * 0.035)); },
    bomb() { noiseHit(1.4, 0.35, 3000, 'lowpass', 0, null, 60); tone(60, 1.2, 'sine', 0.35, 25); tone(1200, 0.6, 'sawtooth', 0.05, 60); },
    roll() { noiseHit(0.35, 0.08, 600, 'bandpass', 0, null, 2400); },
    alarm() { for (let i = 0; i < 4; i++) tone(660, 0.22, 'square', 0.07, 440, i * 0.5); },
    death() { noiseHit(1.2, 0.3, 1800, 'lowpass', 0, null, 60); tone(400, 1, 'sawtooth', 0.12, 40); },
    shield() { tone(500, 0.3, 'sine', 0.12, 1500); },
    shieldBreak() { tone(1500, 0.4, 'sine', 0.12, 200); noiseHit(0.3, 0.1, 5000, 'highpass'); },
    oneup() { [0, 7, 12, 7, 12, 19].forEach((n, i) => tone(659 * Math.pow(2, n / 12), 0.1, 'triangle', 0.09, null, i * 0.08)); },
    clear() { [0, 4, 7, 12, 7, 12, 16, 19, 24].forEach((n, i) => tone(392 * Math.pow(2, n / 12), 0.16, 'square', 0.06, null, i * 0.11)); },
  };

  function setLaserHum(on) {
    if (!AU.ctx || AU.laserOn === on) return;
    AU.laserOn = on;
    AU.laserGain.gain.setTargetAtTime(on ? 0.07 : 0, AU.ctx.currentTime, 0.03);
  }

  // --- Musik: en liten stegsekvenserare ---------------------------------
  function buildSongs() {
    // Banmusik: A-moll, F, C, G
    const roots = [45, 41, 48, 43];
    const bass = [];
    for (const r of roots) bass.push(r, 0, r + 12, 0, r, 0, r + 12, r, 0, r, r + 12, 0, r, r + 12, r, r + 12);
    const lead = [
      69, 0, 72, 0, 76, 0, 74, 72, 0, 71, 72, 0, 69, 0, 0, 0,
      65, 0, 69, 0, 72, 0, 74, 72, 69, 0, 67, 0, 65, 0, 0, 0,
      67, 0, 72, 0, 76, 0, 79, 0, 77, 76, 74, 0, 72, 0, 0, 0,
      71, 0, 74, 0, 79, 0, 77, 76, 74, 0, 71, 0, 74, 76, 79, 0,
    ];
    const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
    const pad = [];
    for (let i = 0; i < 64; i++) pad.push(i % 16 === 0 ? chords[i / 16] : 0);
    const drums = [];
    for (let i = 0; i < 64; i++) {
      const s = i % 16;
      drums.push(s === 0 || s === 8 || s === 10 ? 'k' : s === 4 || s === 12 ? 's' : s % 2 === 0 ? 'h' : 0);
    }
    // Bossmusik: E-moll, hetsig
    const bbass = [40, 40, 52, 40, 40, 52, 40, 52, 43, 43, 55, 43, 42, 42, 54, 42,
      40, 40, 52, 40, 40, 52, 40, 52, 47, 47, 59, 47, 46, 46, 58, 46];
    const blead = [76, 0, 0, 0, 75, 0, 0, 0, 76, 0, 79, 0, 78, 0, 75, 0,
      76, 0, 0, 0, 71, 0, 0, 0, 72, 0, 71, 0, 70, 0, 0, 0];
    const bdrums = [];
    for (let i = 0; i < 32; i++) bdrums.push(i % 4 === 0 ? 'k' : i % 8 === 6 ? 's' : 'h');
    return {
      stage: { bpm: 138, len: 64, tracks: [
        { notes: bass, type: 'triangle', vol: 0.32, len: 1.6 },
        { notes: lead, type: 'square', vol: 0.07, len: 1.8 },
        { notes: pad, type: 'sawtooth', vol: 0.025, len: 15, chord: true },
      ], drums },
      boss: { bpm: 168, len: 32, tracks: [
        { notes: bbass, type: 'sawtooth', vol: 0.12, len: 0.9 },
        { notes: bbass.map((n) => n - 12), type: 'triangle', vol: 0.3, len: 0.9 },
        { notes: blead, type: 'square', vol: 0.06, len: 3.5 },
      ], drums: bdrums },
    };
  }
  const SONGS = buildSongs();

  function playSong(name) {
    Music.want = name;
    if (!AU.ctx) return;
    Music.song = name ? SONGS[name] : null;
    Music.step = 0;
    Music.nextTime = AU.ctx.currentTime + 0.08;
    if (!Music.timer) Music.timer = setInterval(scheduleMusic, 25);
  }

  function scheduleMusic() {
    const s = Music.song; const a = AU.ctx;
    if (!s || !a || a.state !== 'running') return;
    const spb = 60 / s.bpm / 4;
    if (Music.nextTime < a.currentTime - 0.2) Music.nextTime = a.currentTime + 0.02;
    while (Music.nextTime < a.currentTime + 0.12) {
      const t = Music.nextTime, i = Music.step;
      for (const tr of s.tracks) {
        const n = tr.notes[i % tr.notes.length];
        if (!n) continue;
        const notes = tr.chord ? n : [n];
        for (const m of notes) musicNote(midiHz(m), t, spb * tr.len, tr.type, tr.vol);
      }
      const dr = s.drums[i % s.drums.length];
      if (dr === 'k') { const o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15); o.connect(g); g.connect(AU.music); o.start(t); o.stop(t + 0.16); }
      else if (dr === 's') noiseHit(0.12, 0.18, 1800, 'bandpass', 0, AU.music, null, t);
      else if (dr === 'h') noiseHit(0.03, 0.06, 7000, 'highpass', 0, AU.music, null, t);
      Music.nextTime += spb;
      Music.step = (Music.step + 1) % s.len;
    }
  }

  function musicNote(f, t, dur, type, vol) {
    const a = AU.ctx;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(AU.music); o.start(t); o.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------------
  // Grafik: förrenderade sprites ritade med kod
  // ------------------------------------------------------------------
  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; }

  function sprite(w, h, draw) {
    const c = makeCanvas(w * 2, h * 2); const g = c.getContext('2d');
    g.scale(2, 2); g.translate(w / 2, h / 2); draw(g);
    const tint = (col) => { const f = makeCanvas(w * 2, h * 2); const fg = f.getContext('2d'); fg.drawImage(c, 0, 0); fg.globalCompositeOperation = 'source-atop'; fg.fillStyle = col; fg.fillRect(0, 0, f.width, f.height); return f; };
    return { img: c, flash: tint('#ffffff'), shadow: tint('#000000'), w, h };
  }

  function drawSpr(s, x, y, flash = false, rot = 0, scale = 1) {
    ctx.save(); ctx.translate(x, y); if (rot) ctx.rotate(rot); if (scale !== 1) ctx.scale(scale, scale);
    ctx.drawImage(flash ? s.flash : s.img, -s.w / 2, -s.h / 2, s.w, s.h);
    ctx.restore();
  }

  function drawShadow(s, x, y, rot = 0, scale = 0.8) {
    ctx.save(); ctx.globalAlpha = 0.22; ctx.translate(x + 16, y + 24); if (rot) ctx.rotate(rot); ctx.scale(scale, scale);
    ctx.drawImage(s.shadow, -s.w / 2, -s.h / 2, s.w, s.h); ctx.restore();
  }

  function poly(g, pts, fill, stroke, lw = 1) {
    g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
  }
  function ell(g, x, y, rx, ry, fill) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fillStyle = fill; g.fill(); }

  const SPR = {};
  // Spelarens plan: "Thunderwing" – en jetdriven stridsflygare med kanoner i vingarna
  SPR.player = sprite(60, 60, (g) => {
    poly(g, [-4, -6, 4, -6, 27, 8, 27, 13, 6, 10, -6, 10, -27, 13, -27, 8], '#8ea5be', '#22324a');
    poly(g, [17, 4, 25, 9, 25, 12, 17, 9], '#3fd0ff'); poly(g, [-17, 4, -25, 9, -25, 12, -17, 9], '#3fd0ff');
    poly(g, [-3, 16, 3, 16, 12, 22, 12, 25, -12, 25, -12, 22], '#7890aa', '#22324a');
    poly(g, [-1, 12, 1, 12, 1.5, 26, -1.5, 26], '#3fd0ff');
    g.beginPath(); g.moveTo(0, -28); g.bezierCurveTo(6.5, -18, 6.5, 10, 4, 25); g.lineTo(-4, 25); g.bezierCurveTo(-6.5, 10, -6.5, -18, 0, -28); g.closePath();
    const gr = g.createLinearGradient(-6, 0, 6, 0); gr.addColorStop(0, '#5a6e88'); gr.addColorStop(0.5, '#eef4fa'); gr.addColorStop(1, '#5a6e88');
    g.fillStyle = gr; g.fill(); g.strokeStyle = '#22324a'; g.lineWidth = 1; g.stroke();
    ell(g, 0, -10, 2.8, 6.5, '#13203a'); ell(g, -0.9, -12, 1, 2.6, '#a8f4ff');
    poly(g, [-12.5, -1, -11.5, -11, -10.5, -1], '#d0d6de'); poly(g, [12.5, -1, 11.5, -11, 10.5, -1], '#d0d6de');
  });

  // Fientliga jaktplan (pekar nedåt)
  function fighterSprite(body, wing, accent, size) {
    return sprite(size, size, (g) => {
      const k = size / 36; g.scale(k, k); g.rotate(Math.PI);
      poly(g, [-3, -4, 3, -4, 17, 2, 17, 7, 3, 6, -3, 6, -17, 7, -17, 2], wing, '#0c0f0c');
      poly(g, [-2, 10, 2, 10, 8, 13, 8, 16, -8, 16, -8, 13], wing, '#0c0f0c');
      g.beginPath(); g.ellipse(0, 1, 3.8, 15, 0, 0, TAU); g.fillStyle = body; g.fill(); g.strokeStyle = '#0c0f0c'; g.stroke();
      ell(g, 0, -2, 2.1, 4.2, '#1a2233');
      g.beginPath(); g.arc(-11, 4, 2.2, 0, TAU); g.arc(11, 4, 2.2, 0, TAU); g.fillStyle = accent; g.fill();
      ell(g, 0, -14.5, 2, 2, '#333');
      g.globalAlpha = 0.35; ell(g, 0, -16, 9, 1.6, '#e8e8e8'); g.globalAlpha = 1;
    });
  }
  SPR.fighter = fighterSprite('#6b7d5a', '#55664a', '#e8d04a', 36);
  SPR.red = fighterSprite('#d0403f', '#a02c2c', '#ffffff', 36);
  SPR.diver = fighterSprite('#4d5d73', '#3c4a5e', '#ff7a2a', 42);

  SPR.bomber = sprite(86, 86, (g) => {
    g.rotate(Math.PI);
    poly(g, [-6, -8, 6, -8, 41, 0, 41, 8, 6, 8, -6, 8, -41, 8, -41, 0], '#5b6470', '#111');
    for (const ex of [-18, 18]) {
      g.beginPath(); g.ellipse(ex, -4, 4.5, 11, 0, 0, TAU); g.fillStyle = '#454c56'; g.fill(); g.strokeStyle = '#111'; g.stroke();
      g.globalAlpha = 0.35; ell(g, ex, -16, 10, 1.8, '#ddd'); g.globalAlpha = 1;
    }
    poly(g, [-3, 26, 3, 26, 16, 32, 16, 36, -16, 36, -16, 32], '#5b6470', '#111');
    g.beginPath(); g.ellipse(0, 4, 7, 32, 0, 0, TAU); g.fillStyle = '#717b88'; g.fill(); g.stroke();
    ell(g, 0, -18, 3.5, 6, '#1b2a44');
    ell(g, 0, 8, 3, 3, '#2a2a2a');
    g.beginPath(); g.arc(-31, 4, 3, 0, TAU); g.arc(31, 4, 3, 0, TAU); g.fillStyle = '#e8d04a'; g.fill();
  });

  SPR.gunship = sprite(124, 124, (g) => {
    g.rotate(Math.PI);
    poly(g, [-10, -14, 10, -14, 59, -2, 59, 10, 10, 10, -10, 10, -59, 10, -59, -2], '#4d5a4a', '#111');
    for (const ex of [-41, -23, 23, 41]) {
      g.beginPath(); g.ellipse(ex, -8, 5, 13, 0, 0, TAU); g.fillStyle = '#3a4438'; g.fill(); g.strokeStyle = '#111'; g.stroke();
      g.globalAlpha = 0.3; ell(g, ex, -22, 9, 1.8, '#ddd'); g.globalAlpha = 1;
    }
    poly(g, [-4, 38, 4, 38, 24, 46, 24, 51, -24, 51, -24, 46], '#4d5a4a', '#111');
    g.beginPath(); g.ellipse(0, 6, 10.5, 46, 0, 0, TAU); g.fillStyle = '#5f6d5b'; g.fill(); g.stroke();
    ell(g, 0, -31, 4.5, 7, '#1b2a44');
    ell(g, 0, 4, 6, 6, '#2b2b2b'); ell(g, 0, 24, 5, 5, '#2b2b2b');
    g.beginPath(); g.arc(-47, 4, 4, 0, TAU); g.arc(47, 4, 4, 0, TAU); g.fillStyle = '#ff5a3a'; g.fill();
  });

  SPR.boat = sprite(34, 70, (g) => {
    poly(g, [-10, -30, 10, -30, 12, 8, 0, 32, -12, 8], '#525a65', '#15181d');
    poly(g, [-7, -26, 7, -26, 8, 6, 0, 24, -8, 6], '#77808b');
    g.fillStyle = '#3c434c'; g.fillRect(-5, -18, 10, 12);
    g.fillStyle = '#1a1f26'; g.fillRect(-3, -15, 6, 3);
  });

  const EBULLET = (() => {
    const c = makeCanvas(24, 24), g = c.getContext('2d');
    const gr = g.createRadialGradient(12, 12, 0, 12, 12, 12);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.28, '#ffd2e2'); gr.addColorStop(0.5, '#ff3b7a'); gr.addColorStop(1, 'rgba(255,40,100,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 24, 24); return c;
  })();

  // ------------------------------------------------------------------
  // Teman / bakgrund
  // ------------------------------------------------------------------
  const THEMES = [
    { name: 'AZURBUKTEN', sea: '#1c5d8e', sea2: '#123e66', wave: 'rgba(255,255,255,0.12)', shallow: 'rgba(90,200,220,0.5)', sand: '#e6d49a', land: '#4f8f3a', land2: '#2f6b2a', cloud: '255,255,255', cloudA: 0.5, tint: null, night: false },
    { name: 'GLÖDKUSTEN', sea: '#3a3d72', sea2: '#24244a', wave: 'rgba(255,190,140,0.12)', shallow: 'rgba(220,140,120,0.35)', sand: '#d9a066', land: '#8a6a3a', land2: '#6b4a2a', cloud: '255,190,150', cloudA: 0.42, tint: 'rgba(255,110,50,0.08)', night: false },
    { name: 'MIDNATTSARKIPELAGEN', sea: '#0a1c36', sea2: '#050d1c', wave: 'rgba(120,200,255,0.10)', shallow: 'rgba(60,120,160,0.25)', sand: '#3a4256', land: '#1c2a3a', land2: '#142030', cloud: '130,150,200', cloudA: 0.22, tint: 'rgba(0,8,40,0.2)', night: true },
  ];

  const BG = { theme: THEMES[0], tile: null, pattern: null, off: 0, islands: [], clouds: [], nextIsland: 0, nextCloud: 0 };

  function makeWaveTile(th) {
    const c = makeCanvas(128, 128), g = c.getContext('2d');
    g.fillStyle = th.sea; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = th.wave; g.lineWidth = 1.5;
    for (let i = 0; i < 16; i++) {
      const x = rand(0, 128), y = rand(0, 128), w = rand(6, 18);
      for (const dx of [0, -128]) for (const dy of [0, -128]) {
        g.beginPath(); g.moveTo(x + dx, y + dy); g.quadraticCurveTo(x + dx + w / 2, y + dy - 3, x + dx + w, y + dy); g.stroke();
      }
    }
    return c;
  }

  function makeIsland(R, th) {
    const S = Math.ceil(R * 2.5 + 20), c = makeCanvas(S, S), g = c.getContext('2d');
    g.translate(S / 2, S / 2);
    const n = 32, ph = [rand(0, TAU), rand(0, TAU), rand(0, TAU)], k = [randi(2, 3), randi(4, 5), randi(7, 9)];
    const rad = (a) => R * (0.78 + 0.13 * Math.sin(a * k[0] + ph[0]) + 0.07 * Math.sin(a * k[1] + ph[1]) + 0.04 * Math.sin(a * k[2] + ph[2]));
    const shape = (sc) => { g.beginPath(); for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, r = rad(a) * sc; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); };
    shape(1.2); g.fillStyle = th.shallow; g.fill();
    shape(1.0); g.fillStyle = th.sand; g.fill();
    shape(0.85); g.fillStyle = th.land; g.fill();
    for (let i = 0; i < R / 5; i++) {
      const a = rand(0, TAU), dd = rand(0, 0.6) * rad(a);
      g.beginPath(); g.arc(Math.cos(a) * dd, Math.sin(a) * dd, rand(5, R * 0.2), 0, TAU); g.fillStyle = th.land2; g.fill();
    }
    if (th.night) {
      for (let i = 0; i < R / 2; i++) {
        const a = rand(0, TAU), dd = rand(0, 0.7) * rad(a), x = Math.cos(a) * dd, y = Math.sin(a) * dd;
        const gr = g.createRadialGradient(x, y, 0, x, y, 5); gr.addColorStop(0, 'rgba(255,210,110,0.9)'); gr.addColorStop(1, 'rgba(255,210,110,0)');
        g.fillStyle = gr; g.fillRect(x - 5, y - 5, 10, 10);
      }
    }
    return c;
  }

  function makeCloud(th) {
    const w = rand(170, 270), h = w * 0.6, c = makeCanvas(w, h), g = c.getContext('2d');
    for (let i = 0; i < 16; i++) {
      const x = rand(w * 0.22, w * 0.78), y = rand(h * 0.35, h * 0.65), r = rand(h * 0.18, h * 0.36);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${th.cloud},${th.cloudA})`); gr.addColorStop(1, `rgba(${th.cloud},0)`);
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    return c;
  }

  function setTheme(idx) {
    const th = (BG.theme = THEMES[idx % THEMES.length]);
    BG.tile = makeWaveTile(th);
    BG.pattern = ctx.createPattern(BG.tile, 'repeat');
    BG.islands = []; BG.clouds = [];
    for (let i = 0; i < 2; i++) spawnIsland(rand(80, H - 200));
    for (let i = 0; i < 2; i++) spawnCloud(rand(0, H));
    BG.nextIsland = rand(150, 350); BG.nextCloud = rand(100, 250);
  }
  function spawnIsland(y) { const R = rand(40, 110), img = makeIsland(R, BG.theme); BG.islands.push({ x: rand(-20, W + 20), y: y != null ? y : -img.height / 2, img }); }
  function spawnCloud(y) { const img = makeCloud(BG.theme); BG.clouds.push({ x: rand(-60, W + 60), y: y != null ? y : -img.height, img, sp: rand(1.6, 2.4) }); }

  function updateBackground() {
    const s = G.scroll;
    BG.off = (BG.off + s) % 128;
    for (const i of BG.islands) i.y += s;
    BG.islands = BG.islands.filter((i) => i.y - i.img.height / 2 < H);
    if ((BG.nextIsland -= s) <= 0) { spawnIsland(); BG.nextIsland = rand(220, 480); }
    for (const c of BG.clouds) c.y += c.sp;
    BG.clouds = BG.clouds.filter((c) => c.y - c.img.height / 2 < H);
    if ((BG.nextCloud -= s * 1.8) <= 0) { spawnCloud(); BG.nextCloud = rand(160, 380); }
  }

  function drawSea() {
    ctx.save(); ctx.translate(0, BG.off - 128); ctx.fillStyle = BG.pattern; ctx.fillRect(0, 0, W, H + 128); ctx.restore();
    const gr = ctx.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, BG.theme.sea2 + '99'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, BG.theme.sea2 + '66');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    for (const i of BG.islands) ctx.drawImage(i.img, i.x - i.img.width / 2, i.y - i.img.height / 2);
  }
  function drawClouds() { for (const c of BG.clouds) ctx.drawImage(c.img, c.x - c.img.width / 2, c.y - c.img.height / 2); }

  // ------------------------------------------------------------------
  // Spelets tillstånd
  // ------------------------------------------------------------------
  const G = {
    state: 'title', t: 0, stage: 1, score: 0, hi: loadHi(), shake: 0, stageT: 0,
    script: [], scriptI: 0, boss: null, bossDone: false, msg: null, scroll: 1.2,
    clearT: 0, overT: 0, later: [], groups: {}, groupId: 0, nextLife: 60000, newHi: false,
  };
  let P = null;
  let enemies = [], pb = [], eb = [], fx = [], pickups = [], bolts = [], pops = [], beams = [], novas = [];
  let hittables = [];

  const diff = () => 1 + (G.stage - 1) * 0.28;
  const later = (frames, fn) => G.later.push({ t: G.t + frames, fn });

  // ------------------------------------------------------------------
  // Vapen
  // ------------------------------------------------------------------
  const WEAPONS = {
    vulcan: { name: 'VULCAN', color: '#ffd84a', letter: 'V', desc: 'Snabbskjutande kulspruta' },
    laser: { name: 'LASER', color: '#3ff4ff', letter: 'L', desc: 'Genomträngande stråle' },
    spread: { name: 'SPREAD', color: '#ff8a2a', letter: 'S', desc: 'Solfjäder av skott' },
    homing: { name: 'HOMING', color: '#6aff6a', letter: 'H', desc: 'Målsökande robotar' },
    plasma: { name: 'PLASMA', color: '#ff4ff0', letter: 'P', desc: 'Exploderande klot' },
    tesla: { name: 'TESLA', color: '#b49bff', letter: 'T', desc: 'Kedjeblixtar' },
  };
  const WKEYS = Object.keys(WEAPONS);
  const MAXLV = 4;

  function newPlayer() {
    return { x: W / 2, y: H - 120, lives: 3, bombs: 3, weapon: 'vulcan', level: 1, cd: 0, missileCd: 0, inv: 150, roll: 0, rolls: 3, rollRegen: 0, shield: 0, dead: 0, bank: 0 };
  }

  function shot(x, y, ang, spd, dmg, kind, r, extra) {
    const b = { x, y, vx: Math.sin(ang) * spd, vy: -Math.cos(ang) * spd, dmg, kind, r, life: 140 };
    if (extra) Object.assign(b, extra);
    pb.push(b); return b;
  }

  function fireWeapon() {
    const L = P.level, x = P.x, y = P.y - 24;
    beams = [];
    if (P.cd > 0) P.cd--;
    switch (P.weapon) {
      case 'vulcan':
        if (P.cd === 0) {
          P.cd = L >= 4 ? 4 : 6;
          shot(x - 6, y, 0, 15, 1, 'vul', 4); shot(x + 6, y, 0, 15, 1, 'vul', 4);
          if (L >= 2) { shot(x - 12, y + 6, -0.08, 15, 1, 'vul', 4); shot(x + 12, y + 6, 0.08, 15, 1, 'vul', 4); }
          if (L >= 3) { shot(x - 16, y + 10, -0.2, 15, 1, 'vul', 4); shot(x + 16, y + 10, 0.2, 15, 1, 'vul', 4); }
          sfx.shoot();
        }
        break;
      case 'spread':
        if (P.cd === 0) {
          P.cd = L >= 4 ? 7 : 9;
          const n = 1 + L * 2;
          for (let i = 0; i < n; i++) shot(x, y, (i - (n - 1) / 2) * 0.12, 11, 1, 'spr', 5);
          sfx.shoot();
        }
        break;
      case 'laser': {
        const w = 5 + L * 3, dmg = 0.18 + 0.08 * L;
        beams.push({ x, y, w, dmg });
        if (L >= 3) { beams.push({ x: x - 22, y: y + 22, w: 3 + (L - 3) * 2, dmg: dmg * 0.45 }); beams.push({ x: x + 22, y: y + 22, w: 3 + (L - 3) * 2, dmg: dmg * 0.45 }); }
        for (const bm of beams) {
          for (const h of hittables) {
            if (h.hp <= 0 || h.y > bm.y || h.y < -20) continue;
            if (Math.abs(h.x - bm.x) < h.r * 0.8 + bm.w / 2) {
              damage(h, bm.dmg);
              if (Math.random() < 0.3) addFx({ type: 'spark', x: bm.x + rand(-bm.w, bm.w) / 2, y: h.y + h.r * 0.5, vx: rand(-3, 3), vy: rand(-1, 4), life: 12, max: 12, c: '#aaffff', s: 2 });
            }
          }
        }
        if (G.t % 20 === 0) sfx.hit();
        break;
      }
      case 'homing':
        if (P.cd === 0) { P.cd = 7; shot(x, y, 0, 15, 1, 'vul', 4); sfx.shoot(); }
        if (P.missileCd > 0) P.missileCd--;
        else {
          P.missileCd = L >= 4 ? 16 : 22;
          const n = [2, 3, 4, 6][L - 1];
          for (let i = 0; i < n; i++) {
            const side = i % 2 ? 1 : -1, k = Math.floor(i / 2);
            pb.push({ x: x + side * (12 + k * 6), y: y + 16, vx: side * (2.5 + k), vy: -1, dmg: 3, kind: 'mis', r: 5, life: 200, target: null });
          }
          sfx.missile();
        }
        break;
      case 'plasma':
        if (P.cd === 0) {
          P.cd = L >= 4 ? 15 : 20;
          const r = 7 + L * 1.5, R = 34 + L * 8;
          if (L === 2) { shot(x - 6, y, -0.06, 9, 4, 'pla', r, { R }); shot(x + 6, y, 0.06, 9, 4, 'pla', r, { R }); }
          else {
            shot(x, y, 0, 9, 4, 'pla', r, { R });
            if (L >= 3) { shot(x, y, -0.2, 9, 4, 'pla', r * 0.85, { R: R * 0.8 }); shot(x, y, 0.2, 9, 4, 'pla', r * 0.85, { R: R * 0.8 }); }
          }
          sfx.plasma();
        }
        break;
      case 'tesla':
        if (P.cd === 0) { P.cd = L >= 4 ? 7 : 9; teslaFire(L); }
        break;
    }
  }

  function teslaFire(L) {
    const jumps = 1 + L, dmg = 1.7 + L * 0.3;
    let from = { x: P.x, y: P.y - 26 };
    const used = new Set(), pts = [from];
    for (let j = 0; j < jumps; j++) {
      let best = null, bd = (j === 0 ? 480 : 160) ** 2;
      for (const h of hittables) {
        if (used.has(h) || h.hp <= 0) continue;
        if (j === 0 && h.y > P.y - 10) continue;
        const dd = d2(h, from);
        if (dd < bd) { bd = dd; best = h; }
      }
      if (!best) break;
      used.add(best); pts.push({ x: best.x, y: best.y });
      damage(best, dmg);
      addFx({ type: 'flash', x: best.x, y: best.y, life: 6, max: 6, r: 18, c: '200,180,255' });
      from = best;
    }
    if (pts.length === 1) pts.push({ x: P.x + rand(-40, 40), y: P.y - rand(140, 220) });
    if (L >= 3 && pts.length === 2) pts.push({ x: pts[1].x + rand(-60, 60), y: pts[1].y - rand(40, 90) });
    bolts.push({ pts: jaggify(pts), life: 7, max: 7 });
    if (L >= 2) bolts.push({ pts: jaggify(pts), life: 5, max: 5 });
    sfx.zap();
  }

  function jaggify(pts) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, seg = Math.max(2, Math.round(len / 22));
      for (let s = 1; s < seg; s++) { const u = s / seg, o = rand(-11, 11); out.push({ x: a.x + dx * u + nx * o, y: a.y + dy * u + ny * o }); }
      out.push(b);
    }
    return out;
  }

  function steerMissile(b) {
    if (!b.target || b.target.hp <= 0) {
      let best = null, bd = Infinity;
      for (const h of hittables) { if (h.hp <= 0) continue; const dd = d2(h, b); if (dd < bd) { bd = dd; best = h; } }
      b.target = best;
    }
    const spd = Math.min(11, Math.hypot(b.vx, b.vy) + 0.35);
    let ang = Math.atan2(b.vy, b.vx);
    const want = b.target ? Math.atan2(b.target.y - b.y, b.target.x - b.x) : -Math.PI / 2;
    ang += clamp(angDiff(want, ang), -0.15, 0.15);
    b.vx = Math.cos(ang) * spd; b.vy = Math.sin(ang) * spd;
  }

  function plasmaBurst(b) {
    for (const h of hittables) {
      if (h.hp <= 0) continue;
      const r = b.R + h.r;
      if (d2(h, b) < r * r) damage(h, 2.5);
    }
    addFx({ type: 'ring', x: b.x, y: b.y, life: 16, max: 16, r: 6, r2: b.R, c: '255,90,240', w: 4 });
    addFx({ type: 'flash', x: b.x, y: b.y, life: 8, max: 8, r: b.R * 0.8, c: '255,120,240' });
    for (let i = 0; i < 10; i++) { const a = rand(0, TAU), s = rand(1, 5); addFx({ type: 'spark', x: b.x, y: b.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 16, max: 16, c: '#ff9cf6', s: 2 }); }
    sfx.plasmaBoom();
  }

  function useBomb() {
    P.bombs--;
    P.inv = Math.max(P.inv, 70);
    novas.push({ x: P.x, y: P.y, t: 0 });
    for (const b of eb) { addFx({ type: 'spark', x: b.x, y: b.y, vx: rand(-1, 1), vy: rand(-1, 1), life: 16, max: 16, c: '#c9b6ff', s: 2 }); }
    G.score += eb.length * 10;
    eb = [];
    for (const h of hittables) damage(h, h.isPart ? 22 : 28);
    G.shake = Math.max(G.shake, 14);
    sfx.bomb();
  }

  // ------------------------------------------------------------------
  // Fiender
  // ------------------------------------------------------------------
  const ED = {
    fighter: { hp: 1, r: 14, score: 100, fodder: true },
    red: { hp: 2, r: 14, score: 300, fodder: true },
    diver: { hp: 4, r: 16, score: 200, fodder: true },
    bomber: { hp: 22, r: 30, score: 1000 },
    gunship: { hp: 90, r: 46, score: 5000 },
    boat: { hp: 10, r: 16, score: 500, ground: true },
  };

  function spawnEnemy(type, x, y, move, opts) {
    const d = ED[type];
    const hp = d.hp * (d.fodder ? 1 + (diff() - 1) * 0.4 : 1 + (diff() - 1) * 0.8);
    const e = { type, x, y, hp, max: hp, r: d.r, t: 0, move, fireCd: rand(40, 120), flash: 0, dead: false, rot: 0, vx: 0, vy: 0, ground: !!d.ground, pat: 0, seen: false };
    if (opts) Object.assign(e, opts);
    enemies.push(e);
    return e;
  }

  // Rörelsemönster
  const M = {
    straight: (vx, vy) => (e) => { e.x += vx; e.y += vy; },
    sine: (vy, amp, f) => (e) => { if (e.x0 == null) e.x0 = e.x; e.y += vy; e.x = e.x0 + Math.sin(e.t * f) * amp; },
    bez: (p0, p1, p2, dur) => (e) => {
      if (e.t <= dur) {
        const u = e.t / dur, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
        e.x = a * p0.x + b * p1.x + c * p2.x; e.y = a * p0.y + b * p1.y + c * p2.y;
      } else { e.x += e.vx; e.y += e.vy; }
    },
    loop: (vy, yLoop, R, dir) => (e) => {
      if (!e.ph) { e.y += vy; if (e.y >= yLoop) { e.ph = 1; e.cx = e.x + dir * R; e.cy = e.y; e.a = dir > 0 ? Math.PI : 0; e.turned = 0; } }
      else if (e.ph === 1) {
        const w = (vy / R) * 1.1; e.a += -dir * w; e.turned += w;
        e.x = e.cx + Math.cos(e.a) * R; e.y = e.cy + Math.sin(e.a) * R;
        if (e.turned >= TAU) e.ph = 2;
      } else e.y += vy * 1.2;
    },
    dive: (yStop) => (e) => {
      if (!e.ph) { e.y += (yStop - e.y) * 0.04 + 0.4; if (e.y > yStop - 6) { e.ph = 1; e.wait = 30; } }
      else if (e.ph === 1) {
        e.y += 0.3;
        if (--e.wait <= 0) { e.ph = 2; const a = Math.atan2(P.y - e.y, P.x - e.x); e.dx = Math.cos(a); e.dy = Math.max(0.35, Math.sin(a)); e.sp = 1; aimShot(e.x, e.y, 3 + diff()); }
      } else { e.sp = Math.min(9, e.sp + 0.25); e.x += e.dx * e.sp; e.y += e.dy * e.sp; }
    },
    hover: (ty, stay) => (e) => {
      e.y += (ty - e.y) * 0.02;
      e.x += Math.sin(e.t * 0.012) * 0.9;
      if (e.t > stay) { ty += 0; e.y += (e.t - stay) * 0.015; }
    },
    ground: (vy) => (e) => { e.y += G.scroll + vy; },
  };

  // Vågor
  const WAVES = {
    vline() { const x = rand(60, W - 60); for (let i = 0; i < 5; i++) spawnEnemy('fighter', x, -30 - i * 42, M.straight(0, 2.7)); },
    vee() {
      const x = rand(100, W - 100);
      for (const [ox, oy] of [[0, 0], [-32, -30], [32, -30], [-64, -60], [64, -60]]) spawnEnemy('fighter', x + ox, -30 + oy, M.straight(0, 2.3));
    },
    swoopL() { swoop(1, 'fighter', null); },
    swoopR() { swoop(-1, 'fighter', null); },
    sine() {
      const x = rand(130, W - 130), amp = rand(60, 110);
      for (let i = 0; i < 6; i++) later(i * 16, () => spawnEnemy('fighter', x, -30, M.sine(2.4, amp, 0.035)));
    },
    loopers() {
      const y = rand(200, 320);
      for (let i = 0; i < 4; i++) {
        const dir = i % 2 ? -1 : 1, x = dir > 0 ? rand(80, 180) : rand(W - 180, W - 80);
        later(i * 22, () => spawnEnemy('fighter', x, -30, M.loop(3, y, 60, dir)));
      }
    },
    divers() { const n = diff() > 1.4 ? 4 : 3; for (let i = 0; i < n; i++) later(i * 20, () => spawnEnemy('diver', rand(60, W - 60), -30, M.dive(rand(110, 230)))); },
    boats() { const n = randi(2, 3); for (let i = 0; i < n; i++) spawnEnemy('boat', rand(50, W - 50), -40 - i * 70, M.ground(0.35)); },
    red() { const id = ++G.groupId; G.groups[id] = { n: 5, k: 0, fail: false }; swoop(Math.random() < 0.5 ? 1 : -1, 'red', id); },
    bomber() {
      const n = diff() > 1.3 && Math.random() < 0.5 ? 2 : 1;
      for (let i = 0; i < n; i++) spawnEnemy('bomber', n === 1 ? rand(120, W - 120) : (i ? W * 0.72 : W * 0.28), -50, M.hover(rand(120, 200), 520));
    },
    gunship() { spawnEnemy('gunship', W / 2, -70, M.hover(170, 900)); flashMsg('VARNING', 'TUNGT KANONPLAN', 120); sfx.alarm(); },
  };

  function swoop(dir, type, group) {
    const y0 = rand(70, 180);
    const p0 = { x: dir > 0 ? -30 : W + 30, y: y0 };
    const p1 = { x: dir > 0 ? W * 0.95 : W * 0.05, y: y0 + rand(40, 120) };
    const p2 = { x: dir > 0 ? W * 0.15 : W * 0.85, y: H + 80 };
    for (let i = 0; i < 5 + (group ? 0 : 1); i++) later(i * 13, () => spawnEnemy(type, p0.x, p0.y, M.bez(p0, p1, p2, 230), { group }));
  }

  function aimShot(x, y, spd) { const a = Math.atan2(P.y - y, P.x - x); eShot(x, y, a, spd); }
  function eShot(x, y, a, spd) { eb.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, r: 4 }); }
  function fan(x, y, n, step, spd) { const a0 = Math.atan2(P.y - y, P.x - x); for (let i = 0; i < n; i++) eShot(x, y, a0 + (i - (n - 1) / 2) * step, spd); }
  function ring(x, y, n, spd, off) { for (let i = 0; i < n; i++) eShot(x, y, off + (i / n) * TAU, spd); }

  function enemyFire(e) {
    if ((e.fireCd -= 1) > 0) return;
    const d = diff();
    const ok = e.y > 20 && e.y < P.y - 70 && e.x > 10 && e.x < W - 10 && P.dead === 0;
    if (!ok) { e.fireCd = 20; return; }
    switch (e.type) {
      case 'fighter': if (Math.random() < 0.45) aimShot(e.x, e.y, 2.5 + d * 0.6); e.fireCd = rand(110, 190) / d; break;
      case 'diver': e.fireCd = 999; break;
      case 'red': e.fireCd = 999; break;
      case 'bomber': fan(e.x, e.y + 20, 3, 0.22, 2.6 + 0.5 * d); e.fireCd = 95 / d; break;
      case 'gunship':
        if (e.pat++ % 2 === 0) ring(e.x, e.y, 14, 2.2 + 0.3 * d, e.t * 0.05);
        else for (let k = 0; k < 5; k++) later(k * 6, () => { if (!e.dead) { aimShot(e.x - 30, e.y + 20, 4); aimShot(e.x + 30, e.y + 20, 4); } });
        e.fireCd = 85 / d; break;
      case 'boat': aimShot(e.x, e.y, 2.5 + 0.5 * d); e.fireCd = 120 / d; break;
    }
  }

  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    const d = ED[e.type];
    addScore(d.score);
    const size = e.type === 'gunship' ? 3 : e.type === 'bomber' ? 2 : 1;
    explode(e.x, e.y, size);
    if (size > 1) popup(e.x, e.y, String(d.score));
    if (e.type === 'gunship') { dropPickup(e.x - 20, e.y, 'weapon'); dropPickup(e.x + 20, e.y, Math.random() < 0.35 ? 'life' : 'bomb'); }
    else if (e.type === 'bomber') dropPickup(e.x, e.y, Math.random() < 0.7 ? 'weapon' : pick(['bomb', 'shield']));
    else if (e.type === 'boat') { if (Math.random() < 0.2) dropPickup(e.x, e.y, pick(['bomb', 'shield', 'weapon'])); }
    else if (!e.group) { const r = Math.random(); if (r < 0.025) dropPickup(e.x, e.y, 'weapon'); else if (r < 0.035) dropPickup(e.x, e.y, 'shield'); }
    if (e.group) {
      const g = G.groups[e.group];
      if (g && !g.fail && ++g.k === g.n) { dropPickup(e.x, e.y, 'weapon'); popup(e.x, e.y, 'BONUS 2000'); addScore(2000); sfx.pickup(); }
    }
  }

  // ------------------------------------------------------------------
  // Boss: Dreadnought – en flygande fästning
  // ------------------------------------------------------------------
  function spawnBoss() {
    const d = diff();
    const b = { x: W / 2, y: -150, t: 0, enter: true, dying: 0, phase: 1, flash: 0 };
    const mk = (ox, oy, r, hp, kind) => ({ ox, oy, x: 0, y: 0, r, hp: hp * d, max: hp * d, kind, isPart: true, boss: b, flash: 0, cd: rand(30, 90) });
    b.parts = [mk(-112, 2, 16, 50, 'turret'), mk(112, 2, 16, 50, 'turret'), mk(-54, 26, 16, 50, 'turret'), mk(54, 26, 16, 50, 'turret'), mk(0, -4, 30, 460, 'core')];
    b.core = b.parts[4];
    G.boss = b;
    G.script = []; G.scriptI = 0;
    flashMsg('VARNING!', 'DREADNOUGHT NÄRMAR SIG', 180);
    sfx.alarm();
    playSong('boss');
  }

  function turretsAlive(b) { return b.parts.some((p) => p.kind === 'turret' && p.hp > 0); }

  function bossBodyHit(x, y, pad = 0) {
    const b = G.boss; if (!b || b.dying) return false;
    const dx = (x - b.x) / (170 + pad), dy = (y - b.y + 6) / (42 + pad);
    if (Math.abs(x - b.x) < 40 + pad && y > b.y - 60 - pad && y < b.y + 68 + pad) return true;
    return dx * dx + dy * dy < 1;
  }

  function updateBoss() {
    const b = G.boss; if (!b) return;
    b.t++;
    if (b.enter) { b.y += 1.1; if (b.y >= 150) b.enter = false; }
    else if (!b.dying) { b.x = W / 2 + Math.sin(b.t * 0.008) * 105; b.y = 150 + Math.sin(b.t * 0.017) * 22; }
    for (const p of b.parts) { p.x = b.x + p.ox; p.y = b.y + p.oy; if (p.flash > 0) p.flash--; }
    for (const p of b.parts) if (p.kind === 'turret' && p.hp <= 0 && G.t % 5 === 0) addFx({ type: 'smoke', x: p.x + rand(-5, 5), y: p.y, vx: rand(-0.3, 0.3), vy: -0.6, life: 40, max: 40, s: rand(5, 9) });

    if (b.dying) {
      b.dying--;
      if (b.dying % 6 === 0) explode(b.x + rand(-150, 150), b.y + rand(-40, 40), randi(1, 2));
      if (b.dying === 0) {
        for (let i = 0; i < 8; i++) explode(b.x + rand(-120, 120), b.y + rand(-40, 40), 3);
        addFx({ type: 'flash', x: b.x, y: b.y, life: 30, max: 30, r: 320, c: '255,240,220' });
        G.shake = 30;
        const bonus = Math.round(30000 * diff());
        addScore(bonus); popup(b.x, b.y, String(bonus));
        dropPickup(b.x, b.y, 'weapon');
        G.boss = null; G.bossDone = true;
        G.clearT = 330;
        playSong(null);
        later(60, () => { sfx.clear(); flashMsg('BANA ' + G.stage + ' KLAR!', 'BONUS ' + (10000 * G.stage), 240); addScore(10000 * G.stage); });
      }
      return;
    }
    if (b.enter) return;

    const d = diff();
    const frac = b.core.hp / b.core.max;
    const ph = frac > 0.6 ? 1 : frac > 0.3 ? 2 : 3;
    if (ph !== b.phase) { b.phase = ph; flashMsg('', ph === 2 ? 'DREADNOUGHT RASAR!' : 'SISTA STRIDEN!', 90); sfx.alarm(); }
    if (P.dead) return;

    for (const p of b.parts) {
      if (p.kind !== 'turret' || p.hp <= 0) continue;
      if (--p.cd <= 0) { fan(p.x, p.y + 10, 3, 0.2, 3 + 0.4 * d); p.cd = (100 + rand(0, 40)) / d; }
    }
    const cx = b.core.x, cy = b.core.y + 20;
    if (ph === 1) { if (b.t % Math.round(60 / d) === 0) ring(cx, cy, 12, 2.4, b.t * 0.03); }
    else if (ph === 2) { if (b.t % 6 === 0) { const a = b.t * 0.11; eShot(cx, cy, a, 2.6); eShot(cx, cy, a + Math.PI, 2.6); } }
    else {
      if (b.t % 5 === 0) { const a = b.t * 0.09; for (let k = 0; k < 3; k++) eShot(cx, cy, a + (k * TAU) / 3, 2.7); }
      if (b.t % 90 === 0) fan(cx, cy, 7, 0.13, 4.2);
    }
  }

  function partDestroyed(p) {
    const b = p.boss;
    if (p.kind === 'turret') {
      explode(p.x, p.y, 2); addScore(2000); popup(p.x, p.y, '2000');
      if (!turretsAlive(b)) flashMsg('', 'KÄRNAN ÄR SÅRBAR!', 90);
    } else {
      b.dying = 170;
      eb = [];
      G.shake = 12;
      sfx.boom(3);
    }
  }

  function drawBoss() {
    const b = G.boss;
    const hull = () => {
      ctx.beginPath();
      const pts = [0, 70, 34, 40, 168, 4, 174, -14, 120, -24, 60, -28, 34, -60, -34, -60, -60, -28, -120, -24, -174, -14, -168, 4, -34, 40];
      ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath();
    };
    // skugga
    ctx.save(); ctx.translate(b.x + 26, b.y + 40); ctx.scale(0.85, 0.85); ctx.globalAlpha = 0.22; ctx.fillStyle = '#000'; hull(); ctx.fill(); ctx.restore();

    ctx.save(); ctx.translate(b.x, b.y);
    // stjärtfenor
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 22, -56); ctx.lineTo(s * 40, -86); ctx.lineTo(s * 48, -84); ctx.lineTo(s * 40, -50); ctx.closePath(); ctx.fillStyle = '#3a4252'; ctx.fill(); ctx.strokeStyle = '#0d1018'; ctx.lineWidth = 2; ctx.stroke(); }
    // motorer + avgasglöd
    for (const ex of [-140, -84, 84, 140]) {
      const fl = 0.7 + Math.random() * 0.3;
      const gr = ctx.createRadialGradient(ex, -46, 0, ex, -46, 22 * fl);
      gr.addColorStop(0, 'rgba(255,240,200,0.95)'); gr.addColorStop(0.4, 'rgba(255,140,40,0.7)'); gr.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = gr; ctx.fillRect(ex - 24, -70, 48, 48);
      ctx.fillStyle = '#2f3542'; ctx.fillRect(ex - 8, -38, 16, 40); ctx.strokeStyle = '#0d1018'; ctx.lineWidth = 2; ctx.strokeRect(ex - 8, -38, 16, 40);
    }
    // skrov
    hull();
    const gr = ctx.createLinearGradient(0, -60, 0, 70); gr.addColorStop(0, '#2b3140'); gr.addColorStop(0.5, '#5d687d'); gr.addColorStop(1, '#353c4c');
    ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = '#0d1018'; ctx.lineWidth = 2.5; ctx.stroke();
    // panellinjer
    ctx.strokeStyle = 'rgba(10,14,22,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const s of [-1, 1]) { ctx.moveTo(s * 34, 30); ctx.lineTo(s * 160, -2); ctx.moveTo(s * 60, -20); ctx.lineTo(s * 165, -10); ctx.moveTo(s * 70, -26); ctx.lineTo(s * 70, 18); ctx.moveTo(s * 130, -22); ctx.lineTo(s * 130, 4); }
    ctx.stroke();
    // blinkande lampor
    const blink = Math.floor(G.t / 12) % 2;
    ctx.fillStyle = blink ? '#ff3b3b' : '#5a1010';
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * 168, -4, 3, 0, TAU); ctx.fill(); }
    ctx.fillStyle = '#ff4a2a';
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { ctx.fillRect(s * (44 + i * 22) - 2, 30 - i * 6.2 - 1, 4, 2); }
    ctx.restore();

    // torn
    for (const p of b.parts) {
      if (p.kind !== 'turret') continue;
      ctx.save(); ctx.translate(p.x, p.y);
      if (p.hp > 0) {
        ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.fillStyle = '#272c37'; ctx.fill(); ctx.strokeStyle = '#0d1018'; ctx.lineWidth = 2; ctx.stroke();
        ctx.rotate(Math.atan2(P.y - p.y, P.x - p.x) - Math.PI / 2);
        ctx.fillStyle = '#4b5366'; ctx.fillRect(-3, 0, 6, 22); ctx.fillRect(-9, 0, 4, 16); ctx.fillRect(5, 0, 4, 16);
        ctx.beginPath(); ctx.arc(0, 0, 8, 0, TAU); ctx.fillStyle = '#596277'; ctx.fill();
        if (p.flash > 0) { ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.arc(0, 0, 15, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); }
      } else {
        ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.fillStyle = '#121418'; ctx.fill();
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.5 + Math.random() * 0.3;
        ctx.beginPath(); ctx.arc(rand(-3, 3), rand(-3, 3), 5, 0, TAU); ctx.fillStyle = '#ff6a1a'; ctx.fill();
      }
      ctx.restore();
    }
    // kärna
    const c = b.core;
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.beginPath(); ctx.arc(0, 0, 27, 0, TAU); ctx.fillStyle = '#1b1f28'; ctx.fill(); ctx.strokeStyle = '#0d1018'; ctx.lineWidth = 3; ctx.stroke();
    const pulse = 0.75 + Math.sin(G.t * 0.15) * 0.25;
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, 20);
    cg.addColorStop(0, '#fff2d0'); cg.addColorStop(0.35 * pulse, '#ff5a2a'); cg.addColorStop(1, '#5a0a0a');
    ctx.beginPath(); ctx.arc(0, 0, 19, 0, TAU); ctx.fillStyle = cg; ctx.fill();
    if (turretsAlive(b)) {
      ctx.strokeStyle = `rgba(90,220,255,${0.35 + Math.sin(G.t * 0.2) * 0.15})`; ctx.lineWidth = 2;
      ctx.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i / 6) * TAU + G.t * 0.02; const x = Math.cos(a) * 30, y = Math.sin(a) * 30; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); } ctx.stroke();
    }
    if (c.flash > 0) { ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(0, 0, 22, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); }
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Skada, effekter, poäng
  // ------------------------------------------------------------------
  function damage(h, dmg) {
    if (h.hp <= 0) return;
    if (h.isPart && h.kind === 'core' && turretsAlive(h.boss)) dmg *= 0.5;
    h.hp -= dmg; h.flash = 3;
    if (h.hp <= 0) { if (h.isPart) partDestroyed(h); else killEnemy(h); }
  }

  function addFx(p) { if (fx.length < 1100) fx.push(p); }

  function explode(x, y, s) {
    addFx({ type: 'flash', x, y, life: 9, max: 9, r: 24 * s, c: '255,240,200' });
    addFx({ type: 'ring', x, y, life: 18, max: 18, r: 8 * s, r2: 46 * s, c: '255,210,140', w: 3 });
    for (let i = 0; i < 10 * s; i++) { const a = rand(0, TAU), sp = rand(0.4, 2.6 * s); addFx({ type: 'fire', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: randi(18, 38), max: 38, s: rand(4, 8) * Math.sqrt(s) }); }
    for (let i = 0; i < 6 * s; i++) { const a = rand(0, TAU), sp = rand(0.2, 1.4 * s); addFx({ type: 'smoke', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: randi(30, 60), max: 60, s: rand(6, 11) * Math.sqrt(s) }); }
    for (let i = 0; i < 8 * s; i++) { const a = rand(0, TAU), sp = rand(3, 7); addFx({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: randi(10, 20), max: 20, c: '#ffe7a0', s: 2 }); }
    for (let i = 0; i < 3 * s; i++) { const a = rand(0, TAU), sp = rand(1, 4); addFx({ type: 'debris', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: randi(25, 45), max: 45, s: rand(2, 4), rot: rand(0, TAU), vr: rand(-0.3, 0.3) }); }
    sfx.boom(s);
    G.shake = Math.max(G.shake, s * 2.5);
  }

  function spark(x, y, c) { for (let i = 0; i < 3; i++) addFx({ type: 'spark', x, y, vx: rand(-2.5, 2.5), vy: rand(-1, 3), life: 10, max: 10, c, s: 2 }); sfx.hit(); }

  function popup(x, y, text, color = '#fff') { pops.push({ x, y, text, life: 60, color }); }
  function flashMsg(text, sub, life) { G.msg = { text, sub, life, max: life }; }

  function addScore(n) {
    G.score += n;
    if (G.score > G.hi) { G.hi = G.score; G.newHi = true; }
    while (G.score >= G.nextLife) { G.nextLife += 60000; if (P) { P.lives++; sfx.oneup(); popup(P.x, P.y - 30, '1UP', '#ffe14a'); } }
  }

  // ------------------------------------------------------------------
  // Upplockningar
  // ------------------------------------------------------------------
  function dropPickup(x, y, kind) {
    let wi = randi(0, WKEYS.length - 1);
    if (kind === 'weapon' && P && WKEYS[wi] !== P.weapon && Math.random() < 0.4) wi = WKEYS.indexOf(P.weapon);
    pickups.push({ x: clamp(x, 30, W - 30), y, kind, wi, wt: 0, t: 0 });
  }

  function applyPickup(k) {
    switch (k.kind) {
      case 'weapon': {
        const w = WKEYS[k.wi];
        if (w === P.weapon) {
          if (P.level < MAXLV) { P.level++; popup(P.x, P.y - 40, WEAPONS[w].name + ' NIVÅ ' + P.level, WEAPONS[w].color); }
          else { addScore(5000); popup(P.x, P.y - 40, 'MAX! +5000', WEAPONS[w].color); }
        } else { P.weapon = w; popup(P.x, P.y - 40, WEAPONS[w].name + ' NIVÅ ' + P.level, WEAPONS[w].color); }
        sfx.power();
        break;
      }
      case 'bomb': P.bombs = Math.min(P.bombs + 1, 6); popup(P.x, P.y - 40, '+EMP', '#ff7a7a'); sfx.pickup(); break;
      case 'shield': P.shield = 1; popup(P.x, P.y - 40, 'SKÖLD', '#4fc3ff'); sfx.shield(); break;
      case 'life': P.lives++; popup(P.x, P.y - 40, '1UP', '#ffe14a'); sfx.oneup(); break;
    }
    addScore(500);
  }

  function pickupLook(k) {
    if (k.kind === 'weapon') { const w = WEAPONS[WKEYS[k.wi]]; return [w.color, w.letter]; }
    if (k.kind === 'bomb') return ['#ff5d5d', 'B'];
    if (k.kind === 'shield') return ['#4fc3ff', 'S'];
    return ['#ffe14a', '1UP'];
  }

  function drawCapsule(x, y, color, label, scale = 1, prog = null) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.globalCompositeOperation = 'lighter';
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, 24); gr.addColorStop(0, color + '88'); gr.addColorStop(1, color + '00');
    ctx.fillStyle = gr; ctx.fillRect(-24, -24, 48, 48);
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.fillStyle = 'rgba(10,12,20,0.85)'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = color; ctx.stroke();
    if (prog != null) { ctx.beginPath(); ctx.arc(0, 0, 17, -Math.PI / 2, -Math.PI / 2 + prog * TAU); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.stroke(); }
    txt(label, 0, 1, label.length > 1 ? 7 : 11, color, 'center', 'middle');
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Spelaren
  // ------------------------------------------------------------------
  function updatePlayer() {
    if (P.dead > 0) {
      if (--P.dead === 0) { if (P.lives <= 0) { gameOver(); return; } respawn(); }
      touch.dx = touch.dy = 0;
      return;
    }
    let mx = 0, my = 0;
    if (keys.ArrowLeft || keys.KeyA) mx -= 1;
    if (keys.ArrowRight || keys.KeyD) mx += 1;
    if (keys.ArrowUp || keys.KeyW) my -= 1;
    if (keys.ArrowDown || keys.KeyS) my += 1;
    if (mx && my) { mx *= 0.7071; my *= 0.7071; }
    const sp = 5.2;
    P.x += mx * sp + touch.dx; P.y += my * sp + touch.dy;
    const bankIn = clamp(mx + touch.dx * 0.2, -1, 1);
    touch.dx = touch.dy = 0;
    P.x = clamp(P.x, 20, W - 20); P.y = clamp(P.y, 50, H - 50);
    P.bank += (bankIn - P.bank) * 0.2;
    if (P.inv > 0) P.inv--;
    if (P.roll > 0) P.roll--;
    if (P.rolls < 3) { if (++P.rollRegen > 480) { P.rolls++; P.rollRegen = 0; } }

    if ((hit('ShiftLeft', 'ShiftRight', 'KeyC') || btnPressed.roll) && P.roll === 0 && P.rolls > 0) { P.rolls--; P.roll = 48; sfx.roll(); }
    if ((hit('KeyX', 'KeyB') || btnPressed.bomb) && P.bombs > 0) useBomb();

    fireWeapon();
    setLaserHum(beams.length > 0);
    if (G.t % 3 === 0) addFx({ type: 'fire', x: P.x + rand(-2, 2), y: P.y + 30, vx: 0, vy: 2.2, life: 10, max: 38, s: 3 });
  }

  function hurtPlayer() {
    if (P.dead || P.inv > 0 || P.roll > 0) return;
    if (P.shield) {
      P.shield = 0; P.inv = 90; sfx.shieldBreak();
      addFx({ type: 'ring', x: P.x, y: P.y, life: 20, max: 20, r: 20, r2: 70, c: '80,200,255', w: 4 });
      return;
    }
    explode(P.x, P.y, 2.5);
    sfx.death();
    P.dead = 110; P.lives--;
    P.level = Math.max(1, P.level - 1);
    setLaserHum(false); beams = [];
    G.shake = 16;
  }

  function respawn() {
    P.x = W / 2; P.y = H - 120; P.inv = 180; P.bombs = Math.max(P.bombs, 3); P.rolls = 3; P.shield = 0;
    eb = eb.filter((b) => d2(b, P) > 200 * 200);
  }

  function drawPlayer() {
    if (P.dead > 0) return;
    if (P.inv > 0 && P.roll === 0 && Math.floor(G.t / 4) % 2 === 0) return;
    let sx = 1 - Math.abs(P.bank) * 0.14;
    if (P.roll > 0) sx = Math.cos(((48 - P.roll) / 48) * TAU);
    // skugga
    ctx.save(); ctx.globalAlpha = 0.22; ctx.translate(P.x + 22, P.y + 34); ctx.scale(sx * 0.75, 0.75); ctx.drawImage(SPR.player.shadow, -30, -30, 60, 60); ctx.restore();
    // motorglöd
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const fl = rand(0.8, 1.2);
    const gr = ctx.createRadialGradient(P.x, P.y + 28, 0, P.x, P.y + 28, 14 * fl);
    gr.addColorStop(0, 'rgba(200,250,255,1)'); gr.addColorStop(0.4, 'rgba(60,190,255,0.7)'); gr.addColorStop(1, 'rgba(0,80,255,0)');
    ctx.fillStyle = gr; ctx.fillRect(P.x - 16, P.y + 12, 32, 34); ctx.restore();
    ctx.save(); ctx.translate(P.x, P.y); ctx.scale(sx, P.roll > 0 ? 1.08 : 1);
    ctx.drawImage(SPR.player.img, -30, -30, 60, 60);
    ctx.restore();
    if (P.shield) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(80,200,255,${0.5 + Math.sin(G.t * 0.2) * 0.2})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(P.x, P.y, 34, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(80,200,255,0.08)'; ctx.fill();
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------
  // Banor
  // ------------------------------------------------------------------
  const STAGE_LEN = 60 * 75;

  function buildScript() {
    const s = [{ t: 120, w: 'vee' }, { t: 330, w: 'swoopL' }, { t: 520, w: 'red' }, { t: 700, w: 'swoopR' }];
    let t = 880, gun = false;
    const pool = ['vline', 'vee', 'swoopL', 'swoopR', 'sine', 'loopers', 'divers', 'boats', 'sine', 'loopers'];
    while (t < STAGE_LEN) {
      let w;
      if (!gun && t > STAGE_LEN * 0.5) { w = 'gunship'; gun = true; }
      else { const r = Math.random(); w = r < 0.11 ? 'red' : r < 0.23 ? 'bomber' : pick(pool); }
      s.push({ t, w });
      // Lägg ibland till en extra våg samtidigt för tätare action
      if (w !== 'gunship' && Math.random() < 0.15 * diff()) s.push({ t: t + 40, w: pick(['vline', 'boats', 'divers']) });
      t += w === 'gunship' ? 480 : Math.round(rand(100, 165) / Math.min(1.7, diff()));
    }
    return s.sort((a, b) => a.t - b.t);
  }

  function clearWorld() { enemies = []; pb = []; eb = []; pickups = []; bolts = []; beams = []; novas = []; G.later = []; G.groups = {}; }

  function startStage() {
    clearWorld();
    setTheme(G.stage - 1);
    G.stageT = 0; G.script = buildScript(); G.scriptI = 0; G.boss = null; G.bossDone = false; G.clearT = 0;
    flashMsg('BANA ' + G.stage, BG.theme.name, 200);
    playSong('stage');
  }

  function startGame() {
    initAudio();
    G.score = 0; G.stage = 1; G.nextLife = 60000; G.newHi = false; G.state = 'play';
    fx = []; pops = [];
    P = newPlayer();
    startStage();
  }

  function nextStage() { G.stage++; saveHi(); P.inv = 120; startStage(); }

  function gameOver() {
    G.state = 'gameover'; G.overT = 0; saveHi();
    setLaserHum(false); playSong(null);
  }

  // ------------------------------------------------------------------
  // Uppdatering
  // ------------------------------------------------------------------
  function buildHittables() {
    hittables.length = 0;
    for (const e of enemies) if (!e.dead && e.y > -20 && e.y < H + 20 && e.x > -20 && e.x < W + 20) hittables.push(e);
    const b = G.boss;
    if (b && !b.enter && !b.dying) for (const p of b.parts) if (p.hp > 0) hittables.push(p);
  }

  function updateWorld(live) {
    // fördröjda händelser
    if (G.later.length) {
      const due = G.later.filter((l) => l.t <= G.t);
      G.later = G.later.filter((l) => l.t > G.t);
      for (const l of due) l.fn();
    }

    // fiender
    for (const e of enemies) {
      if (e.dead) continue;
      e.t++;
      const px = e.x, py = e.y;
      e.move(e);
      e.vx = e.x - px; e.vy = e.y - py;
      if (e.flash > 0) e.flash--;
      if (!e.ground && Math.abs(e.vx) + Math.abs(e.vy) > 0.05) e.rot += angDiff(Math.atan2(-e.vx, e.vy), e.rot) * 0.2;
      if (e.y > -10 && e.x > -10 && e.x < W + 10) e.seen = true;
      if (e.y > H + 80 || (e.seen && (e.y < -140 || e.x < -140 || e.x > W + 140))) {
        e.dead = true;
        if (e.group && G.groups[e.group]) G.groups[e.group].fail = true;
        continue;
      }
      if (e.hp < e.max * 0.5 && e.max > 5 && G.t % 4 === 0) addFx({ type: 'smoke', x: e.x + rand(-8, 8), y: e.y - 10, vx: 0, vy: -0.4, life: 30, max: 30, s: rand(4, 8) });
      if (live) {
        enemyFire(e);
        if (!e.ground && P.dead === 0) { const r = e.r * 0.7 + 8; if (d2(e, P) < r * r) { hurtPlayer(); if (ED[e.type].fodder) damage(e, 99); } }
      }
    }
    enemies = enemies.filter((e) => !e.dead);

    updateBoss();
    buildHittables();
    if (live && P.dead === 0 && G.boss && !G.boss.dying && bossBodyHit(P.x, P.y, -14)) hurtPlayer();

    // spelarskott
    for (const b of pb) {
      if (b.kind === 'mis') {
        steerMissile(b);
        if (G.t % 2 === 0) addFx({ type: 'smoke', x: b.x, y: b.y, vx: 0, vy: 0, life: 16, max: 16, s: 3, light: true });
      }
      b.x += b.vx; b.y += b.vy;
      if (--b.life <= 0 || b.y < -30 || b.y > H + 30 || b.x < -30 || b.x > W + 30) { b.dead = true; continue; }
      for (const h of hittables) {
        if (h.hp <= 0) continue;
        const r = h.r + b.r;
        if (d2(b, h) < r * r) {
          damage(h, b.dmg);
          if (b.kind === 'pla') plasmaBurst(b); else spark(b.x, b.y, b.kind === 'mis' ? '#bfffbf' : '#fff6c0');
          if (b.kind === 'mis') addFx({ type: 'flash', x: b.x, y: b.y, life: 6, max: 6, r: 16, c: '255,220,160' });
          b.dead = true; break;
        }
      }
      if (!b.dead && G.boss && !G.boss.enter && bossBodyHit(b.x, b.y)) {
        b.dead = true;
        // Träff i skrovets mitt skadar kärnan, vingarna absorberar skott
        if (Math.abs(b.x - G.boss.x) < 44) damage(G.boss.core, b.dmg * 0.8);
        if (b.kind === 'pla') plasmaBurst(b); else spark(b.x, b.y, '#9fb0d0');
      }
    }
    pb = pb.filter((b) => !b.dead);

    // fiendeskott
    for (const b of eb) {
      b.x += b.vx; b.y += b.vy;
      if (b.y < -20 || b.y > H + 20 || b.x < -20 || b.x > W + 20) { b.dead = true; continue; }
      if (live && P.dead === 0) { const r = b.r + 4; if (d2(b, P) < r * r) { if (P.inv === 0 && P.roll === 0) { b.dead = true; hurtPlayer(); } } }
    }
    eb = eb.filter((b) => !b.dead);

    // upplockningar
    for (const k of pickups) {
      k.t++; k.y += 0.9; k.x += Math.sin(k.t * 0.05) * 0.6;
      if (k.kind === 'weapon' && ++k.wt >= 110) { k.wt = 0; k.wi = (k.wi + 1) % WKEYS.length; }
      if (k.y > H + 30) k.dead = true;
      else if (live && P.dead === 0 && d2(k, P) < 30 * 30) { k.dead = true; applyPickup(k); }
    }
    pickups = pickups.filter((k) => !k.dead);

    // EMP-novor
    for (const n of novas) n.t++;
    novas = novas.filter((n) => n.t < 45);

    // blixtar & effekter
    for (const b of bolts) b.life--;
    bolts = bolts.filter((b) => b.life > 0);
    for (const p of fx) {
      p.x += p.vx || 0; p.y += p.vy || 0;
      if (p.type === 'fire' || p.type === 'smoke' || p.type === 'debris') { p.vx *= 0.95; p.vy *= 0.95; p.y += G.scroll * 0.5; }
      if (p.type === 'debris') p.rot += p.vr;
      p.life--;
    }
    fx = fx.filter((p) => p.life > 0);
    for (const p of pops) { p.y -= 0.6; p.life--; }
    pops = pops.filter((p) => p.life > 0);
  }

  function updatePlay() {
    G.stageT++;
    if (!G.boss && !G.bossDone) {
      while (G.scriptI < G.script.length && G.script[G.scriptI].t <= G.stageT) { WAVES[G.script[G.scriptI].w](); G.scriptI++; }
      if (G.stageT > STAGE_LEN + 200) spawnBoss();
    }
    updatePlayer();
    if (G.state !== 'play') return;
    updateWorld(true);
    if (G.clearT > 0 && --G.clearT === 0) nextStage();
  }

  function update() {
    G.t++;
    updateBackground();
    if (G.msg && --G.msg.life <= 0) G.msg = null;
    if (G.shake > 0) G.shake *= 0.88;
    if (G.shake < 0.3) G.shake = 0;

    switch (G.state) {
      case 'title':
        if (hit('Enter', 'Space') || tapped) startGame();
        break;
      case 'play':
        if (hit('KeyP', 'Escape')) pause();
        else updatePlay();
        break;
      case 'paused':
        if (hit('KeyP', 'Escape', 'Enter') || tapped) unpause();
        break;
      case 'gameover':
        G.overT++;
        updateWorld(false);
        if (G.overT > 70 && (hit('Enter', 'Space') || tapped)) { G.state = 'title'; clearWorld(); setTheme(0); }
        break;
    }
    if (hit('KeyM')) toggleMute();
    for (const k in pressed) pressed[k] = false;
    btnPressed.bomb = btnPressed.roll = false;
    tapped = false;
  }

  function pause() { G.state = 'paused'; setLaserHum(false); if (AU.ctx) AU.ctx.suspend(); }
  function unpause() { G.state = 'play'; if (AU.ctx) AU.ctx.resume(); }
  function toggleMute() { AU.muted = !AU.muted; if (AU.master) AU.master.gain.value = AU.muted ? 0 : 0.6; }

  // ------------------------------------------------------------------
  // Ritning
  // ------------------------------------------------------------------
  function txt(s, x, y, size, color, align = 'left', base = 'alphabetic', glow = 0) {
    ctx.font = `${Math.round(size * 1.45)}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = base;
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(s, x + 2, y + 2);
    ctx.fillStyle = color; ctx.fillText(s, x, y);
    if (glow) ctx.shadowBlur = 0;
  }

  function drawEnemy(e) {
    if (e.type === 'boat') {
      // kölvatten
      ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(e.x - 9, e.y - 26); ctx.lineTo(e.x - 22, e.y - 80); ctx.lineTo(e.x - 14, e.y - 80); ctx.lineTo(e.x, e.y - 30); ctx.lineTo(e.x + 14, e.y - 80); ctx.lineTo(e.x + 22, e.y - 80); ctx.lineTo(e.x + 9, e.y - 26); ctx.closePath(); ctx.fill(); ctx.restore();
      drawSpr(SPR.boat, e.x, e.y, e.flash > 0);
      ctx.save(); ctx.translate(e.x, e.y + 8); ctx.rotate(Math.atan2(P ? P.y - e.y : 1, P ? P.x - e.x : 0) - Math.PI / 2);
      ctx.fillStyle = '#2a2f37'; ctx.fillRect(-2, 0, 4, 14);
      ctx.beginPath(); ctx.arc(0, 0, 6, 0, TAU); ctx.fillStyle = e.flash ? '#fff' : '#3f4752'; ctx.fill(); ctx.restore();
      return;
    }
    drawSpr(SPR[e.type], e.x, e.y, e.flash > 0, e.rot);
  }

  function drawPlayerShots() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of pb) {
      switch (b.kind) {
        case 'vul':
          ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = 4; ctx.globalAlpha = 0.5;
          ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - b.vx * 0.9, b.y - b.vy * 0.9); ctx.stroke();
          ctx.strokeStyle = '#fffbe0'; ctx.lineWidth = 2; ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - b.vx * 0.6, b.y - b.vy * 0.6); ctx.stroke();
          break;
        case 'spr':
          ctx.fillStyle = 'rgba(255,110,20,0.75)'; ctx.beginPath(); ctx.arc(b.x, b.y, 6.5, 0, TAU); ctx.fill();
          ctx.fillStyle = '#ffe2b8'; ctx.beginPath(); ctx.arc(b.x, b.y, 3.2, 0, TAU); ctx.fill();
          break;
        case 'mis': {
          const a = Math.atan2(b.vy, b.vx);
          ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(a);
          ctx.fillStyle = 'rgba(255,160,60,0.8)'; ctx.beginPath(); ctx.moveTo(-6, -2.5); ctx.lineTo(-14 - Math.random() * 6, 0); ctx.lineTo(-6, 2.5); ctx.fill();
          ctx.fillStyle = '#c8ffc8'; ctx.fillRect(-6, -2, 11, 4);
          ctx.fillStyle = '#6aff6a'; ctx.fillRect(3, -2, 3, 4);
          ctx.restore();
          break;
        }
        case 'pla': {
          const r = b.r * (1 + Math.sin(G.t * 0.5 + b.x) * 0.12);
          const gr = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, r * 2);
          gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.3, '#ff9cf6'); gr.addColorStop(0.6, 'rgba(255,60,230,0.5)'); gr.addColorStop(1, 'rgba(255,0,200,0)');
          ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(b.x, b.y, r * 2, 0, TAU); ctx.fill();
          break;
        }
      }
    }
    // laser
    for (const bm of beams) {
      const w = bm.w * rand(0.85, 1.15);
      const gr = ctx.createLinearGradient(bm.x - w * 1.6, 0, bm.x + w * 1.6, 0);
      gr.addColorStop(0, 'rgba(0,200,255,0)'); gr.addColorStop(0.5, 'rgba(60,240,255,0.55)'); gr.addColorStop(1, 'rgba(0,200,255,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = gr; ctx.fillRect(bm.x - w * 1.6, 0, w * 3.2, bm.y);
      ctx.fillStyle = 'rgba(120,250,255,0.85)'; ctx.fillRect(bm.x - w / 2, 0, w, bm.y);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(bm.x - w * 0.18, 0, w * 0.36, bm.y);
      const fg = ctx.createRadialGradient(bm.x, bm.y, 0, bm.x, bm.y, w * 2.2);
      fg.addColorStop(0, 'rgba(255,255,255,1)'); fg.addColorStop(0.4, 'rgba(80,240,255,0.7)'); fg.addColorStop(1, 'rgba(0,200,255,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(bm.x, bm.y, w * 2.2, 0, TAU); ctx.fill();
    }
    // teslablixtar
    for (const bo of bolts) {
      const a = bo.life / bo.max;
      ctx.globalAlpha = a;
      ctx.lineJoin = 'round';
      for (const [col, lw] of [['rgba(150,110,255,0.5)', 9], ['#b49bff', 4], ['#ffffff', 1.6]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
        bo.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawFx() {
    for (const p of fx) {
      const a = p.life / p.max;
      switch (p.type) {
        case 'spark':
          ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a; ctx.strokeStyle = p.c; ctx.lineWidth = p.s;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 2, p.y - p.vy * 2); ctx.stroke();
          break;
        case 'fire':
          ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(1, a * 1.4);
          ctx.fillStyle = a > 0.6 ? '#fff3b0' : a > 0.35 ? '#ffae3b' : '#ff4a1c';
          ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (0.4 + a * 0.8), 0, TAU); ctx.fill();
          break;
        case 'smoke':
          ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = a * (p.light ? 0.35 : 0.45);
          ctx.fillStyle = p.light ? '#dddddd' : '#3a3a3a';
          ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (1.8 - a), 0, TAU); ctx.fill();
          break;
        case 'ring':
          ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a; ctx.strokeStyle = `rgb(${p.c})`; ctx.lineWidth = (p.w || 3) * a + 1;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r + (p.r2 - p.r) * (1 - a), 0, TAU); ctx.stroke();
          break;
        case 'flash': {
          ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a;
          const gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
          gr.addColorStop(0, `rgba(${p.c},0.9)`); gr.addColorStop(1, `rgba(${p.c},0)`);
          ctx.fillStyle = gr; ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
          break;
        }
        case 'debris':
          ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = Math.min(1, a * 2);
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = '#20242c'; ctx.fillRect(-p.s, -p.s / 2, p.s * 2, p.s); ctx.restore();
          break;
      }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }

  function drawNovas() {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const n of novas) {
      const u = n.t / 45, r = 20 + u * 700;
      ctx.globalAlpha = 1 - u;
      ctx.strokeStyle = '#c9b6ff'; ctx.lineWidth = 18 * (1 - u) + 2;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(n.x, n.y, r * 0.92, 0, TAU); ctx.stroke();
      if (n.t < 8) { ctx.globalAlpha = (8 - n.t) / 8 * 0.5; ctx.fillStyle = '#b8a8ff'; ctx.fillRect(0, 0, W, H); }
    }
    ctx.restore();
  }

  function drawHUD() {
    const g = ctx.createLinearGradient(0, 0, 0, 52); g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, 52);
    txt('POÄNG', 12, 20, 9, '#8fe3ff');
    txt(String(G.score).padStart(7, '0'), 12, 38, 13, '#ffffff');
    txt('REKORD', W / 2, 20, 9, '#ff9ab8', 'center');
    txt(String(G.hi).padStart(7, '0'), W / 2, 38, 13, '#ffffff', 'center');
    txt('BANA ' + G.stage, W - 12, 20, 9, '#ffe27a', 'right');

    const g2 = ctx.createLinearGradient(0, H - 52, 0, H); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = g2; ctx.fillRect(0, H - 52, W, 52);
    // liv
    for (let i = 0; i < Math.min(P.lives, 6); i++) ctx.drawImage(SPR.player.img, 10 + i * 22, H - 46, 20, 20);
    if (P.lives > 6) txt('x' + P.lives, 146, H - 30, 8, '#fff');
    // EMP-bomber
    for (let i = 0; i < P.bombs; i++) {
      const x = 20 + i * 20, y = H - 14;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.fillStyle = '#3a1020'; ctx.fill(); ctx.strokeStyle = '#ff6d8a'; ctx.lineWidth = 2; ctx.stroke();
      txt('B', x, y + 1, 6, '#ffb3c3', 'center', 'middle');
    }
    // rullningar
    for (let i = 0; i < 3; i++) {
      const x = 170 + i * 14, y = H - 14;
      ctx.globalAlpha = i < P.rolls ? 1 : 0.25;
      ctx.strokeStyle = '#8fe3ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 5, 0.3, TAU - 0.6); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // vapen
    const w = WEAPONS[P.weapon];
    txt(w.name, W - 12, H - 30, 11, w.color, 'right', 'alphabetic', 8);
    for (let i = 0; i < MAXLV; i++) {
      const x = W - 12 - (MAXLV - i) * 16, y = H - 20;
      ctx.fillStyle = i < P.level ? w.color : 'rgba(255,255,255,0.15)';
      ctx.fillRect(x + 2, y, 12, 8);
    }

    // bossens livsmätare
    const b = G.boss;
    if (b && !b.dying) {
      const frac = Math.max(0, b.core.hp / b.core.max);
      const x = 60, y = 56, ww = W - 120;
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 2, y - 2, ww + 4, 10);
      const gr = ctx.createLinearGradient(x, 0, x + ww, 0); gr.addColorStop(0, '#ff3b3b'); gr.addColorStop(1, '#ffb13b');
      ctx.fillStyle = gr; ctx.fillRect(x, y, ww * frac, 6);
      txt('DREADNOUGHT', W / 2, y + 20, 7, '#ffb3b3', 'center');
    }

    // pekskärmsknappar
    if (isTouch) {
      for (const [k, bt] of Object.entries(BTN)) {
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.arc(bt.x, bt.y, bt.r, 0, TAU); ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fill();
        ctx.strokeStyle = k === 'bomb' ? '#ff6d8a' : '#8fe3ff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.globalAlpha = 0.9;
        txt(k === 'bomb' ? 'EMP' : 'RULL', bt.x, bt.y + 1, 8, '#fff', 'center', 'middle');
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawMsg() {
    const m = G.msg; if (!m) return;
    const a = Math.min(1, m.life / 20, (m.max - m.life) / 10 + 0.2);
    ctx.globalAlpha = a;
    if (m.text) txt(m.text, W / 2, H * 0.4, 22, '#ffe27a', 'center', 'middle', 14);
    if (m.sub) txt(m.sub, W / 2, H * 0.4 + 34, 10, '#ffffff', 'center', 'middle');
    ctx.globalAlpha = 1;
  }

  function drawTitle() {
    ctx.fillStyle = 'rgba(3,6,16,0.55)'; ctx.fillRect(0, 0, W, H);
    const y0 = 128 + Math.sin(G.t * 0.03) * 4;
    ctx.save();
    ctx.font = `50px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const gr = ctx.createLinearGradient(0, y0 - 20, 0, y0 + 20); gr.addColorStop(0, '#fff6c0'); gr.addColorStop(0.5, '#ffb13b'); gr.addColorStop(1, '#ff4a1c');
    ctx.shadowColor = '#ff7a2a'; ctx.shadowBlur = 20;
    ctx.fillStyle = '#2a0a00'; ctx.fillText('THUNDERWING', W / 2 + 3, y0 + 3);
    ctx.fillStyle = gr; ctx.fillText('THUNDERWING', W / 2, y0);
    ctx.restore();
    txt('LASERESKADERN', W / 2, y0 + 42, 12, '#3ff4ff', 'center', 'middle', 12);

    // plan
    const py = 250;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const eg = ctx.createRadialGradient(W / 2, py + 44, 0, W / 2, py + 44, 22 * rand(0.85, 1.15));
    eg.addColorStop(0, 'rgba(200,250,255,1)'); eg.addColorStop(0.4, 'rgba(60,190,255,0.7)'); eg.addColorStop(1, 'rgba(0,80,255,0)');
    ctx.fillStyle = eg; ctx.fillRect(W / 2 - 24, py + 20, 48, 50); ctx.restore();
    ctx.drawImage(SPR.player.img, W / 2 - 48, py - 48, 96, 96);

    txt('VAPEN', W / 2, 345, 10, '#ffe27a', 'center');
    WKEYS.forEach((k, i) => {
      const w = WEAPONS[k], col = i % 2, row = Math.floor(i / 2);
      const x = 40 + col * 220, y = 380 + row * 44;
      drawCapsule(x + 14, y, w.color, w.letter, 0.95);
      txt(w.name, x + 36, y - 4, 9, w.color);
      txt(w.desc.toUpperCase(), x + 36, y + 10, 6, '#c8d2e0');
    });
    const lines = isTouch
      ? ['DRA FINGRET: FLYG', 'SKJUTER AUTOMATISKT', 'EMP: RENSAR SKÄRMEN', 'RULL: KORT ODÖDLIGHET']
      : ['PILAR/WASD: FLYG  (SKJUTER AUTO)', 'X/B: EMP-BOMB   SHIFT/C: RULLA', 'P: PAUS   M: LJUD AV/PÅ'];
    lines.forEach((l, i) => txt(l, W / 2, 530 + i * 20, 8, '#c8d2e0', 'center'));
    txt('SAMLA SAMMA VAPEN = HÖGRE NIVÅ', W / 2, 610, 7, '#8fe3ff', 'center');
    if (Math.floor(G.t / 30) % 2 === 0) txt(isTouch ? 'TRYCK FÖR ATT STARTA' : 'TRYCK ENTER FÖR ATT STARTA', W / 2, 655, 11, '#ffffff', 'center', 'alphabetic', 10);
    txt('REKORD ' + G.hi, W / 2, 40, 10, '#ff9ab8', 'center');
  }

  function drawPause() {
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);
    txt('PAUS', W / 2, H / 2 - 10, 26, '#ffe27a', 'center', 'middle', 12);
    txt(isTouch ? 'TRYCK FÖR ATT FORTSÄTTA' : 'TRYCK P FÖR ATT FORTSÄTTA', W / 2, H / 2 + 30, 9, '#fff', 'center', 'middle');
  }

  function drawGameOver() {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.6, G.overT / 60)})`; ctx.fillRect(0, 0, W, H);
    txt('GAME OVER', W / 2, H / 2 - 50, 28, '#ff4a4a', 'center', 'middle', 16);
    txt('POÄNG ' + G.score, W / 2, H / 2, 12, '#fff', 'center', 'middle');
    txt('BANA ' + G.stage, W / 2, H / 2 + 24, 10, '#ffe27a', 'center', 'middle');
    if (G.newHi && Math.floor(G.t / 15) % 2 === 0) txt('NYTT REKORD!', W / 2, H / 2 + 56, 12, '#3ff4ff', 'center', 'middle', 10);
    if (G.overT > 70) txt(isTouch ? 'TRYCK FÖR ATT FORTSÄTTA' : 'TRYCK ENTER', W / 2, H / 2 + 100, 10, '#fff', 'center', 'middle');
  }

  function render() {
    ctx.save();
    if (G.shake > 0) ctx.translate(rand(-G.shake, G.shake), rand(-G.shake, G.shake));
    drawSea();
    for (const e of enemies) if (e.ground) drawEnemy(e);
    for (const e of enemies) if (!e.ground) drawShadow(SPR[e.type], e.x, e.y, e.rot);
    drawClouds();
    for (const k of pickups) { const [c, l] = pickupLook(k); drawCapsule(k.x, k.y, c, l, 1, k.kind === 'weapon' ? k.wt / 110 : null); }
    for (const e of enemies) if (!e.ground) drawEnemy(e);
    if (G.boss) drawBoss();
    drawPlayerShots();
    if (P && G.state !== 'title') drawPlayer();
    for (const b of eb) ctx.drawImage(EBULLET, b.x - 9, b.y - 9, 18, 18);
    drawFx();
    drawNovas();
    if (BG.theme.tint) { ctx.fillStyle = BG.theme.tint; ctx.fillRect(-20, -20, W + 40, H + 40); }
    for (const p of pops) { ctx.globalAlpha = Math.min(1, p.life / 20); txt(p.text, p.x, p.y, 8, p.color, 'center', 'middle'); }
    ctx.globalAlpha = 1;
    ctx.restore();

    if (G.state === 'title') drawTitle();
    else {
      drawHUD();
      drawMsg();
      if (G.state === 'paused') drawPause();
      if (G.state === 'gameover') drawGameOver();
    }
  }

  // ------------------------------------------------------------------
  // Inmatning
  // ------------------------------------------------------------------
  const keys = {}, pressed = {}, btnPressed = { bomb: false, roll: false };
  let tapped = false;
  const hit = (...codes) => codes.some((c) => pressed[c]);
  const GAME_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
  window.addEventListener('keydown', (e) => {
    if (GAME_KEYS.includes(e.code)) e.preventDefault();
    if (!keys[e.code]) pressed[e.code] = true;
    keys[e.code] = true;
    initAudio();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (G.state === 'play') pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && G.state === 'play') pause(); });

  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const BTN = { bomb: { x: 48, y: H - 96, r: 30 }, roll: { x: W - 48, y: H - 96, r: 30 } };
  const touch = { id: null, lx: 0, ly: 0, dx: 0, dy: 0 };
  const toGame = (t) => { const r = cv.getBoundingClientRect(); return { x: ((t.clientX - r.left) / r.width) * W, y: ((t.clientY - r.top) / r.height) * H }; };

  cv.addEventListener('touchstart', (ev) => {
    ev.preventDefault(); initAudio();
    for (const t of ev.changedTouches) {
      const p = toGame(t);
      if (G.state !== 'play') { tapped = true; continue; }
      let onBtn = false;
      for (const [k, b] of Object.entries(BTN)) if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 < (b.r + 10) ** 2) { btnPressed[k] = true; onBtn = true; }
      if (!onBtn && touch.id === null) { touch.id = t.identifier; touch.lx = p.x; touch.ly = p.y; }
    }
  }, { passive: false });
  cv.addEventListener('touchmove', (ev) => {
    ev.preventDefault();
    for (const t of ev.changedTouches) {
      if (t.identifier !== touch.id) continue;
      const p = toGame(t);
      touch.dx += (p.x - touch.lx) * 1.4; touch.dy += (p.y - touch.ly) * 1.4;
      touch.lx = p.x; touch.ly = p.y;
    }
  }, { passive: false });
  const endTouch = (ev) => { for (const t of ev.changedTouches) if (t.identifier === touch.id) touch.id = null; };
  cv.addEventListener('touchend', endTouch);
  cv.addEventListener('touchcancel', endTouch);
  cv.addEventListener('mousedown', () => { initAudio(); if (G.state !== 'play') tapped = true; });

  // ------------------------------------------------------------------
  // Huvudloop (fast 60 Hz-steg)
  // ------------------------------------------------------------------
  setTheme(0);
  let last = performance.now(), acc = 0;
  const STEP = 1000 / 60;
  function frame(now) {
    acc += Math.min(100, now - last); last = now;
    let n = 0;
    while (acc >= STEP && n < 5) { update(); acc -= STEP; n++; }
    render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Exponera lite för felsökning/test
  window.__thunderwing = { G, get P() { return P; }, get enemies() { return enemies; }, WEAPONS, startGame, spawnBoss, setWeapon(w, l) { P.weapon = w; P.level = l; } };
})();
