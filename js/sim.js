// Borne principale simulée : même protocole que le firmware (Firmware/PROTOCOLE.md), pour essayer l'appli
// sans matériel. Les bracelets « posés » se choisissent dans le panneau du simulateur (app.js).

const maintenant = () => Math.floor(Date.now() / 1000);

export class TransportSimule {
  constructor() {
    this.bracelets = new Map();   // uid -> contenu du badge (format de la réponse « badge »)
    this.pose = null;             // uid du badge posé
    this.cle = null; this.course = 0; this.ecoute = true; this.decalage = 0;
    this.carte = { id: 'SIM000000001', role: 'principale', numero: 0, cle: null };
    for (let i = 1; i <= 6; i++) this.bracelets.set(`04SIM${String(i).padStart(9, '0')}`, { type: 'vierge' });
    this.bracelets.set('04SIMANIM00001', { type: 'vierge', animateur: true });
  }

  // « Débranche » la carte simulée et en « branche » une neuve (borne de parcours sans numéro).
  nouvelleCarte() {
    if (this.carte.role === 'principale') this.principale = this.carte;   // gardée pour « Rebrancher la principale »
    const id = 'SIM' + Math.random().toString(16).slice(2, 11).toUpperCase().padEnd(9, '0');
    this.carte = { id, role: 'borne', numero: 0, cle: null };
  }

  // Rebranche la principale simulée (celle du début), avec ce qu'elle a gardé (clé, liste du kit)
  rebrancherPrincipale() { if (this.principale) this.carte = this.principale; }

  async ouvrir(surLigne, surFin) { this.surLigne = surLigne; this.surFin = surFin; return 'Borne simulée'; }
  async fermer() { this.surFin = null; }
  heure() { return maintenant() + this.decalage; }

  repondre(m) { setTimeout(() => this.surLigne?.(JSON.stringify(m)), 40); }

  decrire(uid) {
    const b = this.bracelets.get(uid);
    return { uid, ...structuredClone(b) };
  }

  // Pose (uid) ou retire (null) un badge. Le mode écoute émet un événement à la pose.
  poser(uid) {
    this.pose = uid;
    if (uid && this.ecoute && !this.occupe) this.repondre({ evt: 'badge', heure: this.heure(), badge: this.decrire(uid) });
  }

  // Simule le passage du bracelet posé sur une borne de parcours (n°) : ajoute un pointage signé.
  pointer(numero) {
    const b = this.pose && this.bracelets.get(this.pose);
    if (b?.type === 'animateur') {                // carte passée sur la borne : elle y laisse son compte rendu
      b.bornes = b.bornes.filter((r) => r.numero !== numero);
      b.bornes.push({ numero, pile_mv: 1300, ecart_s: null, allumee: false, heure_ok: false, pile_faible: false });
      return true;
    }
    if (!b || b.type !== 'bracelet' || !b.depart) return false;
    const s = Math.max(0, this.heure() - b.depart), der = b.pointages[b.pointages.length - 1];
    if (der && der.borne === numero && s < der.s + 10) return true;   // fw 1.3.0 : même borne écrite seulement après 10 s
    b.pointages.push({ borne: numero, s, sig: true });
    return true;
  }

  async attendreBadge(delai) {
    const fin = Date.now() + delai;
    while (!this.pose && Date.now() < fin) await new Promise((r) => setTimeout(r, 100));
    return this.pose;
  }

