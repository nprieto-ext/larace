// Écran géant : une seconde fenêtre (vidéoprojecteur, télé) qui montre la course au public.
// Données : les mêmes que l'appli (localStorage « larace.v1 », mis à jour en direct par l'événement « storage »).
// Commandes depuis l'appli (BroadcastChannel « larace-ecran ») : {cmd: 'reveler'} et {cmd: 'attente'} ;
// le bouton « Voir les résultats » de l'écran lui-même fait la même chose.
import * as C from './course.js';
import { creerSons } from './sons.js';

const CLE_STOCKAGE = 'larace.v1';
// 09/12/2026 : UN SEUL écran géant pour toute la course. Il suit la course tout seul :
//   avant le départ  : « Départ », les prénoms s'allument quand le bracelet est posé (prêt) ;
//   TOP DÉPART       : 3, 2, 1, GO ! ;
//   course en cours  : « Course en cours », pose ton bracelet à l'arrivée, les arrivés s'allument avec leur temps ;
//   « Voir les résultats » : 3, 2, 1 et le classement du dernier au premier.
let occupe = false;                                    // annonce ou 3, 2, 1 en cours : on ne redessine pas dessous
let enRebours = false;
const file = [];                                       // annonces en attente (plusieurs bracelets à la suite)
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
// personne n'est encore vraiment parti (prêts au départ groupé seulement) : écran du départ
function avantDepart(c) {
  return !c.fin && !c.departGroupe && !Object.keys(c.arrivees).length
    && !c.joueurs.some((j) => j.depart && c.prets?.[j.numero] !== j.depart);
}
function rendre() {
  if (etat !== 'attente' || occupe) return;
  const c = course();
  if (c && avantDepart(c)) rendreDepartEcran(); else rendreAttente();
}
function rendreAttente() {
  if (etat !== 'attente' || occupe) return;
  const c = course();
  const inscrits = c?.joueurs.length || 0, arrives = c ? Object.keys(c.arrivees).length : 0;
  const enCours = c && !c.fin && arrives < inscrits, bat = c?.mode === 'battle';
  const mi = miTempsEnCours(c), revenus = mi ? Object.keys(c.miTemps).length : 0;
  $('#scene').innerHTML = `<div class="attente">
      <div class="drapeau">${mi ? '⏸️' : enCours ? (bat ? '⚔️' : '🏃') : '🏁'}</div>
      <h1>${mi ? 'Mi-temps' : enCours ? (bat ? 'Partie en cours' : 'Course en cours') : '<small>MYSTROW</small> RACE'}</h1>
      <p class="sous">${mi ? '⏸️ Pose ton bracelet à l’arrivée, puis au départ pour la 2e manche' : enCours ? '🏁 Pose ton bracelet à l’arrivée' : 'Les résultats arrivent…'}</p>
      ${enCours && finJeu(c) ? `<div id="resteJeu" class="reste-jeu">${texteReste(c)}</div>` : ''}
      ${enCours ? ordreEcran(c) : ''}
      <div class="mi-ligne"><div class="compteurs">
        ${mi ? `<div><b>${revenus}<small> / ${inscrits}</small></b><span>revenu${revenus > 1 ? 's' : ''}</span></div>`
          : `<div><b>${arrives}<small> / ${inscrits}</small></b><span>arrivé${arrives > 1 ? 's' : ''}</span></div>`}
      </div>${mi ? topMiTemps(c, revenus >= inscrits) : ''}</div>
      ${c?.joueurs.length ? `<div class="dj-grille" style="--fs:${tailleGrille(c)}vh">${c.joueurs.map((j) => {
        const a = c.arrivees[j.numero], t = a && c.mode !== 'battle' ? C.resultat(c, a, j.numero).temps : null;
        const m = !a && mi && c.miTemps[j.numero];
        return `<div class="dj ${a || m ? 'ok' : ''}">${avatar(j, tailleAvatar(c))}<b>${esc(j.nom)}</b>${a ? `<span>🏁${t != null ? ` ${C.formatTemps(t)}` : ''}</span>` : m ? `<span>⏸️${texteManche1(c, m, j.numero)}</span>` : ''}</div>`;
      }).join('')}</div>` : ''}
      <button id="voir" class="gros">🏆 Voir les résultats</button>
    </div>`;
}
// 14/12/2026 : mi-temps du Parcours imposé en 2 manches : le résultat de la 1re manche de chacun, et le top 3 provisoire
// (dès que 3 joueurs ont fini la 1re manche, ou quand tout le monde est revenu). Pas de podium : il reste pour la fin.
function texteManche1(c, mi, numero) {
  if (c.mode !== 'manches') return '';
  const r = C.resultatManche1(c, mi, numero);
  return r.ordreOk >= r.ordre.length && r.temps != null ? ` ${C.formatTemps(r.temps)}` : ` ${r.ordreOk}/${r.ordre.length} bornes`;
}
function topMiTemps(c, tousRevenus) {
  if (c.mode !== 'manches') return '';
  const finis = c.joueurs.filter((j) => c.miTemps[j.numero])
    .map((j) => ({ j, r: C.resultatManche1(c, c.miTemps[j.numero], j.numero) }))
    .filter((x) => x.r.ordreOk >= x.r.ordre.length && x.r.temps != null)
    .sort((a, b) => a.r.temps - b.r.temps);
  if (finis.length < 3 && !(tousRevenus && finis.length)) return '';
  return `<div class="mi-top"><div class="mi-titre">${tousRevenus ? 'En tête après la 1re manche' : 'En tête pour l’instant'}</div>
    ${finis.slice(0, 3).map((x, i) => `<div class="mi-j">${MEDAILLES[i + 1]} ${avatar(x.j, 40)}<b>${esc(x.j.nom)}</b><span>⏱️ ${C.formatTemps(x.r.temps)}</span></div>`).join('')}
    <div class="mi-sous">Tout peut encore changer !</div></div>`;
}
window.addEventListener('storage', (e) => { if (e.key === CLE_STOCKAGE) rendre(); });

