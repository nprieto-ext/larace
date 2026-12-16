// MyStrow Race : interface de la borne principale (tablette Android ou PC).
import { Borne, transportDisponible, surBranchement, bluetoothDisponible } from './borne.js';
import { TransportSimule, empreinteCle } from './sim.js';
import * as C from './course.js';
import { creerSons } from './sons.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const heureLocale = (unix) => unix ? new Date(unix * 1000).toLocaleTimeString('fr-FR') : '—';
const maintenant = () => Math.floor(Date.now() / 1000);
// « depuis moins d'une minute », « depuis 1 min », « depuis 1 h 05 »
function depuis(unix) {
  const m = Math.floor(Math.max(0, maintenant() - unix) / 60);
  if (m < 1) return 'depuis moins d’une minute';
  if (m < 60) return `depuis ${m} min`;
  return `depuis ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- données (stockées sur l'appareil)
const CLE_STOCKAGE = 'larace.v1';
let D = charger();

function charger() {
  try {
    const d = JSON.parse(localStorage.getItem(CLE_STOCKAGE));
    if (d && Array.isArray(d.courses)) return d;
  } catch (e) { /* données absentes ou abîmées */ }
  return { kit: { cle: C.nouvelleCle() }, courses: [], courseActive: null };
}
function enregistrer() {
  try { localStorage.setItem(CLE_STOCKAGE, JSON.stringify(D)); } catch (e) { toast('Enregistrement impossible : ' + e.message); }
  try { envoyerJoueursSiBesoin(); } catch (e) { /* appli pas encore prête au démarrage */ }
}
function kit() { D.kit.bornes ||= {}; return D.kit.bornes; }
// Les fausses bornes du simulateur (id « SIM… ») n'ont rien à faire dans le vrai kit : elles prendraient la place
// d'une vraie borne (« pas dans le kit », 02/12/2026). On les retire au chargement et dès qu'une vraie carte se branche.
function oublierSimulees() {
  let n = 0;
  for (const id of Object.keys(kit())) if (id.startsWith('SIM')) { delete kit()[id]; n++; }
  return n;
}
if (oublierSimulees()) localStorage.setItem(CLE_STOCKAGE, JSON.stringify(D));
function memePlace(a, b) {
  return a.role === 'principale' ? b.role === 'principale' : b.role !== 'principale' && a.numero === b.numero;
}
// deux cartes du kit au même numéro (cartes réglées ailleurs, anciennes listes) : on les signale, on ne
// supprime rien tout seul ; « Lui donner un autre numéro » règle le problème
function enDouble(k) { return Object.values(kit()).some((x) => x.id !== k.id && memePlace(x, k)); }
function noterBorne(info) {
  if (!info?.id_carte) return;
  if (!info.id_carte.startsWith('SIM')) oublierSimulees();
  // une carte neuve n'entre dans le kit qu'une fois numérotée (ou devenue principale)
  if (!kit()[info.id_carte] && info.role !== 'principale' && !info.numero) return;
  // une carte inconnue qui se croit à une place déjà prise (ex. « borne 1 » réglée ailleurs) n'entre pas toute
  // seule : elle s'affiche « pas dans le kit », et l'ajouter lui donne un numéro libre
  if (!kit()[info.id_carte] && Object.values(kit()).some((x) => memePlace(x, { role: info.role, numero: info.numero }))) return;
  const k = kit()[info.id_carte] || { id: info.id_carte };
  // pas de pile ici : branchée en USB (souvent sans pile), la mesure ne veut rien dire ; c'est la carte animateur
  // qui rapporte l'état des piles, depuis le terrain (pile_date)
  Object.assign(k, { role: info.role, numero: info.numero || 0, fw: info.fw || 0, vu: Date.now() });
  kit()[info.id_carte] = k;
  enregistrer();
}
// Bornes du parcours (02/12/2026) : par défaut, une course suit les bornes de « Mon kit » (bornesAuto) ;
// les modifier dans Réglages fixe la liste. Les anciennes courses restées sur « 1-5 » par défaut passent en auto.
function melanger(l) {
  const r = [...l];
  for (let i = r.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [r[i], r[k]] = [r[k], r[i]]; }
  return r;
}
// Ordre de la manche 2 : différent de la manche 1, et qui ne commence pas par la dernière borne de la manche 1
// (même borne 2 fois de suite = un seul pointage sur le bracelet)
function tirerOrdre2(c) {
  const o1 = C.ordreImpose(c); let o = melanger(c.bornes);
  for (let i = 0; i < 30 && o1.length > 1 && (o[0] === o1[o1.length - 1] || (o1.length > 2 && JSON.stringify(o) === JSON.stringify(o1))); i++) o = melanger(c.bornes);
  return o;
}
function course() {
  const c = D.courses.find((x) => x.id === D.courseActive) || null;
  if (c) {
    // 16/12/2026 : ce qui est recalculé ici (bornes, ordre, ordre de la 2e manche) est ENREGISTRÉ, sinon l'écran
    // externe (qui lit le localStorage) montrait un autre ordre que l'appli à la mi-temps
    const avant = JSON.stringify([c.bornes, c.ordre, c.ordre2, c.bornesAuto]);
    if (c.bornesAuto === undefined) c.bornesAuto = JSON.stringify(c.bornes) === '[1,2,3,4,5]';
    if (c.bornesAuto && typeof kit === 'function') {
      const n = bornesParcours().map((k) => k.numero).filter((x) => x > 0);
      if (n.length) c.bornes = [...new Set(n)];
    }
    // Parcours imposé : un ordre tiré au hasard, refait si les bornes de la course ont changé
    const impose = c.mode === 'impose' || c.mode === 'manches';
    if (impose && !c.modeDepart && JSON.stringify(C.ordreImpose(c)) !== JSON.stringify(c.ordre || [])) c.ordre = melanger(c.bornes);
    // 2 manches : l'ordre de la manche 2, tiré lui aussi (modifiable jusqu'au TOP 2e manche)
    if (c.mode === 'manches' && !c.departManche2) {
      const o1 = C.ordreImpose(c), o2 = c.ordre2 || [];
      if (JSON.stringify(C.ordreManche2(c)) !== JSON.stringify(o2) || (o1.length > 1 && o2[0] === o1[o1.length - 1])) c.ordre2 = tirerOrdre2(c);
    }
    if (JSON.stringify([c.bornes, c.ordre, c.ordre2, c.bornesAuto]) !== avant) {
      try { localStorage.setItem(CLE_STOCKAGE, JSON.stringify(D)); } catch (e) { /* plein : enregistrer() le dira */ }
    }
  }
  return c;
}

if (!D.courses.length) {
  D.courses.push(C.nouvelleCourse('Ma première course', { mode: 'chrono', bornes: [1, 2, 3, 4, 5] }));
  D.courseActive = D.courses[0].id;
  enregistrer();
}

// ---------------------------------------------------------------- petits outils d'affichage
let minuterieToast;
function toast(t, duree = 3500) {
  const e = $('#toast'); e.textContent = t; e.classList.add('visible');
  clearTimeout(minuterieToast); minuterieToast = setTimeout(() => e.classList.remove('visible'), duree);
}
function message(sel, texte, genre = '') { const e = $(sel); e.textContent = texte; e.className = 'message ' + genre; }
function enAttente(btn, oui, texte) {
  if (oui) { btn.dataset.texte = btn.textContent; btn.textContent = texte; btn.classList.add('attente'); btn.disabled = true; }
  else { btn.textContent = btn.dataset.texte || btn.textContent; btn.classList.remove('attente'); btn.disabled = false; }
}
function erreurBorne(e) {
  const m = e.message || String(e);
  if (m === 'aucun badge') return 'Aucun bracelet posé à temps. Réessaie.';
  if (/ecriture interrompue|ecriture/.test(m)) return 'Bracelet retiré trop vite : repose-le et laisse-le bien 2 secondes.';
  return m;
}
const COULEURS_AVATAR = ['#7c4dff', '#ff4fa3', '#2f80ff', '#1fbf5b', '#ff7a1a', '#10c2ad', '#f2b705', '#ff3d57'];
function avatar(j, taille = 46) {
  const c = COULEURS_AVATAR[(j.numero - 1) % COULEURS_AVATAR.length];
  return `<span class="avatar" style="--ac:${c};width:${taille}px;height:${taille}px;font-size:${Math.round(taille * .6)}px">${esc((j.nom || '?')[0].toUpperCase())}</span>`;
}
function nomJoueur(j, sous = '') {
  return `<div class="joueur">${avatar(j)}<div><div class="nom">${esc(j.nom)}</div>${sous ? `<div class="sous">${sous}</div>` : ''}</div></div>`;
}
const MEDAILLES = { 1: '🥇', 2: '🥈', 3: '🥉' };
function confettis(conteneur) {
  const couleurs = ['#7c4dff', '#ff4fa3', '#2f80ff', '#1fbf5b', '#ff7a1a', '#ffd21f'];
  for (let i = 0; i < 70; i++) {
    const c = document.createElement('i');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + '%';
    c.style.background = couleurs[i % couleurs.length];
    c.style.animationDelay = Math.random() * .6 + 's';
    c.style.animationDuration = 1.6 + Math.random() * 1.4 + 's';
    conteneur.appendChild(c);
    setTimeout(() => c.remove(), 3800);
  }
}

function tableau(entetes, lignes, vide = 'Rien pour l\'instant.') {
  if (!lignes.length) return `<div class="vide">${esc(vide)}</div>`;
  return `<table><thead><tr>${entetes.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${lignes.join('')}</tbody></table>`;
}

// ---------------------------------------------------------------- borne
const borne = new Borne();
const canalDepart = 'BroadcastChannel' in window ? new BroadcastChannel('larace-depart') : null;   // écran géant du départ
const canalEcran = 'BroadcastChannel' in window ? new BroadcastChannel('larace-ecran') : null;     // écran géant de l'arrivée
let simulateur = null;

// Une seule connexion à la fois : la connexion automatique (borne branchée, ouverture de la page) et le bouton
// « C'est branché » pouvaient se croiser, la seconde coupant la première (« Borne déconnectée », 02/12/2026).
let connexionEnCours = null;
function connecter(sim = false, mode) {
  if (connexionEnCours) return connexionEnCours;
  connexionEnCours = connecterVraiment(sim, mode).finally(() => { connexionEnCours = null; });
  return connexionEnCours;
}
async function connecterVraiment(sim, mode) {
  try {
    if (borne.connectee) await borne.deconnecter();
    simulateur = sim ? new TransportSimule() : null;
    await borne.connecter(simulateur || mode || undefined);   // mode 'bluetooth' : sans câble (fw 4.7)
    $('#sim').hidden = !sim;
    await apresConnexion();
  } catch (e) {
    if (e.name === 'NotFoundError' || /cancel|annul/i.test(e.message || '')) return;   // fenêtre de choix fermée
    if (e.name === 'SecurityError') return;   // connexion automatique sans clic : la fenêtre de choix n'a pas pu s'ouvrir
    // Port déjà ouvert ailleurs (autre onglet de l'appli, moniteur série…) : message clair plutôt que l'anglais du navigateur
    if (/open serial port|Failed to open|already open|NetworkError|InvalidStateError/i.test(`${e.name} ${e.message}`)) {
      toast('La borne est déjà utilisée ailleurs : ferme les autres onglets de l’appli, puis débranche et rebranche la borne', 7000);
    } else toast('Connexion impossible : ' + (e.message || e));
  }
  majEtat();
}

// 09/12/2026 : connexion automatique qui réessaie (après Ctrl+F5, une mise à jour, un branchement) : le port
// peut rester quelques secondes « occupé » par l'ancienne page ou la carte qui redémarre. Sans message d'erreur.
const journalAppli = (t) => { console.log('[connexion]', t); fetch('journal', { method: 'POST', body: `[navigateur] ${t}` }).catch(() => {}); };
let autoEnCours = false, dernierAuto = 0;
async function connecterAuto(essais = 8) {
  if (autoEnCours || simulateur) return borne.connectee;
  autoEnCours = true;
  try {
    for (let k = 0; k < essais; k++) {
      if (borne.connectee) return true;
      if (majEnCours && majEnCours.p < 1) return false;        // mise à jour en cours : on ne touche pas au port
      const ps = ((await navigator.serial?.getPorts?.()) || []).filter((p) => p.getInfo().usbVendorId === 0x303a);
      const libres = ps.filter((p) => !p.readable);
      if (libres.length) {
        try {
          await borne.connecter(); await apresConnexion();
          journalAppli(`connexion auto réussie (essai ${k + 1})`); return true;
        } catch (e) {
          journalAppli(`connexion auto, essai ${k + 1} : ${e.name || ''} ${e.message || e}`);
          // port ouvert mais la carte se tait (restée en mode programmation) : on la redémarre normalement
          if (borne.connectee && k >= 1) { journalAppli('pas de réponse : redémarrage de la carte'); await borne.redemarrer(); }
          try { if (borne.connectee) await borne.deconnecter(); } catch (e2) { /* */ }
        }
      } else if (k === 0) journalAppli(`connexion auto : pas encore de borne (${ps.length} port${ps.length > 1 ? 's' : ''} connu${ps.length > 1 ? 's' : ''}, occupé${ps.length > 1 ? 's' : ''})`);
      if (k < essais - 1) await new Promise((ok) => setTimeout(ok, 800 + k * 400));   // la carte redémarre, Windows la retrouve
    }
    return false;
  } finally { autoEnCours = false; dernierAuto = Date.now(); majEtat(); }
}
// 09/12/2026 : filet de sécurité. Tant qu'aucune borne n'est connectée, on regarde toutes les 2 s si une borne déjà
// autorisée est branchée et libre (après Ctrl+F5, une mise à jour, un rebranchement : l'événement « connect » de
// Chrome arrive parfois trop tôt, ou pas du tout). Plus besoin de débrancher / rebrancher.
setInterval(() => {
  if (transportDisponible() !== 'webserial' || simulateur || borne.connectee || majEnCours || autoEnCours) return;
  if (Date.now() - dernierAuto < 4000) return;
  navigator.serial.getPorts().then((ps) => {
    if (ps.some((p) => p.getInfo().usbVendorId === 0x303a && !p.readable)) connecterAuto(2);
  }).catch(() => {});
}, 2000);
// on quitte / recharge la page : on rend le port tout de suite, sinon la page suivante le trouve « occupé »
window.addEventListener('pagehide', () => { try { if (!simulateur) borne.deconnecter(); } catch (e) { /* */ } });

async function apresConnexion() {
  let info = await borne.commande('info');
  // Horloge : réglée sur celle de l'appareil à chaque connexion (les départs et arrivées en dépendent).
  await borne.commande('regler_heure', { heure: maintenant() });
  if (!info.cle && D.kit.cle) {
    await borne.commande('cle', { cle: D.kit.cle });
    toast('Clé du kit envoyée à la borne');
  }
  info = await borne.commande('info');
  borne.info = info;
  await synchroKit(info);
  await synchroJoueurs(info);
  noterBorne(info);
  // Une borne de parcours ne sert qu'à la configuration : on ouvre directement l'onglet Mon kit.
  if (info.role !== 'principale' && ongletActif !== 'kit') ouvrirOnglet('kit');
  majEtat();
  if (AS.ouvert) { assistantBranchee(); attendreMessager(); }
}

// ---------------------------------------------------------------- le kit est gardé dans la borne principale
// 09/12/2026 (fw 1.1.0) : la principale est le « cerveau » du kit. Elle garde la liste de ses bornes de parcours
// (kit_lire / kit_ecrire) et la clé du kit. En la branchant sur n'importe quel appareil, l'appli retrouve le kit.
// D.kit.principaleSync : la principale avec qui la liste a été échangée ; D.kit.envoye : la liste telle qu'elle y est.
const texteKit = () => bornesParcours().filter((k) => k.numero > 0).map((k) => `${k.id}:${k.numero}`).sort().join(',');
function appliquerKit(principaleId, texte) {
  const ancien = kit(), neuf = {};
  neuf[principaleId] = { ...(ancien[principaleId] || { id: principaleId }), role: 'principale', numero: 0 };
  for (const m of (texte || '').split(',')) {
    const [id, n] = m.split(':'), numero = parseInt(n, 10);
    if (!id || !(numero > 0) || id === principaleId) continue;
    neuf[id] = { ...(ancien[id] || { id }), role: 'borne', numero };
  }
  D.kit.bornes = neuf;
}
// La liste gardée par ce navigateur n'est qu'une copie : tant que la principale n'a pas été branchée depuis
// l'ouverture de l'appli, Mon kit affiche « Branche ta borne principale » (09/12/2026)
let principaleVue = false;
async function synchroKit(info) {
  if (info.role !== 'principale' || !info.id_carte) return;
  principaleVue = true;
  let r;
  try { r = await borne.commande('kit_lire'); } catch (e) { return; }   // firmware d'avant 1.1.0 : liste gardée ici seulement
  // 1. la clé : celle de la principale fait foi. Par le câble, on la reprend ; par le Bluetooth, elle ne circule pas.
  let memeKit = true;
  D.kit.cleInconnue = false;
  if (info.cle && info.liaison !== 'bluetooth') {
    try {
      const c = (await borne.commande('cle_lire')).cle;
      memeKit = c.toUpperCase() === String(D.kit.cle || '').toUpperCase();
      if (!memeKit) { D.kit.cle = c; toast('🔑 Clé du kit récupérée dans la borne principale'); }
    } catch (e) { D.kit.cleInconnue = true; }
  } else if (info.cle) {
    const local = await empreinteCle(D.kit.cle);              // Bluetooth : on compare les empreintes
    memeKit = !info.cle_id || !local || info.cle_id === local;
    D.kit.cleInconnue = !memeKit;
  }
  // 2. la liste : celle de la principale, sauf si on a changé le kit ici depuis le dernier échange avec ELLE
  const avant = texteKit();
  const modifieIci = memeKit && D.kit.principaleSync === info.id_carte && avant !== (D.kit.envoye ?? '');
  if (r.enregistre && !modifieIci) appliquerKit(info.id_carte, r.bornes);
  else if (memeKit) {
    appliquerKit(info.id_carte, avant);                       // cette principale (et elle seule) devient celle du kit
    try { await borne.commande('kit_ecrire', { bornes: texteKit() }); } catch (e) { return; }
  } else appliquerKit(info.id_carte, '');                    // autre kit, encore vide
  D.kit.principaleSync = info.id_carte;
  D.kit.envoye = texteKit();
  borne.info.kitSync = true;
  enregistrer();
  const n = bornesParcours().length;
  if (r.enregistre && D.kit.envoye !== avant) toast(`⭐ Kit retrouvé dans la borne principale : ${n} borne${n > 1 ? 's' : ''} de parcours`, 5000);
}
// ---------------------------------------------------------------- les joueurs sont gardés dans la borne principale
// 10/12/2026 (fw 1.3.4) : la principale garde aussi les joueurs de la course en cours (numéro, prénom, équipe), comme
// le kit. En la branchant sur un autre appareil (tablette, autre PC), l'appli retrouve les inscrits. Les départs,
// arrivées et classements restent dans l'appli. Texte « LR1 » : en-tête (id de course, dernier numéro, jeu, nom),
// puis une ligne par joueur ; envoyé en morceaux de 200 caractères (16 au plus), pour passer aussi en Bluetooth.
// D.joueursSync : la principale avec qui la liste a été échangée ; D.joueursEnvoye : le texte tel qu'il y est.
// 14/12/2026 : 120 (au lieu de 200) : une ligne USB trop longue débordait la réception de la borne (avant fw 1.3.8)
const MORCEAU_J = 120, MAX_MORCEAUX_J = 16;
const propreJ = (t) => String(t ?? '').replace(/[\t\n\r]/g, ' ');
function texteJoueurs() {
  const c = D.courses.find((x) => x.id === D.courseActive); if (!c) return '';
  // 14/12/2026 : « LR2 » = + le bracelet (uid) de chaque joueur : sur un autre appareil ils ne sont plus « sans bracelet »
  const tete = ['LR2', c.id, c.dernierNumero || 0, c.mode, propreJ(c.nom)].join('\t');
  return [tete, ...c.joueurs.map((j) => [j.numero, propreJ(j.equipe), propreJ(j.nom), j.uid || ''].join('\t'))].join('\n');
}
function lireTexteJoueurs(t) {
  const [tete, ...l] = (t || '').split('\n'), h = tete.split('\t');
  if (!['LR1', 'LR2'].includes(h[0]) || !(Number(h[1]) > 0)) return null;
  const v2 = h[0] === 'LR2';
  return { id: Number(h[1]) >>> 0, dernier: Number(h[2]) || 0, mode: h[3], nom: h.slice(4).join(' ') || 'Ma course',
    joueurs: l.map((x) => {
      const [n, eq, ...r] = x.split('\t'), uid = v2 ? r.pop() : '';
      return { numero: Number(n), equipe: eq || '', nom: r.join(' '), ...(uid ? { uid } : {}) };
    })
      .filter((j) => j.numero > 0 && j.nom) };
}
async function lireJoueursPrincipale() {
  const r0 = await borne.commande('joueurs_lire', { morceau: 0 });
  let t = r0.texte || '';
  for (let m = 1; m < (r0.total || 0); m++) t += (await borne.commande('joueurs_lire', { morceau: m })).texte || '';
  return r0.total ? t : '';
}
async function ecrireJoueursPrincipale(t) {
  const lettres = Array.from(t), morceaux = [];                 // par caractères entiers (prénoms avec accents, emojis)
  for (let i = 0; i < lettres.length; i += MORCEAU_J) morceaux.push(lettres.slice(i, i + MORCEAU_J).join(''));
  if (morceaux.length > MAX_MORCEAUX_J) throw new Error('trop de joueurs pour la borne principale');
  if (!morceaux.length) return borne.commande('joueurs_ecrire', { morceau: 0, total: 0, texte: '' });
  for (let m = 0; m < morceaux.length; m++) await borne.commande('joueurs_ecrire', { morceau: m, total: morceaux.length, texte: morceaux[m] });
}
// Les joueurs reçus de la principale remplacent ceux de leur course ici (créée si l'appareil ne la connaît pas) ;
// un joueur déjà connu garde son bracelet et son départ.
function appliquerJoueurs(p) {
  let c = D.courses.find((x) => x.id === p.id);
  if (!c) {
    c = C.nouvelleCourse(p.nom, { mode: C.MODES[p.mode] ? p.mode : 'chrono' });
    c.id = p.id; c.bornesAuto = true; D.courses.push(c);
  }
  const anciens = new Map(c.joueurs.map((j) => [j.numero, j]));
  c.joueurs = p.joueurs.map((x) => Object.assign(anciens.get(x.numero) || { uid: null }, x));
  c.dernierNumero = Math.max(c.dernierNumero || 0, p.dernier, 0, ...c.joueurs.map((j) => j.numero));
  D.courseActive = c.id;
}
async function synchroJoueurs(info) {
  if (info.role !== 'principale' || !info.id_carte) return;
  let t;
  try { t = await lireJoueursPrincipale(); } catch (e) { return; }      // firmware d'avant 1.3.4 : joueurs gardés ici seulement
  const ici = texteJoueurs(), p = lireTexteJoueurs(t), c = course();
  // modifiés ici depuis le dernier échange avec CETTE principale, ou course lancée ici : c'est l'appli qui fait foi
  const modifieIci = D.joueursSync === info.id_carte && ici !== (D.joueursEnvoye ?? '');
  const enCoursIci = c && c.modeDepart && !c.fin && p && p.id !== c.id;
  if (p && !modifieIci && !enCoursIci) {
    if (t !== ici) {
      appliquerJoueurs(p);
      toast(`👥 Joueurs retrouvés dans la borne principale : ${p.joueurs.length} inscrit${p.joueurs.length > 1 ? 's' : ''}`, 5000);
    }
  } else {
    try { await ecrireJoueursPrincipale(ici); }
    catch (e) { if (/trop de joueurs/.test(e.message)) toast('⚠️ Trop de joueurs pour les garder dans la borne principale', 6000); return; }
  }
  D.joueursSync = info.id_carte; D.joueursEnvoye = texteJoueurs();
  borne.info.joueursSync = true;
  enregistrer();
  toutRendre();
}
// Inscription changée pendant que la principale est branchée : on lui envoie la nouvelle liste (un peu après)
let minuterieJoueurs = null, envoiJoueurs = Promise.resolve();
function envoyerJoueursSiBesoin() {
  try { if (!borne.connectee || !borne.info?.joueursSync || borne.info.id_carte !== D.joueursSync) return; } catch (e) { return; }
  if (texteJoueurs() === (D.joueursEnvoye ?? '')) return;
  clearTimeout(minuterieJoueurs);
  minuterieJoueurs = setTimeout(() => {
    envoiJoueurs = envoiJoueurs.then(async () => {
      const t = texteJoueurs();
      if (t === (D.joueursEnvoye ?? '')) return;
      try { await ecrireJoueursPrincipale(t); D.joueursEnvoye = t; enregistrer(); }
      catch (e) { if (!/trop de joueurs/.test(e.message)) setTimeout(envoyerJoueursSiBesoin, 5000); }   // 10/12 : on réessaie (sinon au prochain branchement)
    });
  }, 800);
}
// Kit changé pendant que la principale est branchée (borne retirée…) : on lui envoie la nouvelle liste
let minuterieKit = null;
function envoyerKitSiBesoin() {
  if (!borne.connectee || !borne.info?.kitSync || borne.info.id_carte !== D.kit.principaleSync) return;
  if (texteKit() === (D.kit.envoye ?? '')) return;
  clearTimeout(minuterieKit);
  minuterieKit = setTimeout(async () => {
    const t = texteKit();
    try { await borne.commande('kit_ecrire', { bornes: t }); D.kit.envoye = t; enregistrer(); } catch (e) { /* au prochain branchement */ }
  }, 300);
}

function majEtat() {
  try { rendreMaj(); } catch (err) { /* pas encore initialisé au démarrage */ }
  if (!borne.connectee) $('#sim').hidden = true;
  rendreKit();
  rendreGardePrincipale();
  // carte débranchée : « Celle-ci, c'est ta borne principale ! » ne vaut plus (09/12/2026)
  if (AS.ouvert && AS.attente === 'branche' && !borne.connectee) AS.msg = '';
  if (AS.ouvert) rendreAssistant();
}

borne.addEventListener('etat', majEtat);
borne.addEventListener('badge', (e) => surBadge(e.detail));
// Borne de parcours branchée sur le PC (firmware v4) : elle dit pourquoi elle refuse un bracelet, ou qu'elle a pointé
const RAISONS = {
  "pas d'heure": 'elle n’a plus l’heure : refais « 🔄 Synchroniser les bornes »',
  'horloge en retard sur le depart': 'son heure est en retard : refais « 🔄 Synchroniser les bornes »',
  'bracelet pas parti': 'ce bracelet n’est pas passé au Départ',
  'badge vierge ou inconnu': 'ce bracelet n’est pas inscrit',
  'bracelet plein': 'ce bracelet est plein (trop de bornes)',
  'pas de cle': 'elle n’a pas la clé du kit : rebranche-la dans Mon kit',
  'pas de numero': 'elle n’a pas de numéro',
};
borne.addEventListener('refus', (e) => {
  const r = e.detail.raison || '';
  const nom = borne.info?.numero ? `Borne ${borne.info.numero}` : 'La borne';
  toast(`🔴 ${nom} refuse : ${RAISONS[r] || (/ecriture|lu|lecture|relecture/.test(r) ? 'bracelet retiré trop vite, laisse-le bien posé' : r)}`, 7000);
});
borne.addEventListener('pointe', (e) => {
  const c = course(), j = c && C.joueur(c, e.detail.joueur);
  toast(`🟢 Borne ${borne.info?.numero || ''} : pointage de ${j ? j.nom : 'n° ' + e.detail.joueur} ✅`, 4000);
});

// (plus de bouton « Connecter » en haut : la borne branchée se voit dans Mon kit ; on se connecte tout seul aux cartes
// déjà autorisées, et la première fois par « C'est branché » dans Mon kit ou sur les pages Inscription / Départ / Arrivée)
// Simulateur (fausses bornes et faux bracelets) : outil de test pour le développement, caché ;
// il n'apparaît qu'avec l'adresse ...?sim
$('#btnSimuler').hidden = !new URLSearchParams(location.search).has('sim');
$('#btnSimuler').onclick = () => connecter(true);

// Un badge vient d'être posé sur la borne principale : l'onglet ouvert décide quoi en faire.
let ongletActif = 'kit';
// Après une écriture (inscrire, depart, carte), la borne signale encore une fois le badge resté posé :
// cet écho est ignoré, sinon le départ serait redemandé.
let echo = { uid: null, jusqua: 0 };
function ignorerEcho(uid) { echo = { uid, jusqua: Date.now() + 4000 }; }
function surBadge(evt) {
  // 10/12/2026 : pendant une inscription, la borne peut signaler le bracelet juste avant d'écrire dessus (ancien contenu,
  // vierge) : on ne dit pas « non enregistré », l'inscription s'en occupe.
  if (inscriptionEnCours) return;
  if (evt.erreur) { toast('Bracelet retiré trop vite'); return; }
  const b = evt.badge;
  if (b.uid === echo.uid && Date.now() < echo.jusqua) { echo.uid = null; return; }
  // « Synchroniser les bornes » ouvert (depuis Départ, 09/12/2026) : le badge posé est le messager, pas un départ
  if (AS.ouvert && AS.attente === 'h-tour') badgeMessager(b);
  else if (AS.ouvert && AS.attente?.startsWith('h-')) { /* h-poser : attendreMessager() le lit lui-même */ }
  else if (ongletActif === 'depart') badgeDepart(b);
  else if (ongletActif === 'arrivee') badgeArrivee(b, evt.heure);
  else if (ongletActif === 'inscription') badgeInscription(b);
  rendreSimulateur();
}

// ---------------------------------------------------------------- en-tête : courses
// Version de l'appli (affichée à côté du nom, en haut)
const VERSION_APPLI = '0.6';
// Mise à jour du firmware : version publiée (web/firmware/version.json) ; majEnCours = {p: 0..1, texte} pendant l'écriture
let majDispo = null, majEnCours = null;
$('#versionAppli').textContent = 'v' + VERSION_APPLI;

// ---------------------------------------------------------------- onglets
// Question dans le style du jeu : demander({illus, titre, texte, oui, non, couleur}) -> Promise<boolean>
// Grande annonce (départ d'un joueur…) : se ferme toute seule après `duree` s, avec le décompte visible ;
// un clic la ferme tout de suite. Une nouvelle annonce remplace la précédente.
let minuterieAnnonce = null;
function annonce({ illus = '🚀', titre, texte = '', duree = 5, couleur = 'vert' }) {
  const a = $('#annonce');
  clearInterval(minuterieAnnonce);
  a.dataset.couleur = couleur;
  let reste = duree;
  $('#annonceBoite').innerHTML = `<div class="as-illus pop">${illus}</div><div class="as-titre">${esc(titre)}</div>
    ${texte ? `<p class="as-texte">${texte}</p>` : ''}
    <div class="annonce-fin"><span class="annonce-n">${reste}</span><div class="annonce-barre"><i style="animation-duration:${duree}s"></i></div></div>
    <p class="aide">Se ferme tout seul (ou touche l’écran)</p>`;
  a.hidden = false;
  confettis($('#annonceBoite'));
  const fermer = () => { clearInterval(minuterieAnnonce); a.hidden = true; };
  a.onclick = fermer;
  minuterieAnnonce = setInterval(() => {
    reste--;
    if (reste <= 0) return fermer();
    const n = $('#annonceBoite .annonce-n'); if (n) { n.textContent = reste; n.classList.remove('tic'); void n.offsetWidth; n.classList.add('tic'); }
  }, 1000);
}

// autre : 3e bouton facultatif, qui rend la chaîne 'autre' (au lieu de true / false)
function demander({ illus = '🤔', titre, texte = '', oui = 'Oui', non = 'Non', autre = '', couleur = 'orange', danger = false }) {
  return new Promise((repondre) => {
    const q = $('#question');
    q.dataset.couleur = couleur;
    $('#questionBoite').innerHTML = `<div class="as-illus pop">${illus}</div><div class="as-titre">${esc(titre)}</div>
      ${texte ? `<p class="as-texte">${texte}</p>` : ''}
      <div class="as-actions">${autre ? `<button class="grand vert" data-q="autre">${esc(autre)}</button>` : ''}
        <button class="grand discret" data-q="non">${esc(non)}</button>
        <button class="grand ${danger ? 'danger' : 'vert'}" data-q="oui">${esc(oui)}</button></div>`;
    q.hidden = false;
    q.onclick = (e) => {
      const r = e.target.closest('[data-q]')?.dataset.q;
      if (!r && e.target !== q) return;                 // clic dans la boîte, hors boutons
      q.hidden = true; q.onclick = null; repondre(r === 'autre' ? 'autre' : r === 'oui');
    };
  });
}

// Course lancée (premier départ, ou premier « prêt » en groupé) : Mon kit et Inscription sont verrouillés
// jusqu'à « Tout remettre à zéro » dans Départ (02/12/2026 : pas de changement de kit ni d'inscrits en pleine course).
const ONGLETS_VERROUILLES = ['kit', 'inscription'];
// lancée ET pas arrêtée : après « Arrêter la course », Mon kit et Inscription se rouvrent
function courseLancee() { const c = course(); return !!c?.modeDepart && !c.fin; }
function rendreVerrous() {
  const v = courseLancee();
  $$('#onglets button').forEach((b) => b.classList.toggle('verrou', v && ONGLETS_VERROUILLES.includes(b.dataset.onglet)));
  if (v && ONGLETS_VERROUILLES.includes(ongletActif)) ouvrirOnglet('depart');
}

function ouvrirOnglet(nom, parClic = false) {
  if (!document.getElementById(nom)) nom = 'kit';
  if (courseLancee() && ONGLETS_VERROUILLES.includes(nom)) {
    if (parClic) toast('🔒 La course est lancée : pour changer le kit ou les inscrits, « Tout remettre à zéro » dans Départ', 5000);
    nom = ongletActif && !ONGLETS_VERROUILLES.includes(ongletActif) ? ongletActif : 'depart';
  }
  ongletActif = nom;
  try { sessionStorage.setItem('larace.onglet', nom); } catch (e) { /* rien */ }
  $$('#onglets button').forEach((b) => b.classList.toggle('actif', b.dataset.onglet === nom));
  $$('.page').forEach((p) => p.classList.toggle('actif', p.id === nom));
  toutRendre();
}
$$('#onglets button').forEach((b) => { b.onclick = () => ouvrirOnglet(b.dataset.onglet, true); });

// Inscription, Départ, Arrivée : rien ne marche sans la borne principale branchée -> on le dit, et on cache la page
const PAGES_PRINCIPALE = ['inscription', 'depart', 'arrivee'];
// Dessin d'une borne vue du dessus (09/12/2026), d'après le boîtier imprimé (Hardware/Boitiers/boitier_cube.py) :
// 68 × 60 mm, coins R 6, 2 px par mm, bord avant (USB-C et bouton) en bas. Sur le couvercle, la cible de badge gravée
// (CIBLE_D) : anneau de 22 mm + point central, au-dessus de l'antenne (centrée en largeur, à 16,5 mm du bord arrière).
// Pas de dégradé (defs) : le même dessin est copié dans des pages cachées, un id de dégradé y casserait l'affichage.
function dessinBorne({ cable = true, taille = 170 } = {}) {
  return `<svg class="dessin-borne" viewBox="0 0 200 190" width="${taille}" height="${Math.round(taille * 190 / 200)}" aria-hidden="true">
    <rect x="36" y="26" width="136" height="120" rx="13" fill="#3c2a00" opacity=".12"/>
    ${cable ? `<g class="db-cable">
      <path d="M97 170 C 97 182, 60 180, 14 178" fill="none" stroke="#2b2b2b" stroke-width="9" stroke-linecap="round"/>
      <rect x="85" y="144" width="24" height="30" rx="6" fill="#2b2b2b"/>
      <rect x="89" y="138" width="16" height="9" rx="3" fill="#c3c8cd"/>
    </g>` : ''}
    <!-- bouton (capuchon) qui dépasse du bord avant -->
    <rect x="125" y="136" width="13" height="8" rx="3" fill="#f6f3ec" stroke="#93a3b2" stroke-width="2"/>
    <!-- couvercle (PETG translucide) -->
    <rect x="32" y="20" width="136" height="120" rx="12" fill="#eef3f8" stroke="#a9bccd" stroke-width="4"/>
    <!-- cible de badge gravée : anneau Ø 22 mm (trait 1 mm) + point central -->
    <circle cx="100" cy="53" r="21" fill="none" stroke="#9fb3c6" stroke-width="2.4"/>
    <circle cx="100" cy="53" r="3.6" fill="#9fb3c6"/>
  </svg>`;
}
function rendreGardePrincipale() {
  const ok = borne.connectee && borne.info?.role === 'principale';
  const autre = borne.connectee && borne.info && borne.info.role !== 'principale';
  const btIci = transportDisponible() !== 'webserial' && bluetoothDisponible();
  const h = autre
      ? `<div class="as-illus">${dessinBorne({ cable: false })}</div><div class="as-titre">Ce n’est pas la borne principale</div>
       <p class="as-texte">C’est ${borne.info.numero ? `la borne ${borne.info.numero}` : 'une autre borne'} qui est branchée. Débranche-la et branche la borne principale ★.</p>`
      : transportDisponible() === 'bluetooth'
      ? `<div class="as-illus bouge">📶</div><div class="as-titre">Connecte la borne principale</div>
       <p class="as-texte">Allume la borne principale ★ (avec sa pile), garde-la près de toi, puis choisis <b>MyStrow Race</b> dans la liste.</p>
       <button class="grand" data-garde="bluetooth">📶 Connecter en Bluetooth</button>`
      : `<div class="as-illus">${dessinBorne()}</div><div class="as-titre">Branche la borne principale</div>
       <p class="as-texte">Branche la borne principale ★ sur ${transportDisponible() === 'natif' ? 'la tablette' : 'l’ordinateur'} avec le câble USB-C pour commencer.
       ${btIci ? '<br>Ou sans câble : allume-la et connecte-toi en <b>Bluetooth</b>.' : ''}</p>
       ${transportDisponible() === 'natif' ? '' : '<button class="grand" data-garde="connecter">🔌 {{GO}}</button>'}
       ${btIci ? '<button class="grand bleu" data-garde="bluetooth">📶 Connecter en Bluetooth</button>' : ''}`;
  for (const id of PAGES_PRINCIPALE) {
    const page = document.getElementById(id); if (!page) continue;
    let g = page.querySelector(':scope > .garde');
    if (!g) {
      g = document.createElement('div'); g.className = 'carte garde'; page.prepend(g);
      g.onclick = (e) => {
        const a = e.target.closest('[data-garde]')?.dataset.garde;
        if (a === 'kit') ouvrirOnglet('kit');
        if (a === 'connecter') connecter();
        if (a === 'bluetooth') connecter(false, 'bluetooth');
      };
    }
    page.classList.toggle('bloquee', !ok);
    const go = { inscription: 'C’est branché : commencer les inscriptions', depart: 'C’est branché : aller au départ',
      arrivee: 'C’est branché : voir l’arrivée' }[id];
    if (!ok) g.innerHTML = h.replace('{{GO}}', go);
  }
}

function toutRendre() {
  rendreGardePrincipale();
  rendreInscription(); rendreDepart(); rendreArrivee(); rendreKit(); rendreArret();
  rendreVerrous();
}

// ---------------------------------------------------------------- INSCRIPTION
let confirmerEffacer = false;   // « Tout effacer » en deux temps, dans la page (pas de fenêtre du navigateur)
// Fiche d'un joueur, la même dans Inscription et Départ. Départ : son état (parti, arrivé…) au lieu de
// Réécrire / Retirer ; les couleurs ne se changent plus une fois la course lancée.
function ficheJoueur(c, j, depart = false) {
  const couleurs = !depart || !c.modeDepart;
  return `<div class="fiche ${j.numero === ficheVue ? 'vue' : ''}" data-num="${j.numero}">
    <div class="joueur">${avatar(j, 52)}<div><div class="nom">${esc(j.nom)}</div><div class="sous">${esc(j.equipe) || 'Sans équipe'}</div></div>
      <span class="dossard">#${j.numero}</span></div>
    ${couleurs ? `<div class="pastilles-eq" title="Équipe">${[{ nom: '', couleur: '#e5dccb' }, ...C.EQUIPES].map((e) =>
      `<button class="pe ${(j.equipe || '') === e.nom ? 'actif' : ''}" data-action="equipe" data-eq="${e.nom}" style="--eq:${e.couleur}"
        title="${e.nom || 'Sans équipe'}">${e.nom ? '' : '∅'}</button>`).join('')}</div>` : ''}
    ${depart ? statutJoueur(c, j)
      : `${j.uid ? '<span class="etiquette ok">✓ bracelet prêt</span>' : '<span class="etiquette attention">sans bracelet</span>'}
    <div class="actions"><button class="petit discret" data-action="reecrire">Réécrire</button>
      <button class="petit danger" data-action="suppr">Retirer</button></div>`}</div>`;
}
// Départ (10/12/2026) : une ligne par joueur (colonne étroite) ; pastilles d'équipe seulement si on joue en équipes
function ligneJoueurDepart(c, j) {
  const eq = C.EQUIPES.find((e) => e.nom === j.equipe);
  const pastilles = enEquipes(c) && !c.modeDepart ? `<div class="pastilles-eq">${[{ nom: '', couleur: '#e5dccb' }, ...C.EQUIPES].map((e) =>
    `<button class="pe ${(j.equipe || '') === e.nom ? 'actif' : ''}" data-action="equipe" data-eq="${e.nom}" style="--eq:${e.couleur}"
      title="${e.nom || 'Sans équipe'}">${e.nom ? '' : '∅'}</button>`).join('')}</div>` : '';
  return `<div class="dep-j ${j.numero === ficheVue ? 'vue' : ''}" data-num="${j.numero}" ${eq ? `style="--eq:${eq.couleur}"` : ''}>
    ${avatar(j, 36)}<div class="dep-j-nom"><b>${esc(j.nom)}</b>${statutJoueur(c, j)}</div>${pastilles}</div>`;
}
const avisEquipes = (c) => { const pb = (c.mode === 'battle' || c.joueurs.some((j) => j.equipe)) && C.problemeEquipes(c);
  return pb ? `<p class="message erreur">👥 Pour jouer en équipes, ${pb}.</p>` : ''; };

function rendreInscription() {
  const c = course(); if (!c) return;
  $('#insCompte').textContent = c.joueurs.length;
  if (!c.joueurs.length) confirmerEffacer = false;
  $('#insEffacer').innerHTML = !c.joueurs.length ? ''
    : confirmerEffacer ? `<span class="ins-sur">Effacer les ${c.joueurs.length} joueurs ?</span>
        <button class="petit danger" data-ins="effacer-oui">Oui, tout effacer</button>
        <button class="petit discret" data-ins="effacer-non">Non</button>`
    : '<button class="petit discret" data-ins="effacer">🗑️ Tout effacer</button>';
  $('#insListe').innerHTML = !c.joueurs.length ? '<div class="vide">Aucun joueur pour l\'instant. Le premier, c\'est qui ? 🙂</div>'
    : `${avisEquipes(c)}<div class="grille">${[...c.joueurs].reverse().map((j) => ficheJoueur(c, j)).join('')}</div>`;
}

// Battle royale (03/12/2026, fw 4.5.1) : le départ est écrit dès l'inscription, avec la couleur. Le bracelet est alors
// « prêt » : le joueur part directement au TOP, sans le reposer au Départ (seules les captures après le TOP comptent).
async function heurePrincipale() {
  try { return (await borne.commande('heure')).heure || maintenant(); } catch (e) { return maintenant(); }
}
let inscriptionEnCours = false;
async function ecrireBracelet(c, j, btn) {
  if (inscriptionEnCours) return false;
  inscriptionEnCours = true;
  if (btn) enAttente(btn, true, 'Pose le bracelet…');
  toast(`🎽 Pose le bracelet de ${j.nom} sur la borne…`, 15000);   // en bulle en bas (09/12/2026), plus sous « Inscrire »
  try {
    const prepare = c.mode === 'battle' && C.numeroEquipe(j.equipe) && !c.modeDepart;
    const depart = prepare ? await heurePrincipale() : 0;
    const r = await borne.surBadge('inscrire', { course: c.id, joueur: C.numeroBracelet(j), ...(depart ? { depart } : {}) }, 15000);
    c.prets ||= {};
    if (depart) { j.depart = depart; c.prets[j.numero] = depart; } else { delete c.prets[j.numero]; j.depart = 0; }
    // Ce bracelet servait peut-être à un autre joueur : on le lui retire.
    for (const k of c.joueurs) if (k !== j && k.uid === r.badge.uid) k.uid = null;
    j.uid = r.badge.uid;
    ignorerEcho(j.uid);
    enregistrer();
    toast(`✅ Inscription de ${j.nom} : c’est fait !${depart ? ' Prêt pour la Battle royale' : ''}`, 4000);
    ficheVue = j.numero; clearTimeout(minuterieFiche);
    minuterieFiche = setTimeout(() => { ficheVue = null; rendreInscription(); }, 5000);
    return true;
  } catch (e) {
    toast(`⚠️ ${erreurBorne(e)}`, 6000);
    return false;
  } finally { inscriptionEnCours = false; if (btn) enAttente(btn, false); rendreInscription(); rendreDepart(); }
}
// Couleur choisie avant d'inscrire (mémorisée pour le joueur suivant : on inscrit souvent une équipe d'affilée)
let insEquipe = '';
function rendreInsEquipe() {
  $('#insEquipe').innerHTML = [{ nom: '', couleur: '#e5dccb' }, ...C.EQUIPES].map((e) =>
    `<button type="button" class="pe ${insEquipe === e.nom ? 'actif' : ''}" data-eq="${e.nom}" style="--eq:${e.couleur}"
      title="${e.nom || 'Sans équipe'}">${e.nom ? '' : '∅'}</button>`).join('');
}
$('#insEquipe').onclick = (e) => { const b = e.target.closest('[data-eq]'); if (b) { insEquipe = b.dataset.eq; rendreInsEquipe(); } };
rendreInsEquipe();

$('#btnInscrire').onclick = async () => {
  const c = course(); const nom = $('#insNom').value.trim();
  if (!nom) { toast('✏️ Écris d’abord le prénom du joueur'); $('#insNom').focus(); return; }
  if (!borne.connectee) { toast('🔌 Branche d’abord la borne principale'); return; }
  const j = C.ajouterJoueur(c, nom, insEquipe);   // couleur choisie au-dessus (ou ensuite dans la liste des inscrits)
  enregistrer();
  if (await ecrireBracelet(c, j, $('#btnInscrire'))) { $('#insNom').value = ''; $('#insNom').focus(); rendreIdees(); }
  else { c.joueurs = c.joueurs.filter((x) => x !== j); enregistrer(); rendreInscription(); }
};
// 🎲 Prénom au hasard (pour aller vite, ou pour rire)
const PRENOMS = ['Jules', 'Léa', 'Hugo', 'Chloé', 'Louis', 'Manon', 'Gabriel', 'Inès', 'Arthur', 'Jade', 'Nathan', 'Lina',
  'Tom', 'Zoé', 'Lucas', 'Emma', 'Noah', 'Alice', 'Sacha', 'Romy', 'Malo', 'Lou', 'Timéo', 'Nina', 'Adam', 'Mila', 'Ethan',
  'Rose', 'Léo', 'Anna', 'Maël', 'Iris', 'Raphaël', 'Lison', 'Paul', 'Elsa', 'Victor', 'Margot', 'Nolan', 'Capucine'];
// 5 propositions tirées au hasard parmi les prénoms pas encore pris ; « 🎲 D'autres » en retire 5 nouvelles
function rendreIdees() {
  const pris = new Set((course()?.joueurs || []).map((j) => j.nom.toLowerCase()));
  const libres = PRENOMS.filter((p) => !pris.has(p.toLowerCase()));
  const l = (libres.length >= 5 ? libres : PRENOMS).slice();
  for (let i = l.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [l[i], l[k]] = [l[k], l[i]]; }
  $('#insIdees').innerHTML = l.slice(0, 5).map((p) => `<button type="button" class="equipe" data-idee="${esc(p)}">${esc(p)}</button>`).join('')
    + '<button type="button" class="equipe autres" data-idee="">🎲 D’autres</button>';
}
$('#insIdees').onclick = (e) => {
  const b = e.target.closest('[data-idee]'); if (!b) return;
  if (!b.dataset.idee) return rendreIdees();
  $('#insNom').value = b.dataset.idee; $('#insNom').focus();
};
rendreIdees();
$('#insNom').onkeydown = (e) => { if (e.key === 'Enter') $('#btnInscrire').click(); };

$('#insEffacer').onclick = (e) => {
  const a = e.target.closest('[data-ins]')?.dataset.ins; if (!a) return;
  confirmerEffacer = a === 'effacer';
  if (a === 'effacer-oui') {
    const c = course(), n = c.joueurs.length;
    C.effacerJoueurs(c); enregistrer(); toutRendre();
    toast(`${n} joueur${n > 1 ? 's' : ''} effacé${n > 1 ? 's' : ''}`);
  }
  rendreInscription();
};

$('#insListe').onclick = async (e) => {
  const btn = e.target.closest('button'); if (!btn) return;
  const c = course(); const j = C.joueur(c, Number(btn.closest('[data-num]').dataset.num));
  if (btn.dataset.action === 'reecrire') await ecrireBracelet(c, j, btn);
  // couleur d'équipe : enregistrée ici, écrite sur le bracelet au Départ (numéro + équipe)
  if (btn.dataset.action === 'equipe') {
    if ((j.equipe || '') === btn.dataset.eq) return;
    j.equipe = btn.dataset.eq; enregistrer(); toutRendre();
    // battle royale : la couleur est sur le bracelet ; on le réécrit tout de suite pour qu'il reste prêt
    if (c.mode === 'battle' && j.uid && !c.modeDepart && j.equipe) await ecrireBracelet(c, j, null);
    return;
  }
  if (btn.dataset.action === 'suppr' && await demander({ illus: '🗑️', titre: `Retirer ${j.nom} ?`, oui: 'Oui, retirer', non: 'Non', danger: true })) {
    c.joueurs = c.joueurs.filter((x) => x !== j); delete c.arrivees[j.numero]; enregistrer(); rendreInscription();
  }
};

// Bracelet posé dans Inscription : sa fiche s'allume dans « Joueurs inscrits » (quelques secondes)
let ficheVue = null, minuterieFiche = null;
function montrerFiche(num) {
  ficheVue = num; clearTimeout(minuterieFiche);
  rendreInscription();
  document.querySelector(`#insListe .fiche[data-num="${num}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  minuterieFiche = setTimeout(() => { ficheVue = null; rendreInscription(); }, 5000);
}
// Le joueur à qui appartient ce bracelet, ou null (09/12/2026) : il doit porter un joueur de la course ET être son
// bracelet du moment (un ancien bracelet réécrit ailleurs garde un nom, mais ce n'est plus le sien).
// Bracelet valide mais inscrit dans une autre course (autre appareil, autre liste de joueurs) : on le dit clairement
function texteBraceletInconnu(c, b) {
  if (b.type === 'vierge') return '❓ Bracelet neuf : pas encore inscrit.';
  // 14/12/2026 : « bracelet de synchronisation » était faux la plupart du temps (synchro ratée à moitié) : non reconnu
  if (b.type !== 'bracelet' || !b.valide) return '❓ Bracelet non reconnu. Réinscris-le ici.';
  if (b.course !== c.id) {
    const autre = D.courses.find((x) => x.id === b.course), j = autre && C.joueur(autre, b.joueur);
    return j ? `❓ Ce bracelet est celui de ${j.nom}, dans une autre course (« ${autre.nom} »). Réinscris-le ici.`
      : '❓ Ce bracelet a été inscrit sur un autre appareil ou dans une autre course. Réinscris-le ici.';
  }
  const j = C.joueur(c, b.joueur);
  if (!j) return `❓ Le joueur de ce bracelet (n°${b.joueur}) n’est plus dans la liste. Réinscris-le ici.`;
  return `❓ Ce bracelet n’est plus celui de ${j.nom} : un autre bracelet a été inscrit à son nom. Réinscris-le ici.`;
}
// 14/12/2026 : bracelet d'un joueur abîmé par une synchro ratée à moitié (resté « messager », ou illisible) : il est
// toujours à ce joueur (même uid), on le lui réécrit au lieu de le refuser (« le bracelet de Louis n'est pas pris au Départ »)
function joueurAbime(c, b) {
  if (!c || !b?.uid || (b.type === 'bracelet' && b.valide)) return null;
  if (AS.ouvert && AS.attente?.startsWith('h-') && HEURE.uid === b.uid) return null;   // c'est le messager en cours
  return c.joueurs.find((k) => k.uid === b.uid) || null;
}
async function reparerBracelet(c, j, b) {
  try {
    const r = await borne.surBadge('inscrire', { course: c.id, joueur: C.numeroBracelet(j), depart: j.depart || 0 }, 3000);
    if (r.badge.uid !== b.uid) return null;
    ignorerEcho(b.uid); enregistrer();
    toast(`🔧 Bracelet de ${j.nom} réparé ✅`);
    return r.badge;
  } catch (e) { toast(`Bracelet de ${j.nom} à réparer : ${erreurBorne(e)}`, 6000); return null; }
}
function joueurDuBracelet(c, b) {
  if (b.type !== 'bracelet' || !b.valide || b.course !== c.id) return null;
  const j = C.joueur(c, b.joueur);
  return j && (!j.uid || j.uid === b.uid) ? j : null;
}
async function badgeInscription(b) {
  const c = course();
  const k = !joueurDuBracelet(c, b) && joueurAbime(c, b);
  if (k && await reparerBracelet(c, k, b)) { montrerFiche(k.numero); return; }
  const j = joueurDuBracelet(c, b);
  message('#insMessage', '', '');
  // en bulle en bas (qui s'en va toute seule) ; tout le reste (neuf, autre course, ancien messager, abîmé) = non enregistré
  if (j) { montrerFiche(j.numero); toast(`🎽 C’est le bracelet de ${j.nom}`); }
  // prénom déjà écrit et bracelet posé avant d'appuyer : on l'inscrit directement
  else if ($('#insNom').value.trim() && borne.connectee) $('#btnInscrire').click();
  else toast(`${texteBraceletInconnu(c, b).replace(' Réinscris-le ici.', '')} Écris un prénom et appuie sur « Inscrire ».`, 7000);
}

// ---------------------------------------------------------------- DÉPART
let modeDepart = 'individuel';
// Une course lancée dans un mode (premier départ individuel, ou premier « prêt » / TOP en groupé) y reste :
// course.modeDepart. Pour changer, « Tout remettre à zéro ».
// Départ en équipes (au TOP) dès qu'un joueur a une couleur dans Inscription ; sinon individuel (02/12/2026)
const enEquipes = (c) => c.mode === 'battle' || c.joueurs.some((j) => j.equipe);

function statutJoueur(c, j) {
  if (c.arrivees[j.numero]) return '<span class="etiquette ok">arrivé</span>';
  if (C.deuxManches(c) && c.miTemps?.[j.numero]) {
    const d2 = C.departManche2(c, j.numero, j.depart);
    if (d2) return `<span class="etiquette" title="2e manche">2e manche ${depuis(d2)}</span>`;
    if (c.prets2?.[j.numero] && c.prets2[j.numero] === j.depart) return '<span class="etiquette ok">✅ prêt 2e manche</span>';
    return '<span class="etiquette ok">⏸️ mi-temps</span>';
  }
  if (c.fin && j.depart) return '<span class="etiquette attention">pas rentré (course arrêtée)</span>';
  const pret = c.prets?.[j.numero];
  if (pret && pret === j.depart) {                  // prêt au départ groupé : part au top
    if (!c.departGroupe || c.departGroupe < pret) return '<span class="etiquette ok">✅ prêt</span>';
    return `<span class="etiquette" title="parti à ${heureLocale(c.departGroupe)}">parti ${depuis(c.departGroupe)}</span>`;
  }
  if (j.depart) return `<span class="etiquette" title="parti à ${heureLocale(j.depart)}">parti ${depuis(j.depart)}</span>`;
  return '<span class="etiquette attention">pas parti</span>';
}
let confirmerRaz = false;   // « Tout remettre à zéro » en deux temps, dans la page
const JEUX = {
  chrono: { ico: '⏱️', titre: 'Course contre la montre', texte: 'Toutes les bornes, dans l’ordre que tu veux. Le plus rapide gagne !' },
  impose: { ico: '📍', titre: 'Parcours imposé', texte: 'Toutes les bornes, dans l’ordre affiché. Le plus rapide gagne !' },
  manches: { ico: '📍', titre: 'Parcours imposé en 2 manches', texte: 'L’ordre affiché, puis mi-temps : on recache les bornes ailleurs, nouvel ordre, et c’est reparti !' },
  score: { ico: '🧭', titre: 'Orientation', texte: 'Trouve les bornes avant les autres : 1er = 10 pts, 2e = 5, 3e = 2, ensuite 1.' },
  orient2: { ico: '🧭', titre: 'Orientation en 2 manches', texte: 'Les points de l’orientation, 2 fois : mi-temps, on recache les bornes ailleurs, et on additionne !' },
  marathon: { ico: '🏃', titre: 'Marathon', texte: 'Un max de bornes avant la fin du temps ! La même borne 2 fois de suite : −1 point.' },
  battle: { ico: '🏰', titre: 'Battle royale', texte: 'Capture les bornes aux couleurs de ton équipe !' },
};
$('#depJeu').onclick = async (e) => {
  const b0 = e.target.closest('[data-jeu]'); if (!b0) return;
  if (course()?.fin && !await nouvelleCourseApresFin()) return;     // course finie : on en relance une
  const b = b0; const c = course(); if (!c || c.modeDepart) return;
  if (c.mode === 'battle' && b.dataset.jeu !== 'battle') { c.prets = {}; for (const j of c.joueurs) j.depart = 0; }
  c.mode = b.dataset.jeu;
  if (c.mode === 'battle' || c.mode === 'marathon') c.limiteMin = 5;   // battle / marathon : 5 min par défaut (modifiable, dès 1 min)
  enregistrer(); toutRendre();
};
// Carrousel des jeux (09/12/2026) : flèches (cachées au bout), et le jeu choisi ramené en vue quand il change
function flechesJeux() {
  const l = $('#depJeu'), max = l.scrollWidth - l.clientWidth - 2;
  document.querySelectorAll('.jeux-fleche').forEach((f) => { f.hidden = Number(f.dataset.defile) < 0 ? l.scrollLeft <= 2 : l.scrollLeft >= max; });
}
document.querySelectorAll('.jeux-fleche').forEach((f) => { f.onclick = () => { const l = $('#depJeu'); l.scrollBy({ left: Number(f.dataset.defile) * l.clientWidth * 0.9 }); }; });
$('#depJeu').addEventListener('scroll', flechesJeux, { passive: true });
window.addEventListener('resize', flechesJeux);
let jeuMontre = null;
function montrerJeuChoisi(c) {
  const l = $('#depJeu'), b = l.querySelector('.jeu.actif');
  if (b && jeuMontre !== c.mode && l.clientWidth) {
    jeuMontre = c.mode;
    if (b.offsetLeft < l.scrollLeft || b.offsetLeft + b.offsetWidth > l.scrollLeft + l.clientWidth) l.scrollTo({ left: b.offsetLeft - 8, behavior: 'instant' });
  }
  flechesJeux();
}
// Sonnerie de fin de partie (03/12/2026), cochée par défaut ; c.sonFin === false = coupée
$('#depSonFin').onchange = () => { const c = course(); if (c) { c.sonFin = $('#depSonFin').checked; enregistrer(); if (c.sonFin) sonnerieFin(); } };
$('#depOrdre').onclick = async (e) => {
  if (e.target.closest('[data-ordre2]')) {                 // 2 manches : nouvel ordre pour la manche 2 (avant son TOP)
    const c = course(); if (c.departManche2 || c.fin) return;
    const avant = JSON.stringify(c.ordre2);
    for (let i = 0; i < 5 && JSON.stringify(c.ordre2) === avant && c.bornes.length > 1; i++) c.ordre2 = tirerOrdre2(c);
    enregistrer(); rendreDepart(); return;
  }
  if (!e.target.closest('[data-ordre]')) return;
  if (course()?.fin && !await nouvelleCourseApresFin()) return;
  const c = course(); if (c.modeDepart) return;
  const avant = JSON.stringify(c.ordre);
  for (let i = 0; i < 5 && JSON.stringify(c.ordre) === avant && c.bornes.length > 1; i++) c.ordre = melanger(c.bornes);
  if (c.mode === 'manches') c.ordre2 = tirerOrdre2(c);
  enregistrer(); rendreDepart();
};
// 2 manches : la mi-temps a commencé (quelqu'un est revenu) et le TOP 2e manche n'est pas encore donné
function phaseMiTemps(c) {
  return C.deuxManches(c) && !!c.modeDepart && !c.fin && !c.departManche2 && Object.keys(c.miTemps || {}).length > 0;
}
// 2 manches : joueurs prêts pour la 2e manche (bracelet reposé au Départ pendant la mi-temps)
function pretsManche2(c) { return c.joueurs.filter((j) => c.prets2?.[j.numero] && c.prets2[j.numero] === j.depart); }
// Phase « 2e manche » pour ce joueur : la course 2 manches est lancée et soit la mi-temps a commencé (quelqu'un
// est revenu, ou TOP 2 donné), soit lui-même est déjà revenu ou revient avec des bornes pointées.
// Un joueur jamais parti reste en manche 1.
function enManche2(c, j, b) {
  return C.deuxManches(c) && !!c.modeDepart && !c.fin && !!j.depart
    && (!!c.miTemps?.[j.numero] || !!c.departManche2 || Object.keys(c.miTemps || {}).length > 0 || (b.depart === j.depart && b.pointages?.length > 0));
}
// 2 manches : TOP de la 2e manche, quand les bornes sont recachées. Ceux qui ne sont pas encore revenus poseront
// leur bracelet en rentrant (mi-temps) et repartiront tout de suite.
async function topManche2() {
  const c = course(); if (!c || !C.deuxManches(c) || c.departManche2 || c.fin) return;
  const prets = pretsManche2(c);
  if (!prets.length) { toast('✋ Pose d’abord au moins un bracelet sur la borne principale ★ (ici, dans Départ)', 5000); return; }
  const manquent = c.joueurs.filter((j) => j.depart && !prets.includes(j));
  if (manquent.length && !await demander({ illus: '✋', titre: `${manquent.length} joueur${manquent.length > 1 ? 's' : ''} pas prêt${manquent.length > 1 ? 's' : ''}`,
    texte: `${manquent.map((j) => esc(j.nom)).join(', ')} n’${manquent.length > 1 ? 'ont' : 'a'} pas reposé son bracelet pour la 2e manche.<br><small>On peut partir quand même : ${manquent.length > 1 ? 'ils le poseront' : 'il le posera'} ici après le top.</small>`,
    oui: '🚀 Partir quand même', non: 'On attend' })) return;
  await compteARebours();
  let t = maintenant();
  try { if (borne.connectee) t = (await borne.commande('heure')).heure ?? t; } catch (e) { /* heure de l'appareil */ }
  c.departManche2 = t; enregistrer(); message('#depMessage', '', ''); toutRendre();
  ouvrirOnglet('arrivee');
}
$('#depLimite').onchange = async () => {
  if (course()?.fin && !await nouvelleCourseApresFin()) { rendreDepart(); return; }
  const c = course(), v = Math.round(Number($('#depLimite').value));
  if (c && !c.modeDepart && v > 0) { c.limiteMin = v; enregistrer(); toutRendre(); }
};
function rendreDepart() {
  const c = course(); if (!c) return;
  const rien = !c.joueurs.some((j) => j.depart) && !c.departGroupe && !Object.keys(c.arrivees).length;
  if (rien) confirmerRaz = false;
  $('#depRaz').innerHTML = rien ? ''
    : confirmerRaz ? `<span class="ins-sur">Tout le monde repart de zéro ?</span>
        <button class="petit danger" data-raz="oui">Oui, remettre à zéro</button>
        <button class="petit discret" data-raz="non">Non</button>`
    : '<button class="petit discret" data-raz="demander">⏹️ Tout remettre à zéro</button>';
  // Type de jeu (02/12/2026 : choisi ici, plus dans Réglages), verrouillé comme le mode de départ
  $('#depJeu').innerHTML = Object.entries(JEUX).map(([k, g]) => `<button data-jeu="${k}" class="jeu ${c.mode === k ? 'actif' : ''}"
      ${c.modeDepart && !c.fin && c.mode !== k ? 'disabled' : ''}><span class="jeu-ico">${g.ico}</span><b>${g.titre}</b><small>${g.texte}</small></button>`).join('');
  requestAnimationFrame(() => montrerJeuChoisi(c));
  const minute = c.mode === 'battle' || c.mode === 'marathon';   // jeux avec un temps de jeu (pas l'orientation)
  $('#depLimiteBloc').hidden = !minute;
  // Parcours imposé : l'ordre en grand, et « Changer l'ordre » tant que la course n'est pas lancée
  const ordre = C.ordreImpose(c);
  const suite = (o) => `<span class="ordre">${o.map((n) => `<span class="borne-n">${n}</span>`).join('<i>→</i>')}</span>`;
  $('#depOrdre').hidden = c.mode !== 'impose' && !C.deuxManches(c);
  if (c.mode === 'impose') $('#depOrdre').innerHTML = `<b>📍 L’ordre :</b>${suite(ordre)}
    ${c.modeDepart && !c.fin ? '' : '<button class="petit discret" data-ordre="1">🔀 Changer l’ordre</button>'}`;
  if (C.deuxManches(c)) {
    // orientation en 2 manches : pas d'ordre, seulement la mi-temps
    const imp = c.mode === 'manches';
    const o1 = imp ? `<b>📍 Manche 1 :</b>${suite(ordre)}` : '<b>🧭 Manche 1</b>';
    const o2 = imp ? `<b>📍 Manche 2 :</b>${suite(C.ordreManche2(c))}` : '<b>🧭 Manche 2</b>';
    const lancee = c.modeDepart && !c.fin;
    const frise = `<div class="frise">
        <span class="fr"><b>${imp ? '📍' : '🧭'} Manche 1</b><small>bracelet ici, TOP départ</small></span><i>→</i>
        <span class="fr mi"><b>⏸️ Mi-temps</b><small>bracelet à l’arrivée, on recache les bornes</small></span><i>→</i>
        <span class="fr"><b>${imp ? '📍' : '🧭'} Manche 2</b><small>bracelet ici, TOP 2e manche</small></span><i>→</i>
        <span class="fr fin"><b>🏆 ${imp ? 'Temps additionnés' : 'Points additionnés'}</b><small>le classement final</small></span></div>`;
    $('#depOrdre').innerHTML = !lancee
      ? `${frise}${imp ? `<div class="mi-ligne">${o1}<button class="petit discret" data-ordre="1">🔀 Changer l’ordre</button></div>` : ''}`
      : !c.departManche2
      ? `${o1}${imp && phaseMiTemps(c) ? `<div class="mi-ligne">${o2}<button class="petit discret" data-ordre2="1">🔀 Changer</button></div>` : ''}`
      : o2;
  }
  $('#depBattle').hidden = c.mode !== 'battle' || !!c.modeDepart;
  if (document.activeElement !== $('#depLimite')) $('#depLimite').value = c.limiteMin || 30;
  $('#depSonFinBloc').hidden = !minute;
  $('#depSonFin').checked = c.sonFin !== false;
  $('#depLimite').disabled = !!c.modeDepart && !c.fin;
  // 07/12/2026 : départ TOUS ENSEMBLE par défaut, aussi en course individuelle (chacun pose son bracelet = prêt,
  // puis TOP : 3, 2, 1, GO avec 3 bips). « Chacun son tour » reste possible sans équipes.
  const choixLibre = !c.modeDepart && !enEquipes(c);
  modeDepart = c.modeDepart || (choixLibre ? c.choixDepart || 'groupe' : 'groupe');
  const pb = !c.modeDepart && enEquipes(c) && C.problemeEquipes(c);
  const bat = c.mode === 'battle';
  $('#depCouleur').innerHTML = bat
    ? `<span class="pt blanc"></span><span>⚔️ En <b>Battle royale</b>, toutes les bornes de parcours doivent être <b>blanches</b>.
      Une borne pas blanche n’est pas en Battle royale :</span><button class="petit" data-sync="1">🔄 Synchroniser les bornes</button>`
    : `<span class="pt bleu"></span><span>Les bornes de parcours doivent être <b>bleues</b>.
      Sinon :</span><button class="petit" data-sync="1">🔄 Synchroniser les bornes</button>`;
  $('#depChoix').innerHTML = choixLibre ? `<span class="choix-depart">${[['groupe', '🚦 Tous ensemble'], ['individuel', '🏃 Chacun son tour']]
    .map(([k, t]) => `<button class="${modeDepart === k ? 'actif' : ''}" data-choix="${k}">${t}</button>`).join('')}</span>` : '';
  const prets = c.joueurs.filter((j) => c.prets?.[j.numero] && c.prets[j.numero] === j.depart);
  const manquent = c.joueurs.filter((j) => !prets.includes(j));
  const tousPrets = c.joueurs.length > 0 && !manquent.length;
  $('#depQui').innerHTML = c.fin
    ? '🏁 <b>Course terminée.</b> On en refait une ? Chacun repose son bracelet sur la <b>borne principale ★</b>, puis <b>TOP DÉPART</b>.'
    : pb
    ? `<span class="dep-pb">⚠️ <b>Équipes pas prêtes</b> : ${pb}.</span><br><small>Change les couleurs dans la liste des joueurs (ou mets tout le monde « sans équipe » pour un départ individuel).</small>`
    : modeDepart === 'groupe' && !c.departGroupe
    ? `<div class="etapes">
        <div class="etape ${tousPrets ? 'faite' : ''}"><b class="num">1</b><div>Chacun pose son bracelet sur la <b>borne principale ★</b>
          <div class="prets">✅ Prêts : <b>${prets.length} / ${c.joueurs.length}</b>${manquent.length && manquent.length <= 8 ? ` · il manque ${manquent.map((j) => esc(j.nom)).join(', ')}` : ''}</div></div></div>
        <div class="etape ${tousPrets ? 'active' : ''}"><b class="num">2</b><div>Tout le monde est prêt ? <b>TOP DÉPART</b> : 3, 2, 1… <b>GO !</b> 🚀</div></div></div>`
    : modeDepart === 'groupe'
    ? '🚦 <b>Départ tous ensemble</b> : c’est parti ! Un retardataire pose son bracelet sur la borne principale pour partir.'
    : `<p>🏃 <b>Chacun son tour</b> : chacun part quand il pose son bracelet sur la <b>borne principale ★</b>.</p>`;
  $('#btnTopDepart').classList.toggle('pulse', tousPrets && !c.departGroupe);
  $('#btnTopDepart').classList.toggle('bloque', !prets.length && !c.departGroupe);   // aucun bracelet posé : pas de TOP
  $('#btnTopDepart').textContent = c.departGroupe ? 'TOP DÉPART' : tousPrets ? '🚀 TOP DÉPART !' : `TOP DÉPART${prets.length ? ` (${manquent.length} pas prêt${manquent.length > 1 ? 's' : ''})` : ''}`;
  // top donné : plus de bouton TOP DÉPART ni de consigne « avant le top » (09/12/2026) ; il revient après remise à zéro
  const topDonne = !!c.departGroupe && !c.fin;
  $('#btnTopDepart').hidden = topDonne;
  $('#depVerrou').hidden = !c.modeDepart || !!c.fin;
  $('#depVerrou').textContent = `🔒 Course lancée : ${JEUX[c.mode]?.titre || ''}, ${c.modeDepart === 'groupe' ? 'départ tous ensemble' : 'départ chacun son tour'}. Pour changer, remets tout à zéro.`;
  $('#depIndividuel').hidden = modeDepart !== 'individuel';
  $('#depGroupe').hidden = modeDepart !== 'groupe';
  $('#depTop').textContent = c.departGroupe ? `Top donné à ${heureLocale(c.departGroupe)}` : '';
  $('#depTop').className = 'message ' + (c.departGroupe ? 'ok' : '');
  // 2 manches (09/12/2026) : un seul gros bouton, au même endroit : TOP DÉPART, puis TOP 2e MANCHE à la mi-temps
  if (C.deuxManches(c) && c.modeDepart && !c.fin) {
    const partis2 = c.joueurs.filter((j) => j.depart), revenus = partis2.filter((j) => c.miTemps?.[j.numero]);
    const prets2 = pretsManche2(c), tous = partis2.length > 0 && prets2.length === partis2.length;
    const manquent2 = partis2.filter((j) => !prets2.includes(j));
    if (phaseMiTemps(c)) {
      $('#depQui').innerHTML = `<p>⏸️ <b>Mi-temps</b> : ${revenus.length} / ${partis2.length} revenu${revenus.length > 1 ? 's' : ''}. Recache les bornes à d’autres endroits.</p>
        <div class="etapes">
        <div class="etape ${tous ? 'faite' : ''}"><b class="num">1</b><div>Chacun repose son bracelet sur la <b>borne principale ★</b>
          <div class="prets">✅ Prêts pour la 2e manche : <b>${prets2.length} / ${partis2.length}</b>${manquent2.length && manquent2.length <= 8 ? ` · il manque ${manquent2.map((j) => esc(j.nom)).join(', ')}` : ''}</div></div></div>
        <div class="etape ${tous ? 'active' : ''}"><b class="num">2</b><div>Tout le monde est prêt ? <b>TOP 2e MANCHE</b> : 3, 2, 1… <b>GO !</b> 🚀</div></div></div>`;
      $('#btnTopDepart').hidden = false;
      $('#btnTopDepart').classList.toggle('pulse', tous);
      $('#btnTopDepart').classList.toggle('bloque', !prets2.length);
      $('#btnTopDepart').textContent = tous ? '🚀 TOP 2e MANCHE !' : `TOP 2e MANCHE${prets2.length ? ` (${manquent2.length} pas prêt${manquent2.length > 1 ? 's' : ''})` : ''}`;
      $('#depGroupe').hidden = false; $('#depIndividuel').hidden = true;
      $('#depTop').textContent = '';                                  // le « GO ! » de la manche 1 n'a plus lieu d'être
      if (/^GO/.test($('#depMessage').textContent)) message('#depMessage', '', '');
    } else if (c.departManche2) {
      $('#depQui').innerHTML = '🚦 <b>2e manche</b> : c’est parti ! Un retardataire pose son bracelet sur la borne principale pour repartir.';
      $('#depTop').textContent = `Top 2e manche donné à ${heureLocale(c.departManche2)}`;
      $('#depGroupe').hidden = false; $('#depIndividuel').hidden = true;
    } else if (c.departGroupe || c.modeDepart === 'individuel') {
      $('#depQui').innerHTML = '⏱️ <b>Manche 1 en cours.</b> À la mi-temps, chacun pose son bracelet à l’<b>arrivée</b> 🏁, puis on revient ici pour la 2e manche.';
    }
  }
  const btnTop = $('#btnTopDepart');
  btnTop.dataset.tip = !btnTop.classList.contains('bloque') ? ''
    : !c.joueurs.length ? 'Inscris d’abord des joueurs (onglet Inscription) ✏️'
    : phaseMiTemps(c) ? 'Pas encore possible : au moins un joueur doit reposer son bracelet sur la borne principale ★ pour la 2e manche'
    : 'Pas encore possible : au moins un joueur doit poser son bracelet sur la borne principale ★ (il est alors « prêt ✅ »)';
  btnTop.title = btnTop.dataset.tip; $('#depTip').textContent = btnTop.dataset.tip;
  const partis = c.joueurs.filter((j) => j.depart).length;
  const avantTop = modeDepart === 'groupe' && !c.departGroupe;
  $('#depCompte').textContent = `${avantTop ? 'prêts ' : ''}${partis} / ${c.joueurs.length}`;
  $('#depListe').innerHTML = !c.joueurs.length ? '<div class="vide">Inscris d’abord des joueurs.</div>'
    : `<div class="dep-liste">${c.joueurs.map((j) => ligneJoueurDepart(c, j)).join('')}</div>`;
}

// La course est finie : on en relance une (même joueurs, même jeu ; départs et arrivées effacés), après un simple « oui »
let nouvelleEnCours = null;
function nouvelleCourseApresFin() {
  nouvelleEnCours ||= demander({ illus: '🏁', titre: 'Nouvelle course ?', couleur: 'vert',
    texte: 'La course précédente est finie. On en relance une avec les mêmes joueurs.<br><small>Son classement sera effacé : montre-le avant sur l’écran géant 📺.</small>',
    oui: '🚀 Nouvelle course', non: 'Pas maintenant' }).then((oui) => {
    nouvelleEnCours = null;
    if (oui) { C.remettreAZero(course(), maintenant()); enregistrer(); derniereArrivee = null; toutRendre(); }
    return oui;
  });
  return nouvelleEnCours;
}

// l'assistant s'ouvre par-dessus le Départ : on reste dans l'onglet (03/12/2026)
$('#depCouleur').onclick = (e) => { if (e.target.closest('[data-sync]')) ouvrirHeure(); };

// couleur changée depuis Départ (avant le départ) : même chose que dans Inscription
$('#depListe').onclick = (e) => {
  const btn = e.target.closest('[data-action="equipe"]'); if (!btn) return;
  const c = course(); if (c.modeDepart) return;
  const j = C.joueur(c, Number(btn.closest('[data-num]').dataset.num));
  if ((j.equipe || '') === btn.dataset.eq) return;
  j.equipe = btn.dataset.eq;
  // déjà prêt avec l'ancienne couleur écrite sur son bracelet : il doit le reposer pour prendre la nouvelle
  if (c.prets?.[j.numero]) { delete c.prets[j.numero]; j.depart = 0; toast(`🎨 ${j.nom} change de couleur : il repose son bracelet sur la borne principale`, 5000); }
  enregistrer(); toutRendre();
};

$('#depChoix').onclick = (e) => {
  const b = e.target.closest('[data-choix]'); const c = course(); if (!b || !c || c.modeDepart) return;
  c.choixDepart = b.dataset.choix; enregistrer(); rendreDepart();
};

$('#btnTopDepart').onclick = async () => {
  const c = course();
  if (phaseMiTemps(c)) return topManche2();          // même bouton : TOP 2e MANCHE à la mi-temps
  if (c.fin && !await nouvelleCourseApresFin()) return;
  // 09/12/2026 : pas de TOP sans au moins un bracelet posé (on peut partir à un seul)
  if (!c.departGroupe && !c.joueurs.some((j) => c.prets?.[j.numero] && c.prets[j.numero] === j.depart)) {
    toast('✋ Pose d’abord au moins un bracelet sur la borne principale ★', 5000); return;
  }
  const pasPrets0 = c.departGroupe ? [] : c.joueurs.filter((j) => !(c.prets?.[j.numero] && c.prets[j.numero] === j.depart));
  if (pasPrets0.length && !await demander({ illus: '✋', titre: `${pasPrets0.length} joueur${pasPrets0.length > 1 ? 's' : ''} pas prêt${pasPrets0.length > 1 ? 's' : ''}`,
    texte: `${pasPrets0.map((j) => esc(j.nom)).join(', ')} n’${pasPrets0.length > 1 ? 'ont' : 'a'} pas posé son bracelet sur la borne principale.<br><small>On peut partir quand même : ${pasPrets0.length > 1 ? 'ils le poseront' : 'il le posera'} après le top.</small>`,
    oui: '🚀 Partir quand même', non: 'On attend' })) return;
  const pb = !c.modeDepart && C.problemeEquipes(c);
  if (pb) { message('#depMessage', `Équipes pas prêtes : ${pb}`, 'erreur'); return; }
  if (c.departGroupe && !await demander({ illus: '🚦', titre: 'Le top a déjà été donné', texte: `Top donné à <b>${heureLocale(c.departGroupe)}</b>. Le remplacer par maintenant ?`,
    oui: 'Oui, nouveau top', non: 'Non', danger: true })) return;
  await compteARebours();
  let t = maintenant();
  try { if (borne.connectee) t = (await borne.commande('heure')).heure ?? t; } catch (e) { /* heure de l'appareil */ }
  c.departGroupe = t; c.modeDepart = 'groupe'; enregistrer(); rendreDepart();
  message('#depMessage', `GO ! Top à ${heureLocale(t)}`, 'ok');
  // ceux qui n'ont pas posé leur bracelet avant le top : ils le posent maintenant pour partir
  const pasPrets = c.joueurs.filter((j) => !c.prets?.[j.numero]);
  if (pasPrets.length) toast(`⚠️ ${pasPrets.map((j) => j.nom).join(', ')} : pose ton bracelet sur la borne principale pour partir !`, 8000);
  ouvrirOnglet('arrivee');                               // 09/12/2026 : la course est lancée, on attend les arrivées
};

$('#depRaz').onclick = (e) => {
  const a = e.target.closest('[data-raz]')?.dataset.raz; if (!a) return;
  confirmerRaz = a === 'demander';
  if (a === 'oui') {
    C.remettreAZero(course(), maintenant()); enregistrer();
    derniereArrivee = null;
    message('#depMessage', '', ''); toutRendre();
    toast('Tout est remis à zéro : chacun repose son bracelet au départ');
  }
  rendreDepart();
};

// 3, 2, 1, GO ! en plein écran (le top est pris au GO)
async function compteARebours() {
  canalDepart?.postMessage({ cmd: 'rebours' });          // écran géant du départ : 3, 2, 1, GO ! en même temps
  const r = $('#rebours'), span = r.querySelector('span');
  r.hidden = false;
  for (const t of ['3', '2', '1', 'GO !']) {
    span.textContent = t; span.className = t.startsWith('GO') ? 'go' : '';
    span.style.animation = 'none'; void span.offsetWidth; span.style.animation = '';
    if (borne.connectee) borne.commande('bip', { type: 'ok' }).catch(() => {});
    if (!t.startsWith('GO')) await new Promise((ok) => setTimeout(ok, 1000));
  }
  setTimeout(() => { r.hidden = true; }, 900);
}

let departEnCours = false;
async function badgeDepart(b) {
  const pose = maintenant();   // heure de pose (si c'est en fait une arrivée, on compte celle-là, pas le clic)
  const c = course();
  if (departEnCours) return;
  // 09/12/2026 : bracelet pas inscrit (vierge, autre course, joueur supprimé) : petite bulle en bas
  const inconnu = () => { message('#depMessage', '', ''); toast(texteBraceletInconnu(c, b), 6000); };
  const j = joueurDuBracelet(c, b);
  if (!j) {
    const k = joueurAbime(c, b);
    if (!k) return inconnu();
    departEnCours = true;
    const nb = await reparerBracelet(c, k, b).finally(() => { departEnCours = false; });
    return nb ? badgeDepart(nb) : undefined;
  }
  if (enManche2(c, j, b)) return badgeDepartManche2(c, j, b, pose);
  // course finie (tout le monde arrivé ou arrêtée) : poser un bracelet au départ lance une nouvelle course
  if (c.fin) { if (!await nouvelleCourseApresFin()) return; }
  // Groupé AVANT le top : le joueur est « prêt » (heure de pose écrite, le chrono partira du top).
  // Groupé APRÈS le top : retardataire, son départ est l'heure du top.
  const heure = modeDepart === 'groupe' ? c.departGroupe : null;
  c.prets ||= {};
  if (modeDepart === 'groupe' && b.depart && c.prets[j.numero] === b.depart) {
    message('#depMessage', heure ? `${j.nom} est déjà parti au top 🚀` : `${j.nom} est déjà prêt ✅`, 'info'); return;
  }
  if (j.depart && b.depart && (modeDepart === 'individuel' || b.depart === heure)) {
    const redonner = b.depart !== heure && await demander({ illus: '🏃', titre: `${j.nom} est déjà parti !`,
      texte: `Parti à <b>${heureLocale(b.depart)}</b> (${depuis(b.depart)}).<br>Il a fini ? Enregistre son arrivée. Lui redonner le départ efface les bornes qu’il a déjà pointées.`,
      autre: '🏁 Il est arrivé !', oui: '🔄 Redonner le départ', non: '👍 Garder son départ', danger: true });
    // arrivé : on enregistre l'arrivée (heure de maintenant) et on passe dans Arrivée & classement
    if (redonner === 'autre') { ouvrirOnglet('arrivee'); badgeArrivee(b, pose); return; }
    if (!redonner) { message('#depMessage', `${j.nom} est déjà parti (${heureLocale(b.depart)})`, 'info'); return; }
  }
  if (c.fin) { message('#depMessage', 'La course est arrêtée : « Tout remettre à zéro » pour en refaire une', 'erreur'); return; }
  const pb = !c.modeDepart && enEquipes(c) && C.problemeEquipes(c);
  if (pb) { message('#depMessage', `Équipes pas prêtes : ${pb}. Change les couleurs dans Inscription`, 'erreur'); return; }
  if (c.mode === 'battle' && !C.numeroEquipe(j.equipe)) {
    message('#depMessage', `${j.nom} n’a pas d’équipe : choisis sa couleur dans Inscription`, 'erreur'); return;
  }
  departEnCours = true;
  try {
    // l'équipe est réécrite au départ (elle a pu changer depuis l'inscription)
    // uid : la borne n'écrit que sur CE bracelet (fw 1.1.1) ; un autre posé entre-temps est refusé (09/12/2026)
    const r = await borne.surBadge('depart', { ...(heure ? { heure } : {}), joueur: C.numeroBracelet(j), uid: b.uid }, 5000);
    if (r.badge.uid !== b.uid) {
      // firmware plus ancien : il a écrit sur un autre bracelet. On ne l'enregistre pas, et on prévient.
      message('#depMessage', '', '');
      toast(`⚠️ Un autre bracelet a été posé trop vite : il porte maintenant le nom de ${j.nom}. Réinscris-le dans Inscription.`, 9000);
      return;
    }
    for (const k of c.joueurs) if (k !== j && k.uid === r.badge.uid) k.uid = null;   // un bracelet = un seul joueur
    j.depart = r.badge.depart; j.uid = r.badge.uid; delete c.arrivees[j.numero];
    if (modeDepart === 'groupe' && !heure) c.prets[j.numero] = j.depart; else delete c.prets[j.numero];
    c.modeDepart ||= modeDepart;
    ignorerEcho(j.uid);
    enregistrer();
    message('#depMessage', modeDepart === 'groupe' && !heure ? `✅ ${j.nom} est prêt !` : `🚀 C'est parti, ${j.nom} !`, 'ok');
    canalDepart?.postMessage({ cmd: 'badge', numero: j.numero, nom: j.nom, pret: modeDepart === 'groupe' && !heure });
    if (modeDepart === 'groupe' && !heure) annonce({ illus: '✅', titre: `${j.nom} est prêt !`, texte: 'Attends le TOP départ…', duree: 3 });
    else annonce({ illus: '🚀', titre: `C’est parti, ${j.nom} !`, texte: 'Trouve toutes les bornes, et reviens poser ton bracelet ici 🏁' });
  } catch (e) {
    if (/autre bracelet/.test(e.message)) { message('#depMessage', '', ''); toast(`✋ Ce n’est pas le bracelet de ${j.nom} : un bracelet à la fois, et garde-le posé jusqu’au bip !`, 6000); }
    else message('#depMessage', erreurBorne(e), 'erreur');
  } finally { departEnCours = false; rendreDepart(); }
}

// 2 manches : bracelet posé au Départ pendant la mi-temps (ou après le TOP 2, retardataire). S'il revient de la
// manche 1 sans être passé à l'Arrivée, sa mi-temps est notée d'abord (le bracelet a encore ses pointages).
// Puis nouveau départ écrit (le bracelet est vidé) : prêt avant le TOP 2, ou parti au TOP 2 après.
async function badgeDepartManche2(c, j, b, pose) {
  const top = c.departManche2 || null;
  if (b.depart && c.prets2?.[j.numero] === b.depart) { message('#depMessage', `${j.nom} est déjà prêt pour la 2e manche ✅`, 'info'); return; }
  if (top && b.depart === top) { message('#depMessage', `${j.nom} est déjà parti au top 🚀`, 'info'); return; }
  if (!c.miTemps?.[j.numero] || c.miTemps[j.numero].depart === b.depart) {
    if (b.depart && b.depart === j.depart) noterMiTemps(c, j, b, pose);
  }
  if (!c.miTemps?.[j.numero]) { message('#depMessage', `${j.nom} : ce bracelet n’a pas fait la 1re manche`, 'erreur'); return; }
  departEnCours = true;
  try {
    const r = await borne.surBadge('depart', { ...(top ? { heure: top } : {}), joueur: C.numeroBracelet(j), uid: b.uid }, 5000);
    if (r.badge.uid !== b.uid) { toast('⚠️ Un autre bracelet a été posé trop vite : recommence avec un seul bracelet', 7000); return; }
    j.depart = r.badge.depart; j.uid = r.badge.uid; delete c.arrivees[j.numero];
    c.prets2 ||= {};
    if (!top) c.prets2[j.numero] = j.depart; else delete c.prets2[j.numero];
    ignorerEcho(j.uid); enregistrer();
    message('#depMessage', top ? `🚀 C'est parti pour la 2e manche, ${j.nom} !` : `✅ ${j.nom} est prêt pour la 2e manche !`, 'ok');
    canalDepart?.postMessage({ cmd: 'badge', numero: j.numero, nom: j.nom, pret: !top });
    if (!top) annonce({ illus: '✅', titre: `${j.nom} est prêt !`, texte: 'Attends le TOP de la 2e manche…', duree: 3 });
    else annonce({ illus: '🚀', titre: `C’est parti, ${j.nom} !`, texte: 'Les bornes dans l’ordre de la 2e manche, et reviens poser ton bracelet 🏁' });
  } catch (e) {
    if (/autre bracelet/.test(e.message)) toast(`✋ Ce n’est pas le bracelet de ${j.nom} : un bracelet à la fois, et garde-le posé jusqu’au bip !`, 6000);
    else message('#depMessage', erreurBorne(e), 'erreur');
  } finally { departEnCours = false; toutRendre(); }
}

// « parti depuis… » avance tout seul tant que l'onglet Départ est ouvert
setInterval(() => { if (ongletActif === 'depart') rendreDepart(); }, 20000);

// ---------------------------------------------------------------- ARRIVÉE
let derniereArrivee = null;
function badgeArrivee(b, heure) {
  const c = course();
  const refus = (t) => { $('#arrResultat').className = 'resultat refus'; $('#arrResultat').innerHTML = `<div class="medaille">✋</div><div class="nom">${esc(t)}</div>`; };
  const j = joueurDuBracelet(c, b);
  if (!j) return refus(texteBraceletInconnu(c, b).replace('❓ ', ''));
  // le départ est écrit SUR le bracelet quand on le pose au Départ : sans ça, les bornes le refusent aussi (rouge)
  if (!b.depart) return refus(`${j.nom} n’a pas posé son bracelet au Départ !`);
  if (c.mode !== 'battle' && c.remiseAZero && b.depart < c.remiseAZero) return refus(`${j.nom} n’est pas reparti depuis la remise à zéro !`);
  // 2 manches : bracelet encore de la manche 1 (même départ, ou pas encore de mi-temps) = mi-temps
  if (C.deuxManches(c) && !c.fin) {
    const mi = c.miTemps?.[j.numero];
    if (!c.departManche2 && c.prets2?.[j.numero] === b.depart) return refus(`${j.nom} : bracelet prêt pour la 2e manche, attends le TOP !`);
    if (!mi || mi.depart === b.depart) return badgeMiTemps(c, j, b, heure);
  }
  const deja = c.arrivees[j.numero];
  const nouvelle = !deja || deja.depart !== b.depart;   // vraie arrivée (pas un bracelet reposé) : annoncée sur l'écran géant
  // Même départ et déjà enregistré : on réaffiche sans changer le temps (bracelet reposé par erreur).
  if (!deja || deja.depart !== b.depart || b.pointages.length > deja.pointages.length) {
    c.arrivees[j.numero] = { heure: deja && deja.depart === b.depart ? deja.heure : (heure ?? maintenant()), depart: b.depart, pointages: b.pointages };
    // Nouvelles bornes pointées après une première arrivée : on garde la 1re heure d'arrivée.
  }
  j.depart = b.depart; j.uid = b.uid;
  // battle : bracelet bien rempli (61 pointages max) : pour la partie suivante, il faudra le reposer au Départ (ça le vide)
  if (c.mode === 'battle' && b.pointages.length > 35 && c.prets) delete c.prets[j.numero];
  enregistrer();
  derniereArrivee = j.numero;
  afficherArrivee(c, j);
  if (nouvelle) {
    const t = c.mode !== 'battle' ? C.resultat(c, c.arrivees[j.numero], j.numero).temps : null;
    canalEcran?.postMessage({ cmd: 'arrivee', numero: j.numero, nom: j.nom, temps: t != null ? C.formatTemps(t) : '' });
  }
  // tout le monde est rentré : la course s'arrête toute seule (plus besoin de « Arrêter la course »)
  if (!c.fin && c.joueurs.length && c.joueurs.every((x) => c.arrivees[x.numero])) {
    C.arreter(c, maintenant()); enregistrer(); toutRendre();
    toast('🏁 Tout le monde est arrivé : la course est terminée !', 6000);
  }
  rendreArrivee();
}

// Note la mi-temps d'un joueur (bracelet de la manche 1 lu). Rend true si c'est un nouveau retour.
function noterMiTemps(c, j, b, heure) {
  c.miTemps ||= {};
  const deja = c.miTemps[j.numero], meme = deja && deja.depart === b.depart;
  // même bracelet reposé sans nouvelle borne : on garde la 1re heure ; avec plus de bornes, c'est son vrai retour
  // (ex. bracelet posé par erreur à l'Arrivée juste après le GO)
  const plus = !meme || b.pointages.length > deja.pointages.length;
  c.miTemps[j.numero] = plus ? { heure: heure ?? maintenant(), depart: b.depart, pointages: b.pointages } : deja;
  enregistrer();
  return plus;
}
function badgeMiTemps(c, j, b, heure) {
  const meme = !noterMiTemps(c, j, b, heure);
  delete c.arrivees[j.numero];
  j.depart = b.depart; j.uid = b.uid;
  enregistrer();
  derniereArrivee = j.numero;
  afficherMiTemps(c, j);
  const t = C.resultatManche1(c, c.miTemps[j.numero], j.numero).temps;
  if (!meme) canalEcran?.postMessage({ cmd: 'arrivee', numero: j.numero, nom: j.nom, temps: t != null ? C.formatTemps(t) : '', mi: true, repars: !!c.departManche2 });
  const partis = c.joueurs.filter((x) => x.depart);
  if (!meme && !c.departManche2 && partis.every((x) => c.miTemps[x.numero])) {
    annonce({ illus: '⏸️', titre: 'Mi-temps !', couleur: 'orange', duree: 8,
      texte: 'Tout le monde est revenu. Recache les bornes à d’autres endroits. Ensuite, dans <b>Départ</b> : chacun repose son bracelet, puis <b>TOP 2e MANCHE</b> 🚦' });
  }
  toutRendre();
}
// 2 manches : résultat de la manche 1, affiché quand le joueur pose son bracelet à la mi-temps
function afficherMiTemps(c, j) {
  const m = C.resultatManche1(c, c.miTemps[j.numero], j.numero);
  const orient = c.mode === 'orient2';
  const bornes = orient ? bornesOrientation(c.bornes, m.parBorne)
    : m.ordre.map((n, i) => `<span class="borne ${i < m.ordreOk ? 'ok' : 'manque'}" style="animation-delay:${i * 70}ms">${n}</span>`).join('');
  const nb = orient ? 0 : m.ordre.length - m.ordreOk;
  const e = $('#arrResultat');
  e.className = 'resultat ' + (nb ? 'incomplet' : 'bon');
  e.innerHTML = `<div class="medaille">⏸️</div><div class="joueur">${avatar(j, 64)}<div class="nom">${esc(j.nom)}</div></div>
    <div class="rang">Manche 1</div>${orient ? `<div class="temps">${m.points} pts</div><div class="aide">⏱️ ${C.formatTemps(m.temps)} · les points peuvent encore changer : d’autres n’ont peut-être pas fini</div>` : `<div class="temps">${C.formatTemps(m.temps)}</div>`}
    <div class="bornes">${bornes}</div>
    <div class="rang">${nb ? `Il manque ${nb} borne${nb > 1 ? 's' : ''}… ` : ''}${c.departManche2 ? '🚀 La 2e manche a commencé : va vite poser ton bracelet au Départ !' : 'Mi-temps ! Attends la 2e manche'}</div>`;
}

// Orientation : chaque borne avec la médaille du joueur (🥇 = premier à la trouver) et ses points
function bornesOrientation(bornes, parBorne, decal = 0) {
  return bornes.map((n, i) => { const pb = parBorne?.[n];
    return `<span class="borne ${pb ? 'ok' : 'manque'}" style="animation-delay:${(i + decal) * 70}ms" ${pb ? `title="${pb.rang}e à la trouver : ${pb.points} pts"` : ''}>${n}${pb ? `<small>${MEDAILLES[pb.rang] || ''}+${pb.points}</small>` : ''}</span>`; }).join('');
}
function afficherArrivee(c, j, fete = true) {
  if (c.mode === 'battle') return afficherArriveeBattle(c, j);
  const a = c.arrivees[j.numero];
  const r = C.resultat(c, a, j.numero);
  const ligne = C.classement(c).find((l) => l.joueur === j);
  // en orientation, chaque borne trouvée montre le rang du joueur sur cette borne (🥇 = premier à la trouver) et ses points
  const deux = c.mode === 'manches';
  const liste = c.mode === 'impose' || deux ? r.ordre : c.bornes;
  const bornes = c.mode === 'marathon' ? ''
    : c.mode === 'orient2' ? `${bornesOrientation(c.bornes, r.parBorne1)}<span class="sep-manche">⏸️</span>${bornesOrientation(c.bornes, r.parBorne2, c.bornes.length)}`
    : liste.map((n, i) => { const pb = r.parBorne?.[n];
    const ok = deux ? r.okOrdre[i] : c.mode === 'impose' ? i < r.ordreOk : r.bornesOk.includes(n);
    return `${deux && i === liste.length / 2 ? '<span class="sep-manche">⏸️</span>' : ''}<span class="borne ${ok ? 'ok' : 'manque'}" style="animation-delay:${i * 70}ms" ${pb ? `title="${pb.rang}e à la trouver : ${pb.points} pts"` : ''}>${n}${pb ? `<small>${MEDAILLES[pb.rang] || ''}+${pb.points}</small>` : ''}</span>`; }).join('');
  const score = c.mode === 'score' ? `<div class="rang">${r.points} points = <b>${r.total}</b></div>`
    : c.mode === 'orient2' ? `<div class="rang">Manche 1 : ${r.points1} + Manche 2 : ${r.points2} = <b>${r.total} points</b></div>`
    : c.mode === 'marathon' ? `<div class="rang">🏃 ${r.bornesVues} borne${r.bornesVues > 1 ? 's' : ''}${r.doubles ? ` − ${r.doubles} fois la même` : ''} = <b>${r.total} point${Math.abs(r.total) > 1 ? 's' : ''}</b></div>` : '';
  const remarques = [...r.erreurs, r.falsifies ? `${r.falsifies} pointage(s) non reconnu(s)` : ''].filter(Boolean);
  const e = $('#arrResultat');
  e.className = 'resultat ' + (ligne?.complet ? 'bon' : 'incomplet');
  const medaille = ligne?.rang ? (MEDAILLES[ligne.rang] || '⭐') : '💪';
  const nb = c.mode === 'marathon' || c.mode === 'orient2' ? 0 : c.mode === 'impose' || deux ? r.ordre.length - r.ordreOk : r.manquantes.length;
  e.innerHTML = `<div class="medaille">${medaille}</div><div class="joueur">${avatar(j, 64)}<div class="nom">${esc(j.nom)}</div></div>
    <div class="temps">${C.formatTemps(r.temps)}</div>${score}
    ${deux || c.mode === 'orient2' ? `<div class="aide">Manche 1 : ${C.formatTemps(r.temps1)} · Manche 2 : ${C.formatTemps(r.temps2)}</div>` : ''}
    <div class="bornes">${bornes}</div>
    <div class="rang">${ligne?.rang ? `${({ 1: '🥇 ', 2: '🥈 ', 3: '🥉 ' })[ligne.rang] || ''}${ligne.rang}${ligne.rang === 1 ? 'er' : 'e'} !` : nb ? `Il manque ${nb} borne${nb > 1 ? 's' : ''}… presque !` : 'Bien joué !'}</div>
    ${remarques.length ? `<div class="aide">${esc(remarques.join(' · '))}</div>` : ''}`;
  if (fete && ligne?.complet) confettis(e);
}

function rendreArrivee() {
  const c = course(); if (!c) return;
  rendreClassement();
  if (derniereArrivee !== null && !c.arrivees[derniereArrivee] && !c.miTemps?.[derniereArrivee]) derniereArrivee = null;
  if (derniereArrivee === null) { $('#arrResultat').className = 'resultat vide'; $('#arrResultat').innerHTML = '<div class="grosico">🏁</div>Pose ton bracelet sur la borne !'; }
}

// ---------------------------------------------------------------- ARRÊTER LA COURSE
// Les chronos s'arrêtent (course.fin) ; on peut encore lire les bracelets à l'arrivée, mais ce qui a été fait après
// l'arrêt ne compte plus. Plus de départs. « Tout remettre à zéro » dans Départ pour une nouvelle course.
const finOuMaintenant = (c) => Math.min(maintenant(), c.fin || Infinity);
$('#btnArreter').onclick = async () => {
  const c = course(); if (!c || c.fin) return;
  const dehors = c.joueurs.filter((j) => j.depart && !c.arrivees[j.numero]).length;
  if (!await demander({ illus: '⏹️', titre: 'Arrêter la course ?', couleur: 'rouge', danger: true,
    texte: `Tous les chronos s’arrêtent maintenant.${dehors ? `<br><b>${dehors} joueur${dehors > 1 ? 's' : ''}</b> encore dehors : ce qu’ils feront après ne comptera plus (ils peuvent quand même poser leur bracelet ici).` : ''}`,
    oui: '⏹️ Oui, arrêter', non: 'Non, on continue' })) return;
  C.arreter(c, maintenant()); enregistrer(); toutRendre();
  toast('⏹️ Course arrêtée : chronos stoppés. Mon kit et Inscription sont de nouveau ouverts', 6000);
};
// Battle royale lancée : le temps de jeu défile en haut ; à 0, la partie s'arrête toute seule
function rendreChronoJeu() {
  const c = course(), el = $('#chronoJeu'); if (!c || !el) return;
  const fin = (c.mode === 'battle' || c.mode === 'marathon') && c.departGroupe && !c.fin ? c.departGroupe + (c.limiteMin || 5) * 60 : 0;
  el.hidden = !fin;
  const grand = $('#depChrono'); grand.hidden = !fin;
  if (!fin) return;
  const reste = fin - maintenant();
  if (reste <= 0) {
    C.arreter(c, fin); enregistrer(); toutRendre();
    if (c.sonFin !== false && reste > -5) sonnerieFin();   // pas de sonnerie si l'appli est rouverte bien après la fin
    if (c.mode === 'marathon') toast('⏰ Temps écoulé ! Tout le monde revient poser son bracelet à l’arrivée 🏁', 9000);
    else { toast('⏰ Temps écoulé ! Les bornes gardent leur couleur : va les voir et touche leurs couleurs dans le classement 🎨', 9000); vueClassement = 'equipes'; }
    ouvrirOnglet('arrivee');
    return;
  }
  const mmss = `${String(Math.floor(reste / 60)).padStart(2, '0')}:${String(reste % 60).padStart(2, '0')}`;
  el.textContent = `⏳ ${mmss}`;
  el.classList.toggle('presque', reste <= 60);
  grand.innerHTML = `<small>⏳ Temps de jeu restant</small>${mmss}`;
  grand.classList.toggle('presque', reste <= 60);
}
setInterval(rendreChronoJeu, 1000);
// Sonnerie de fin : 3 bips puis une longue note, joués par l'appareil (Web Audio, rien à télécharger).
// Le navigateur n'autorise le son qu'après un geste : le contexte est créé / réveillé au premier clic.
let audio = null;
document.addEventListener('pointerdown', () => {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) { /* pas de son */ }
  sonsEcran.pret();
}, true);
// 14/12/2026 : bruitages du podium. L'écran géant les joue lui-même s'il a le droit ; sinon (pas encore de clic dans sa
// fenêtre) il demande à l'appli, qui est sur le même PC : le son sort des mêmes haut-parleurs.
const sonsEcran = creerSons();
canalEcran?.addEventListener('message', (e) => { if (e.data?.cmd === 'son') sonsEcran.jouer(e.data.nom, e.data.arg); });
function sonnerieFin() {
  if (!audio) return;
  const t0 = audio.currentTime + 0.05;
  const note = (f, debut, duree, vol = 0.35) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square'; o.frequency.value = f;
    g.gain.setValueAtTime(vol, t0 + debut); g.gain.exponentialRampToValueAtTime(0.001, t0 + debut + duree);
    o.connect(g).connect(audio.destination); o.start(t0 + debut); o.stop(t0 + debut + duree);
  };
  [0, 0.35, 0.7].forEach((d) => note(880, d, 0.22));
  note(587, 1.05, 1.6, 0.4); note(880, 1.05, 1.6, 0.2);
}
function rendreArret() {
  const c = course(); if (!c) return;
  rendreChronoJeu();
  $('#btnArreter').hidden = !c.modeDepart || !!c.fin;
  $('#arrArretee').hidden = true;     // 09/12/2026 : plus de « Course arrêtée à … » en haut à droite (inutile)
  if (c.fin) $('#arrArretee').textContent = `⏹️ Course arrêtée à ${heureLocale(c.fin)}`;
}

