// Mise à jour du firmware des bornes depuis Chrome (PC, Web Serial), avec esptool-js (Espressif, web/vendor).
// Le firmware est publié avec le site par Firmware/outils/publier_firmware.py : web/firmware/version.json + race_vN.bin.
// Seule l'application est réécrite (0x10000) : les réglages de la borne (clé, numéro, rôle) restent.
import { ESPLoader, Transport } from '../vendor/esptool.js';

// Journal de diagnostic : envoyé au petit serveur local (serveur_dev.py -> journal_appli.txt) ; ignoré ailleurs
const etatPort = (p) => `readable=${!!p?.readable} writable=${!!p?.writable}`;
export function journal(...m) {
  const t = m.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  const h = new Date().toTimeString().slice(0, 8) + '.' + String(Date.now() % 1000).padStart(3, '0');
  console.log('[maj]', h, t);
  fetch('journal', { method: 'POST', body: `[navigateur ${h}] ${t}` }).catch(() => {});
}

// Transport d'esptool-js qui supporte un port resté ouvert : on le referme et on le rouvre
class TransportSur extends Transport {
  async connect(baud, options) {
    journal('esptool ouvre le port', etatPort(this.device));
    if (this.device.readable && this.device.writable) {     // port déjà ouvert, passé par l'appli
      this.baudrate = baud;
      this.reader = this.device.readable.getReader();
      journal('port repris ouvert');
      return;
    }
    try { await super.connect(baud, options); journal('port ouvert par esptool'); }
    catch (e) {
      journal('échec ouverture', e, etatPort(this.device));
      if (!/already open/i.test(e.message)) throw e;
      try { await this.device.close(); } catch (err) { /* */ }
      await new Promise((ok) => setTimeout(ok, 300));
      await super.connect(baud, options);
    }
  }

  // Remplace la boucle de lecture d'esptool-js (03/12/2026). L'originale, quand le délai expire, abandonne la
  // lecture en cours sans l'annuler : les octets qu'elle reçoit ensuite sont perdus (le paquet suivant de la
  // carte disparaît), et elle vide le tampon. D'où des tentatives de connexion ratées (~30 s d'attente) et des
  // « Packet content transfer stopped ». Ici la lecture en cours est gardée et reprise à l'appel suivant.
  async *readLoop(delai) {
    if (!this.reader) return;
    try {
      for (;;) {
        if (!this.lectureEnCours || this.lecteurDeLecture !== this.reader) {
          this.lecteurDeLecture = this.reader;              // le lecteur peut changer (flushInput en recrée un)
          this.lectureEnCours = this.reader.read();
          this.lectureEnCours.catch(() => {});            // lecteur annulé : pas d'erreur non rattrapée
        }
        let minuteur;
        const expire = new Promise((ok, ko) => { minuteur = setTimeout(() => ko(new Error('Read timeout exceeded')), delai); });
        let r;
        try { r = await Promise.race([this.lectureEnCours, expire]); } finally { clearTimeout(minuteur); }
        this.lectureEnCours = null;                         // cette lecture a rendu ses octets : on en relancera une
        if (r.done || !r.value) break;
        yield r.value;
      }
    } catch (e) { /* délai dépassé : la lecture reste en cours, ses octets serviront au prochain appel */ }
  }
}

// Redémarrage NORMAL de l'ESP32-C3 par son USB intégré (09/12/2026). Le « hard_reset » d'esptool-js laisse DTR
// levé : la carte redémarre alors en MODE PROGRAMMATION et ne répond plus à l'appli (il fallait la débrancher et la
// rebrancher, parfois deux fois). Ici : DTR baissé, RTS levé (reset) puis baissé : elle démarre sur le firmware.
export async function redemarrerCarte(port) {
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }); await pause(50);
    await port.setSignals({ dataTerminalReady: false, requestToSend: true }); await pause(200);
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }); await pause(200);
    journal('redémarrage normal envoyé');
  } catch (e) { journal('redémarrage', e); }
}

export async function versionDisponible() {
  try {
    const r = await fetch('firmware/version.json', { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}

// port : SerialPort Web Serial FERMÉ (l'appli s'en est déconnectée). progres(0..1, texte)
export async function flasher(port, progres = () => {}) {
  const info = await versionDisponible();
  if (!info) throw new Error('aucune mise à jour disponible sur ce site');
  progres(0, 'Téléchargement…');
  const r = await fetch(`firmware/${info.fichier}`, { cache: 'no-store' });
  if (!r.ok) throw new Error('fichier du firmware introuvable');
  const bin = new Uint8Array(await r.arrayBuffer());
  if (bin.length !== info.taille) throw new Error('fichier du firmware incomplet');
  let donnees = '';                                // esptool-js attend une « chaîne binaire »
  for (let i = 0; i < bin.length; i += 0x8000) donnees += String.fromCharCode.apply(null, bin.subarray(i, i + 0x8000));
  journal('--- mise à jour', info, 'port', port?.getInfo?.(), etatPort(port));
  const transport = new TransportSur(port, false);
  const loader = new ESPLoader({ transport, baudrate: 115200, romBaudrate: 115200,
    terminal: { clean() {}, writeLine: (l) => journal('esptool:', l), write: (l) => journal('esptool:', l) } });
  let ecritATout = false;                          // les octets sont tous partis (100 %)
  try {
    progres(0, 'Connexion à la carte…');
    loader.debugLogging = true;                     // détail des tentatives de connexion dans le journal (pas pendant l'écriture : trop bavard)
    try { await loader.main('usb_reset'); }         // ESP32-C3 : USB intégré, passage en mode programmation par l'USB
    finally { loader.debugLogging = false; }
    progres(0, 'Mise à jour…');
    await loader.writeFlash({ fileArray: [{ data: donnees, address: info.adresse }], flashSize: 'keep', flashMode: 'keep',
      flashFreq: 'keep', eraseAll: false, compress: true, reportProgress: (i, fait, total) => { if (fait >= total) ecritATout = true; progres(fait / total, 'Mise à jour…'); } });
    progres(1, 'Redémarrage…');
    await redemarrerCarte(port);
    journal('mise à jour terminée');
  } catch (e) {
    journal('ERREUR', e, e.stack || '', etatPort(port));
    // 09/12/2026 : erreur APRÈS 100 % (vérification finale, la carte redémarre trop tôt) : l'écriture est faite.
    // On tente le redémarrage, et l'appli vérifie la version en se reconnectant.
    if (!ecritATout) throw e;
    journal('écriture complète malgré l’erreur : on vérifiera la version à la reconnexion');
    await redemarrerCarte(port);
  } finally {
    try { await transport.disconnect(); } catch (e) { /* déjà fermé */ }
    // le port doit être vraiment refermé, sinon l'appli ne peut plus s'y reconnecter (« déjà utilisée ailleurs »)
    try { if (port?.readable?.locked) await port.readable.cancel().catch(() => {}); } catch (e) { /* */ }
    try { if (port?.readable || port?.writable) await port.close(); } catch (e) { journal('fermeture du port', e); }
  }
  return info.version;
}
