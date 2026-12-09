// MyStrow Race : interface de la borne principale (tablette Android ou PC).
import { Borne, transportDisponible, surBranchement, bluetoothDisponible } from './borne.js';
import { TransportSimule, empreinteCle } from './sim.js';
import * as C from './course.js';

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
function course() {
  const c = D.courses.find((x) => x.id === D.courseActive) || null;
  if (c) {
    if (c.bornesAuto === undefined) c.bornesAuto = JSON.stringify(c.bornes) === '[1,2,3,4,5]';
    if (c.mode === 'impose' && !c.modeDepart) c.mode = 'chrono';   // « Parcours imposé » retiré le 02/12/2026
    if (c.bornesAuto && typeof kit === 'function') {
      const n = bornesParcours().map((k) => k.numero).filter((x) => x > 0);
      if (n.length) c.bornes = [...new Set(n)];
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
async function synchroKit(info) {
  if (info.role !== 'principale' || !info.id_carte) return;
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
  if (evt.erreur) { toast('Bracelet retiré trop vite'); return; }
  const b = evt.badge;
  if (b.uid === echo.uid && Date.now() < echo.jusqua) { echo.uid = null; return; }
  if (ongletActif === 'depart') badgeDepart(b);
  else if (ongletActif === 'arrivee') badgeArrivee(b, evt.heure);
  else if (AS.ouvert && AS.attente === 'h-tour') badgeMessager(b);
  else if (ongletActif === 'inscription') badgeInscription(b);
  rendreSimulateur();
}

// ---------------------------------------------------------------- en-tête : courses
// Version de l'appli (affichée à côté du nom, en haut)
const VERSION_APPLI = '0.5';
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
function rendreGardePrincipale() {
  const ok = borne.connectee && borne.info?.role === 'principale';
  const autre = borne.connectee && borne.info && borne.info.role !== 'principale';
  const h = autre
      ? `<div class="as-illus bouge">🔌</div><div class="as-titre">Ce n’est pas la borne principale</div>
       <p class="as-texte">C’est ${borne.info.numero ? `la borne ${borne.info.numero}` : 'une autre borne'} qui est branchée. Débranche-la et branche la borne principale ★.</p>`
      : transportDisponible() === 'bluetooth'
      ? `<div class="as-illus bouge">📶</div><div class="as-titre">Connecte la borne principale</div>
       <p class="as-texte">Allume la borne principale ★ (avec sa pile), garde-la près de toi, puis choisis <b>MyStrow Race</b> dans la liste.</p>
       <button class="grand" data-garde="bluetooth">📶 Connecter en Bluetooth</button>`
      : `<div class="as-illus bouge">🔌</div><div class="as-titre">Branche la borne principale</div>
       <p class="as-texte">Branche la borne principale ★ sur ${transportDisponible() === 'natif' ? 'la tablette' : 'l’ordinateur'} avec le câble USB-C pour commencer.
       ${bluetoothDisponible() ? '<br>Ou sans câble : allume-la et connecte-toi en <b>Bluetooth</b>.' : ''}</p>
       ${transportDisponible() === 'natif' ? '' : '<button class="grand" data-garde="connecter">🔌 {{GO}}</button>'}
       ${bluetoothDisponible() ? '<button class="grand bleu" data-garde="bluetooth">📶 Connecter en Bluetooth</button>' : ''}`;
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
async function ecrireBracelet(c, j, btn) {
  if (btn) enAttente(btn, true, 'Pose le bracelet…');
  message('#insMessage', `Pose le bracelet de ${j.nom} sur la borne`, 'info');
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
    message('#insMessage', `✓ Inscription de ${j.nom} (n° ${j.numero})${depart ? ' : prêt pour la Battle royale ✅' : ''}`, 'ok');
    ficheVue = j.numero; clearTimeout(minuterieFiche); minuterieFiche = setTimeout(() => { ficheVue = null; rendreInscription(); }, 5000);
    return true;
  } catch (e) {
    message('#insMessage', erreurBorne(e), 'erreur');
    return false;
  } finally { if (btn) enAttente(btn, false); rendreInscription(); rendreDepart(); }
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
  if (!nom) { message('#insMessage', 'Écris d\'abord le nom du joueur', 'erreur'); $('#insNom').focus(); return; }
  if (!borne.connectee) { message('#insMessage', 'Connecte d\'abord la borne', 'erreur'); return; }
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
function badgeInscription(b) {
  const c = course();
  if (b.type === 'bracelet' && b.valide) {
    const j = b.course === c.id ? C.joueur(c, b.joueur) : null;
    if (j) montrerFiche(j.numero);
    // un bracelet d'une ancienne course est libre : l'inscription l'écrase
    message('#insMessage', j ? `Ce bracelet est celui de ${j.nom} (n° ${j.numero})` : 'Bracelet libre : écris un prénom et appuie sur « Inscrire »', 'info');
  } else if (b.type === 'vierge' || b.type === 'inconnu') message('#insMessage', 'Bracelet libre : écris un prénom et appuie sur « Inscrire »', 'info');
}

// ---------------------------------------------------------------- DÉPART
let modeDepart = 'individuel';
// Une course lancée dans un mode (premier départ individuel, ou premier « prêt » / TOP en groupé) y reste :
// course.modeDepart. Pour changer, « Tout remettre à zéro ».
// Départ en équipes (au TOP) dès qu'un joueur a une couleur dans Inscription ; sinon individuel (02/12/2026)
const enEquipes = (c) => c.mode === 'battle' || c.joueurs.some((j) => j.equipe);

function statutJoueur(c, j) {
  if (c.arrivees[j.numero]) return '<span class="etiquette ok">arrivé</span>';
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
  score: { ico: '🧭', titre: 'Orientation', texte: 'Trouve les bornes avant les autres : 1er = 10 pts, 2e = 5, 3e = 2, ensuite 1. Avant la fin du temps !' },
  battle: { ico: '🏰', titre: 'Battle royale', texte: 'Capture les bornes aux couleurs de ton équipe !' },
};
$('#depJeu').onclick = (e) => {
  const b = e.target.closest('[data-jeu]'); const c = course(); if (!b || !c || c.modeDepart) return;
  if (c.mode === 'battle' && b.dataset.jeu !== 'battle') { c.prets = {}; for (const j of c.joueurs) j.depart = 0; }
  c.mode = b.dataset.jeu;
  if (c.mode === 'battle') c.limiteMin = 5;             // battle royale : 5 min par défaut (03/12/2026, avant 10 ; modifiable, de 5 en 5)
  enregistrer(); toutRendre();
};
// Sonnerie de fin de partie (03/12/2026), cochée par défaut ; c.sonFin === false = coupée
$('#depSonFin').onchange = () => { const c = course(); if (c) { c.sonFin = $('#depSonFin').checked; enregistrer(); if (c.sonFin) sonnerieFin(); } };
$('#depLimite').onchange = () => {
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
      ${c.modeDepart && c.mode !== k ? 'disabled' : ''}><span class="jeu-ico">${g.ico}</span><b>${g.titre}</b><small>${g.texte}</small></button>`).join('');
  $('#depLimiteBloc').hidden = c.mode !== 'score' && c.mode !== 'battle';
  $('#depBattle').hidden = c.mode !== 'battle' || !!c.modeDepart;
  if (document.activeElement !== $('#depLimite')) $('#depLimite').value = c.limiteMin || 30;
  $('#depSonFinBloc').hidden = c.mode !== 'battle';
  $('#depSonFin').checked = c.sonFin !== false;
  $('#depLimite').disabled = !!c.modeDepart;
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
  const choix = choixLibre ? `<span class="choix-depart">${[['groupe', '🚦 Tous ensemble'], ['individuel', '🏃 Chacun son tour']]
    .map(([k, t]) => `<button class="petit ${modeDepart === k ? 'actif' : 'discret'}" data-choix="${k}">${t}</button>`).join('')}</span>` : '';
  const prets = c.joueurs.filter((j) => c.prets?.[j.numero] && c.prets[j.numero] === j.depart);
  const manquent = c.joueurs.filter((j) => !prets.includes(j));
  const tousPrets = c.joueurs.length > 0 && !manquent.length;
  $('#depQui').innerHTML = pb
    ? `<span class="dep-pb">⚠️ <b>Équipes pas prêtes</b> : ${pb}.</span><br><small>Change les couleurs dans la liste des joueurs (ou mets tout le monde « sans équipe » pour un départ individuel).</small>`
    : modeDepart === 'groupe' && !c.departGroupe
    ? `${choix}<div class="etapes">
        <div class="etape ${tousPrets ? 'faite' : ''}"><b class="num">1</b><div>Chacun pose son bracelet sur la <b>borne principale ★</b>
          <div class="prets">✅ Prêts : <b>${prets.length} / ${c.joueurs.length}</b>${manquent.length && manquent.length <= 8 ? ` · il manque ${manquent.map((j) => esc(j.nom)).join(', ')}` : ''}</div></div></div>
        <div class="etape ${tousPrets ? 'active' : ''}"><b class="num">2</b><div>Tout le monde est prêt ? Appuie sur <b>TOP DÉPART</b> :
          3, 2, 1… <b>GO !</b> (3 bips) et tout le monde part en même temps 🚀</div></div></div>`
    : modeDepart === 'groupe'
    ? '🚦 <b>Départ tous ensemble</b> : c’est parti ! Un retardataire pose son bracelet sur la borne principale pour partir.'
    : `${choix}<p>🏃 <b>Chacun son tour</b> : chacun part quand il pose son bracelet sur la <b>borne principale ★</b>.</p>`;
  $('#btnTopDepart').classList.toggle('pulse', tousPrets && !c.departGroupe);
  $('#btnTopDepart').textContent = c.departGroupe ? 'TOP DÉPART' : tousPrets ? '🚀 TOP DÉPART !' : `TOP DÉPART${prets.length ? ` (${manquent.length} pas prêt${manquent.length > 1 ? 's' : ''})` : ''}`;
  $('#depVerrou').hidden = !c.modeDepart;
  $('#depVerrou').textContent = `🔒 Course lancée : ${JEUX[c.mode]?.titre || ''}, ${c.modeDepart === 'groupe' ? 'départ tous ensemble' : 'départ chacun son tour'}. Pour changer, remets tout à zéro.`;
  $('#depIndividuel').hidden = modeDepart !== 'individuel';
  $('#depGroupe').hidden = modeDepart !== 'groupe';
  $('#depTop').textContent = c.departGroupe ? `Top donné à ${heureLocale(c.departGroupe)}` : '';
  $('#depTop').className = 'message ' + (c.departGroupe ? 'ok' : '');
  const partis = c.joueurs.filter((j) => j.depart).length;
  const avantTop = modeDepart === 'groupe' && !c.departGroupe;
  $('#depCompte').textContent = `${avantTop ? 'prêts ' : ''}${partis} / ${c.joueurs.length}`;
  $('#depListe').innerHTML = !c.joueurs.length ? '<div class="vide">Inscris d’abord des joueurs.</div>'
    : `<div class="grille">${c.joueurs.map((j) => ficheJoueur(c, j, true)).join('')}</div>`;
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

$('#depQui').onclick = (e) => {
  const b = e.target.closest('[data-choix]'); const c = course(); if (!b || !c || c.modeDepart) return;
  c.choixDepart = b.dataset.choix; enregistrer(); rendreDepart();
};

$('#btnTopDepart').onclick = async () => {
  const c = course();
  if (c.fin && !await nouvelleCourseApresFin()) return;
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
  if (b.type !== 'bracelet' || !b.valide) { message('#depMessage', 'Bracelet non inscrit', 'erreur'); return; }
  if (b.course !== c.id) { message('#depMessage', 'Bracelet d\'une autre course', 'erreur'); return; }
  const j = C.joueur(c, b.joueur);
  if (!j) { message('#depMessage', `Bracelet n° ${b.joueur} inconnu dans cette course`, 'erreur'); return; }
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
    const r = await borne.surBadge('depart', { ...(heure ? { heure } : {}), joueur: C.numeroBracelet(j) }, 5000);
    j.depart = r.badge.depart; j.uid = r.badge.uid; delete c.arrivees[j.numero];
    if (modeDepart === 'groupe' && !heure) c.prets[j.numero] = j.depart; else delete c.prets[j.numero];
    c.modeDepart ||= modeDepart;
    ignorerEcho(j.uid);
    enregistrer();
    message('#depMessage', modeDepart === 'groupe' && !heure ? `✅ ${j.nom} est prêt !` : `🚀 C'est parti, ${j.nom} !`, 'ok');
    if (modeDepart === 'groupe' && !heure) annonce({ illus: '✅', titre: `${j.nom} est prêt !`, texte: 'Attends le TOP départ…', duree: 3 });
    else annonce({ illus: '🚀', titre: `C’est parti, ${j.nom} !`, texte: 'Trouve toutes les bornes, et reviens poser ton bracelet ici 🏁' });
  } catch (e) {
    message('#depMessage', erreurBorne(e), 'erreur');
  } finally { departEnCours = false; rendreDepart(); }
}

// « parti depuis… » avance tout seul tant que l'onglet Départ est ouvert
setInterval(() => { if (ongletActif === 'depart') rendreDepart(); }, 20000);

// ---------------------------------------------------------------- ARRIVÉE
let derniereArrivee = null;
function badgeArrivee(b, heure) {
  const c = course();
  const refus = (t) => { $('#arrResultat').className = 'resultat refus'; $('#arrResultat').innerHTML = `<div class="medaille">✋</div><div class="nom">${esc(t)}</div>`; };
  if (b.type !== 'bracelet' || !b.valide) return refus('Bracelet non inscrit');
  if (b.course !== c.id) return refus('Bracelet d\'une autre course');
  const j = C.joueur(c, b.joueur);
  if (!j) return refus(`Joueur n° ${b.joueur} inconnu`);
  // le départ est écrit SUR le bracelet quand on le pose au Départ : sans ça, les bornes le refusent aussi (rouge)
  if (!b.depart) return refus(`${j.nom} n’a pas posé son bracelet au Départ !`);
  if (c.mode !== 'battle' && c.remiseAZero && b.depart < c.remiseAZero) return refus(`${j.nom} n’est pas reparti depuis la remise à zéro !`);
  const deja = c.arrivees[j.numero];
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
  // tout le monde est rentré : la course s'arrête toute seule (plus besoin de « Arrêter la course »)
  if (!c.fin && c.joueurs.length && c.joueurs.every((x) => c.arrivees[x.numero])) {
    C.arreter(c, maintenant()); enregistrer(); toutRendre();
    toast('🏁 Tout le monde est arrivé : la course est terminée !', 6000);
  }
  rendreArrivee();
}

function afficherArrivee(c, j, fete = true) {
  if (c.mode === 'battle') return afficherArriveeBattle(c, j);
  const a = c.arrivees[j.numero];
  const r = C.resultat(c, a, j.numero);
  const ligne = C.classement(c).find((l) => l.joueur === j);
  // en orientation, chaque borne trouvée montre le rang du joueur sur cette borne (🥇 = premier à la trouver) et ses points
  const bornes = c.bornes.map((n, i) => { const pb = r.parBorne?.[n];
    return `<span class="borne ${r.bornesOk.includes(n) ? 'ok' : 'manque'}" style="animation-delay:${i * 70}ms" ${pb ? `title="${pb.rang}e à la trouver : ${pb.points} pts"` : ''}>${n}${pb ? `<small>${MEDAILLES[pb.rang] || ''}+${pb.points}</small>` : ''}</span>`; }).join('');
  const score = c.mode === 'score' ? `<div class="rang">${r.points} points${r.penalite ? ` − ${r.penalite} de retard` : ''} = <b>${r.total}</b></div>` : '';
  const remarques = [...r.erreurs, r.falsifies ? `${r.falsifies} pointage(s) non reconnu(s)` : ''].filter(Boolean);
  const e = $('#arrResultat');
  e.className = 'resultat ' + (ligne?.complet ? 'bon' : 'incomplet');
  const medaille = ligne?.rang ? (MEDAILLES[ligne.rang] || '⭐') : '💪';
  const nb = r.manquantes.length;
  e.innerHTML = `<div class="medaille">${medaille}</div><div class="joueur">${avatar(j, 64)}<div class="nom">${esc(j.nom)}</div></div>
    <div class="temps">${C.formatTemps(r.temps)}</div>${score}
    <div class="bornes">${bornes}</div>
    <div class="rang">${ligne?.rang ? `${({ 1: '🥇 ', 2: '🥈 ', 3: '🥉 ' })[ligne.rang] || ''}${ligne.rang}${ligne.rang === 1 ? 'er' : 'e'} !` : nb ? `Il manque ${nb} borne${nb > 1 ? 's' : ''}… presque !` : 'Bien joué !'}</div>
    ${remarques.length ? `<div class="aide">${esc(remarques.join(' · '))}</div>` : ''}`;
  if (fete && ligne?.complet) confettis(e);
}

function rendreArrivee() {
  const c = course(); if (!c) return;
  rendreClassement();
  if (derniereArrivee !== null && !c.arrivees[derniereArrivee]) derniereArrivee = null;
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
  const fin = c.mode === 'battle' && c.departGroupe && !c.fin ? c.departGroupe + (c.limiteMin || 5) * 60 : 0;
  el.hidden = !fin;
  const grand = $('#depChrono'); grand.hidden = !fin;
  if (!fin) return;
  const reste = fin - maintenant();
  if (reste <= 0) {
    C.arreter(c, fin); enregistrer(); toutRendre();
    if (c.sonFin !== false && reste > -5) sonnerieFin();   // pas de sonnerie si l'appli est rouverte bien après la fin
    toast('⏰ Temps écoulé ! Les bornes gardent leur couleur : va les voir et touche leurs couleurs dans le classement 🎨', 9000);
    vueClassement = 'equipes'; ouvrirOnglet('arrivee');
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
}, true);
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
  $('#arrArretee').hidden = !c.fin;
  if (c.fin) $('#arrArretee').textContent = `⏹️ Course arrêtée à ${heureLocale(c.fin)}`;
}

// ---------------------------------------------------------------- ÉCRAN GÉANT
// Une seconde fenêtre (ecran.html) à glisser sur le vidéoprojecteur : attente animée, puis « Voir les résultats » :
// 3, 2, 1 et le classement du dernier au premier. Elle lit les mêmes données (localStorage) ; on la pilote d'ici.
const canalEcran = 'BroadcastChannel' in window ? new BroadcastChannel('larace-ecran') : null;
let fenetreEcran = null;
$('#btnEcran').onclick = () => {
  // déjà ouverte : on la remet au début (écran d'attente animé), prête pour « Voir les résultats »
  if (fenetreEcran && !fenetreEcran.closed) { canalEcran?.postMessage({ cmd: 'attente' }); fenetreEcran.focus(); toast('📺 Écran géant remis au début'); return; }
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
  const score = c.mode === 'score';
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
    <td>${l.r.manquantes.length ? `<span class="etiquette erreur">manque ${l.r.manquantes.join(', ')}</span>` : '<span class="etiquette ok">toutes</span>'}
        ${l.r.erreurs.map((x) => `<span class="etiquette erreur">${esc(x)}</span>`).join('')}</td></tr>`);
  $('#claTableau').innerHTML = tableau(['Rang', 'Nom', 'Équipe', 'Temps', ...(score ? ['Score'] : []), 'Bornes'], lignes, 'Personne n\'est encore arrivé.');
}
// Toucher un joueur du classement : son résultat (bornes pointées / manquantes) s'affiche à gauche
$('#claTableau').onclick = (e) => {
  const tr = e.target.closest('tr[data-num]'); if (!tr) return;
  const c = course(), j = C.joueur(c, Number(tr.dataset.num)); if (!j || !c.arrivees[j.numero]) return;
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
    try { await borne.connecter(); majEnCours = null; await apresConnexion(); toast(`Borne mise à jour (v${texteVersion(v)}) ✅`); }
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
function principale() { return Object.values(kit()).find((k) => k.role === 'principale') || null; }
function bornesParcours() { return Object.values(kit()).filter((k) => k.role !== 'principale').sort((a, b) => a.numero - b.numero); }
function prochainNumeroBorne() {
  const pris = new Set(bornesParcours().map((k) => k.numero));
  let n = 1; while (pris.has(n)) n++;
  return n;
}

function rendreKit() {
  const el = $('#kitListe'); if (!el) return;
  const p = principale(), bornes = bornesParcours();
  $('#kitCompte').textContent = (p ? 1 : 0) + bornes.length;
  // une ligne par borne (façon téléphone) : jeton, nom, petite info, flèche ; toucher la ligne ouvre ses actions
  const branchee = borne.connectee && borne.info?.id_carte;   // la carte branchée en ce moment (USB)
  // mise à jour en cours : tout le reste est grisé et ne répond plus, on attend
  document.body.classList.toggle('maj-en-cours', !!majEnCours);
  const ligne = (k) => `<button class="kit-ligne ${k.role === 'principale' ? 'p' : ''} ${k.id === branchee ? 'en-usb' : ''} ${majEnCours && majEnCours.id !== k.id ? 'grise' : ''}" data-id="${esc(k.id)}" data-kit="menu">
      ${jeton(k, true)}<span class="kit-nom">${k.role === 'principale' ? 'Borne principale' : `Borne ${k.numero}`}
        <small>${enDouble(k) ? `<span class="double">⚠️ Deux bornes ${k.role === 'principale' ? 'principales' : 'n° ' + k.numero} : touche pour changer son numéro</span>`
          : k.role === 'principale' ? 'Reste branchée sur la tablette' : pile(k)}</small></span>
      ${majEnCours && majEnCours.id === k.id
        ? `<span class="branche-bloc maj"><b>🔄 ${Math.round(majEnCours.p * 100)} %</b><progress max="1" value="${majEnCours.p}"></progress><small>Ne débranche pas</small></span>`
        : k.id === branchee ? `<span class="branche-bloc"><span class="branche">branchée</span>${firmware(borne.info?.fw)}</span>
            ${majPossible() ? '<span class="maj-btn" data-kit="maj">🔄 Mettre à jour</span>' : ''}` : ''}<span class="fleche">›</span></button>`;
  // carte branchée mais pas encore dans le kit (neuve) : on propose de l'ajouter
  const neuve = branchee && !kit()[branchee] ? `<button class="kit-ligne vide en-usb" data-kit="ajouter">
      <div class="jeton petit inconnu">?</div><span class="kit-nom">${borne.info?.numero || borne.info?.role === 'principale' ? 'Pas dans ton kit' : 'Borne neuve'}
        <small>${borne.info?.role !== 'principale' && borne.info?.numero && bornes.some((k) => k.numero === borne.info.numero)
          ? `Elle se croit borne ${borne.info.numero}, déjà prise : touche pour lui donner le n° ${prochainNumeroBorne()}`
          : 'Touche pour l’ajouter au kit'}</small></span>
      <span class="branche">branchée</span><span class="fleche">›</span></button>` : '';
  // pas encore de principale : un seul grand message, la brancher (c'est elle qui connaît le kit)
  const t = transportDisponible(), usb = t !== 'natif' && t !== 'bluetooth', bt = bluetoothDisponible();
  const accueil = p ? '' : `<div class="kit-accueil">
      <div class="as-illus bouge">⭐</div><div class="as-titre">Branche ta borne principale</div>
      <p class="as-texte">C’est le cerveau de ton kit : elle se souvient de toutes tes bornes.<br>
        ${t === 'bluetooth' ? 'Allume-la (avec sa pile) et garde-la près de toi.' : `Branche-la sur ${t === 'natif' ? 'la tablette' : 'l’ordinateur'} avec le câble USB-C${bt ? ', ou allume-la et connecte-toi en Bluetooth' : ''}.`}</p>
      <div class="as-actions">${usb && !borne.connectee ? '<button class="grand" data-kit="connecter">🔌 C’est branché !</button>' : ''}
        ${bt && !borne.connectee ? '<button class="grand bleu" data-kit="bluetooth">📶 Connecter en Bluetooth</button>' : ''}</div>
      <button class="petit discret kit-premiere" data-kit="principale">Pas encore de borne principale ? Transforme une carte en borne principale</button>
    </div>`;
  el.innerHTML = `${majEnCours ? '<div class="message info maj-attente">⏳ <b>Mise à jour en cours</b> : patiente, ne débranche rien…</div>' : ''}${accueil}
    ${D.kit.cleInconnue ? '<div class="message info">🔑 Pour ajouter des bornes depuis cet appareil, branche une fois la borne principale avec le câble USB.</div>' : ''}<div class="kit-liste">
      ${p ? ligne(p) : ''}
      ${bornes.map(ligne).join('')}
      ${neuve}
      ${bornes.length || neuve || !p ? '' : '<div class="kit-rien">Pas encore de borne de parcours : appuie sur « Ajouter une borne ».</div>'}
    </div>`;
  envoyerKitSiBesoin();
}

$('#kit').onclick = (e) => {
  if (majEnCours) return;                              // on attend la fin de la mise à jour
  const b = e.target.closest('[data-kit]'); if (!b) return;
  const a = b.dataset.kit;
  if (a === 'ajouter') ouvrirAjout(principale() ? 'ajout' : 'principale');   // kit vide : on commence par la principale
  if (a === 'menu') ouvrirMenu(b.dataset.id);
  if (a === 'principale') ouvrirAjout('principale');
  if (a === 'connecter') connecter(!!simulateur);
  if (a === 'bluetooth') connecter(false, 'bluetooth');
  if (a === 'heure') ouvrirHeure();
  if (a === 'maj') lancerMaj();
};

// ---- fenêtre « Branche ta borne » : une seule borne à la fois
const AS = { ouvert: false, mode: 'ajout', numero: 0, attente: 'branche', msg: '', fait: null, cible: null, ancienne: false };
function ouvrirAjout(mode, cible = null) {
  Object.assign(AS, { ouvert: true, mode, numero: mode === 'principale' ? 0 : prochainNumeroBorne(), attente: 'branche', msg: '',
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
  const quoi = cible ? `la borne ${cible.numero}` : AS.mode === 'principale' ? 'ta borne principale' : 'ta nouvelle borne';
  const erreur = AS.msg ? `<div class="message erreur">${esc(AS.msg)}</div>` : '';
  let h = '';
  const nomCible = cible && (cible.role === 'principale' ? 'borne principale' : `borne ${cible.numero}`);
  if (AS.attente === 'menu' && cible) {
    h = `<div class="as-illus pop">${jeton(cible)}</div><div class="as-titre">${cible.role === 'principale' ? 'Borne principale' : `Borne ${cible.numero}`}</div>
      <div class="as-actions">
        ${cible.role !== 'principale' ? `${enDouble(cible) ? `<button class="grand" data-as="renumeroter">🔢 Lui donner le n° ${prochainNumeroBorne()}</button>` : ''}
          <button class="grand" data-as="faire-principale">★ En faire la borne principale</button>` : ''}
        <button class="grand danger" data-as="retirer">🗑️ Retirer du kit</button></div>`;
  } else if (AS.attente === 'retirer' && cible) {
    h = `<div class="as-illus">${jeton(cible)}</div><div class="as-titre">Retirer la ${nomCible} ?</div>
      <p class="as-texte">Elle disparaît de la liste. Tu pourras la rajouter en la rebranchant.</p>
      <div class="as-actions"><button class="grand danger" data-as="retirer-oui" style="flex:1">Oui, retirer</button>
        <button class="grand" data-as="menu" style="flex:1">Non</button></div>`;
  } else if (AS.attente === 'branche') {
    h = `<div class="as-illus bouge">🔌</div><div class="as-titre">Branche ${quoi}</div>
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
      <p class="as-texte">Colle-lui une étoile ★. Pendant la course, c'est elle qui reste branchée sur la tablette.</p>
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
  if (AS.mode === 'ajout' && connue) {
    AS.msg = connue.role === 'principale' ? 'Celle-ci, c\'est ta borne principale ! Débranche-la et prends une autre carte.'
      : `Celle-ci, c'est déjà la borne ${connue.numero} ! Débranche-la et prends une autre carte.`;
    rendreAssistant(); return;
  }
  // Carte déjà paramétrée (sur une autre tablette, ou liste effacée) : on garde son rôle et son numéro
  // s'ils sont libres dans le kit.
  if (AS.mode === 'ajout' && !connue) {
    if (info.role === 'principale' && !principale()) AS.mode = 'principale';
    else if (info.role !== 'principale' && info.numero && !bornesParcours().some((k) => k.numero === info.numero)) AS.numero = info.numero;
  }
  if (D.kit.cleInconnue) {
    AS.msg = 'Cet appareil ne connaît pas encore la clé de ton kit : branche d’abord une fois la borne principale avec le câble USB.';
    rendreAssistant(); return;
  }
  const e = AS.mode === 'principale' ? 0 : AS.numero;
  AS.msg = ''; AS.attente = 'travail'; rendreAssistant();
  try {
    // numéro, clé, heure d'abord ; le changement de rôle EN DERNIER : il fait redémarrer la carte, et on n'a
    // pas besoin de s'y reconnecter (Chrome la voit comme un nouvel appareil après le redémarrage).
    if (e > 0) await borne.commande('numero', { numero: e });
    await borne.commande('cle', { cle: D.kit.cle });
    await borne.commande('regler_heure', { heure: maintenant() });
    await borne.commande('couleur', { r: 0, g: 255, b: 0, ms: 1200 }).catch(() => {});
    await borne.commande('bip', { type: 'ok' }).catch(() => {});
    const role = e === 0 ? 'principale' : 'borne';
    const fiche = { ...(await borne.commande('info')), role, numero: e };
    if (info.role !== role) await borne.commande('role', { role });
    // ce rôle (ou ce numéro) n'appartient plus qu'à cette carte
    for (const [id, k] of Object.entries(kit()))
      if (id !== fiche.id_carte && (e === 0 ? k.role === 'principale' : k.role !== 'principale' && k.numero === e)) delete kit()[id];
    if (kit()[fiche.id_carte]) delete kit()[fiche.id_carte];   // ex-borne devenue principale (ou l'inverse)
    noterBorne(fiche);
    AS.fait = e; AS.attente = 'fait';
  } catch (err) {
    AS.attente = 'branche';
    AS.msg = /role fixe|inconnue/.test(err.message) ? 'Cette carte a un ancien programme : il faut la mettre à jour avant.'
      : `Oups (${err.message}). Débranche la carte, rebranche-la et réessaie.`;
  }
  rendreAssistant(); rendreKit();
}

$('#assistant').onclick = async (ev) => {
  const b = ev.target.closest('[data-as]'); if (!b) return;
  const a = b.dataset.as;
  if (a === 'fermer') return fermerAssistant();
  if (a === 'connecter') { await connecter(!!simulateur); return; }
  if (a === 'retirer') { AS.attente = 'retirer'; return rendreAssistant(); }
  if (a === 'h-recommencer') { const p = HEURE.proprio; ouvrirHeure(); HEURE.proprio = p; HEURE.forcer = p?.uid ?? null; return; }
  if (a === 'h-forcer' && AS.pris) { HEURE.forcer = AS.pris.uid; AS.pris = null; AS.msg = ''; return rendreAssistant(); }
  if (a === 'menu') { AS.attente = 'menu'; return rendreAssistant(); }
  if (a === 'retirer-oui') { delete kit()[AS.cible]; enregistrer(); toast('Borne retirée du kit'); return fermerAssistant(); }
  if (a === 'renumeroter') return ouvrirAjout('numero', AS.cible);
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

// ---- « Mettre les bornes à l'heure » (02/12/2026) : n'importe quel bracelet libre devient le messager.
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
    const p = await borne.surBadge('carte', { heure: true, effacer_cr: true, jeu: bat ? 1 : 0, lumiere: 1,
      ...(bat ? { fin: (course().limiteMin || 5) * 60, ramassage: 0 } : {}),
      couleur: bat ? [255, 255, 255] : [0, 0, 255], allumer: true }, 3000);
    ignorerEcho(p.badge.uid);
    Object.assign(HEURE, { uid: p.badge.uid, vues: new Set() });
    AS.attente = 'h-tour'; AS.msg = '';
    borne.commande('bip', { type: 'ok' }).catch(() => {});
    rendreAssistant();
  } catch (e) {
    if (!/aucun badge/.test(e.message)) { AS.msg = erreurBorne(e); rendreAssistant(); await new Promise((ok) => setTimeout(ok, 1500)); }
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
  if (!manque.length) { AS.attente = 'h-fini'; rendreAssistant(); confettis($('#asCorps')); rendreBraceletPrete(b.uid); return; }
  rendreAssistant();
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
    h = `<div class="as-illus bouge">🔌</div><div class="as-titre">Branche la borne principale</div>
      <p class="as-texte">C’est elle qui connaît l’heure.</p>
      ${!borne.connectee ? `<button class="grand" data-as="connecter">${transportDisponible() === 'natif' ? 'C\'est branché !' : 'C\'est branché : choisir la carte'}</button>` : ''}${erreur}`;
  } else if (AS.attente === 'h-poser') {
    h = `<div class="as-illus bouge">🏷️</div><div class="as-titre">Prends un bracelet libre</div>
      <p class="as-texte">Pose-le sur la <b>borne principale</b> : il devient le bracelet de synchronisation.</p>${erreur}
      ${AS.pris && AS.msg ? `<button class="grand" data-as="h-forcer">👍 Emprunter le bracelet de ${esc(AS.pris.nom)}</button>
        <p class="as-texte"><small>Il redeviendra le sien à la fin.</small></p>` : ''}`;
  } else if (AS.attente === 'h-tour') {
    h = `<div class="as-illus bouge">🕐</div><div class="as-titre">Passe-le sur chaque borne</div>
      <p class="as-texte">Chaque borne fait un <b>bip vert</b>${course()?.mode === 'battle' ? ' et devient <b>blanche</b> (Battle royale)' : ''}.
        Ensuite, <b>repose-le sur la borne principale</b> pour vérifier.</p>
      ${pastilles}${erreur}
      <div class="as-actions"><button class="grand discret" data-as="h-recommencer" style="flex:1">↺ Recommencer</button>
        <button class="grand" data-as="fermer" style="flex:1">Plus tard</button></div>`;
  } else {
    h = `<div class="as-illus">🎉</div><div class="as-titre">${bilanHeure()} !</div>
      ${pastilles}
      <p class="as-texte">${HEURE.rendu ? esc(HEURE.rendu) : 'Le bracelet redevient normal : tu peux l’inscrire à un joueur.'}</p>
      <button class="grand vert" data-as="fermer">✓ Terminé</button>`;
  }
  $('#asEtapes').innerHTML = '';
  $('#asCorps').innerHTML = h;
}

// Tablette : une borne branchée pendant que l'appli est ouverte -> connexion automatique
// (pas pendant une mise à jour : la borne redémarre en mode programmation, et l'appli lui volerait le port)
surBranchement(() => { if (!borne.connectee && !majEnCours) setTimeout(() => { if (!majEnCours && !borne.connectee) connecter(); }, 600); });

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
  if (ps.some((p) => p.getInfo().usbVendorId === 0x303a) && !borne.connectee) connecter();
}).catch(() => {});
// on revient sur l'onglet où on était (rechargement), sinon Mon kit
ouvrirOnglet((() => { try { return sessionStorage.getItem('larace.onglet'); } catch (e) { return null; } })() || 'kit');
