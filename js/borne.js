// Liaison avec la borne principale (Firmware/PROTOCOLE.md) : une commande JSON par ligne, une réponse JSON
// par ligne, plus des événements spontanés ({"evt":"badge",...}).
//
// Transports, même interface :
//  - tablette Android (Capacitor) : module natif LaRaceUsb (usb-serial-for-android) ;
//  - PC, Chrome ou Edge : Web Serial (navigator.serial) ;
//  - Bluetooth (07/12/2026, firmware 4.7) : iPhone / iPad et Android (module natif BluetoothLe), ou Chrome
//    (Web Bluetooth). Sans câble : c'est la seule liaison possible sur iOS ;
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

// ---- Bluetooth : service « Nordic UART » de la borne principale (Firmware/src/principale/bluetooth.cpp)
const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';   // l'appli écrit
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';   // la borne notifie
const enHex = (octets) => Array.from(octets, (o) => o.toString(16).padStart(2, '0')).join('');
const deHex = (h) => { h = String(h).replace(/[^0-9a-f]/gi, ''); const o = new Uint8Array(h.length / 2);
  for (let i = 0; i < o.length; i++) o[i] = parseInt(h.substr(2 * i, 2), 16); return o; };

class TransportBluetooth {
  constructor() { this.natif = !!window.Capacitor?.isNativePlatform?.(); }
  async ouvrir(surLigne, surFin) {
    const dec = new TextDecoder();
    let reste = '';
    const recu = (octets) => {
      reste += dec.decode(octets, { stream: true });
      let i;
      while ((i = reste.indexOf(String.fromCharCode(10))) >= 0) { surLigne(reste.slice(0, i)); reste = reste.slice(i + 1); }
    };
    this.fini = () => { if (this.actif) { this.actif = false; surFin(); } };
    if (this.natif) {
      const B = this.ble = window.Capacitor.Plugins.BluetoothLe;
      await B.initialize({ androidNeverForLocation: true });
      // fenêtre du système : liste des bornes principales à portée (« MyStrow Race XXXX »)
      const d = await B.requestDevice({ services: [NUS], optionalServices: [] });
      this.id = d.deviceId;
      this.ecouteFin = await B.addListener(`disconnected|${this.id}`, () => this.fini());
      await B.connect({ deviceId: this.id, timeout: 10000 });
      this.ecouteTx = await B.addListener(`notification|${this.id}|${NUS}|${NUS_TX}`, (e) => recu(deHex(e?.value || '')));
      await B.startNotifications({ deviceId: this.id, service: NUS, characteristic: NUS_TX });
      this.actif = true;
      return `Bluetooth (${d.name || 'borne'})`;
    }
    if (!navigator.bluetooth) throw new Error('Bluetooth indisponible : utilise Chrome (PC ou Android), ou l’appli sur iPhone / iPad');
    this.appareil = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS] }, { namePrefix: 'MyStrow Race' }], optionalServices: [NUS] });
    this.appareil.addEventListener('gattserverdisconnected', () => this.fini());
    const gatt = await this.appareil.gatt.connect();
    const service = await gatt.getPrimaryService(NUS);
    this.rx = await service.getCharacteristic(NUS_RX);
    const tx = await service.getCharacteristic(NUS_TX);
    tx.addEventListener('characteristicvaluechanged', (e) => {
      const v = e.target.value; recu(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    await tx.startNotifications();
    this.actif = true;
    return `Bluetooth (${this.appareil.name || 'borne'})`;
  }
  // une commande peut dépasser un paquet Bluetooth : morceaux de 180 octets (la borne recolle jusqu au saut de ligne)
  async ecrire(texte) {
    const o = new TextEncoder().encode(texte);
    for (let i = 0; i < o.length; i += 180) {
      const m = o.slice(i, i + 180);
      if (this.natif) await this.ble.write({ deviceId: this.id, service: NUS, characteristic: NUS_RX, value: enHex(m) });
      else await this.rx.writeValueWithResponse(m);
    }
  }
  async fermer() {
    this.actif = false;
    try {
      if (this.natif) { this.ecouteTx?.remove(); this.ecouteFin?.remove(); await this.ble.disconnect({ deviceId: this.id }); }
      else this.appareil?.gatt?.disconnect();
    } catch (e) { /* déjà partie */ }
  }
}
export const bluetoothDisponible = () => !!window.Capacitor?.Plugins?.BluetoothLe && !!window.Capacitor?.isNativePlatform?.() || !!navigator.bluetooth;
const plateformeIos = () => window.Capacitor?.getPlatform?.() === 'ios';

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
  // Carte qui ne répond pas (restée en mode programmation après une mise à jour) : redémarrage normal par l'USB
  async redemarrer() {
    const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
    try {
      await this.port.setSignals({ dataTerminalReady: false, requestToSend: true }); await pause(200);
      await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
    } catch (e) { /* port déjà parti */ }
  }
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
  if (plateformeIos()) return;                      // pas d'USB sur iOS : Bluetooth seulement
  if (window.Capacitor?.isNativePlatform?.()) window.Capacitor.Plugins.LaRaceUsb?.addListener('branche', f);
  else if ('serial' in navigator) navigator.serial.addEventListener('connect', f);
}

export function transportDisponible() {
  if (plateformeIos()) return 'bluetooth';         // iPhone / iPad : USB impossible (iOS), le Bluetooth seulement
  if (window.Capacitor?.isNativePlatform?.()) return 'natif';
  if ('serial' in navigator) return 'webserial';
  if (navigator.bluetooth) return 'bluetooth';      // Chrome Android (site) : pas de Web Serial, mais le Bluetooth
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
      else if (t === 'bluetooth') transport = new TransportBluetooth();
      else throw new Error('Pas de liaison possible sur cet appareil (utiliser Chrome ou Edge sur PC, ou l’appli sur tablette / téléphone).');
    } else if (transport === 'bluetooth') {
      transport = new TransportBluetooth();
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

  async redemarrer() { await this.transport?.redemarrer?.(); }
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
