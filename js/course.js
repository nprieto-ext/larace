// Logique de course, sans interface ni USB (testée par tests/course.test.mjs).
//
// Une course : {id (uint32, écrit sur les bracelets), nom, date, mode, bornes: [n°...], points: {n°: pts},
//               limiteMin, departGroupe (Unix s ou null), joueurs: [...], arrivees: {numero: {...}}}
// Un joueur  : {numero (1-65535, écrit sur le bracelet), nom, equipe, uid}
// Une arrivée : {heure (Unix s), depart, pointages: [{borne, s, sig}]} : copie brute du bracelet lu à l'arrivée.
// Départ groupé (02/12/2026) : les joueurs posent leur bracelet AVANT le top. L'heure de pose est écrite sur le
// bracelet (sans elle, les bornes le refusent) et notée dans course.prets {numero: heure écrite}. Au TOP DÉPART,
// course.departGroupe = heure du top : le chrono de ces joueurs part du top, pas de la pose du bracelet.

export const MODES = {
  chrono: 'Chrono : toutes les bornes, ordre libre',
  impose: 'Parcours imposé : bornes dans l\'ordre',
  manches: 'Parcours imposé en 2 manches : bornes dans l\'ordre, mi-temps (bornes recachées ailleurs), puis nouvel ordre',
  orient2: 'Orientation en 2 manches : points 10 / 5 / 2 / 1 dans chaque manche, mi-temps (bornes recachées ailleurs), total des 2 manches',
  score: 'Orientation : le 1er à trouver une borne gagne 10 points, le 2e 5, le 3e 2, les suivants 1',
  marathon: 'Marathon : le plus de bornes avant la fin du temps ; la même borne 2 fois de suite fait perdre 1 point',
  battle: 'Battle royale : capture les bornes aux couleurs de ton équipe',
};

// Équipes de couleur (02/12/2026). Le numéro (1-4) est écrit sur le bracelet avec le joueur (bits 13-15) :
// en battle royale, la borne prend la couleur de l'équipe. Même ordre que format::couleurEquipe (firmware).
export const EQUIPES = [
  { n: 1, nom: 'Rouges', ico: '🔴', couleur: '#ef4444' },
  { n: 2, nom: 'Bleus', ico: '🔵', couleur: '#3b82f6' },
  { n: 3, nom: 'Verts', ico: '🟢', couleur: '#22c55e' },
  { n: 4, nom: 'Jaunes', ico: '🟡', couleur: '#eab308' },
];
export function numeroEquipe(nom) { return EQUIPES.find((e) => e.nom === nom)?.n || 0; }
// Numéro écrit sur le bracelet : joueur + équipe
export function numeroBracelet(j) { return (j.numero & 0x1FFF) | (numeroEquipe(j.equipe) << 13); }

