// Liaison avec la borne principale (Firmware/PROTOCOLE.md) : une commande JSON par ligne, une réponse JSON
// par ligne, plus des événements spontanés ({"evt":"badge",...}).
//
// Trois transports, même interface :
//  - tablette Android (Capacitor) : module natif LaRaceUsb (usb-serial-for-android) ;
//  - PC, Chrome ou Edge : Web Serial (navigator.serial) ;
//  - simulateur (sim.js) : pour essayer l'appli sans borne.

const VID_ESPRESSIF = 0x303a;

class TransportNatif {
  constructor() { this.plugin = window.Capacitor.Plugins.LaRaceUsb; }
  async ouvrir(surLigne, surFin) {
    this.ecouteLigne = await this.plugin.addListener('ligne', (e) => surLigne(e.texte));
    this.ecouteFin = await this.plugin.addListener('deconnecte', () => surFin());
    const r = await this.plugin.ouvrir();
    return r.nom || 'USB';
  }
  async ecrire(texte) { await this.plugin.ecrire({ texte }); }
  async fermer() {
    try { await this.plugin.fermer(); } catch (e) { /* déjà fermé */ }
    this.ecouteLigne?.remove(); this.ecouteFin?.remove();
  }
}

// Ferme un port Web Serial et attend qu'il le soit vraiment (2 s au plus). On ferme TOUJOURS une fois : un port dont
// la lecture a été annulée a readable = null mais reste ouvert (« The port is already open » à la réouverture).
export async function fermerPort(port) {
  if (!port) return true;
  try { await port.close(); } catch (e) { /* déjà fermé, ou encore verrouillé : voir la boucle */ }
  for (let k = 0; (port.readable || port.writable) && k < 20; k++) {
    try { await port.close(); } catch (e) { /* encore verrouillé : on réessaie */ }
    if (port.readable || port.writable) await new Promise((ok) => setTimeout(ok, 100));
  }
  return !(port?.readable || port?.writable);
}

class TransportWebSerial {
  async ouvrir(surLigne, surFin) {
    // Ports déjà autorisés : on ne prend qu'un port LIBRE (Chrome garde aussi ceux des cartes précédentes,
    // parfois encore ouverts) ; sinon, fenêtre de choix.
    const ports = (await navigator.serial.getPorts()).filter((p) => p.getInfo().usbVendorId === VID_ESPRESSIF && !p.readable);
    this.port = null;
    for (const p of ports) {
      try { await p.open({ baudRate: 115200 }); this.port = p; break; } catch (e) { /* débranché ou occupé : suivant */ }
    }
    if (!this.port) {
      const p = await navigator.serial.requestPort({ filters: [{ usbVendorId: VID_ESPRESSIF }] });
      if (p.readable) { try { await p.close(); } catch (e) { /* */ } }
      await p.open({ baudRate: 115200 });
      this.port = p;
    }
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: false });
    this.ecrivain = this.port.writable.getWriter();
    this.lecteur = this.port.readable.getReader();
    this.actif = true;
    (async () => {
      const dec = new TextDecoder();
      let reste = '';
      try {
        while (this.actif) {
          const { value, done } = await this.lecteur.read();
          if (done) break;
          reste += dec.decode(value, { stream: true });
          let i;
          while ((i = reste.indexOf('\n')) >= 0) { surLigne(reste.slice(0, i)); reste = reste.slice(i + 1); }
        }
      } catch (e) { /* port débranché, ou lecture rendue (liberer) */ }
      if (this.libere) return;                     // port passé à la mise à jour : on n'y touche plus
      // carte débranchée ou redémarrée : on referme le port, sinon Chrome le croit encore ouvert
      try { this.lecteur.releaseLock(); this.ecrivain.releaseLock(); await this.port.close(); } catch (e) { /* */ }
      if (this.actif) { this.actif = false; surFin(); }
    })();
    return 'USB (PC)';
  }
  async ecrire(texte) { await this.ecrivain.write(new TextEncoder().encode(texte)); }
  // Rend le port OUVERT et sans verrou (mise à jour du firmware) : le fermer puis le rouvrir ne marche pas,
  // Chrome le croit encore ouvert (« The port is already open », journal du 02/12/2026).
  liberer() {
    this.libere = true; this.actif = false;
    try { this.lecteur?.releaseLock(); } catch (e) { /* */ }
    try { this.ecrivain?.releaseLock(); } catch (e) { /* */ }
    return this.port;
  }
  async fermer() {
    // Chaque étape à part : un verrou qui refuse de se libérer ne doit pas empêcher la fermeture du port
    // (sinon il reste ouvert et la mise à jour ne peut pas le prendre : « The port is already open »).
    this.actif = false;
    try { await this.lecteur?.cancel(); } catch (e) { /* */ }
    try { this.lecteur?.releaseLock(); } catch (e) { /* */ }
    try { this.ecrivain?.releaseLock(); } catch (e) { /* */ }
    await fermerPort(this.port);
  }
}

