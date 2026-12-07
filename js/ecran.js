// Écran géant : une seconde fenêtre (vidéoprojecteur, télé) qui montre la course au public.
// Données : les mêmes que l'appli (localStorage « larace.v1 », mis à jour en direct par l'événement « storage »).
// Commandes depuis l'appli (BroadcastChannel « larace-ecran ») : {cmd: 'reveler'} et {cmd: 'attente'} ;
// le bouton « Voir les résultats » de l'écran lui-même fait la même chose.
import * as C from './course.js';

const CLE_STOCKAGE = 'larace.v1';
const canal = 'BroadcastChannel' in window ? new BroadcastChannel('larace-ecran') : null;
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const maintenant = () => Math.floor(Date.now() / 1000);
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const COULEURS_AVATAR = ['#7c4dff', '#ff4fa3', '#2f80ff', '#1fbf5b', '#ff7a1a', '#10c2ad', '#f2b705', '#ff3d57'];
const MEDAILLES = { 1: '🥇', 2: '🥈', 3: '🥉' };

function donnees() {
  try { return JSON.parse(localStorage.getItem(CLE_STOCKAGE)); } catch (e) { return null; }
}
function course() {
  const d = donnees(); if (!d?.courses?.length) return null;
  return d.courses.find((c) => c.id === d.courseActive) || d.courses[0];
}

// ---------------------------------------------------------------- fond : bulles de couleur qui flottent
(function fond() {
  const f = $('#fond');
  for (let i = 0; i < 26; i++) {
    const b = document.createElement('i');
    b.style.left = Math.random() * 100 + '%';
    b.style.width = b.style.height = 20 + Math.random() * 90 + 'px';
    b.style.background = COULEURS_AVATAR[i % COULEURS_AVATAR.length];
    b.style.animationDuration = 14 + Math.random() * 16 + 's';
    b.style.animationDelay = -Math.random() * 30 + 's';
    f.appendChild(b);
  }
})();

// ---------------------------------------------------------------- attente (en direct)
let etat = 'attente', revelation = 0;
function rendreAttente() {
  if (etat !== 'attente') return;
  const c = course();
  const inscrits = c?.joueurs.length || 0, arrives = c ? Object.keys(c.arrivees).length : 0;
  $('#scene').innerHTML = `<div class="attente">
      <div class="drapeau">🏁</div>
      <h1><small>MYSTROW</small> RACE</h1>
      <p class="sous">${c?.mode === 'battle' ? 'Battle royale' : 'Les résultats arrivent…'}</p>
      <div class="compteurs">
        <div><b>${arrives}</b><span>arrivé${arrives > 1 ? 's' : ''}</span></div>
        <div><b>${inscrits}</b><span>inscrit${inscrits > 1 ? 's' : ''}</span></div>
      </div>
      <button id="voir" class="gros">🏆 Voir les résultats</button>
    </div>`;
}
window.addEventListener('storage', (e) => { if (e.key === CLE_STOCKAGE) rendreAttente(); });

function avatar(j, taille) {
  const c = COULEURS_AVATAR[(j.numero - 1) % COULEURS_AVATAR.length];
  return `<span class="avatar" style="--ac:${c};width:${taille}px;height:${taille}px;font-size:${Math.round(taille * .6)}px">${esc((j.nom || '?')[0].toUpperCase())}</span>`;
}