// Battle royale : rejoue toutes les captures (pointages signés de tous les bracelets lus à l'arrivée, dans l'ordre
// du temps). La borne appartient à la dernière équipe passée. Fin de partie = début + temps de jeu (ou « maintenant »
// si la partie n'est pas finie). Gagne l'équipe qui tient le plus de bornes à la fin ; égalité : temps de possession.
export function battle(course, maintenant = Infinity) {
  const departs = Object.values(course.arrivees).map((a) => a.depart).filter(Boolean);
  const debut = course.departGroupe || (departs.length ? Math.min(...departs) : 0);
  const fin = Math.min(debut + (course.limiteMin || 30) * 60, maintenant);
  const captures = [];
  for (const [num, a] of Object.entries(course.arrivees)) {
    const j = joueur(course, Number(num)); const eq = j && numeroEquipe(j.equipe);
    if (!eq || !a.depart) continue;
    for (const p of a.pointages || []) {
      const t = a.depart + p.s;
      if (p.sig && t >= debut && t <= fin) captures.push({ t, borne: p.borne, eq, joueur: j.numero });
    }
  }
  captures.sort((x, y) => x.t - y.t);
  const tenue = {}, depuis = {}, possession = {}, nb = {}, parJoueur = {};
  for (const c of captures) {
    nb[c.eq] = (nb[c.eq] || 0) + 1; parJoueur[c.joueur] = (parJoueur[c.joueur] || 0) + 1;
    if (tenue[c.borne] === c.eq) continue;
    if (tenue[c.borne]) possession[tenue[c.borne]] = (possession[tenue[c.borne]] || 0) + (c.t - depuis[c.borne]);
    tenue[c.borne] = c.eq; depuis[c.borne] = c.t;
  }
  for (const [b, eq] of Object.entries(tenue)) possession[eq] = (possession[eq] || 0) + (fin - depuis[b]);
  // 07/12/2026 : LA COULEUR DE LA BORNE FAIT FOI. Dès que l'animateur a relevé la couleur d'au moins une borne
  // (course.releve = {borne: n° d'équipe, 0 = blanche}), c'est ce relevé qui compte, pour toutes les bornes ; les
  // pointages des bracelets ne servent plus qu'aux captures (points bonus). Sans relevé : estimation par les bracelets.
  const releve = course.releve && Object.keys(course.releve).length ? course.releve : null;
  const finale = releve ? Object.fromEntries(Object.entries(releve).filter(([, eq]) => eq)) : tenue;
  const equipes = EQUIPES.filter((e) => course.joueurs.some((j) => j.equipe === e.nom)).map((e) => {
    const bornes = Object.keys(finale).filter((b) => finale[b] === e.n).map(Number).sort((x, y) => x - y);
    return { ...e, bornes, points: POINTS_BORNE * bornes.length, possession: possession[e.n] || 0, captures: nb[e.n] || 0 };
  });
  // 10 points par borne tenue à la fin ; égalité : le plus de captures (puis, sans relevé, le temps de possession)
  const ordre = (x, y) => (y.points - x.points) || (y.captures - x.captures) || (releve ? 0 : y.possession - x.possession);
  equipes.sort(ordre);
  let rang = 0, prec = null;
  for (const e of equipes) { if (!prec || ordre(prec, e) !== 0) rang++; e.rang = rang; prec = e; }
  return { debut, fin, tenue: finale, releve: !!releve, equipes, parJoueur };
}
export const POINTS_BORNE = 10;

export function nouvelleCourse(nom, { mode = 'chrono', bornes = [], points = {}, limiteMin = 30 } = {}) {
  // Identifiant 32 bits aléatoire non nul : les bornes refusent les bracelets d'une autre course.
  const id = (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0) || 1;
  return { id, nom, date: new Date().toISOString().slice(0, 10), mode, bornes: [...bornes], points: { ...points },
           limiteMin, departGroupe: null, joueurs: [], arrivees: {} };
}

// Les numéros ne reviennent jamais en arrière (même après « Tout effacer ») : un ancien bracelet de cette course
// porte encore son numéro, il ne doit pas tomber sur un nouveau joueur.
export function prochainNumero(course) {
  return course.joueurs.reduce((m, j) => Math.max(m, j.numero), course.dernierNumero || 0) + 1;
}

// Jeu en équipes (02/12/2026) : il faut au moins 3 joueurs, et au moins 2 joueurs dans une même couleur.
// Rend null si c'est bon, sinon la raison (à afficher).
// Équipes (02/12/2026) : il faut au moins 2 couleurs différentes (à 2 joueurs, donc une couleur chacun : un contre
// un, c'est permis). En battle royale, tout le monde doit avoir une couleur.
export function problemeEquipes(course) {
  if (course.joueurs.length < 2) return 'il faut au moins 2 joueurs';
  if (course.mode === 'battle' && course.joueurs.some((j) => !j.equipe)) return 'en battle royale, chaque joueur doit avoir une couleur';
  const couleurs = new Set(course.joueurs.map((j) => j.equipe).filter(Boolean));
  if (couleurs.size < 2) return 'il faut au moins 2 couleurs différentes';
  return null;
}

export function ajouterJoueur(course, nom, equipe = '') {
  const j = { numero: prochainNumero(course), nom: nom.trim(), equipe: equipe.trim(), uid: null };
  course.joueurs.push(j);
  course.dernierNumero = j.numero;
  return j;
}

// Tout effacer : joueurs, arrivées, départ groupé. La course (nom, mode, bornes) reste.
export function effacerJoueurs(course) {
  course.dernierNumero = prochainNumero(course) - 1;
  course.joueurs = []; course.arrivees = {}; course.prets = {}; course.departGroupe = null;
  delete course.modeDepart; delete course.miTemps; delete course.departManche2; delete course.prets2;
}