// ---------------------------------------------------------------- ÉCRAN GÉANT
// Une seconde fenêtre (ecran.html) à glisser sur le vidéoprojecteur : attente animée, puis « Voir les résultats » :
// 3, 2, 1 et le classement du dernier au premier. Elle lit les mêmes données (localStorage) ; on la pilote d'ici.
// Écran géant du DÉPART (09/12/2026) : ecran.html?vue=depart, piloté par le canal « larace-depart »
$('#btnEcranDepart').onclick = () => $('#btnEcran').onclick();   // 09/12/2026 : un seul écran géant (il suit la course)
let fenetreEcran = null;
$('#btnEcran').onclick = () => {
  // déjà ouverte : on la remet au début (écran d'attente animé), prête pour « Voir les résultats »
  if (fenetreEcran && !fenetreEcran.closed) { canalEcran?.postMessage({ cmd: 'attente' }); fenetreEcran.focus(); toast('📺 L’écran géant est déjà ouvert'); return; }
  fenetreEcran = window.open('ecran.html', 'larace-ecran', 'popup,width=1280,height=720');
  if (!fenetreEcran) { toast('Chrome a bloqué la fenêtre : autorise les fenêtres pop-up pour cette page'); return; }
  $('#btnReveler').hidden = false;
};
$('#btnReveler').onclick = () => {
  if (!fenetreEcran || fenetreEcran.closed) { $('#btnReveler').hidden = true; toast('Ouvre d’abord l’écran géant'); return; }
  canalEcran?.postMessage({ cmd: 'reveler' });
  toast('🏆 Résultats lancés sur l’écran géant');
};