// ---------------------------------------------------------------- résultats : 3, 2, 1, puis du dernier au premier
// Une ligne par joueur (ou par équipe en battle) : {rang, nom, points, detail, ico, couleur, j}
// Tout le monde repart avec des points : selon le rang, 10 / 5 / 2 puis 1 (même barème que l'orientation),
// et 1 point pour avoir participé même non classé. En orientation, ce sont les points gagnés sur les bornes.
const pointsRang = (rang) => (rang ? C.pointsOrientation(rang - 1) : 1);
function lignesResultats(c) {
  if (c.mode === 'battle') {
    const bt = C.battle(c, Math.min(maintenant(), c.fin || Infinity));
    // battle (07/12/2026) : 10 points par borne tenue à la fin (relevé de l'animateur), 1 point pour avoir joué
    return bt.equipes.map((e) => ({ rang: e.rang, nom: e.nom, ico: e.ico, couleur: e.couleur, points: Math.max(e.points, 1),
      detail: `${e.bornes.length} borne${e.bornes.length > 1 ? 's' : ''} · ${e.captures} capture${e.captures > 1 ? 's' : ''}` }));
  }
  const score = c.mode === 'score';
  return C.classement(c).map((l) => ({ rang: l.rang, nom: l.joueur.nom, j: l.joueur,
    points: score ? Math.max(l.r.total, 1) : pointsRang(l.rang),
    detail: [l.r.temps != null ? `⏱️ ${C.formatTemps(l.r.temps)}` : '', l.rang ? '' : 'non classé',
      !l.rang && l.r.manquantes.length ? `manque la borne ${l.r.manquantes.join(', ')}` : ''].filter(Boolean).join(' · ') }));
}

async function reveler() {
  const id = ++revelation;                 // relancer arrête la révélation en cours et recommence à 3, 2, 1
  etat = 'revele';
  const c = course();
  const lignes = c ? lignesResultats(c) : [];
  const s = $('#scene');
  for (const n of [3, 2, 1]) {
    if (id !== revelation) return;
    s.innerHTML = `<div class="decompte"><span class="chiffre">${n}</span></div>`;
    await pause(1000);
  }
  if (id !== revelation) return;
  if (!lignes.length) { s.innerHTML = '<div class="attente"><h1>Pas encore de résultats</h1><p class="sous">Personne n’a posé son bracelet à l’arrivée.</p></div>'; return; }
  s.innerHTML = `<div class="resultats"><h1>${c.mode === 'battle' ? 'Classement des équipes' : 'Classement'}</h1><ol id="liste"></ol></div>`;
  const liste = $('#liste');
  // du dernier au premier ; on ajoute chaque ligne EN HAUT : à la fin, le 1er est en haut de la liste
  for (let i = lignes.length - 1; i >= 0; i--) {
    if (id !== revelation) return;
    const l = lignes[i], dernier = i === lignes.length - 1 && lignes.length > 1, podium = l.rang && l.rang <= 3;
    const li = document.createElement('li');
    li.className = `ligne ${podium ? 'podium p' + l.rang : ''}`;
    li.innerHTML = `<span class="rang">${l.rang ? (MEDAILLES[l.rang] || l.rang) : '·'}</span>
      ${l.j ? avatar(l.j, podium ? 74 : 56) : `<span class="ico-eq" style="background:${l.couleur}">${l.ico}</span>`}
      <span class="qui"><b>${esc(l.nom)}</b>${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</span>
      <span class="valeur">${l.points} <small>pt${l.points > 1 ? 's' : ''}</small></span>`;
    liste.prepend(li);
    if (l.rang === 1) confettis();
    // crescendo : on prend son temps pour le podium, et plus encore pour le 1er
    await pause(l.rang === 1 ? 0 : l.rang === 2 ? 2600 : l.rang === 3 ? 2200 : dernier ? 2200 : lignes.length > 12 ? 900 : 1500);
  }
}
function attente() { revelation++; etat = 'attente'; rendreAttente(); }

function confettis() {
  for (let i = 0; i < 160; i++) {
    const c = document.createElement('i');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + '%';
    c.style.background = COULEURS_AVATAR[i % COULEURS_AVATAR.length];
    c.style.animationDelay = Math.random() * 1.2 + 's';
    c.style.animationDuration = 2.4 + Math.random() * 2 + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 6000);
  }
}

// ---------------------------------------------------------------- commandes
document.addEventListener('click', (e) => { if (e.target.closest('#voir')) reveler(); });
document.addEventListener('keydown', (e) => {          // télécommande de présentation / clavier
  if (e.key === 'Escape') attente();
  else if ([' ', 'Enter', 'ArrowRight', 'PageDown'].includes(e.key)) reveler();
});
canal?.addEventListener('message', (e) => { if (e.data?.cmd === 'reveler') reveler(); if (e.data?.cmd === 'attente') attente(); });
$('#pleinEcran').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
rendreAttente();