// 14/12/2026 : les prénoms rapetissent avec le nombre de joueurs : tout le monde reste à l'écran
const tailleGrille = (c) => { const n = c?.joueurs.length || 0; return n <= 8 ? 4.6 : n <= 12 ? 3.8 : n <= 18 ? 3.1 : n <= 28 ? 2.5 : 2; };
const tailleAvatar = (c) => Math.round(innerHeight * tailleGrille(c) * 0.0135);
function avatar(j, taille) {
  const c = COULEURS_AVATAR[(j.numero - 1) % COULEURS_AVATAR.length];
  return `<span class="avatar" style="--ac:${c};width:${taille}px;height:${taille}px;font-size:${Math.round(taille * .6)}px">${esc((j.nom || '?')[0].toUpperCase())}</span>`;
}

// ---------------------------------------------------------------- résultats : 3, 2, 1, puis du dernier au premier
// Une ligne par joueur (ou par équipe en battle) : {rang, nom, points, detail, ico, couleur, j}
// Tout le monde repart avec des points : selon le rang, 10 / 5 / 2 puis 1 (même barème que l'orientation),
// et 1 point pour avoir participé même non classé. En orientation, ce sont les points gagnés sur les bornes.
const pointsRang = (rang) => (rang ? C.pointsOrientation(rang - 1) : 1);
// 09/12/2026 : l'explication des points, en petites pastilles sous le prénom (« 🥇 1er = 10 pts », « Borne 2 🥈 +5 »…)
const ORDINAL = (n) => (n === 1 ? '1er' : `${n}e`);
const pts = (n) => `${n} pt${Math.abs(n) > 1 ? 's' : ''}`;
const PARTICIPE = '🙌 1 pt pour avoir participé';
function explication(c, l) {
  if (c.mode === 'score') {
    const e = Object.entries(l.r.parBorne || {}).sort((a, b) => a[0] - b[0])
      .map(([b, x]) => `Borne ${b} ${MEDAILLES[x.rang] || ORDINAL(x.rang)} +${x.points}`);
    if (l.r.total < 1) e.push(PARTICIPE);
    return e;
  }
  if (c.mode === 'orient2') {
    const e = [`⏸️ Manche 1 +${l.r.points1 || 0}`, `Manche 2 +${l.r.points2 || 0}`];
    if (l.r.total < 1) e.push(PARTICIPE);
    return e;
  }
  if (c.mode === 'marathon') {
    const e = [`🏃 ${l.r.bornesVues} borne${l.r.bornesVues > 1 ? 's' : ''} +${l.r.bornesVues}`];
    if (l.r.doubles) e.push(`🔁 ${l.r.doubles} fois la même −${l.r.doubles}`);
    if (l.r.total < 1) e.push(PARTICIPE);
    return e;
  }
  return [l.rang ? `${MEDAILLES[l.rang] || ''} ${ORDINAL(l.rang)} = ${pts(pointsRang(l.rang))}`.trim() : PARTICIPE];
}
function bareme(c) {
  if (c.mode === 'battle') return '🏰 10 pts par borne à ta couleur à la fin · 1 pt pour avoir joué';
  if (c.mode === 'marathon') return '🏃 +1 par borne · la même borne 2 fois de suite −1';
  if (c.mode === 'orient2') return '🧭 Dans chaque manche, chaque borne : 1er +10 · 2e +5 · 3e +2 · ensuite +1 · on additionne les 2 manches';
  if (c.mode === 'score') return '🧭 Chaque borne : 1er à la trouver +10 · 2e +5 · 3e +2 · ensuite +1';
  return '🏁 1er = 10 pts · 2e = 5 pts · 3e = 2 pts · ensuite 1 pt';
}
// 16/12/2026 : 2 manches, avant le TOP 2e manche : le classement de la 1re manche (comme l'onglet Arrivée de l'appli).
// Avant, l'écran prenait les arrivées finales (aucune à la mi-temps) : tout le monde à 1 point.
function classementMiTemps(c) { return C.deuxManches(c) && !c.departManche2 && !Object.keys(c.arrivees).length && Object.keys(c.miTemps || {}).length > 0; }
function lignesMiTemps(c) {
  const orient = c.mode === 'orient2';
  const complet = (m) => m.ordreOk >= m.ordre.length && m.temps != null;
  const l = c.joueurs.filter((j) => c.miTemps[j.numero]).map((j) => ({ j, m: C.resultatManche1(c, c.miTemps[j.numero], j.numero) }))
    .sort(orient ? (a, b) => (b.m.points - a.m.points) || ((a.m.temps ?? 1e9) - (b.m.temps ?? 1e9))
      : (a, b) => (complet(b.m) - complet(a.m)) || ((a.m.temps ?? 1e9) - (b.m.temps ?? 1e9)));
  let rang = 0, prec = null;
  const lignes = l.map(({ j, m }, i) => {
    let r = null;
    if (orient ? m.points > 0 : complet(m)) { if (!orient || prec === null || m.points !== prec) rang = i + 1; r = rang; prec = m.points; }
    const points = orient ? Math.max(m.points || 0, 1) : pointsRang(r);
    const explic = orient ? [`⏸️ Manche 1 +${m.points || 0}`] : [r ? `${MEDAILLES[r] || ''} ${ORDINAL(r)} = ${pts(points)}`.trim() : PARTICIPE];
    const detail = [m.temps != null ? `⏱️ ${C.formatTemps(m.temps)}` : '',
      orient ? `${Object.keys(m.parBorne || {}).length} borne${Object.keys(m.parBorne || {}).length > 1 ? 's' : ''}`
        : complet(m) ? '' : `arrêté à la borne ${m.ordre[m.ordreOk]}`].filter(Boolean).join(' · ');
    return { rang: r, nom: j.nom, j, explic, points, detail };
  });
  const pasRevenus = c.joueurs.filter((j) => !c.miTemps[j.numero])
    .map((j) => ({ rang: null, nom: j.nom, j, explic: [PARTICIPE], points: 1, detail: 'pas encore revenu' }));
  return [...lignes, ...pasRevenus];
}
function lignesResultats(c) {
  if (c.mode === 'battle') {
    const bt = C.battle(c, Math.min(maintenant(), c.fin || Infinity));
    // battle (07/12/2026) : 10 points par borne tenue à la fin (relevé de l'animateur), 1 point pour avoir joué
    return bt.equipes.map((e) => ({ rang: e.rang, nom: e.nom, ico: e.ico, couleur: e.couleur, points: Math.max(e.points, 1),
      explic: e.bornes.length ? [`🏰 ${e.bornes.length} borne${e.bornes.length > 1 ? 's' : ''} × 10 = ${pts(e.points)}`] : [PARTICIPE],
      detail: `${e.bornes.length} borne${e.bornes.length > 1 ? 's' : ''} · ${e.captures} capture${e.captures > 1 ? 's' : ''}` }));
  }
  if (classementMiTemps(c)) return lignesMiTemps(c);
  const score = C.aPoints(c);
  // 14/12/2026 : tout le monde à l'écran, même ceux qui ne sont pas (encore) passés à l'arrivée
  const pasArrives = c.joueurs.filter((j) => !c.arrivees[j.numero])
    .map((j) => ({ rang: null, nom: j.nom, j, explic: [PARTICIPE], points: 1, detail: 'pas arrivé' }));
  return [...C.classement(c).map((l) => ({ rang: l.rang, nom: l.joueur.nom, j: l.joueur, explic: explication(c, l),
    points: score ? Math.max(l.r.total, 1) : pointsRang(l.rang),
    detail: [l.r.temps != null ? `⏱️ ${C.formatTemps(l.r.temps)}` : '', l.rang ? '' : 'non classé',
      !l.rang && l.r.manquantes.length ? `manque la borne ${l.r.manquantes.join(', ')}` : ''].filter(Boolean).join(' · ') })), ...pasArrives];
}