// Tout remettre à zéro (Départ) : plus personne n'est parti, plus d'arrivées ni de top. Les joueurs restent.
// Les bracelets gardent leur ancienne heure de départ : remiseAZero permet de les refuser à l'arrivée
// tant qu'ils ne sont pas repassés au Départ.
// Battle royale (03/12/2026) : les bracelets « prêts » (départ écrit à l'inscription) le restent pour la partie
// suivante : seules les captures après le nouveau TOP comptent.
export function remettreAZero(course, maintenant) {
  const garder = course.mode === 'battle' ? course.prets || {} : {};
  for (const j of course.joueurs) if (!garder[j.numero] || garder[j.numero] !== j.depart) j.depart = 0;
  course.arrivees = {}; course.prets = { ...garder }; course.departGroupe = null;
  delete course.modeDepart;                         // on peut de nouveau choisir individuel ou groupé
  delete course.fin;
  delete course.releve;                              // battle : couleurs des bornes relevées à la fin
  delete course.miTemps; delete course.departManche2; delete course.prets2; // 2 manches : retour à la manche 1
  course.remiseAZero = maintenant;
}

// « Arrêter la course » (02/12/2026) : les chronos s'arrêtent à cette heure. Un joueur peut encore rapporter son
// bracelet, mais ce qu'il a fait après l'arrêt ne compte plus (bornes après l'arrêt ignorées, arrivée après
// l'arrêt = non classé en contre la montre).
export function arreter(course, maintenant) { course.fin = maintenant; }

export function joueur(course, numero) {
  return course.joueurs.find((j) => j.numero === numero) || null;
}

// Pointages valides et dédoublonnés : signature correcte, une même borne badgée deux fois de suite
// ne compte qu'une fois (la borne ne réécrit pas, mais on se protège quand même).
// Jeux à points (classés au score, pas au temps)
export const aPoints = (course) => course.mode === 'score' || course.mode === 'marathon' || course.mode === 'orient2';
// Jeux en 2 manches avec mi-temps (09/12/2026) : parcours imposé et orientation
export const deuxManches = (course) => course?.mode === 'manches' || course?.mode === 'orient2';
// Parcours imposé (09/12/2026, de retour) : l'ordre est course.ordre (tiré au hasard dans l'appli). S'il ne correspond
// plus aux bornes de la course (borne ajoutée / retirée), on prend les bornes dans l'ordre des numéros.
export function ordreImpose(course) {
  const o = course.ordre || [];
  const ok = o.length === course.bornes.length && course.bornes.every((b) => o.includes(b));
  return ok ? [...o] : [...course.bornes];
}

// Parcours en 2 manches (09/12/2026) : mêmes bornes, recachées ailleurs à la mi-temps, dans un nouvel ordre
// (course.ordre2). Manche 1 = course.ordre ; le joueur pose son bracelet à l'arrivée = mi-temps
// (course.miTemps {numero: {heure, depart, pointages}}). La 2e manche repart COMME LA 1re (09/12/2026, demande
// de l'utilisateur) : chacun repose son bracelet au Départ (nouveau départ écrit, bracelet vidé ;
// course.prets2 {numero: départ écrit}), puis TOP 2e manche = course.departManche2. Un retardataire après le TOP 2
// reçoit le départ du TOP. Temps = manche 1 (départ -> mi-temps) + manche 2 (TOP 2 -> arrivée) : la pause ne compte pas.
export function ordreManche2(course) {
  const o = course.ordre2 || [];
  const ok = o.length === course.bornes.length && course.bornes.every((b) => o.includes(b));
  return ok ? [...o] : [...course.bornes];
}
// Plus longue suite de l'ordre trouvée dans les pointages (dans l'ordre ; bornes en trop tolérées)
function suiteOrdre(pointages, ordre) {
  let k = 0;
  for (const p of pointages) if (k < ordre.length && p.borne === ordre[k]) k++;
  return k;
}
// Les manches se séparent par le CONTENU du bracelet lu à la mi-temps (pas par l'heure : l'horloge d'une borne
// peut avoir quelques secondes d'écart avec la principale). Manche 1 = pointages lus à la mi-temps,
// manche 2 = ceux ajoutés ensuite. Bornes après l'arrêt de la course ignorées.
// Un bracelet rendu avant l'arrêt garde tous ses pointages (l'horloge d'une borne peut avancer d'une seconde ou deux).
function avantFin(course, a) { return (p) => !course.fin || !a.depart || (a.heure && a.heure <= course.fin) || a.depart + p.s <= course.fin; }
// Manche 1 d'un joueur revenu à la mi-temps : {temps, ordre, ordreOk}
export function resultatManche1(course, mi, numero) {
  const depart = departEffectif(course, mi, numero);
  const ordre = ordreImpose(course);
  const ordreOk = suiteOrdre(pointagesValides((mi.pointages || []).filter(avantFin(course, mi))), ordre);
  const m = { temps: depart ? mi.heure - depart : null, ordre, ordreOk };
  if (course.mode === 'orient2') Object.assign(m, pointsManche(course, 1, numero));
  return m;
}
// Orientation en 2 manches : points d'un joueur dans une manche -> {parBorne: {borne: {rang, points}}, points}
export function pointsManche(course, manche, numero) {
  const parBorne = {}; let points = 0;
  for (const [b, l] of decouvertesManche(course, manche)) {
    const i = l.findIndex((x) => x.numero === numero);
    if (i < 0) continue;
    parBorne[b] = { rang: i + 1, points: pointsOrientation(i) };
    points += pointsOrientation(i);
  }
  return { parBorne, points };
}
// Heure de départ de la manche 2 d'un joueur (bracelet arrivé avec le départ `depart`) : le TOP 2 s'il était prêt
// avant, sinon le départ écrit sur son bracelet. null s'il n'est pas reparti pour la manche 2.
export function departManche2(course, numero, depart) {
  const mi = course.miTemps?.[numero];
  if (!mi || !course.departManche2 || !depart || depart === mi.depart) return null;
  const pret = course.prets2?.[numero];
  return pret === depart && pret <= course.departManche2 ? course.departManche2 : depart;
}