  async ecrire(texte) {
    const req = JSON.parse(texte);
    const rep = { ok: true, cmd: req.cmd, id: req.id };
    const err = (e) => { rep.ok = false; rep.erreur = e; };
    this.occupe = true;
    try {
      switch (req.cmd) {
        case 'info':
          Object.assign(rep, { role: this.carte.role, fw: 1, numero: this.carte.numero, course: this.course,
                               cle: !!this.carte.cle, allumee: true, pile_mv: this.carte.role === 'borne' ? 1290 : 0,
                               heure: this.heure(), temp_c: 21.5, simule: true, id_carte: this.carte.id, liaison: 'usb' });
          if (this.carte.cle) rep.cle_id = await empreinteCle(this.carte.cle);
          break;
        case 'heure': rep.heure = this.heure(); break;
        case 'regler_heure': this.decalage = req.heure - maintenant(); break;
        case 'cle': this.cle = req.cle; this.carte.cle = req.cle; break;
        case 'numero': this.carte.numero = req.numero; break;
        case 'role':
          rep.redemarrage = req.role !== this.carte.role;
          this.carte.role = req.role;
          break;
        case 'bip': case 'couleur': break;
        // 09/12/2026 (fw 1.1.0) : la principale garde la liste du kit et donne la clé
        case 'kit_lire':
          if (this.carte.role !== 'principale') { err('commande inconnue'); break; }
          rep.enregistre = this.carte.kit !== undefined; rep.bornes = this.carte.kit ?? ''; break;
        case 'kit_ecrire':
          if (this.carte.role !== 'principale') { err('commande inconnue'); break; }
          this.carte.kit = req.bornes; break;
        // 10/12/2026 (fw 1.3.4) : la principale garde aussi les joueurs de la course en cours, en morceaux
        case 'joueurs_lire': {
          if (this.carte.role !== 'principale') { err('commande inconnue'); break; }
          const j = this.carte.joueurs || [];
          rep.total = j.length; if (req.morceau < j.length) rep.texte = j[req.morceau]; break;
        }
        case 'joueurs_ecrire':
          if (this.carte.role !== 'principale') { err('commande inconnue'); break; }
          if (req.total > 16 || new TextEncoder().encode(req.texte || '').length > 900) { err('joueurs : 16 morceaux, 900 octets max'); break; }
          if (req.morceau === 0) this.carte.joueursEnCours = [];
          if (req.total > 0) this.carte.joueursEnCours[req.morceau] = req.texte;
          if (req.morceau === req.total - 1 || req.total === 0) this.carte.joueurs = this.carte.joueursEnCours.slice(0, req.total);
          break;
        case 'cle_lire':
          if (this.carte.role !== 'principale') { err('commande inconnue'); break; }
          if (!this.carte.cle) { err('cle du kit absente'); break; }
          rep.cle = this.carte.cle; break;
        case 'ecoute': this.ecoute = req.on ?? true; break;
        case 'lire': case 'inscrire': case 'depart': case 'effacer': case 'carte': {
          const uid = await this.attendreBadge(req.delai_ms ?? 3000);
          if (!uid) { err('aucun badge'); break; }
          const b = this.bracelets.get(uid);
          if (req.cmd === 'inscrire') {
            Object.assign(b, { type: 'bracelet', valide: true, course: req.course ?? this.course, joueur: req.joueur ?? 0,
                               depart: req.depart ?? 0, capacite: 61, pointages: [] });
          } else if (req.cmd === 'depart') {
            if (req.uid && req.uid !== uid) { err('autre bracelet'); break; }
            if (b.type !== 'bracelet') { err('bracelet non inscrit'); break; }
            b.depart = req.heure ?? this.heure(); b.pointages = [];
          } else if (req.cmd === 'effacer') {
            for (const k of Object.keys(b)) if (k !== 'animateur') delete b[k];
            b.type = 'vierge';
          } else if (req.cmd === 'carte') {
            if (!this.cle) { err('cle du kit absente'); break; }
            const bornes = [];
            Object.assign(b, { type: 'animateur', valide: true, heure: (req.heure ?? true) ? this.heure() : 0,
                               course: req.course ?? 0, numero: req.numero ?? 0, lumiere: req.lumiere ?? 1,
                               couleur: req.couleur ?? [0, 0, 255], fin: req.fin ?? 0, ramassage: req.ramassage ?? 60,
                               bornes: req.effacer_cr === false ? (b.bornes || []) : bornes });
          }
          if (rep.ok && req.cmd !== 'effacer') rep.badge = this.decrire(uid);
          break;
        }
        default: err('commande inconnue');
      }
    } finally { this.occupe = false; }
    this.repondre(rep);
  }
}

// Empreinte de la clé, comme le firmware 1.1.0 : 4 premiers octets du SHA-256 des 16 octets, en hexa majuscules
export async function empreinteCle(cleHex) {
  if (!globalThis.crypto?.subtle || !/^[0-9a-f]{32}$/i.test(cleHex || '')) return null;
  const o = new Uint8Array(cleHex.match(/../g).map((x) => parseInt(x, 16)));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', o));
  return [...h.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