// Prévient quand une borne est branchée : tablette (module natif), ou PC pour un port déjà autorisé.
export function surBranchement(f) {
  if (window.Capacitor?.isNativePlatform?.()) window.Capacitor.Plugins.LaRaceUsb.addListener('branche', f);
  else if ('serial' in navigator) navigator.serial.addEventListener('connect', f);
}

export function transportDisponible() {
  if (window.Capacitor?.isNativePlatform?.()) return 'natif';
  if ('serial' in navigator) return 'webserial';
  return null;
}

export class Borne extends EventTarget {
  constructor() {
    super();
    this.transport = null;
    this.attentes = new Map();     // id -> {resoudre, rejeter, minuterie}
    this.prochainId = 1;
    this.file = Promise.resolve(); // une commande à la fois : la borne traite les badges l'un après l'autre
    this.info = null;
  }

  get connectee() { return !!this.transport; }

  async connecter(transport) {
    if (!transport) {
      const t = transportDisponible();
      if (t === 'natif') transport = new TransportNatif();
      else if (t === 'webserial') transport = new TransportWebSerial();
      else throw new Error('Pas de liaison USB possible sur cet appareil (utiliser Chrome ou Edge sur PC, ou la tablette).');
    }
    const nom = await transport.ouvrir((l) => this.#recevoir(l), () => this.#fin());
    this.transport = transport;
    this.nom = nom;
    this.dispatchEvent(new CustomEvent('etat'));
    return nom;
  }

  // Passe le port ouvert à quelqu'un d'autre (mise à jour) ; l'appli est alors déconnectée
  liberer() {
    const t = this.transport;
    if (!t?.liberer) return null;
    this.transport = null;
    const port = t.liberer();
    this.#fin();
    return port;
  }

  async deconnecter() {
    const t = this.transport;
    this.transport = null;
    this.#fin();                  // l'affichage suit tout de suite, même si la fermeture du port traîne
    if (t) await Promise.race([t.fermer(), new Promise((ok) => setTimeout(ok, 1500))]);
  }

  #fin() {
    this.transport = null;
    this.info = null;
    for (const a of this.attentes.values()) { clearTimeout(a.minuterie); a.rejeter(new Error('Borne déconnectée')); }
    this.attentes.clear();
    this.dispatchEvent(new CustomEvent('etat'));
  }

  #recevoir(ligne) {
    ligne = ligne.trim();
    if (!ligne.startsWith('{')) return;             // journal de démarrage de l'ESP32, etc.
    let m;
    try { m = JSON.parse(ligne); } catch (e) { return; }
    // Bracelet : le numéro écrit porte aussi l'équipe (bits 13-15, battle royale) -> {joueur, equipe}
    if (m.badge?.type === 'bracelet' && typeof m.badge.joueur === 'number') {
      m.badge.equipe = m.badge.joueur >> 13; m.badge.joueur &= 0x1FFF;
    }
    if (m.evt) { this.dispatchEvent(new CustomEvent(m.evt, { detail: m })); return; }
    const a = this.attentes.get(m.id);
    if (!a) return;
    this.attentes.delete(m.id);
    clearTimeout(a.minuterie);
    a.resoudre(m);
  }

  // Envoie une commande et rend la réponse. Rejette si "ok":false (message de la borne dans l'erreur).
  commande(cmd, champs = {}, { delaiMs = 3000 } = {}) {
    const tache = this.file.then(() => new Promise((resoudre, rejeter) => {
      if (!this.transport) { rejeter(new Error('Borne non connectée')); return; }
      const id = this.prochainId++;
      const minuterie = setTimeout(() => {
        this.attentes.delete(id);
        rejeter(new Error('La borne ne répond pas'));
      }, delaiMs + 4000);
      this.attentes.set(id, { resoudre, rejeter, minuterie });
      this.transport.ecrire(JSON.stringify({ cmd, id, ...champs }) + '\n').catch(rejeter);
    }));
    this.file = tache.catch(() => {});
    return tache.then((r) => {
      if (!r.ok) { const e = new Error(r.erreur || 'erreur'); e.reponse = r; throw e; }
      return r;
    });
  }

  // Commande qui attend un badge posé : delai_ms transmis à la borne.
  surBadge(cmd, champs = {}, delaiMs = 3000) {
    return this.commande(cmd, { ...champs, delai_ms: delaiMs }, { delaiMs });
  }
}