export function pointagesValides(pointages) {
  const res = [];
  for (const p of pointages || []) {
    if (!p.sig) continue;
    if (res.length && res[res.length - 1].borne === p.borne) continue;
    res.push(p);
  }
  return res;
}

// Orientation (02/12/2026) : chaque borne rapporte plus au premier qui la trouve. Points selon l'ordre d'arrivée sur
// la borne (heure réelle = départ du bracelet + secondes du pointage) : 10, 5, 2, puis 1 pour tous les suivants.
export const POINTS_ORIENTATION = [10, 5, 2, 1];
export function pointsOrientation(rang) { return POINTS_ORIENTATION[rang] ?? 1; }
// borne -> [{numero, t}] trié par heure de découverte (une seule fois par joueur et par borne)
export function decouvertes(course) {
  return decouvertesDe(Object.entries(course.arrivees).map(([n, a]) => [n, a, -Infinity]));
}
// Orientation en 2 manches : découvertes de la manche 1 (bracelets lus à la mi-temps) ou de la manche 2
// (bracelets arrivés, repartis au Départ ; bornes avant le TOP 2 ignorées)
export function decouvertesManche(course, m) {
  if (m === 1) return decouvertesDe(Object.entries(course.miTemps || {}).map(([n, mi]) => [n, { ...mi, pointages: (mi.pointages || []).filter(avantFin(course, mi)) }, -Infinity]));
  const l = [];
  for (const [n, a] of Object.entries(course.arrivees)) {
    const d2 = departManche2(course, Number(n), a.depart);
    if (d2) l.push([n, { ...a, pointages: (a.pointages || []).filter(avantFin(course, a)) }, d2]);
  }
  return decouvertesDe(l);
}
// [[numero, {depart, pointages}, heure mini]] -> borne -> [{numero, t}]
function decouvertesDe(liste) {
  const parBorne = new Map();
  for (const [n, a, mini] of liste) {
    if (!a.depart) continue;
    const vues = new Set();
    for (const p of pointagesValides(a.pointages)) {
      if (vues.has(p.borne) || a.depart + p.s < mini) continue;
      vues.add(p.borne);
      if (!parBorne.has(p.borne)) parBorne.set(p.borne, []);
      parBorne.get(p.borne).push({ numero: Number(n), t: a.depart + p.s });
    }
  }
  for (const l of parBorne.values()) l.sort((x, y) => x.t - y.t);
  return parBorne;
}

// Heure de départ qui compte pour le chrono : le top pour un joueur « prêt » avant le top, sinon celle du bracelet.
export function departEffectif(course, arrivee, numero) {
  if (!arrivee.depart) return null;
  const top = course.departGroupe, pret = course.prets?.[numero];
  return top && pret === arrivee.depart && pret <= top ? top : arrivee.depart;
}

