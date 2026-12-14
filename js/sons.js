// Bruitages et musique de suspense du classement (14/12/2026), synthétisés avec Web Audio : rien à télécharger.
// Le navigateur n'autorise le son qu'après un geste (clic, touche) dans la fenêtre : pret() est appelé à ce moment-là.
// L'écran géant joue lui-même s'il a le droit ; sinon il demande à l'appli (même PC, mêmes haut-parleurs).
export function creerSons() {
  let ctx = null, sortie = null, bruitBuf = null, coupe = false;

  function pret() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) { /* pas de son sur cet appareil */ }
    return ctx;
  }
  const actif = () => !!ctx && ctx.state === 'running';
  // réveille le son (après un geste) et dit, au plus tard après 300 ms, s'il marche ici
  async function reveiller() {
    if (!pret()) return false;
    try { await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 300))]); } catch (e) { /* refusé */ }
    return actif();
  }
  function bus() {
    if (!sortie) { sortie = ctx.createGain(); sortie.gain.value = 0.9; sortie.connect(ctx.destination); }
    return sortie;
  }
  // coupe tout ce qui joue (fondu court) ; les sons suivants partent sur une sortie neuve
  function stop() {
    if (!sortie || !ctx) return;
    const g = sortie; sortie = null;
    g.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
    setTimeout(() => g.disconnect(), 500);
  }
  function bruit() {
    if (!bruitBuf) {
      bruitBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = bruitBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource(); s.buffer = bruitBuf; s.loop = true;
    return s;
  }
  // une note : forme, fréquence (ou [début, fin] pour un glissé), départ, durée, volume
  function note(type, f, t, d, vol) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    if (Array.isArray(f)) { o.frequency.setValueAtTime(f[0], t); o.frequency.exponentialRampToValueAtTime(f[1], t + d); }
    else o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, d / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(bus()); o.start(t); o.stop(t + d + 0.05);
  }
  // un coup de bruit filtré (caisse claire, clap, cymbale)
  function coup(t, d, vol, freq, type = 'bandpass', q = 0.8) {
    const s = bruit(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(f).connect(g).connect(bus());
    s.start(t, Math.random() * 0.5); s.stop(t + d + 0.05);
  }
  const accord = (type, fs, t, d, vol) => fs.forEach((f) => note(type, f, t, d, vol));

  const S = {
    // 3, 2, 1
    tic(t) { note('square', 880, t, 0.09, 0.12); },
    // un participant apparaît
    pop(t) { note('sine', [520, 1100], t, 0.13, 0.22); },
    // roulement de tambour qui accélère et enfle, pendant d secondes
    roulement(t, d = 3) {
      for (let x = 0; x < d;) {
        const k = x / d;
        coup(t + x, 0.07, 0.05 + 0.3 * k * k, 1800 + 600 * k, 'bandpass', 0.7);
        x += 0.085 - 0.05 * k;
      }
      note('sine', [70, 110], t, d, 0.18);                       // grondement qui monte
    },
    // musique de suspense : nappe grave dissonante qui s'ouvre + battements de cœur qui accélèrent
    suspense(t, d = 4) {
      const f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = 'lowpass'; f.frequency.setValueAtTime(180, t); f.frequency.exponentialRampToValueAtTime(1600, t + d);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + d * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.3);
      f.connect(g).connect(bus());
      for (const fr of [55, 58.3, 110, 116.5]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr;
        o.connect(f); o.start(t); o.stop(t + d + 0.4);
      }
      for (let x = 0, p = 0.85; x < d - 0.2; x += p, p = Math.max(0.45, p * 0.93)) {
        note('sine', [80, 38], t + x, 0.16, 0.55); note('sine', [70, 34], t + x + 0.17, 0.14, 0.4);
      }
    },
    // fond d'attente pendant l'apparition des autres participants : pulsation douce
    pulsation(t, d = 6) {
      for (let x = 0; x < d; x += 0.5) {
        note('sine', [90, 45], t + x, 0.2, 0.22);
        if ((x * 2) % 2 === 1) note('triangle', 330, t + x, 0.12, 0.03);
      }
    },
    cymbale(t) { coup(t, 2.2, 0.35, 5000, 'highpass', 0.5); },
    // applaudissements : plein de petits claps au hasard pendant d secondes
    bravo(t, d = 3.5) {
      for (let i = 0; i < d * 70; i++) {
        const x = Math.random() * d, fin = 1 - x / d;
        coup(t + x, 0.03, (0.04 + Math.random() * 0.1) * (0.3 + fin), 1000 + Math.random() * 1600, 'bandpass', 1.2);
      }
    },
    // « ta-da » : petit pour le 3e, plus grand pour le 2e, fanfare pour le 1er
    tada(t, rang = 3) {
      const C4 = 261.6, E4 = 329.6, G4 = 392, C5 = 523.3, E5 = 659.3, G5 = 784, C6 = 1046.5;
      if (rang === 3) {
        [C5, E5, G5].forEach((f, i) => note('triangle', f, t + i * 0.08, 0.25, 0.25));
        accord('triangle', [C5, E5, G5], t + 0.26, 0.7, 0.12);
      } else if (rang === 2) {
        [G4, C5, E5, G5].forEach((f, i) => note('square', f, t + i * 0.09, 0.22, 0.09));
        accord('triangle', [C4, G4, C5, E5, G5], t + 0.38, 1.1, 0.12);
        S.cymbale(t + 0.38);
      } else {
        // ta-ta-ta TAAA, puis l'accord final, cymbale et applaudissements
        [0, 0.14, 0.28].forEach((x) => { note('square', G4, t + x, 0.11, 0.12); note('triangle', G5, t + x, 0.11, 0.1); });
        note('square', C5, t + 0.44, 0.9, 0.13); note('triangle', C6, t + 0.44, 0.9, 0.12);
        accord('triangle', [C4, E4, G4, C5, E5, G5], t + 1.3, 2.4, 0.1);
        accord('square', [C5, G5], t + 1.3, 2.4, 0.04);
        S.cymbale(t + 1.3);
        S.bravo(t + 1.4, 4);
      }
    },
  };

  // joue un son (le nom d'une des fonctions ci-dessus) ; rend false s'il n'y a pas de son ici
  function jouer(nom, arg) {
    if (nom === 'stop') { stop(); return true; }
    if (coupe || !S[nom] || !pret() || !actif()) return false;
    S[nom](ctx.currentTime + 0.03, arg);
    return true;
  }
  return { pret, reveiller, actif, jouer, stop, couper(v) { coupe = v; if (v) stop(); }, get coupe() { return coupe; } };
}