// ---------------------------------------------------------------- CLASSEMENT
let vueClassement = 'joueurs';
$$('#claVue button').forEach((b) => { b.onclick = () => { vueClassement = b.dataset.vue; rendreClassement(); }; });
// ---- Battle royale : captures du joueur ; classement des équipes et carte des bornes (à qui est chaque borne)
const equipeDe = (nom) => C.EQUIPES.find((e) => e.nom === nom);
function afficherArriveeBattle(c, j) {
  const bt = C.battle(c, finOuMaintenant(c)), eq = equipeDe(j.equipe), te = bt.equipes.find((e) => e.nom === j.equipe);
  const n = bt.parJoueur[j.numero] || 0;
  const e = $('#arrResultat');
  e.className = 'resultat bon';
  e.innerHTML = `<div class="medaille">${eq?.ico || '🏰'}</div><div class="joueur">${avatar(j, 64)}<div class="nom">${esc(j.nom)}</div></div>
    <div class="temps">${n} capture${n > 1 ? 's' : ''}</div>
    <div class="rang">${eq ? `Les ${eq.nom} tiennent ${te?.bornes.length || 0} borne${te?.bornes.length > 1 ? 's' : ''}${te?.rang === 1 ? ' : en tête ! 👑' : ''}` : 'Pas d’équipe'}</div>`;
}
function rendreClassementBattle(c) {
  const bt = C.battle(c, finOuMaintenant(c));
  const finie = maintenant() >= bt.debut + (c.limiteMin || 30) * 60;
  // Les bornes : on les TOUCHE pour mettre la couleur vue sur le terrain (la couleur de la borne fait foi)
  const cases = c.bornes.map((b) => { const e = C.EQUIPES.find((x) => x.n === bt.tenue[b]);
    return `<button class="bb ${e ? 'prise' : ''}" data-releve="${b}" style="${e ? `background:${e.couleur}` : ''}" title="${e ? e.nom : 'blanche'} : touche pour changer">${b}</button>`; }).join('');
  const quand = !bt.debut ? 'La partie n’a pas commencé.' : finie ? `Partie finie à ${heureLocale(bt.fin)}`
    : `⏳ Fin de la partie à ${heureLocale(bt.debut + (c.limiteMin || 30) * 60)}`;
  const releve = bt.releve
    ? '<p class="releve fait">✅ <b>Couleurs relevées</b> : chaque borne tenue rapporte <b>10 points</b> à son équipe. Une erreur ? Touche la borne.</p>'
    : `<p class="releve">🎨 <b>${finie ? 'À toi !' : 'À la fin :'}</b> va voir les bornes et <b>touche chacune ci-dessous</b> jusqu’à avoir sa couleur
       (blanche = personne). <small>En attendant, c’est une estimation d’après les bracelets.</small></p>`;
  const marche = (rang) => { const e = bt.equipes[rang - 1];
    return `<div class="marche p${rang} ${e ? '' : 'vide'}">${e ? `<div class="medaille">${e.ico}</div><div class="qui">${e.nom}</div>
      <div class="chrono">${e.points} pts</div>` : ''}<div class="bloc">${rang}</div></div>`; };
  $('#claPodium').innerHTML = `<p class="aide">${quand}</p>${releve}<div class="carte-bornes">${cases}</div>`
    + (bt.equipes.some((e) => e.bornes.length) ? `<div class="podium">${marche(2)}${marche(1)}${marche(3)}</div>` : '');
  if (vueClassement === 'equipes') {
    $('#claTableau').innerHTML = tableau(['Rang', 'Équipe', 'Bornes tenues', 'Points', 'Captures'], bt.equipes.map((e) =>
      `<tr><td class="num"><b>${MEDAILLES[e.rang] || e.rang}</b></td><td><span class="pastille-eq" style="background:${e.couleur}"></span><b>${e.nom}</b></td>
       <td>${e.bornes.join(', ') || '—'}</td><td class="num"><b>${e.points}</b></td><td class="num">${e.captures}</td></tr>`),
      'Aucune équipe.');
  } else {
    const lignes = c.joueurs.filter((j) => c.arrivees[j.numero]).sort((x, y) => (bt.parJoueur[y.numero] || 0) - (bt.parJoueur[x.numero] || 0))
      .map((j) => { const e = equipeDe(j.equipe); return `<tr class="cliquable ${j.numero === derniereArrivee ? 'surligne' : ''}" data-num="${j.numero}">
        <td>${nomJoueur(j)}</td><td>${e ? `<span class="pastille-eq" style="background:${e.couleur}"></span>${e.nom}` : '—'}</td>
        <td class="num">${bt.parJoueur[j.numero] || 0}</td></tr>`; });
    $('#claTableau').innerHTML = tableau(['Nom', 'Équipe', 'Captures (+1 pt bonus chacune)'], lignes, 'Personne n’a encore posé son bracelet.');
  }
}
// Relevé : chaque toucher passe la borne à la couleur suivante (blanche -> équipes en jeu -> blanche). Le 1er toucher
// part de l'estimation des bracelets : on ne corrige que ce qui diffère du terrain.
$('#claPodium').onclick = (e) => {
  const b = e.target.closest('[data-releve]'); const c = course(); if (!b || !c || c.mode !== 'battle') return;
  if (!c.releve || !Object.keys(c.releve).length) {
    const bt = C.battle(c, finOuMaintenant(c));
    c.releve = Object.fromEntries(c.bornes.map((n) => [n, bt.tenue[n] || 0]));
  }
  const tour = [0, ...C.EQUIPES.filter((x) => c.joueurs.some((j) => j.equipe === x.nom)).map((x) => x.n)];
  const n = Number(b.dataset.releve);
  c.releve[n] = tour[(tour.indexOf(c.releve[n] || 0) + 1) % tour.length];
  enregistrer(); rendreClassement();
};
function rendreClassement() {
  const c = course(); if (!c) return;
  // « Joueurs / Équipes » seulement s'il y a des équipes (battle, ou joueurs inscrits dans une équipe)
  const equipes = c.mode === 'battle' || c.joueurs.some((j) => j.equipe);
  $('#claVue').hidden = !equipes;
  if (!equipes) vueClassement = 'joueurs';
  $$('#claVue button').forEach((b) => b.classList.toggle('actif', b.dataset.vue === vueClassement));
  if (c.mode === 'battle') return rendreClassementBattle(c);
  if (C.deuxManches(c) && !c.departManche2 && !Object.keys(c.arrivees).length) return rendreClassementMiTemps(c);
  const score = C.aPoints(c);
  if (vueClassement === 'equipes') {
    $('#claPodium').innerHTML = '';
    const eq = C.classementEquipes(c);
    $('#claTableau').innerHTML = tableau(['Rang', 'Équipe', 'Arrivés', score ? 'Score' : 'Temps cumulé'], eq.map((e, i) =>
      `<tr><td class="num">${i + 1}</td><td><b>${esc(e.equipe)}</b></td><td class="num">${e.complets} / ${e.membres}</td>
       <td class="num">${score ? e.score : C.formatTemps(e.temps)}</td></tr>`), 'Aucune équipe arrivée.');
    return;
  }
  const cl = C.classement(c);
  const marche = (rang) => {
    const l = cl.find((x) => x.rang === rang);
    return `<div class="marche p${rang} ${l ? '' : 'vide'}">${l ? `<div class="medaille">${MEDAILLES[rang]}</div><div class="qui">${esc(l.joueur.nom)}</div>
      <div class="chrono">${score ? l.r.total + ' pts' : C.formatTemps(l.r.temps)}</div>` : ''}<div class="bloc">${rang}</div></div>`;
  };
  $('#claPodium').innerHTML = cl.some((l) => l.rang) ? `<div class="podium">${marche(2)}${marche(1)}${marche(3)}</div>` : '';
  const lignes = cl.map((l) => `<tr class="cliquable ${l.joueur.numero === derniereArrivee ? 'surligne' : ''}" data-num="${l.joueur.numero}"><td class="num"><b>${l.rang ? (MEDAILLES[l.rang] || l.rang) : 'NC'}</b></td><td>${nomJoueur(l.joueur)}</td>
    <td>${esc(l.joueur.equipe)}</td><td class="num">${C.formatTemps(l.r.temps)}</td>
    ${score ? `<td class="num">${l.r.total}</td>` : ''}
    <td>${c.mode === 'marathon' ? `<span class="etiquette ok">🏃 ${l.r.bornesVues}</span>${l.r.doubles ? `<span class="etiquette erreur">${l.r.doubles} fois la même</span>` : ''}`
      : l.r.manquantes.length ? `<span class="etiquette erreur">manque ${l.r.manquantes.join(', ')}</span>` : '<span class="etiquette ok">toutes</span>'}
        ${l.r.erreurs.map((x) => `<span class="etiquette erreur">${esc(x)}</span>`).join('')}</td></tr>`);
  $('#claTableau').innerHTML = tableau(['Rang', 'Nom', 'Équipe', 'Temps', ...(score ? ['Score'] : []), 'Bornes'], lignes, 'Personne n\'est encore arrivé.');
}
// 2 manches, avant le TOP 2e manche : les temps de la manche 1
function rendreClassementMiTemps(c) {
  $('#claPodium').innerHTML = '';
  const orient = c.mode === 'orient2';
  const lignes = c.joueurs.filter((j) => c.miTemps?.[j.numero]).map((j) => ({ j, m: C.resultatManche1(c, c.miTemps[j.numero], j.numero) }))
    .sort(orient ? (a, b) => (b.m.points - a.m.points) || ((a.m.temps ?? 1e9) - (b.m.temps ?? 1e9))
      : (a, b) => ((b.m.ordreOk === b.m.ordre.length) - (a.m.ordreOk === a.m.ordre.length)) || ((a.m.temps ?? 1e9) - (b.m.temps ?? 1e9)))
    .map(({ j, m }) => `<tr class="cliquable ${j.numero === derniereArrivee ? 'surligne' : ''}" data-num="${j.numero}"><td>${nomJoueur(j)}</td>
      <td>${esc(j.equipe)}</td><td class="num">${orient ? `${m.points} pts` : C.formatTemps(m.temps)}</td>
      <td>${orient ? `<span class="etiquette ok">${Object.keys(m.parBorne).length} borne${Object.keys(m.parBorne).length > 1 ? 's' : ''}</span>`
        : m.ordreOk === m.ordre.length ? '<span class="etiquette ok">toutes</span>' : `<span class="etiquette erreur">arrêté à la borne ${m.ordre[m.ordreOk]}</span>`}</td></tr>`);
  $('#claTableau').innerHTML = tableau(['⏸️ Mi-temps', 'Équipe', 'Manche 1', 'Bornes'], lignes, 'Personne n’est encore revenu à la mi-temps.');
}
// Toucher un joueur du classement : son résultat (bornes pointées / manquantes) s'affiche à gauche
$('#claTableau').onclick = (e) => {
  const tr = e.target.closest('tr[data-num]'); if (!tr) return;
  const c = course(), j = C.joueur(c, Number(tr.dataset.num)); if (!j) return;
  if (!c.arrivees[j.numero]) { if (!C.deuxManches(c) || !c.miTemps?.[j.numero]) return; derniereArrivee = j.numero; afficherMiTemps(c, j); rendreClassement(); return; }
  derniereArrivee = j.numero;
  afficherArrivee(c, j, false);
  rendreClassement();
  if (matchMedia('(max-width: 900px)').matches) $('#arrResultat').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
$('#btnExport').onclick = () => telecharger(`${course().nom}.csv`, '﻿' + C.versCSV(course()), 'text/csv');

function telecharger(nom, contenu, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([contenu], { type }));
  a.download = nom.replace(/[\\/:*?"<>|]/g, '_');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Comptes rendus laissés par les bornes sur le badge messager (pile) : mis dans « Mon kit »
function noterComptesRendus(b) {
  for (const r of b.bornes || []) {
    const k = Object.values(kit()).find((x) => x.role !== 'principale' && x.numero === r.numero);
    if (!k) continue;
    k.synchro = Date.now();                          // passée au bracelet de synchronisation : elle a l'heure
    k.pile_mv = r.pile_mv || 0; k.pile_date = Date.now();   // 0 = pas de pile (sur USB)
  }
  enregistrer(); rendreKit();
}

// ---------------------------------------------------------------- RÉGLAGES
// ---- Mise à jour du firmware (PC, Chrome) : la version publiée avec le site (web/firmware/version.json)
import('./maj.js').then((m) => m.versionDisponible()).then((v) => { majDispo = v; rendreMaj(); rendreKit(); }).catch(() => {});
// la mise à jour s'affiche dans la ligne de la borne, dans Mon kit
function rendreMaj() { rendreKit(); }
// la borne branchée peut-elle être mise à jour ? (PC, Chrome, version plus récente publiée)
function majPossible() {
  const i = borne.info;
  return !!(majDispo && borne.connectee && i && !simulateur && transportDisponible() === 'webserial' && (i.fw || 0) < majDispo.version);
}
async function lancerMaj() {
  if (majEnCours) return;
  let port = null;
  if (!borne.transport?.liberer) return;
  majEnCours = { p: 0.05, texte: 'Préparation…', id: borne.info?.id_carte };
  // le début (connexion à la carte) peut être long sans nouvelles : on part à 5 % et on avance tout seul,
  // de plus en plus lentement, sans jamais dépasser 30 % (l'écriture prend ensuite le relais)
  const pousse = setInterval(() => {
    if (!majEnCours || majEnCours.p >= 0.3) return;
    majEnCours.p += (0.3 - majEnCours.p) * 0.06; rendreMaj();
  }, 500);
  rendreMaj();
  try {
    const m = await import('./maj.js');
    m.journal('clic mise à jour, borne', borne.info);
    port = borne.liberer();
    await new Promise((ok) => setTimeout(ok, 200));
    m.journal('port passé à la mise à jour', `readable=${!!port?.readable} writable=${!!port?.writable}`);
    const v = await m.flasher(port, (p, texte) => {
      // écriture : de 20 à 100 % ; jamais en arrière
      const q = texte === 'Mise à jour…' ? 0.3 + 0.7 * p : majEnCours.p;
      majEnCours = { ...majEnCours, p: Math.max(majEnCours.p, q), texte }; rendreMaj();
    });
    clearInterval(pousse);
    majEnCours = { ...majEnCours, p: 1, texte: 'Redémarrage…' }; rendreMaj();
    await new Promise((ok) => setTimeout(ok, 3000));
    try {
      majEnCours = null;
      if (!(await connecterAuto(10))) throw new Error('pas reconnectée');
      // on vérifie la version réellement installée (l'outil peut signaler une erreur alors que tout est écrit)
      if (borne.info?.fw === v) toast(`Borne mise à jour (v${texteVersion(v)}) ✅`);
      else toast(`La mise à jour n’a pas pris (la borne est en v${texteVersion(borne.info?.fw || 0)}) : relance « 🔄 Mettre à jour »`, 8000);
    }
    catch (err) { majEnCours = null; toast(`Mise à jour faite (v${texteVersion(v)}) ✅ : reconnecte la borne pour vérifier`, 6000); }
  } catch (err) {
    clearInterval(pousse);
    console.error('[maj]', err);
    majEnCours = null;
    toast(`Mise à jour impossible : ${err.message || err}. Débranche la borne, rebranche-la et réessaie.`, 8000);
  }
  rendreMaj(); majEtat();
}


// ---------------------------------------------------------------- MON KIT
// La liste des bornes déjà paramétrées et « Ajouter une borne » (numéro suivant donné tout seul ; la toute
// première devient la principale). Toucher une borne : « En faire la borne principale » ou « Retirer du kit »
// (avec confirmation).
function jeton(k, petit = false) {
  const cls = `jeton ${petit ? 'petit ' : ''}${k.role === 'principale' ? 'principale' : k.numero ? '' : 'inconnu'}`;
  return `<div class="${cls}">${k.role === 'principale' ? '★' : k.numero || '?'}</div>`;
}
// Version du firmware : depuis 4.5.0, 451 = « 4.5.1 » ; avant : 41 = « 4.1 », et encore avant 2, 3, 4
// 07/12/2026 : nouvelle numérotation, 10001 = « 1.0.1 » (majeur·10000 + mineur·100 + correctif)
const texteVersion = (v) => (v >= 10000 ? `${Math.floor(v / 10000)}.${Math.floor(v / 100) % 100}.${v % 100}` : v >= 100 ? `${Math.floor(v / 100)}.${Math.floor(v / 10) % 10}.${v % 10}`
  : v >= 10 ? `${Math.floor(v / 10)}.${v % 10}` : `${v}`);
function pile(k) {
  if (!k.pile_date || !k.pile_mv) return '';             // pas encore de nouvelles du terrain : on n'affiche rien
  const mv = k.pile_mv;
  if (mv < 300) return '';                                // pas de pile (alimentée par l'USB) : on n'affiche rien
  return mv < 1100 ? `<span class="etiquette erreur">pile faible</span>` : `<span class="etiquette ok">pile OK</span>`;
}
// « firmware v1 » sous « branchée » (en orange s'il existe plus récent)
function firmware(fw) {
  if (!fw) return '';
  const vieux = majDispo && fw < majDispo.version;
  return `<small class="fw ${vieux ? 'vieux' : ''}">firmware v${texteVersion(fw)}${vieux ? ` → v${texteVersion(majDispo.version)} dispo` : ' ✓'}</small>`;
}
// « la tablette » / « l'ordinateur » / Bluetooth : selon l'appareil où tourne l'appli (09/12/2026)
function resteBranchee() {
  const t = transportDisponible();
  return t === 'bluetooth' ? 'Reste allumée près de toi' : `Reste branchée sur ${t === 'natif' ? 'la tablette' : 'l’ordinateur'}`;
}
function principale() { return Object.values(kit()).find((k) => k.role === 'principale') || null; }
function bornesParcours() { return Object.values(kit()).filter((k) => k.role !== 'principale').sort((a, b) => a.numero - b.numero); }
function prochainNumeroBorne() {
  const pris = new Set(bornesParcours().map((k) => k.numero));
  let n = 1; while (pris.has(n)) n++;
  return n;
}

// Mon kit (09/12/2026) : EN HAUT ce qui est branché, EN DESSOUS la liste du kit (dès que la principale a été vue).
let configEnCours = false;                               // une carte neuve est en train d'être réglée
function rendreKit() {
  const el = $('#kitListe'), haut = $('#kitBranchee'); if (!el || !haut) return;
  const p = principale(), bornes = bornesParcours();
  document.body.classList.toggle('maj-en-cours', !!majEnCours);
  const branchee = borne.connectee && borne.info?.id_carte;   // la carte branchée en ce moment
  haut.innerHTML = carteBranchee(p);
  // la liste : seulement quand la principale a été branchée (c'est elle qui la garde)
  const enKit = branchee && kit()[branchee];
  $('#kitCarte').hidden = !principaleVue && !enKit;
  $('#kitCompte').textContent = (p ? 1 : 0) + bornes.length;
  $('#kitCompte').hidden = !principaleVue;
  // « Ajouter une borne » (PC) : ouvre la liste de Chrome pour une carte jamais branchée ici ; les autres se connectent toutes seules
  $('#kitAjouter').hidden = transportDisponible() !== 'webserial' || !!simulateur || borne.connectee;
  const ligne = (k) => `<button class="kit-ligne ${k.role === 'principale' ? 'p' : ''} ${k.id === branchee ? 'en-usb' : ''} ${majEnCours && majEnCours.id !== k.id ? 'grise' : ''}" data-id="${esc(k.id)}" data-kit="menu">
      ${jeton(k, true)}<span class="kit-nom">${k.role === 'principale' ? 'Borne principale' : `Borne ${k.numero}`}
        <small>${enDouble(k) ? `<span class="double">⚠️ Deux bornes ${k.role === 'principale' ? 'principales' : 'n° ' + k.numero} : touche pour changer son numéro</span>`
          : k.role === 'principale' ? resteBranchee() : pile(k)}</small></span>
      ${majEnCours && majEnCours.id === k.id
        ? `<span class="branche-bloc maj"><b>🔄 ${Math.round(majEnCours.p * 100)} %</b><progress max="1" value="${majEnCours.p}"></progress><small>Ne débranche pas</small></span>`
        : k.id === branchee ? `<span class="branche-bloc"><span class="branche">branchée</span>${firmware(borne.info?.fw)}</span>
            ${majPossible() ? '<span class="maj-btn" data-kit="maj">🔄 Mettre à jour</span>' : ''}` : ''}<span class="fleche">›</span></button>`;
  el.innerHTML = principaleVue ? `<div class="kit-liste">${p ? ligne(p) : ''}${bornes.map(ligne).join('')}
      ${bornes.length ? '' : '<div class="kit-rien">Pas encore de borne de parcours : branche une carte neuve pour l’ajouter.</div>'}</div>`
    : `<div class="kit-liste">${enKit ? ligne(enKit) : ''}</div>`;
  envoyerKitSiBesoin();
}

// La grande carte du haut : ce qui est branché en ce moment
function carteBranchee(p) {
  const t = transportDisponible(), usb = t === 'webserial', bt = t !== 'webserial' && bluetoothDisponible();
  const info = borne.connectee ? borne.info : null;
  const boite = (contenu, cls = '') => `<div class="carte kit-haut ${cls}">${contenu}</div>`;
  const fw = info?.fw ? `<div class="kh-fw ${majDispo && info.fw < majDispo.version ? 'vieux' : ''}">firmware v${texteVersion(info.fw)}${majDispo && info.fw < majDispo.version ? '' : ' ✓ à jour'}</div>` : '';
  const maj = majEnCours
    ? `<div class="kh-maj"><b>🔄 ${Math.round(majEnCours.p * 100)} %</b><progress max="1" value="${majEnCours.p}"></progress><small>Ne débranche pas !</small></div>`
    : majPossible() ? `<div class="ka-actions"><button class="ka-btn" data-kit="maj">🔄 Mettre à jour (v${texteVersion(majDispo.version)})</button></div>` : '';
  // rien de branché
  if (!info) {
    if (principaleVue) return '';     // 09/12/2026 : plus de cadre « Branche une borne… » ; « Ajouter une borne » en haut de la liste
    return boite(`<div class="kit-accueil">
      <div class="kit-cable" aria-hidden="true"><span class="kc-app">${t === 'webserial' ? '💻' : '📱'}</span><span class="kc-fil"></span><span class="kc-borne">${dessinBorne({ cable: false, taille: 74 })}</span></div>
      <div class="ka-titre">Branche ta borne principale</div>
      <p class="ka-texte">C’est le <b>cerveau</b> de ton kit : elle se souvient de toutes tes bornes.</p>
      <p class="ka-texte petit">${t === 'bluetooth' ? 'Allume-la (avec sa pile) et garde-la près de toi.' : `Relie-la ${t === 'natif' ? 'à la tablette' : 'à l’ordinateur'} avec le câble USB-C.${bt ? ' Ou allume-la et connecte-toi en Bluetooth.' : ''}`}</p>
      ${usb || bt ? `<div class="ka-actions">${usb ? '<button class="ka-btn" data-kit="connecter">🔌 C’est branché !</button>' : ''}
        ${bt ? '<button class="ka-btn bleu" data-kit="bluetooth">📶 Bluetooth</button>' : ''}</div>` : ''}
    </div>`);
  }
  if (!info.id_carte) return boite(`<div class="ka-titre">Carte avec un ancien programme</div>
    <p class="ka-texte">Il faut d’abord la mettre à jour.</p>${maj}`);
  // carte déjà dans le kit : rien en haut, c'est sa ligne (en vert) qui montre version et mise à jour
  if (kit()[info.id_carte]) return '';
  // une carte neuve (ou d'un autre kit)
  if (configEnCours) return boite(`<div class="as-illus bouge">⚙️</div><div class="ka-titre">Je prépare la borne…</div>
    <p class="ka-texte">Ne la débranche pas !</p>`, 'neuve');
  if (majPossible()) return boite(`<div class="as-illus">🆕</div><div class="ka-titre">Nouvelle carte !</div>
    <p class="ka-texte">Avant de l’ajouter au kit, mets-la à jour.</p>${fw}${maj}`, 'neuve');
  if (D.kit.cleInconnue) return boite(`<div class="as-illus">🆕</div><div class="ka-titre">Nouvelle carte !</div>
    <p class="ka-texte">🔑 Pour ajouter des bornes depuis cet appareil, branche d’abord une fois la borne principale avec le câble USB.</p>`, 'neuve');
  const n = info.role !== 'principale' && info.numero && !bornesParcours().some((x) => x.numero === info.numero) ? info.numero : prochainNumeroBorne();
  return boite(`<div class="as-illus pop">🆕</div><div class="ka-titre">Nouvelle carte !</div>
    <p class="ka-texte">Qu’est-ce qu’on en fait ?</p>
    <div class="ka-actions">${p ? '' : '<button class="ka-btn jaune" data-kit="faire" data-numero="0">★ En faire la borne principale</button>'}
      <button class="ka-btn" data-kit="faire" data-numero="${n}">${jeton({ numero: n }, true)} En faire la borne ${n}</button></div>`, 'neuve');
}

// Règle la carte branchée : numéro (0 = principale), clé du kit, heure, et son rôle EN DERNIER (il la fait
// redémarrer). Rend '' si tout va bien, sinon le message d'erreur.
async function configurerCarte(e) {
  const info = borne.info;
  if (!info?.id_carte) return 'Cette carte a un ancien programme : il faut la mettre à jour avant.';
  if (D.kit.cleInconnue) return 'Cet appareil ne connaît pas encore la clé de ton kit : branche d’abord une fois la borne principale avec le câble USB.';
  try {
    if (e > 0) await borne.commande('numero', { numero: e });
    await borne.commande('cle', { cle: D.kit.cle });
    await borne.commande('regler_heure', { heure: maintenant() });
    await borne.commande('couleur', { r: 0, g: 255, b: 0, ms: 1200 }).catch(() => {});
    await borne.commande('bip', { type: 'ok' }).catch(() => {});
    const role = e === 0 ? 'principale' : 'borne';
    const fiche = { ...(await borne.commande('info')), role, numero: e };
    // ce rôle (ou ce numéro) n'appartient plus qu'à cette carte
    for (const [id, k] of Object.entries(kit()))
      if (id !== fiche.id_carte && (e === 0 ? k.role === 'principale' : k.role !== 'principale' && k.numero === e)) delete kit()[id];
    if (kit()[fiche.id_carte]) delete kit()[fiche.id_carte];   // ex-borne devenue principale (ou l'inverse)
    noterBorne(fiche);
    if (borne.info) Object.assign(borne.info, { role, numero: e });
    if (info.role !== role) await borne.commande('role', { role });
    return '';
  } catch (err) {
    return /role fixe|inconnue/.test(err.message) ? 'Cette carte a un ancien programme : il faut la mettre à jour avant.'
      : `Oups (${err.message}). Débranche la carte, rebranche-la et réessaie.`;
  }
}
async function faireCarte(e) {
  if (configEnCours) return;
  configEnCours = true; rendreKit();
  const err = await configurerCarte(e);
  configEnCours = false; rendreKit();
  if (err) { toast(err, 7000); return; }
  if (e === 0) annonce({ illus: jeton({ role: 'principale' }), titre: 'C’est ta borne principale !', couleur: 'orange',
    texte: `Colle-lui une étoile ★. Pendant la course, c’est elle qui ${resteBranchee().replace('Reste', 'reste')}.`, duree: 6 });
  else annonce({ illus: jeton({ numero: e }), titre: `Borne ${e} ajoutée !`, texte: `Écris « ${e} » dessus, puis débranche-la.`, duree: 6 });
}

$('#kit').onclick = (e) => {
  if (majEnCours) return;                              // on attend la fin de la mise à jour
  const b = e.target.closest('[data-kit]'); if (!b) return;
  const a = b.dataset.kit;
  if (a === 'menu') ouvrirMenu(b.dataset.id);
  if (a === 'faire') faireCarte(parseInt(b.dataset.numero, 10));
  if (a === 'connecter') connecter(!!simulateur);
  if (a === 'bluetooth') connecter(false, 'bluetooth');
  if (a === 'maj') lancerMaj();
};

// ---- fenêtre « Branche ta borne » : une seule borne à la fois
const AS = { ouvert: false, mode: 'ajout', numero: 0, attente: 'branche', msg: '', fait: null, cible: null, ancienne: false };
function ouvrirAjout(mode, cible = null, numero = 0) {
  Object.assign(AS, { ouvert: true, mode, numero: mode === 'principale' ? 0 : numero || prochainNumeroBorne(), attente: 'branche', msg: '',
    fait: null, cible, ancienne: mode === 'principale' && !!principale() });
  $('#assistant').hidden = false;
  rendreAssistant();
  if (borne.connectee && borne.info) assistantBranchee();   // déjà branchée : on y va
}
// une borne touchée dans la liste : ce qu'on peut en faire
function ouvrirMenu(id) {
  if (!kit()[id]) return;
  Object.assign(AS, { ouvert: true, attente: 'menu', cible: id, msg: '' });
  $('#assistant').hidden = false;
  rendreAssistant();
}
// « 4 bornes passées en Battle royale » : les bornes qui ont lu le badge messager (compte rendu laissé dessus)
function bilanHeure() {
  const n = HEURE.vues.size, s = n > 1 ? 's' : '';
  return course()?.mode === 'battle' ? `⚔️ ${n} borne${s} passée${s} en Battle royale (blanche${s})`
    : `${n} borne${s} synchronisée${s} (bleue${s})`;
}
function fermerAssistant() {
  if (AS.attente === 'h-tour' && HEURE.vues.size) toast(`${bilanHeure()} sur ${bornesParcours().length}`);
  if (AS.attente?.startsWith('h-')) abandonHeure(); AS.ouvert = false; $('#assistant').hidden = true; rendreKit(); }

function rendreAssistant() {
  if (!AS.ouvert) return;
  if (AS.attente.startsWith('h-')) return rendreHeure();
  const natif = transportDisponible() === 'natif';
  const cible = AS.cible && kit()[AS.cible];
  const quoi = cible ? `la borne ${cible.numero}` : AS.mode === 'principale' ? 'ta borne principale' : 'ta nouvelle borne de parcours';
  const erreur = AS.msg ? `<div class="message erreur">${esc(AS.msg)}</div>` : '';
  let h = '';
  const nomCible = cible && (cible.role === 'principale' ? 'borne principale' : `borne ${cible.numero}`);
  if (AS.attente === 'menu' && cible) {
    // 11/12/2026 : menu d'une borne = mise à jour, changer de numéro, principale, retirer
    const ici = borne.connectee && borne.info?.id_carte === cible.id;
    const vieux = majDispo && cible.fw && cible.fw < majDispo.version;
    const maj = ici && majPossible() ? `<button class="grand vert" data-as="maj">🔄 Mettre à jour (v${texteVersion(borne.info.fw)} → v${texteVersion(majDispo.version)})</button>`
      : vieux ? `<p class="as-texte">🔄 Mise à jour dispo (v${texteVersion(cible.fw)} → v${texteVersion(majDispo.version)}) : ${ici && transportDisponible() === 'webserial'
        ? 'pas possible ici.' : 'branche-la sur un ordinateur (Chrome) avec le câble USB.'}</p>` : '';
    h = `<div class="as-illus pop">${jeton(cible)}</div><div class="as-titre">${cible.role === 'principale' ? 'Borne principale' : `Borne ${cible.numero}`}</div>
      ${cible.fw ? `<p class="as-texte"><small>firmware v${texteVersion(cible.fw)}${vieux ? '' : ' ✓ à jour'}</small></p>` : ''}
      ${maj}
      <div class="as-actions as-colonne">
        ${cible.role !== 'principale' ? `<button class="grand" data-as="numeros">🔢 Changer de numéro${enDouble(cible) ? ' (numéro en double !)' : ''}</button>
          <button class="grand" data-as="faire-principale">★ En faire la borne principale</button>` : ''}
        <button class="grand danger" data-as="retirer">🗑️ Retirer du kit</button></div>`;
  } else if (AS.attente === 'numeros' && cible) {
    // tous les numéros libres (et le suivant) : on la branche ensuite pour lui écrire le nouveau numéro
    const pris = new Set(bornesParcours().filter((k) => k.id !== cible.id).map((k) => k.numero));
    const max = Math.max(10, cible.numero || 0, ...pris) + 1, libres = [];   // au moins jusqu’à 11
    for (let n = 1; n <= max; n++) if (!pris.has(n) && n !== cible.numero) libres.push(n);
    h = `<div class="as-illus">${jeton(cible)}</div><div class="as-titre">Borne ${cible.numero} → quel numéro ?</div>
      <div class="as-numeros">${libres.map((n) => `<button class="as-num" data-as="renum" data-n="${n}">${jeton({ numero: n }, true)}<b>Borne ${n}</b></button>`).join('')}</div>
      <div class="as-actions"><button class="grand discret" data-as="menu" style="flex:1">‹ Retour</button></div>`;
  } else if (AS.attente === 'retirer' && cible) {
    h = `<div class="as-illus">${jeton(cible)}</div><div class="as-titre">Retirer la ${nomCible} ?</div>
      <p class="as-texte">Elle disparaît de la liste. Tu pourras la rajouter en la rebranchant.</p>
      <div class="as-actions"><button class="grand danger" data-as="retirer-oui" style="flex:1">Oui, retirer</button>
        <button class="grand" data-as="menu" style="flex:1">Non</button></div>`;
  } else if (AS.attente === 'branche') {
    h = `<div class="as-illus">${dessinBorne()}</div><div class="as-titre">Branche ${quoi}</div>
      <p class="as-texte">Branche la carte sur ${natif ? 'la tablette' : 'l\'ordinateur'} avec le câble USB-C. Elle s'allume en bleu.</p>
      ${!borne.connectee ? `<button class="grand" data-as="connecter">${natif ? 'C\'est branché !' : 'C\'est branché : choisir la carte'}</button>` : ''}${erreur}`;
  } else if (AS.attente === 'travail') {
    h = `<div class="as-illus bouge">⚙️</div><div class="as-titre">Je prépare la borne…</div><p class="as-texte">Ne la débranche pas !</p>`;
  } else if (AS.attente === 'fait' && AS.mode === 'numero') {
    h = `<div class="as-illus pop">${jeton({ numero: AS.fait })}</div><div class="as-titre">C'est maintenant la borne ${AS.fait} !</div>
      <p class="as-texte">Écris « ${AS.fait} » dessus à la place de l'ancien numéro, puis débranche-la.</p>
      <button class="grand vert" data-as="fermer">✓ Terminé</button>`;
  } else if (AS.attente === 'fait' && AS.mode === 'principale') {
    h = `<div class="as-illus pop">${jeton({ role: 'principale' })}</div><div class="as-titre">C'est ta borne principale !</div>
      <p class="as-texte">Colle-lui une étoile ★. Pendant la course, c'est elle qui ${resteBranchee().replace('Reste', 'reste')}.</p>
      ${AS.ancienne ? '<p class="as-texte">L\'ancienne principale a quitté le kit : pour la réutiliser, ajoute-la comme une borne.</p>' : ''}
      <button class="grand vert" data-as="fermer">Terminé</button>`;
  } else if (AS.attente === 'fait') {
    h = `<div class="as-illus pop">${jeton({ numero: AS.fait })}</div><div class="as-titre">Borne ${AS.fait} ajoutée !</div>
      <p class="as-texte">Écris « ${AS.fait} » dessus, puis débranche-la.</p>
      <div class="as-actions"><button class="grand" data-as="encore" style="flex:1">➕ Ajouter une autre</button>
        <button class="grand vert" data-as="fermer" style="flex:1">✓ Terminé</button></div>`;
  }
  $('#asEtapes').innerHTML = '';
  $('#asCorps').innerHTML = h;
}

async function assistantBranchee() {
  if (!AS.ouvert || AS.attente !== 'branche' || !borne.info) return;
  const info = borne.info;
  if (!info.id_carte) { AS.msg = 'Cette carte a un ancien programme : il faut la mettre à jour avant.'; rendreAssistant(); return; }
  const connue = kit()[info.id_carte];
  if (AS.cible && info.id_carte !== AS.cible) {
    const k = kit()[AS.cible];
    AS.msg = connue?.role === 'principale' ? `Celle-ci, c'est déjà ta borne principale ! Débranche-la et branche la borne ${k?.numero}.`
      : `Ce n'est pas la borne ${k?.numero} ! Débranche-la et branche la bonne.`;
    rendreAssistant(); return;
  }
  if (AS.mode === 'ajout' && connue?.role === 'principale') {
    AS.msg = 'Celle-ci, c\'est ta borne principale ! Débranche-la et prends une autre carte.';
    rendreAssistant(); return;
  }
  if (AS.mode === 'ajout' && connue) {
    // déjà dans le kit (souvent : on la branche pour la mettre à jour) : on ferme, sa ligne est dans la liste
    fermerAssistant();
    toast(`C’est déjà la borne ${connue.numero} : la voici dans ta liste`, 4500);
    return;
  }
  // Carte déjà paramétrée (sur une autre tablette, ou liste effacée) : on garde son rôle et son numéro
  // s'ils sont libres dans le kit.
  if (AS.mode === 'ajout' && !connue) {
    if (info.role === 'principale' && !principale()) AS.mode = 'principale';
    else if (info.role !== 'principale' && info.numero && !bornesParcours().some((k) => k.numero === info.numero)) AS.numero = info.numero;
  }
  const e = AS.mode === 'principale' ? 0 : AS.numero;
  AS.msg = ''; AS.attente = 'travail'; rendreAssistant();
  const err = await configurerCarte(e);
  if (err) { AS.attente = 'branche'; AS.msg = err; } else { AS.fait = e; AS.attente = 'fait'; }
  rendreAssistant(); rendreKit();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && AS.ouvert && AS.attente !== 'travail') fermerAssistant();
});
$('#assistant').onclick = async (ev) => {
  if (ev.target === ev.currentTarget && AS.attente !== 'travail') return fermerAssistant();   // clic à côté de la boîte
  const b = ev.target.closest('[data-as]'); if (!b) return;
  const a = b.dataset.as;
  if (a === 'fermer') return fermerAssistant();
  if (a === 'connecter') { await connecter(!!simulateur); return; }
  if (a === 'retirer') { AS.attente = 'retirer'; return rendreAssistant(); }
  if (a === 'h-recommencer') { const p = HEURE.proprio; ouvrirHeure(); HEURE.proprio = p; HEURE.forcer = p?.uid ?? null; return; }
  if (a === 'h-forcer' && AS.pris) { HEURE.forcer = AS.pris.uid; AS.pris = null; AS.msg = ''; return rendreAssistant(); }
  if (a === 'menu') { AS.attente = 'menu'; return rendreAssistant(); }
  if (a === 'h-fini' && AS.attente === 'h-tour') return finirHeure();
  if (a === 'h-limiter') {
    // la course ne compte que les bornes synchronisées (les autres ne sont pas posées) ; une synchro de tout le kit la remet sur toutes
    const c = course(); c.bornes = [...HEURE.vues].sort((x, y) => x - y); c.bornesAuto = false; enregistrer();
    toast(`🎯 La course se joue avec les bornes ${c.bornes.join(', ')}`); rendreDepart(); return rendreAssistant();
  }
  if (a === 'retirer-oui') { delete kit()[AS.cible]; enregistrer(); toast('Borne retirée du kit'); return fermerAssistant(); }
  if (a === 'renumeroter') return ouvrirAjout('numero', AS.cible);
  if (a === 'numeros') { AS.attente = 'numeros'; return rendreAssistant(); }
  if (a === 'renum') {
    // la carte doit être branchée pour changer de numéro ; si c'est déjà la bonne, on y va tout de suite
    if (borne.connectee && transportDisponible() !== 'natif' && !simulateur && borne.info?.id_carte !== AS.cible) await borne.deconnecter();
    return ouvrirAjout('numero', AS.cible, Number(b.dataset.n));
  }
  if (a === 'maj') { fermerAssistant(); return lancerMaj(); }
  if (a === 'faire-principale') {
    // la carte doit être branchée pour changer de rôle ; si c'est déjà la bonne, on y va tout de suite
    if (borne.connectee && transportDisponible() !== 'natif' && !simulateur && borne.info?.id_carte !== AS.cible) await borne.deconnecter();
    return ouvrirAjout('principale', AS.cible);
  }
  if (a === 'encore') {
    // PC : la borne reste connectée tant qu'on ne la débranche pas ; on libère le port pour la suivante
    if (borne.connectee && transportDisponible() !== 'natif' && !simulateur) await borne.deconnecter();
    Object.assign(AS, { numero: prochainNumeroBorne(), attente: 'branche', msg: '', fait: null });
    rendreAssistant();
    if (borne.connectee && borne.info) assistantBranchee();
  }
};

// ---- « Mettre les bornes à l'heure » (02/12/2026) : n'importe quel bracelet (même celui d'un joueur) devient le messager.
// 1. posé sur la principale, il reçoit l'heure (carte animateur « MA ») ; 2. passé sur chaque borne, il leur
// donne l'heure (bip vert) et chacune y laisse un compte rendu ; 3. reposé sur la principale, on coche les
// bornes qui l'ont eu. Ensuite il redevient un bracelet comme les autres (l'inscription le réécrit).
// forcer : uid du bracelet d'un joueur prêté comme messager ; proprio : son numéro (le bracelet lui est rendu à la fin)
const HEURE = { uid: null, vues: new Set(), attente: false, forcer: null, proprio: null };
function ouvrirHeure() {
  Object.assign(AS, { ouvert: true, attente: 'h-poser', msg: '', cible: null });
  Object.assign(HEURE, { uid: null, vues: new Set(), forcer: null, proprio: null, rendu: '' });
  $('#assistant').hidden = false;
  rendreAssistant();
  attendreMessager();
}
const principaleBranchee = () => borne.connectee && borne.info?.role === 'principale';
async function attendreMessager() {
  if (!AS.ouvert || AS.attente !== 'h-poser' || HEURE.attente || !principaleBranchee()) return;
  HEURE.attente = true;
  try {
    const r = await borne.surBadge('lire', {}, 30000);
    if (!AS.ouvert || AS.attente !== 'h-poser') return;
    const b = r.badge, c = course();
    const j = b.type === 'bracelet' && b.valide && c && b.course === c.id ? C.joueur(c, b.joueur) : null;
    ignorerEcho(b.uid);
    // Bracelet d'un joueur : on l'emprunte sans rien demander (il lui est rendu à la fin). Seule exception : le joueur
    // est dehors en pleine course (ses pointages seraient perdus) : là on demande.
    const enCourse = j && j.depart && !c.arrivees[j.numero] && !c.fin;
    if (j && enCourse && HEURE.forcer !== b.uid) {
      AS.msg = `${j.nom} est en pleine course avec ce bracelet ! Prends-en un autre.`; AS.pris = { uid: b.uid, num: j.numero, nom: j.nom };
      rendreAssistant(); await new Promise((ok) => setTimeout(ok, 2500)); return;
    }
    if (j) HEURE.proprio = { num: j.numero, uid: b.uid };   // bracelet prêté : on le rendra à son joueur à la fin
    AS.pris = null;
    const bat = course()?.mode === 'battle';
    // battle : le temps de jeu part aussi (fin = durée en s) : les bornes redeviennent blanches toutes seules à la fin (fw 4.4)
    // 11/12/2026 : bracelet attendu 3 s, mais jusqu'à 15 s pour l'écrire (effacer les comptes rendus prenait du temps :
    // « la borne ne répond pas » alors qu'elle écrivait encore)
    const p = await borne.commande('carte', { heure: true, effacer_cr: true, jeu: bat ? 1 : 0, lumiere: 1,
      ...(bat ? { fin: (course().limiteMin || 5) * 60, ramassage: 0 } : {}),
      couleur: bat ? [255, 255, 255] : [0, 0, 255], allumer: true, delai_ms: 3000 }, { delaiMs: 11000 });
    ignorerEcho(p.badge.uid);
    Object.assign(HEURE, { uid: p.badge.uid, vues: new Set() });
    AS.attente = 'h-tour'; AS.msg = '';
    borne.commande('bip', { type: 'ok' }).catch(() => {});
    rendreAssistant();
  } catch (e) {
    if (!/aucun badge/.test(e.message)) { AS.msg = /ecriture/.test(e.message) ? 'Bracelet retiré trop vite : repose-le et ne bouge plus jusqu’au bip ✋' : erreurBorne(e); rendreAssistant(); await new Promise((ok) => setTimeout(ok, 800)); }
  } finally {
    HEURE.attente = false;
    if (AS.ouvert && AS.attente === 'h-poser') setTimeout(attendreMessager, 300);   // on attend encore un badge
  }
}
function badgeMessager(b) {
  if (b.uid !== HEURE.uid || b.type !== 'animateur') { AS.msg = 'Ce n’est pas le badge messager : repose celui que tu as passé sur les bornes.'; return rendreAssistant(); }
  for (const r of b.bornes || []) HEURE.vues.add(r.numero);
  noterComptesRendus(b);
  AS.msg = '';
  const manque = bornesParcours().filter((k) => !HEURE.vues.has(k.numero));
  if (!manque.length) {
    const c = course(); if (c && !c.bornesAuto) { c.bornesAuto = true; enregistrer(); }   // tout le kit : la course reprend toutes les bornes
    finirHeure(); return;
  }
  rendreAssistant();
}
// Fin de la synchronisation, avec toutes les bornes ou seulement une partie (09/12/2026 : « je n'en pose que 3 »)
function finirHeure() {
  AS.attente = 'h-fini'; AS.msg = ''; rendreAssistant(); confettis($('#asCorps')); rendreBraceletPrete(HEURE.uid);
}
// Bracelet emprunté à un joueur : redevient le sien (même départ ; ses pointages éventuels sont perdus)
async function rendreBraceletPrete(uid) {
  const c = course(), j = HEURE.proprio?.uid === uid && C.joueur(c, HEURE.proprio.num);
  HEURE.proprio = null;
  if (!j) return;
  try {
    await borne.surBadge('inscrire', { course: c.id, joueur: C.numeroBracelet(j), depart: j.depart || 0 }, 3000);
    ignorerEcho(uid); j.uid = uid; HEURE.rendu = `Le bracelet est redevenu celui de ${j.nom} ✅`;
  } catch (e) {
    j.uid = null; HEURE.rendu = `⚠️ Bracelet retiré trop vite : rends-le à ${j.nom} dans Inscription › Réécrire`;
  }
  enregistrer(); rendreInscription(); rendreAssistant();
}
// Assistant fermé avant la fin : le bracelet prêté est encore messager, son joueur est « sans bracelet »
function abandonHeure() {
  const j = HEURE.proprio && C.joueur(course(), HEURE.proprio.num);
  if (j && AS.attente === 'h-tour') { j.uid = null; enregistrer(); toast(`Le bracelet de ${j.nom} est encore messager : réécris-le dans Inscription`); }
  HEURE.proprio = null;
}
function rendreHeure() {
  const erreur = AS.msg ? `<div class="message erreur">${esc(AS.msg)}</div>` : '';
  const pastilles = `<div class="h-bornes">${bornesParcours().map((k) => `<span class="h-borne ${HEURE.vues.has(k.numero) ? 'ok' : ''}">
      ${HEURE.vues.has(k.numero) ? '✅' : '⏳'} Borne ${k.numero}</span>`).join('')}</div>`;
  let h;
  if (!principaleBranchee() && AS.attente === 'h-poser') {
    h = `<div class="as-illus">${dessinBorne()}</div><div class="as-titre">Branche la borne principale</div>
      <p class="as-texte">C’est elle qui connaît l’heure.</p>
      ${!borne.connectee ? `<button class="grand" data-as="connecter">${transportDisponible() === 'natif' ? 'C\'est branché !' : 'C\'est branché : choisir la carte'}</button>` : ''}${erreur}`;
  } else if (AS.attente === 'h-poser') {
    h = `<div class="as-illus bouge">🏷️</div><div class="as-titre">Prends un bracelet</div>
      <p class="as-texte">N’importe lequel, même celui d’un joueur (il le retrouve à la fin) : pose-le sur la <b>borne principale</b>, il devient le bracelet de synchronisation.</p>${erreur}
      ${AS.pris && AS.msg ? `<button class="grand" data-as="h-forcer">👍 Emprunter le bracelet de ${esc(AS.pris.nom)}</button>
        <p class="as-texte"><small>Il redeviendra le sien à la fin.</small></p>` : ''}`;
  } else if (AS.attente === 'h-tour') {
    h = `<div class="as-illus bouge">🕐</div><div class="as-titre">Passe-le sur chaque borne</div>
      <p class="as-texte">Chaque borne fait un <b>bip vert</b>${course()?.mode === 'battle' ? ' et devient <b>blanche</b> (Battle royale)' : ''}.
        Ensuite, <b>repose-le sur la borne principale</b> pour vérifier.</p>
      ${pastilles}${erreur}
      ${HEURE.vues.size ? `<div class="as-actions"><button class="grand vert" data-as="h-fini">✓ J’ai fini (${HEURE.vues.size} borne${HEURE.vues.size > 1 ? 's' : ''})</button></div>` : ''}
      <div class="as-actions"><button class="grand discret" data-as="h-recommencer" style="flex:1">↺ Recommencer</button>
        <button class="grand" data-as="fermer" style="flex:1">Plus tard</button></div>`;
  } else {
    h = `<div class="as-illus">🎉</div><div class="as-titre">${bilanHeure()} !</div>
      ${pastilles}
      <p class="as-texte">${HEURE.rendu ? esc(HEURE.rendu) : 'Le bracelet redevient normal : tu peux l’inscrire à un joueur.'}</p>
      ${HEURE.vues.size && HEURE.vues.size < bornesParcours().length ? (() => {
        const c = course(), n = HEURE.vues.size, deja = c && !c.bornesAuto && JSON.stringify(c.bornes) === JSON.stringify([...HEURE.vues].sort((a, b) => a - b));
        const ces = n > 1 ? `ces ${n} bornes` : 'cette borne';
        return deja ? `<p class="as-texte">🎯 La course se joue avec ${ces}.</p>`
          : `<button class="grand" data-as="h-limiter">🎯 Jouer seulement avec ${ces}</button>`;
      })() : ''}
      <button class="grand vert" data-as="fermer">✓ Terminé</button>`;
  }
  $('#asEtapes').innerHTML = '';
  $('#asCorps').innerHTML = h;
}

// Tablette : une borne branchée pendant que l'appli est ouverte -> connexion automatique
// (pas pendant une mise à jour : la borne redémarre en mode programmation, et l'appli lui volerait le port)
surBranchement(() => { if (!borne.connectee && !majEnCours) setTimeout(() => { if (!majEnCours && !borne.connectee) (transportDisponible() === 'webserial' ? connecterAuto() : connecter()); }, 600); });

// ---------------------------------------------------------------- simulateur
function rendreSimulateur() {
  if (!simulateur) return;
  const c = course();
  $('#simBadges').innerHTML = [...simulateur.bracelets.entries()].map(([uid, b]) => {
    const j = b.type === 'bracelet' && b.course === c.id ? C.joueur(c, b.joueur & 0x1FFF) : null;
    const nom = b.type === 'animateur' ? '🕐 Badge messager' : b.animateur ? 'Carte animateur' : j ? `${j.nom} (n° ${j.numero})` : b.type === 'bracelet' ? 'Bracelet (autre course)' : 'Bracelet neuf';
    return `<button class="petit discret ${simulateur.pose === uid ? 'pose' : ''}" data-uid="${uid}">${simulateur.pose === uid ? '▶ ' : ''}${esc(nom)}
      ${b.pointages?.length ? ` · ${b.pointages.length} pt` : ''}</button>`;
  }).join('') + '<button class="petit discret" data-uid="">Retirer le badge</button>';
}
$('#simBadges').onclick = (e) => {
  const b = e.target.closest('button'); if (!b || !simulateur) return;
  simulateur.poser(b.dataset.uid || null); rendreSimulateur();
};
$('#simPointer').onclick = () => {
  const n = Number($('#simBorne').value);
  if (simulateur?.pointer(n)) { message('#simMessage', `Pointé sur la borne ${n}`, 'ok'); $('#simBorne').value = n + 1; }
  else message('#simMessage', 'Pose d\'abord un bracelet parti', 'erreur');
  rendreSimulateur();
};
borne.addEventListener('etat', rendreSimulateur);
async function brancherSimule(changer, texte) {
  if (!simulateur) return;
  const sim = simulateur;
  if (borne.connectee) await borne.deconnecter();
  await new Promise((ok) => setTimeout(ok, 400));
  changer(sim);
  simulateur = sim;
  await borne.connecter(sim);
  $('#sim').hidden = false;
  await apresConnexion();
  toast(texte);
}
$('#simAutreCarte').onclick = () => brancherSimule((s) => s.nouvelleCarte(), 'Nouvelle borne branchée (simulée)');
$('#simPrincipale').onclick = () => brancherSimule((s) => s.rebrancherPrincipale(), 'Borne principale rebranchée (simulée)');

// ---------------------------------------------------------------- démarrage
toutRendre();
// une borne déjà autorisée est branchée à l'ouverture : on s'y connecte sans rien demander
if (transportDisponible() === 'webserial') navigator.serial.getPorts().then((ps) => {
  if (ps.some((p) => p.getInfo().usbVendorId === 0x303a) && !borne.connectee) connecterAuto();
}).catch(() => {});
// on revient sur l'onglet où on était (rechargement), sinon Mon kit
ouvrirOnglet((() => { try { return sessionStorage.getItem('larace.onglet'); } catch (e) { return null; } })() || 'kit');