// Résultat d'un joueur arrivé. Rend {temps (s), bornesOk, manquantes, erreurs, falsifies, points, penalite, total}.
export function resultat(course, arrivee, numero) {
  const brut = arrivee.pointages || [];
  // bornes pointées après l'arrêt de la course : ne comptent pas
  const valides = pointagesValides(brut).filter(avantFin(course, arrivee));
  const apresFin = !!course.fin && arrivee.heure > course.fin;
  const falsifies = brut.filter((p) => !p.sig).length;
  const depart = departEffectif(course, arrivee, numero);
  const temps = depart ? arrivee.heure - depart : null;
  const vues = new Set(valides.map((p) => p.borne));
  const attendues = course.bornes;
  const manquantes = attendues.filter((b) => !vues.has(b));
  const r = { temps, bornesOk: attendues.filter((b) => vues.has(b)), manquantes, erreurs: [], falsifies, points: 0, penalite: 0, total: 0, apresFin };
  if (apresFin && !aPoints(course)) r.erreurs.push('rentré après l’arrêt de la course');
  // Pointage avant le top (joueur « prêt » parti trop tôt) : signalé, l'animateur décide
  if (depart && depart > arrivee.depart) {
    const tot = valides.filter((p) => arrivee.depart + p.s < depart).map((p) => p.borne);
    if (tot.length) r.erreurs.push(`parti avant le top (borne${tot.length > 1 ? 's' : ''} ${tot.join(', ')})`);
  }

  if (course.mode === 'impose') {
    // Plus longue suite des bornes attendues, dans l'ordre, trouvée parmi les pointages.
    const ordre = ordreImpose(course);
    let k = 0;
    for (const p of valides) if (k < ordre.length && p.borne === ordre[k]) k++;
    if (k < ordre.length) r.erreurs.push(`ordre : arrêté à la borne ${ordre[k]} (${k}/${ordre.length})`);
    r.ordreOk = k; r.ordre = ordre;
  }
  if (deuxManches(course)) {
    const mi = course.miTemps?.[numero];
    const o1 = ordreImpose(course), o2 = ordreManche2(course);
    const m1 = mi ? resultatManche1(course, mi, numero) : { temps: null, ordreOk: suiteOrdre(valides, o1) };
    const d2 = departManche2(course, numero, arrivee.depart);
    // bracelet vidé au départ de la manche 2 : tous ses pointages sont de la manche 2
    const p2 = d2 ? pointagesValides((arrivee.pointages || []).filter(avantFin(course, arrivee))) : [];
    const k2 = suiteOrdre(p2, o2);
    const tot = p2.filter((p) => arrivee.depart + p.s < d2).map((p) => p.borne);
    if (tot.length) r.erreurs.push(`manche 2 : parti avant le top (borne${tot.length > 1 ? 's' : ''} ${tot.join(', ')})`);
    if (mi && !d2) r.erreurs.push('pas reparti au Départ pour la manche 2');
    r.temps1 = m1.temps; r.temps2 = d2 ? arrivee.heure - d2 : null;
    r.temps = r.temps1 != null && r.temps2 != null ? r.temps1 + r.temps2 : null;
    if (!mi) r.erreurs.push('pas revenu à la mi-temps');
    if (course.mode === 'orient2') {
      const p1 = mi ? pointsManche(course, 1, numero) : { parBorne: {}, points: 0 }, p2 = pointsManche(course, 2, numero);
      r.parBorne1 = p1.parBorne; r.parBorne2 = p2.parBorne; r.points1 = p1.points; r.points2 = p2.points;
      r.points = p1.points + p2.points; r.total = r.points;
      r.bornesOk = course.bornes.filter((b) => p1.parBorne[b] || p2.parBorne[b]);
      r.manquantes = course.bornes.filter((b) => !r.bornesOk.includes(b));
      r.erreurs = r.erreurs.filter((e) => !/^ordre/.test(e));
      return r;
    }
    if (m1.ordreOk < o1.length) r.erreurs.push(`manche 1 : arrêté à la borne ${o1[m1.ordreOk]} (${m1.ordreOk}/${o1.length})`);
    if (mi && k2 < o2.length) r.erreurs.push(`manche 2 : arrêté à la borne ${o2[k2]} (${k2}/${o2.length})`);
    r.ordre = [...o1, ...o2];
    r.okOrdre = [...o1.map((_, i) => i < m1.ordreOk), ...o2.map((_, i) => i < k2)];
    r.ordreOk = r.okOrdre.filter(Boolean).length;
    // « manquantes » : bornes pas trouvées dans l'une ou l'autre manche (pour le classement et le CSV)
    r.manquantes = [...new Set(r.ordre.filter((_, i) => !r.okOrdre[i]))];
    r.bornesOk = course.bornes.filter((b) => !r.manquantes.includes(b));
  }
  if (course.mode === 'marathon') {
    // Marathon (09/12/2026) : +1 par borne pointée pendant le temps de jeu, −1 quand c'est la même borne que juste
    // avant (la borne ne l'écrit que si le 2e badge vient au moins 10 s après le 1er : fw 1.3.0).
    const limite = Math.min(depart ? depart + (course.limiteMin || 5) * 60 : Infinity, course.fin || Infinity);
    let prec = null;
    r.bornesVues = 0; r.doubles = 0;
    for (const p of brut) {
      if (!p.sig || !arrivee.depart) continue;
      const t = arrivee.depart + p.s;
      if (depart && t < depart) continue;            // avant le top
      if (t > limite) break;                         // après la fin du temps
      if (prec === p.borne) r.doubles++; else r.bornesVues++;
      prec = p.borne;
    }
    r.points = r.bornesVues; r.penalite = r.doubles; r.total = r.bornesVues - r.doubles;
  }
  if (course.mode === 'score') {
    // points de chaque borne selon que le joueur l'a trouvée 1er, 2e, 3e… (r.parBorne : {borne: {rang, points}})
    const dec = decouvertes(course);
    r.parBorne = {};
    for (const [b, l] of dec) {
      const i = l.findIndex((x) => x.numero === numero);
      if (i < 0) continue;
      r.parBorne[b] = { rang: i + 1, points: pointsOrientation(i) };
      r.points += pointsOrientation(i);
    }
    // 09/12/2026 : plus de temps de jeu en orientation, donc plus de pénalité de retard
    r.total = r.points - r.penalite;
  }
  return r;
}

