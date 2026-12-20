# Popup Shield per TapeMotion

Blocca i popup e le nuove schede pubblicitarie che si aprono quando clicchi su
[tapemotion.com](https://www.tapemotion.com), anche dentro il player video.

Ci sono due versioni:

|                               | Dove                                                     | Come funziona                                                                                                                                       |
| ----------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estensione** (`extension/`) | Chrome (e DuckDuckGo, se un giorno aprirà le estensioni) | Automatica: protegge la pagina e il player prima di ogni script del sito, e in più chiude le schede pubblicitarie che riescono comunque ad aprirsi. |
| **Bookmarklet** (`dist/`)     | DuckDuckGo per Mac                                       | Un segnalibro da cliccare una volta per pagina, prima di premere play.                                                                              |

## Perché in DuckDuckGo serve un bookmarklet

DuckDuckGo per Mac (versione 1.219) installa solo le estensioni di un catalogo chiuso
(Bitwarden, 1Password, LastPass, Password di iCloud). Per installarne altre c'è solo un menu
Debug riservato ai dipendenti DuckDuckGo. Nemmeno il blocco popup integrato basta: lascia
passare i popup aperti entro 6 secondi da un clic, anche con «Non consentire mai», e questi
siti usano proprio quel trucco. In DuckDuckGo quindi si usa il bookmarklet, che fa girare la
stessa protezione dell'estensione.

## Installazione in Chrome

1. Apri `chrome://extensions`.
2. Attiva **Modalità sviluppatore** (in alto a destra).
3. Clicca **Carica estensione non pacchettizzata** e scegli la cartella **`extension/`** di
   questo progetto (non la cartella principale).
4. Apri un film su tapemotion. L'icona con lo scudo mostra quante schede pubblicitarie ha
   chiuso in quella scheda.

## Installazione in DuckDuckGo (bookmarklet)

Apri `dist/installa-bookmarklet.html` in DuckDuckGo e trascina il pulsante blu nella barra
dei segnalibri. Se il trascinamento non funziona, crea il segnalibro a mano:

1. Copia il contenuto di `dist/bookmarklet.txt` (oppure usa «Copia il codice» nella pagina).
2. Menu **Segnalibri → Gestisci segnalibri** (⌥⌘B), poi **Nuovo segnalibro**.
3. Nome `Popup Shield`, URL: incolla, Posizione: **Barra dei segnalibri**, poi **Aggiungi**.

Va creato direttamente in DuckDuckGo: i segnalibri `javascript:` importati da altri browser
vengono scartati.

**Uso:** apri il film e, prima di premere play, clicca **Popup Shield** nella barra dei
segnalibri. In alto a destra compare «Popup Shield attivo» e il player si ricarica una volta.
Ricliccalo dopo ogni ricaricamento della pagina.

## Cosa blocca

| Trucco pubblicitario                                                                                                                                                                                    | Estensione                                | Bookmarklet       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------- |
| `window.open` e `document.open(url, nome, opzioni)`                                                                                                                                                     | ✅                                        | ✅                |
| Link e moduli `target="_blank"` creati o cliccati da uno script (anche SVG, `<area>`, `<base target>`, `formtarget`, Ctrl/clic centrale simulati)                                                       | ✅                                        | ✅                |
| Link o modulo riscritto da uno script mentre clicchi (già alla pressione del tasto, o da un listener aggiunto all'ultimo; anche con un `<base>` inserito o un frame di destinazione rinominato o tolto) | ✅                                        | ✅                |
| Copie «pulite» di queste funzioni prese da un iframe appena creato, in qualunque modo sia inserito (anche con `window[n].open`)                                                                         | ✅                                        | ✅                |
| Link e pulsanti invisibili sopra la pagina o il player (trasparenti, nascosti con un filtro, che compaiono solo al rilascio del tasto)                                                                  | ✅ bloccati, poi il clic arriva al player | ✅ bloccati       |
| Tab-under: il sito si riapre in una nuova scheda e quella corrente va sulla pubblicità                                                                                                                  | ✅                                        | ✅                |
| La pagina mandata su un'altra pagina, anche `blob:` o `data:`, da uno script                                                                                                                            | ✅                                        | ✅                |
| Popup e schede aperti dal player (iframe di un altro dominio)                                                                                                                                           | ✅                                        | ✅ con la sandbox |
| Player inseriti dopo: iframe vuoti poi indirizzati altrove, in shadow DOM, dentro altri iframe, `<object>`/`<embed>` (anche pagine `blob:`/`data:` o SVG)                                               | ✅                                        | ✅ con la sandbox |
| Il player che sposta la pagina su un altro sito tramite link o moduli                                                                                                                                   | ✅                                        | ✅                |
| Scheda del sito che poi rimbalza sulla pubblicità (redirect, anche lento)                                                                                                                               | ✅ la chiude                              | ❌                |

I tuoi clic restano tuoi: un link **visibile** verso un altro sito nella stessa scheda, o un
modulo (login, pagamenti), funziona normalmente, anche se il sito ci aggiunge un parametro di
tracciamento. Uno script non può approfittarne per mandarti altrove. I file che il sito
genera da sé (per esempio un'esportazione) si scaricano normalmente. I link verso altri siti che si aprirebbero in una **nuova scheda**
vengono invece bloccati: se ti serve aprirne uno, usa clic destro → Copia link. Gli script
del sito possono aprire popup solo verso i domini elencati in `CONFIG.allowedPopupHosts`.

Una scheda che il sito apre verso le sue stesse pagine viene sorvegliata finché la pagina non
ha finito di caricarsi (al massimo 60 secondi); da lì in poi la protegge lo stesso script della
pagina principale, e un link che segui da quella scheda non la fa chiudere. Anche se scrivi
un indirizzo nella sua barra, la scheda è tua: l'estensione non la chiude.

## Limiti

- **Bookmarklet:** agisce solo da quando lo clicchi. Uno script partito prima potrebbe aver
  salvato una copia di `window.open`, nascosto un link in uno shadow DOM chiuso o messo un
  player in uno shadow DOM chiuso. Va ricliccato dopo ogni ricaricamento della pagina.
- **Bookmarklet:** se la pagina gli impedisce di installare una protezione (per esempio ha
  bloccato `window.open`), il messaggio diventa arancione: «attivo solo in parte».
- **Bookmarklet:** il player gira dentro una sandbox. Alcuni player si rifiutano di partire in
  sandbox e mostrano un errore: in quel caso prova un'altra «Source». Se la pagina continua a
  togliere la sandbox al player, dopo tre tentativi il player viene rimosso.
- **Bookmarklet in Chromium:** una pagina che toglie la sandbox a un iframe vuoto e nello
  stesso istante gli scrive dentro (`srcdoc`) può ancora aprire una scheda. In DuckDuckGo
  (WebKit) non succede.
- **Bookmarklet:** un link invisibile _dentro_ il player viene bloccato ma non rimosso. Se il
  clic sul player sembra non fare nulla, cliccalo di nuovo o cambia Source.
- **Bookmarklet:** non c'è la rete di sicurezza dell'estensione, quindi l'ultima riga della
  tabella non è coperta.
- **Shadow DOM dichiarativo:** un link pubblicitario dentro uno shadow DOM chiuso scritto
  direttamente nell'HTML (`<template shadowrootmode="closed">`) non è visibile a nessuno dei
  due. Con l'estensione la scheda che apre viene chiusa subito, con il bookmarklet no.
- **Estensione:** se uno script nel player, dopo un tuo clic, cambia direttamente
  `top.location`, può ancora portare la pagina su una pubblicità. Il bookmarklet invece lo
  impedisce con la sandbox.
- Un sito che studiasse apposta questa protezione potrebbe riconoscerla o aggirarla (per
  esempio, col bookmarklet, alterando prima le funzioni del browser che usa): è pensata
  contro i trucchi pubblicitari comuni, non contro un attacco mirato.
- Non blocca banner e immagini pubblicitarie. Per quelli in Chrome puoi aggiungere
  [uBlock Origin Lite](https://chromewebstore.google.com/detail/ddkjiahejlhfcafbddmgiahcphecmpfh).

## Proteggere altri siti

L'estensione protegge i siti in `CONFIG.protectedSites` (`extension/src/core/policy.js`),
sottodomini compresi. Per aggiungerne uno, modifica l'elenco e poi premi «Ricarica» sulla
scheda dell'estensione in `chrome://extensions`. Il bookmarklet protegge già il sito su cui
lo clicchi; dopo una modifica a `policy.js`, rigeneralo con `npm run build`.

## Privacy

L'estensione non raccoglie dati e non fa richieste di rete. Gli script di protezione
girano in tutte le pagine (`<all_urls>`) perché i player arrivano da molti domini diversi:
in ogni pagina che non sia di un sito protetto si limitano a controllare l'indirizzo e poi
si fermano. Il permesso `tabs` serve a leggere l'indirizzo delle schede aperte da un sito
protetto, per chiudere quelle pubblicitarie; `webNavigation` a distinguere le schede
aperte da una pagina da quelle che apri tu: solo le prime vengono controllate, le tue non
vengono mai chiuse.

## Sviluppo

Requisiti: Node.js 24 (meglio ≥ 24.22.1, che corregge una vulnerabilità di Node) e Python 3,
solo per rigenerare le icone.

```sh
npm install
npx playwright install chromium webkit
npm test            # build del bookmarklet + test unitari + test end-to-end
npm run lint        # Biome
npm run build       # rigenera dist/ (bookmarklet e pagina d'installazione)
python3 scripts/make-icons.py   # rigenera le icone
```

I test end-to-end non usano Internet. Un piccolo server fa da proxy per finti `www.tapemotion.com`,
`player.test` e `ads.test`, che riproducono i trucchi delle pubblicità. L'estensione vera
gira in Chromium; la stessa protezione e il bookmarklet girano anche in WebKit, il motore di
DuckDuckGo. Per verificare che i test misurino davvero qualcosa, lanciali senza estensione:
devono fallire.

```sh
POPUP_SHIELD_DISABLE=1 npx playwright test --project=extension-chromium --project=guard-webkit
```

Senza protezione passano solo i test di controllo: altri siti, link interni e schede aperte
da te sul sito.

### Struttura

```
extension/
  manifest.json
  src/core/policy.js      decisioni (pure): cosa bloccare, quali siti, quali schede chiudere
  src/core/dom.js         lettura di link, moduli e frame con funzioni native sicure
  src/core/guard.js       la protezione della pagina (window.open, link, moduli, frame…)
  src/content/main.js     content script: attiva la protezione sui siti protetti
  src/background.js       rete di sicurezza: chiude le schede pubblicitarie, badge
bookmarklet/
  sandbox-frames.js       mette i player in sandbox (solo bookmarklet)
  main.js                 avvio del bookmarklet e messaggio «Popup Shield attivo»
  install-page.html       modello della pagina d'installazione
scripts/build-bookmarklet.mjs   crea dist/
tests/unit/              test della logica
tests/e2e/               test nei browser, con i siti finti in fixtures/
```