// 14/12/2026 : PODIUM. 3, 2, 1, puis tous les participants à partir du 4e apparaissent dans une grille (tout le monde
// reste visible), puis le podium se dévoile marche par marche : 3e, 2e et enfin le 1er, avec roulement de tambour,
// musique de suspense, fanfare et applaudissements.
const sons = creerSons();
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => sons.pret(), true));
let sonIci = false;                                   // le son marche dans cette fenêtre (sinon l'appli le joue)
function son(nom, arg) {
  if (sons.coupe) return;
  if (!(sonIci && sons.jouer(nom, arg))) canal?.postMessage({ cmd: 'son', nom, arg });
}
function rendreBoutonSon() { $('#son').textContent = sons.coupe ? '🔇' : '🔊'; }
$('#son').onclick = () => { sons.couper(!sons.coupe); if (sons.coupe) canal?.postMessage({ cmd: 'son', nom: 'stop' }); rendreBoutonSon(); };
rendreBoutonSon();

function carteAutre(l, taille) {
  return `<div class="autre" hidden><span class="rg">${l.rang || '·'}</span>
    ${l.j ? avatar(l.j, taille) : `<span class="ico-eq" style="background:${l.couleur}">${l.ico}</span>`}
    <span class="qui"><b>${esc(l.nom)}</b>${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</span>
    <span class="pt">${l.points}<small> pt${l.points > 1 ? 's' : ''}</small></span></div>`;
}
function gagnant(l, nb) {
  const t = Math.round(innerHeight * (nb > 1 ? 0.07 : l.rang === 1 ? 0.11 : 0.085));
  return `<div class="gagnant">${l.j ? avatar(l.j, t) : `<span class="ico-eq grand" style="background:${l.couleur}">${l.ico}</span>`}
    <b>${esc(l.nom)}</b><span class="pts">${l.points} pt${l.points > 1 ? 's' : ''}</span>
    ${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</div>`;
}
async function reveler() {
  const id = ++revelation;                 // relancer arrête la révélation en cours et recommence à 3, 2, 1
  etat = 'revele';
  son('stop');
  sonIci = await sons.reveiller();
  const c = course();
  const lignes = c ? lignesResultats(c) : [];
  const s = $('#scene');
  const fini = () => id !== revelation;
  for (const n of [3, 2, 1]) {
    if (fini()) return;
    s.innerHTML = `<div class="decompte"><span class="chiffre">${n}</span></div>`;
    son('tic');
    await pause(1000);
  }
  if (fini()) return;
  if (!lignes.length) { s.innerHTML = '<div class="attente"><h1>Pas encore de résultats</h1><p class="sous">Personne n’a posé son bracelet à l’arrivée.</p></div>'; return; }

  const marches = { 1: [], 2: [], 3: [] }, autres = [];
  for (const l of lignes) (l.rang >= 1 && l.rang <= 3 ? marches[l.rang] : autres).push(l);
  // grille des autres : colonnes et taille selon le nombre, pour que TOUT LE MONDE tienne à l'écran
  const n = autres.length, cols = n <= 3 ? Math.max(n, 1) : n <= 8 ? 4 : n <= 15 ? 5 : 6, rangs = Math.ceil(n / cols) || 1;
  const h = Math.min(8, 34 / rangs);
  s.innerHTML = `<div class="res ${n ? '' : 'seul'}">
      <h1>${c.mode === 'battle' ? 'Classement des équipes' : classementMiTemps(c) ? 'Classement de la 1re manche' : 'Classement'}</h1>
      <p class="bareme">${esc(bareme(c))}</p>
      <div class="annonce-podium" id="annoncePodium"></div>
      <div class="podium">${[2, 1, 3].map((r) => `<div class="marche m${r}">
          <div class="sur" id="sur${r}">${marches[r].length ? '<div class="mystere">?</div>' : ''}</div>
          <div class="bloc"><span>${MEDAILLES[r]}</span><b>${r}</b></div></div>`).join('')}</div>
      ${n ? `<div class="autres" style="--cols:${cols};--h:${h}vh">${autres.map((l) => carteAutre(l, Math.round(innerHeight * h * 0.0068))).join('')}</div>` : ''}
    </div>`;
  const annonce = (t) => { const e = $('#annoncePodium'); e.textContent = t; e.classList.remove('vu'); void e.offsetWidth; e.classList.add('vu'); };

  // 1) les autres, du dernier au 4e (chacun à sa place dans la grille)
  if (n) {
    const pas = Math.max(350, Math.min(1100, 9000 / n));
    annonce('Bravo à tous les participants !');
    son('pulsation', (n * pas) / 1000 + 0.5);
    const cartes = [...s.querySelectorAll('.autre')];
    for (let i = n - 1; i >= 0; i--) {
      if (fini()) return;
      cartes[i].hidden = false; cartes[i].classList.add('entre');
      son('pop');
      await pause(pas);
    }
    await pause(900);
  }
  // 2) le podium, marche par marche
  const textes = { 3: 'En 3e place…', 2: 'En 2e place…', 1: c.mode === 'battle' ? 'Et l’équipe gagnante est…' : 'Et le grand vainqueur est…' };
  const durees = { 3: 2.4, 2: 3, 1: 4.5 };
  for (const r of [3, 2, 1]) {
    if (fini()) return;
    if (!marches[r].length) continue;
    annonce(textes[r]);
    const sur = $('#sur' + r);
    sur.querySelector('.mystere')?.classList.add('tremble');
    son('roulement', durees[r]);
    if (r === 1) son('suspense', durees[r]);
    await pause(durees[r] * 1000);
    if (fini()) return;
    son('tada', r);
    sur.innerHTML = marches[r].map((l) => gagnant(l, marches[r].length)).join('');
    sur.classList.add('revele');
    $('.m' + r).classList.add('allume');
    if (r === 1) { annonce(`🏆 ${marches[1].map((l) => l.nom).join(' & ')} !`); confettis(); setTimeout(() => { if (!fini()) confettis(); }, 1800); }
    await pause(r === 1 ? 0 : 1600);
  }
}
function attente() { revelation++; etat = 'attente'; file.length = 0; occupe = false; son('stop'); rendre(); }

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
  else if (e.key === 'm' || e.key === 'M') $('#son').click();
  else if ([' ', 'Enter', 'ArrowRight', 'PageDown'].includes(e.key)) reveler();
});
canal?.addEventListener('message', (e) => {
  if (e.data?.cmd === 'reveler') reveler();
  if (e.data?.cmd === 'attente') attente();
  // un joueur pose son bracelet à l'arrivée : son prénom en grand (pas pendant la révélation des résultats)
  if (e.data?.cmd === 'arrivee' && etat === 'attente') annoncer({ ...e.data, quoi: e.data.mi
    ? `⏸️ Mi-temps !${e.data.temps ? ` ⏱️ ${e.data.temps}` : ''}${e.data.repars ? ' · Repars vite !' : ''}`
    : `🏁 Arrivée !${e.data.temps ? ` ⏱️ ${e.data.temps}` : ''}` });
});
$('#pleinEcran').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