// Classement : rend [{joueur, arrivee, r, rang}] trié, les non classés (manque une borne, ordre faux) à la fin.
export function classement(course) {
  const lignes = [];
  for (const [numero, arrivee] of Object.entries(course.arrivees)) {
    const j = joueur(course, Number(numero));
    if (!j) continue;
    const r = resultat(course, arrivee, Number(numero));
    const complet = aPoints(course) ? true
      : r.apresFin ? false
      : course.mode === 'impose' || course.mode === 'manches' ? r.ordreOk === r.ordre.length
      : r.manquantes.length === 0;
    lignes.push({ joueur: j, arrivee, r, complet });
  }
  const cle = aPoints(course)
    ? (a, b) => (b.r.total - a.r.total) || ((a.r.temps ?? 1e9) - (b.r.temps ?? 1e9))
    : (a, b) => (b.complet - a.complet) || (b.r.bornesOk.length - a.r.bornesOk.length) || ((a.r.temps ?? 1e9) - (b.r.temps ?? 1e9));
  lignes.sort(cle);
  let rang = 0;
  for (const l of lignes) l.rang = l.complet ? ++rang : null;
  return lignes;
}

// Classement par équipe : somme des temps des membres arrivés complets (chrono / imposé), ou des scores.
export function classementEquipes(course) {
  const eq = new Map();
  for (const l of classement(course)) {
    const nom = l.joueur.equipe;
    if (!nom) continue;
    const e = eq.get(nom) || { equipe: nom, membres: 0, complets: 0, temps: 0, score: 0 };
    e.membres++;
    if (l.complet) { e.complets++; e.temps += l.r.temps ?? 0; }
    e.score += l.r.total;
    eq.set(nom, e);
  }
  const liste = [...eq.values()];
  liste.sort(aPoints(course) ? (a, b) => b.score - a.score : (a, b) => (b.complets - a.complets) || (a.temps - b.temps));
  return liste;
}

export function formatTemps(s) {
  if (s === null || s === undefined) return '—';
  const neg = s < 0; s = Math.abs(Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const t = h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  return neg ? '-' + t : t;
}

export function versCSV(course) {
  const l = [['Rang', 'N°', 'Nom', 'Équipe', 'Temps', 'Bornes', 'Manquantes', 'Points', 'Pénalité', 'Total', 'Remarques'].join(';')];
  for (const x of classement(course)) {
    l.push([x.rang ?? 'NC', x.joueur.numero, x.joueur.nom, x.joueur.equipe, formatTemps(x.r.temps), x.r.bornesOk.join(' '),
            x.r.manquantes.join(' '), x.r.points, x.r.penalite, x.r.total,
            [...x.r.erreurs, x.r.falsifies ? `${x.r.falsifies} pointage(s) non signé(s)` : ''].filter(Boolean).join(' / ')]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'));
  }
  return l.join('\r\n');
}

// Clé du kit : 16 octets aléatoires en hexadécimal (la même sur toutes les bornes d'un kit).
export function nouvelleCle() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