// ---------------------------------------------------------------- DÉPART
// L'appli (onglet Départ) envoie sur le canal « larace-depart » : {cmd: 'badge', numero, nom, pret} quand un joueur
// pose son bracelet, et {cmd: 'rebours'} au TOP DÉPART. Le reste (qui est prêt, qui est parti) se lit dans les données.
const canalDepart = 'BroadcastChannel' in window ? new BroadcastChannel('larace-depart') : null;
// Parcours imposé : l'ordre des bornes, en grand (départ et course en cours)
function ordreEcran(c) {
  // 2 manches : l'ordre de la manche en cours ; à la mi-temps, celui de la 2e manche
  if (c?.mode === 'manches') {
    const deux = !!c.departManche2 || miTempsEnCours(c);
    return `<div class="ordre-ecran">📍 ${deux ? '2e manche' : '1re manche'} : ${(deux ? C.ordreManche2(c) : C.ordreImpose(c)).map((n) => `<b>${n}</b>`).join('<i>→</i>')}</div>`;
  }
  if (c?.mode !== 'impose') return '';
  return `<div class="ordre-ecran">📍 ${C.ordreImpose(c).map((n) => `<b>${n}</b>`).join('<i>→</i>')}</div>`;
}
function miTempsEnCours(c) { return C.deuxManches(c) && !c.departManche2 && !c.fin && Object.keys(c.miTemps || {}).length > 0; }
// Battle / marathon : le temps de jeu qui reste (mis à jour chaque seconde sans tout redessiner)
function finJeu(c) {
  return c && (c.mode === 'battle' || c.mode === 'marathon') && c.departGroupe && !c.fin ? c.departGroupe + (c.limiteMin || 5) * 60 : 0;
}
function texteReste(c) {
  const r = Math.max(0, finJeu(c) - maintenant());
  return `⏳ ${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}
setInterval(() => { const el = document.getElementById('resteJeu'); if (el) el.textContent = texteReste(course()); }, 1000);
function rendreDepartEcran() {
  const c = course();
  const prets = c.joueurs.filter((j) => c.prets?.[j.numero] && c.prets[j.numero] === j.depart);
  $('#scene').innerHTML = `<div class="depart-ecran">
      <h1>Départ</h1>
      <p class="sous">Pose ton bracelet sur la borne principale ★</p>
      ${ordreEcran(c)}
      <div class="compteurs"><div><b>${prets.length}<small> / ${c.joueurs.length}</small></b><span>prêts</span></div></div>
      <div class="dj-grille" style="--fs:${tailleGrille(c)}vh">${c.joueurs.map((j) => { const ok = prets.includes(j);
        return `<div class="dj ${ok ? 'ok' : ''}">${avatar(j, tailleAvatar(c))}<b>${esc(j.nom)}</b>${ok ? '<span>✅</span>' : ''}</div>`; }).join('')}</div>
    </div>`;
}
async function annoncer({ numero, nom, pret, quoi }) {
  file.push({ numero, nom, pret, quoi });
  if (occupe || enRebours) return;
  occupe = true;
  while (file.length) {
    const a = file.shift();
    $('#scene').innerHTML = `<div class="dj-annonce">${avatar({ numero: a.numero, nom: a.nom }, 220)}
      <div class="dj-nom">${esc(a.nom)}</div><div class="dj-quoi">${a.quoi ? esc(a.quoi) : a.pret ? '✅ Prêt ! Attends le TOP…' : '🚀 C’est parti !'}</div></div>`;
    if (!a.pret) confettis();
    await pause(file.length ? 1400 : 2400);
  }
  occupe = false;
  rendre();
}
async function reboursEcran() {
  if (enRebours) return;                           // un 3, 2, 1 est déjà en cours
  enRebours = true; file.length = 0; occupe = true;
  for (const t of ['3', '2', '1', 'GO !']) {
    $('#scene').innerHTML = `<div class="decompte"><span class="chiffre ${t.startsWith('GO') ? 'go' : ''}">${t}</span></div>`;
    if (t.startsWith('GO')) confettis();
    await pause(1000);
  }
  await pause(800);
  occupe = false; enRebours = false;
  rendre();
}
canalDepart?.addEventListener('message', (e) => {
  if (e.data?.cmd === 'badge' && etat === 'attente') annoncer(e.data);
  if (e.data?.cmd === 'rebours') { revelation++; etat = 'attente'; reboursEcran(); }
});
rendre();
