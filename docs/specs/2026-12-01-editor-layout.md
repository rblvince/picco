# Spec — Editor a livelli e nuovi layout (fasi A e B)

> Stato: **bozza da approvare** · 2026-12-01 · Protocollo Mark: nessun codice prima dell'approvazione.
> Deriva dalla presentazione "Picco — Update".
>
> Decisioni già prese:
> - anteprima: **proxy su canvas**;
> - layout: **Split, Cinema e Focus**, tutti e tre.

## 1. Obiettivo

Sostituire il passo **Ritaglia** con un piccolo banco di montaggio in stile DaVinci Resolve.

- Ogni clip diventa un **progetto a livelli** (EDL) modificabile a mano: ritaglio libero, posizione,
  scala, rotazione, keyframe, testi, tagli con ripple.
- Tre preset nuovi (Split, Cinema, Focus) danno solo il punto di partenza del progetto.
- Il render finale resta su `bin/ffmpeg` + ASS, con la firma Picco, il loudnorm e il finale in loop.

### Fuori perimetro

- Tutta la parte chat/RAG:
  - nessun indice;
  - nessun embedding (punto 2);
  - nessuna policy sui nomi utente (punto 4);
  - nessuna scelta del layout in base all'emozione.
- Timeline con più clip, transizioni diverse dal loop, color grading, più tracce audio.
- La traccia **CHAT** usa solo i `buckets` già calcolati dal run, cioè volume e hype, nessuna semantica.

## 2. Stato attuale (punto di partenza)

| Area | Oggi | File |
|---|---|---|
| Formati | 7 `Layout` fissi (`blur`, `blurzoom`, `crop`, `zoom`, `facecam`, `pip`, `reaction`) | `src/infra/vertical.ts` |
| Render | `verticalFilter` → filtergraph; extras: punch-in, loop, ASS, `keep` | `src/infra/vertical.ts` |
| Firma | ASS: cornice, tag, hook, flash al picco, misuratore chat | `src/core/signature.ts`, `src/core/ass.ts` |
| Tagli | `cuts` in secondi VOD; `keptSpans`, `toOutputTime` | `src/core/cuts.ts` |
| API | `POST /clips/:n/render` (lock 409), `POST /clips/:n/preview` JPEG (max 2 → 429) | `src/server/app.ts`, `render.ts` |
| Schema | zod `renderBodySchema`, `layoutInputSchema`, `regionSchema` | `src/server/schemas.ts` |
| UI | `TrimStrip`, `FacecamEditor` (presume una sorgente 16:9), `LayoutPicker`, `FormatPreview` | `web/src/components/` |
| Tasti | J/K = clip successiva/precedente, A/X = approva/scarta, frecce = trim | `web/src/lib/workflow.ts` |

Vincoli che restano validi:
- `bin/ffmpeg` **non ha `drawtext`**: ogni testo e ogni forma passano da ASS.
- L'uscita è 1080×1920; gli effetti girano a 30 FPS.
- Le clip durano da 18 a 35 s, mai meno di 5 s.

## 3. Modello dati: `ClipProject` (EDL v1)

È l'unica fonte di verità e vive in `src/core/edl/`.

- È un modulo **puro e senza dipendenze Node**, così la web app può importarlo a runtime.
- Oggi `web/` importa da `src/` solo i tipi. Verificato in A1: la radice di Vite è `picco/`, quindi
  l'import runtime `web → src/core/edl` è consentito (il modulo importa solo `zod` e `core/cuts`).

```ts
/** Times are VOD seconds, like `cuts` today: trims and cuts never move keyframes. */
type Seconds = number

type Ease = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold'
interface Keyframe { readonly t: Seconds; readonly value: number; readonly ease: Ease }
/** A constant, or keyframes sorted by strictly increasing t (at least 1: one keyframe is a constant). */
type Animatable = number | readonly Keyframe[]

/** Canvas space: pixels of the 1080x1920 output, layer centre. */
interface Transform {
  readonly x: Animatable
  readonly y: Animatable
  readonly scale: Animatable     // 1 = the layer's natural box
  readonly rotation: Animatable  // degrees, clockwise
  readonly opacity: Animatable   // 0..1, see limits in §5.3
}

interface LayerBase {
  readonly id: string            // stable for undo and selection
  readonly name: string
  readonly visible: Span | null  // VOD seconds; null = the whole clip
  readonly locked: boolean
}

/** Region = fractions of the source frame (any aspect: 16:9, 4:3, 9:16…). */
interface VideoLayer extends LayerBase {
  readonly kind: 'video'
  readonly track: 'V1' | 'V2'
  readonly crop: Region
  readonly box: { readonly width: number; readonly height: number } // px at scale 1
  readonly fit: 'cover' | 'contain'
  readonly border: { readonly px: number; readonly color: 'white' | 'yellow' } | null
  readonly transform: Transform
}
interface BackdropLayer extends LayerBase {   // the current blurred fill
  readonly kind: 'backdrop'
  readonly crop: Region
  readonly blur: number           // 0 = solid ink #121318
}
interface ShapeLayer extends LayerBase {      // dividers, rules, bands
  readonly kind: 'rect'
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly color: 'yellow' | 'ink' | 'paper'
}
interface TextLayer extends LayerBase {
  readonly kind: 'text'
  readonly text: string           // ≤ 120 chars, sanitised for ASS
  readonly style: 'hook' | 'label' | 'plain'
  readonly upper: boolean
  readonly transform: Transform   // only constant or 2-keyframe x/y (see §5.4)
}
type Layer = BackdropLayer | VideoLayer | ShapeLayer | TextLayer

interface ClipProject {
  readonly version: 1
  readonly revision: number              // optimistic concurrency, +1 on every save
  readonly source: { readonly width: number; readonly height: number; readonly fps: number;
                    readonly start: Seconds; readonly end: Seconds }   // VOD span of the source file
  readonly range: Span                   // VOD seconds (trim)
  readonly cuts: readonly Span[]         // VOD seconds (ripple delete)
  readonly blades: readonly Seconds[]    // blade points not yet turned into a cut
  readonly layers: readonly Layer[]      // bottom → top
  readonly audio: { readonly gainDb: number; readonly muted: boolean }
  readonly finish: {
    readonly subtitles: boolean
    readonly signature: boolean
    readonly punchIn: boolean
    readonly loop: boolean
    readonly hookSlot: HookSlot          // where the preset wants the hook title
  }
  readonly preset: 'split' | 'cinema' | 'focus' | LegacyKind | null  // origin, informational only
}
```

**Limiti di validazione** (zod, in `src/core/edl/schema.ts`):

| Elemento | Limite |
|---|---|
| Livelli | al massimo 12 |
| Keyframe per proprietà | al massimo 32 |
| Tagli | al massimo 20 (come `MAX_CUTS`) |
| Blade | al massimo 50 |
| Scala | da 0.05 a 8 |
| Rotazione | da −360 a 360 |
| Opacità | da 0 a 1 |

Inoltre:
- tutti i numeri devono essere finiti;
- ogni tempo (`range`, tagli, blade, `visible`, keyframe) deve cadere dentro `source.start…source.end`,
  non dentro `range`: così un trim non rende mai invalidi i keyframe;
- `range` dura almeno 5 s, anche al netto dei tagli;
- ogni `id` deve essere unico;
- ogni regione deve stare dentro il fotogramma (copia locale della regola di `regionSchema`, che vive
  in `src/server` e non è importabile dal web);
- gli `id` sono token `[A-Za-z0-9_-]{1,32}`.
- `text` e `name` rifiutano caratteri di controllo, graffe e backslash (niente tag ASS iniettati);
- ritaglio minimo 1% del fotogramma; lato del box × scala massima ≤ 8192 px;
- keyframe distanti almeno un fotogramma; `fps` ≥ 1; la sorgente copre al massimo 600 s;
- tagli ordinati e senza sovrapposizioni; blade strettamente dentro `range`.

Le `ops` validano il proprio risultato con lo stesso schema: un'operazione non restituisce mai un
progetto che il salvataggio rifiuterebbe. `PUT /project` dovrà limitare la dimensione del body
(per esempio 256 KB) prima del parsing zod e rispondere con i `path` degli errori.

**Immutabilità:** ogni modifica è una funzione pura `(project, …) → project`, in `src/core/edl/ops.ts`.
Implementate in A1: `addLayer`, `removeLayer`, `moveLayer`, `updateLayer`, `setProperty`,
`toggleKeyframe`, `setKeyframeEase`, `setRange`, `blade`, `removeBlade`, `bladeSegments`,
`rippleDelete`, `setFinish`, `setAudio` (`applyPreset` arriva con i preset). Errori di programmazione
(id ignoto, livello bloccato) lanciano `EdlError`; una modifica che renderebbe la clip troppo corta
restituisce lo stesso progetto. Nessuna mutazione: la cronologia (§7.2) si regge su questo.

## 4. Valutazione condivisa: `evaluate(project, t)`

`src/core/edl/evaluate.ts` è puro. Dato un istante VOD, restituisce lo stato risolto di ogni livello:
posizione, scala, rotazione, opacità e visibilità.

È **la stessa funzione** che usano:
- il canvas di anteprima (§6), a ogni fotogramma;
- il compilatore (§5), per campionare e verificare le espressioni ffmpeg nei test.

Interpolazione: tra due keyframe si usa l'`ease` del keyframe di partenza.

| Ease | Curva |
|---|---|
| `easeInOut` | smoothstep `3u²−2u³` |
| `easeIn` | `u²` |
| `easeOut` | `1−(1−u)²` |
| `hold` | gradino |

- Prima del primo keyframe e dopo l'ultimo, il valore resta costante.
- Un istante dentro un taglio non viene mai valutato: il chiamante lavora in tempo d'uscita e converte
  con `toOutputTime`/`spanOffsets`.

## 5. Compilatore EDL → ffmpeg + ASS

`src/core/edl/compile.ts` è puro e restituisce `{ filterGraph, ass, audioFilter }`.

`src/infra/vertical.ts` costruisce gli argomenti ffmpeg (`projectArgs`, `projectPreviewArgs`) e conserva
i pezzi già testati: `concatHead` (tagli), `punchFilter`, `loopTail`, `audioFilter`, `LOUDNORM`,
`subtitleFilter`.

### 5.1 Grafo video

```
[0:v] → (tagli: concatHead → [cutv]) → split=N
  backdrop : crop → scale piccolo → boxblur → scale 1080x1920      (come blurredBackdrop)
  video_i  : crop(regione) → scale(box, fit) → [pad bordo] → format=rgba
             → [scale animata eval=frame] → [rotate animata] → overlay x/y animati
  base     : color=#121318:s=1080x1920 se non c'è backdrop
→ overlay in ordine dei livelli → punch-in → loop → ass(testi+forme+firma+karaoke) → yuv420p
```

- **Tempo:** dopo `concat`, `t` è il tempo d'uscita.
  - Il compilatore converte ogni keyframe da tempo VOD a tempo d'uscita prima di scrivere l'espressione.
  - I keyframe che cadono dentro un taglio vengono scartati.
- **Espressioni:** un `Animatable` diventa un'espressione a tratti annidata, per esempio
  `if(lt(t,1.2),A,if(lt(t,2.0),A+(B-A)*e((t-1.2)/0.8),B))`.
  - Si scrivono **solo numeri** prodotti da `toFixed`: nessuna stringa dell'utente entra mai nel filtergraph.
- **Visibilità:** `visible` diventa `overlay=…:enable='between(t,a,b)'`.
- **Rotazione:** `rotate=a='expr*PI/180':ow=hypot(iw,ih):oh=ow:c=none`, ricentrata nell'overlay.

### 5.2 Audio

La catena è:
1. sorgente `[cuta]` oppure `0:a`;
2. `volume=<gainDb>dB` (oppure `anullsrc` se l'audio è muto);
3. `audioFilter(loop)`: loudnorm −14 LUFS e afade attorno alla giunzione del loop.

Il comportamento attuale non cambia.

### 5.3 Opacità

ffmpeg non anima l'alfa a basso costo. In v1 l'opacità accetta solo:
- **una costante**, con `colorchannelmixer=aa=`;
- **rampe 0↔1**, con `fade=t=in|out:alpha=1:st=…:d=…`.

Se i keyframe non rispettano questa regola, lo schema li rifiuta con un messaggio chiaro.

### 5.4 Testi e forme → ASS

- **Forme:** uno `ShapeLayer` diventa `rect()` di `ass.ts`.
- **Testi:** un `TextLayer` diventa un `Dialogue` con:
  - `\pos` per una posizione costante, oppure `\move` con due keyframe;
  - `\frz` per la rotazione;
  - `\fad` per l'opacità.
- **Stili:** `hook`, `label` e `plain` riusano `SIGNATURE_STYLES`.
- **Maiuscolo:** `sanitizeAssText` riceve un'opzione `upper: boolean`, perché oggi forza sempre il maiuscolo.
- **Firma:** `signatureLines` legge `finish.hookSlot` invece delle posizioni fisse. Il misuratore resta a
  **sinistra**, perché i pulsanti TikTok coprono la destra.
- **Karaoke:** `buildAss` resta identico; l'area dei sottotitoli arriva dal preset (terzo inferiore,
  dentro la zona sicura).

### 5.5 Parità con i formati attuali

`migrateLegacy(layout, clip, source)` restituisce un `ClipProject` e traduce ogni `Layout` esistente in livelli:

| Formato | Livelli |
|---|---|
| `blur` | backdrop + video `contain` |
| `zoom` | video `cover` con keyframe di scala da 1 a 1.15 |
| `facecam` / `reaction` | due video impilati |
| `pip` | video + video con bordo bianco |

**Criterio di parità:** per ogni formato, il fotogramma a t = 1 s del progetto migrato e quello dell'attuale
`verticalFilter` devono avere un **PSNR ≥ 40 dB**.
- È un test d'integrazione con `bin/ffmpeg`, saltato se il binario manca.
- Solo quando la parità è verde, `POST /render` con il corpo legacy passa dalla migrazione e `layoutFilter`
  viene rimosso.

## 6. Anteprima: proxy su canvas

### 6.1 Proxy (server)

- **File:** `clip-NN.proxy.mp4`.
- **Formato:**
  - alto 540 px, con l'aspetto della sorgente;
  - H.264 `baseline`, `-g 15` (un keyframe ogni 0,5 s, per lo scrubbing);
  - AAC 96k, `+faststart`.
- **Generazione:** la prima volta che serve, con un lock per clip. Il proxy viene invalidato se cambia la sorgente.
- **Endpoint:** `GET /api/runs/:id/clips/:rank/proxy` lo serve con `sendFile`, che supporta le richieste Range.
  Se la generazione è in corso, risponde 409.
- **Dimensioni della sorgente:** in `bin/` non c'è `ffprobe`, quindi si leggono dall'output di `ffmpeg -i`.
  Il risultato si salva in `source` del progetto.

### 6.2 Riproduzione (web)

- **Video:** un `<video>` nascosto con il proxy. Il disegno parte da `requestVideoFrameCallback`, con
  `requestAnimationFrame` come riserva.
- **Canvas:** 540×960, metà dell'uscita. A ogni fotogramma:
  1. `evaluate(project, tVod)`;
  2. un disegno per livello, con `drawImage`, ritaglio della sorgente e `setTransform`.
- **Backdrop:** si disegna su un canvas da 135×240 e poi si ingrandisce.
  - È lo stesso trucco di `BLUR_W` dal lato ffmpeg.
  - Non dipende da `ctx.filter`, che Safari non supporta in modo affidabile.
- **Tagli:** quando il playhead entra in un taglio, `video.currentTime` salta alla fine del taglio.
  Il tempo mostrato è quello d'uscita.
- **Testi:** si usa il font del browser (Arial Black/Oswald) con le stesse posizioni. La resa non è
  identica a libass, per questo esiste il pulsante **"Fotogramma fedele"** (§6.3).
- **Zone sicure:** le guide delle zone sicure TikTok si possono attivare e disattivare (§8.4).

### 6.3 Verifica fedele

- `POST /clips/:n/preview` accetta `{ project, at }` e restituisce il JPEG di `projectPreviewArgs`.
- Il limite di 2 anteprime in parallelo e il 429 non cambiano.
- Il corpo legacy `{ layout, at }` passa dalla migrazione.

## 7. Interfaccia: il banco

### 7.1 Struttura

Il passo **Ritaglia** diventa **Monta**; l'URL resta `#/runs/:id/clips/:n`.

```
┌ ClipRail ┬──────── SourceViewer (16:9) ────────┬─ ProgramViewer 9:16 ─┬─ Inspector ─┐
│ clip 1   │  sorgente + rettangoli di crop       │  canvas proxy        │ livello sel. │
│ clip 2   │  trascinabili per livello video      │  zone sicure on/off  │ transform ◆  │
│ …        ├──────────────────────────────────────┴──────────────────────┤ testo/stile  │
│          │ PresetBar: Split · Cinema · Focus · (formati classici)      │ finitura     │
│          │ Timeline: righello · V2 CAM · V1 GIOCO · T1 TESTI · A1 · CHAT│              │
└──────────┴─────────────────────────────────────────────────────────────┴──────────────┘
```

**Componenti nuovi** in `web/src/components/editor/`:

| Componente | Ruolo |
|---|---|
| `EditorShell` | contenitore del banco |
| `SourceViewer` | sorgente con i rettangoli di ritaglio; sostituisce `FacecamEditor` |
| `ProgramViewer` | anteprima 9:16 su canvas |
| `Timeline`, `TimelineTrack` | tracce, righello, playhead |
| `Inspector`, `KeyframeField` | proprietà del livello e keyframe |
| `PresetBar` | Split, Cinema, Focus e formati classici |
| `SafeZoneOverlay` | guide delle zone sicure TikTok |

Ogni file resta sotto le 300 righe. La logica sta in `web/src/lib/editor/`, pura e testabile.

### 7.2 Stato e cronologia

- **Cronologia:** `useProjectHistory` è un reducer `{ past, present, future }`, con al massimo 100 passi.
- **Trascinamenti:** un trascinamento produce **un solo** passo, con il commit al `pointerup`.
- **Salvataggio automatico:** debounce di 1 s tramite `PUT /project`, inviando `revision`.
- **Conflitti:** un 409 significa che il progetto è stato cambiato altrove. Compare un avviso e si offre
  di ricaricare, senza sovrascrivere in silenzio.

### 7.3 Strumenti e tasti

| Azione | Tasto | Comportamento |
|---|---|---|
| Play/pausa | `Spazio` | — |
| Shuttle | `J` / `K` / `L` | indietro, pausa, avanti; premuto due volte = 2× |
| Ingresso/uscita | `I` / `O` | `setRange` al playhead |
| Blade | `B` | aggiunge un punto in `blades` |
| Ripple delete | `Canc` | il segmento selezionato tra due blade diventa un taglio |
| Keyframe | `F` / ◆ nell'inspector | aggiunge o toglie un keyframe sulla proprietà attiva |
| Annulla/ripeti | `⌘Z` / `⇧⌘Z` | cronologia |
| Fotogramma | `←` / `→` | ±1 fotogramma (con `⇧`: ±0,5 s) |
| Clip vicine | `⌥J` / `⌥K` | l'attuale J/K del passo Rivedi, **spostato solo dentro Monta** |

- **Snapping:** il playhead, i blade e i bordi di ingresso/uscita si agganciano entro 8 px a:
  - `peakAt`;
  - massimi locali dei `buckets`;
  - keyframe;
  - bordi dei tagli.

  Tenendo premuto `⇧` durante il trascinamento, lo snapping si disattiva.
- **Ritaglio libero:**
  - i rettangoli in `SourceViewer` sono in frazioni della sorgente reale, con qualsiasi aspetto;
  - l'aspetto è bloccato al `box` del livello e si sblocca con `⌥`;
  - riuso di `moveRegion`/`resizeRegion` da `region.ts`.

### 7.4 Inspector

- **Livello selezionato:**
  - X, Y, scala, rotazione e opacità, ognuno con ◆ per i keyframe;
  - easing;
  - intervallo di visibilità;
  - bordo.
- **Testi:** contenuto, stile e maiuscolo.
- **Finitura:** sottotitoli, firma, punch-in, loop e guadagno audio.

## 8. Preset

I preset sono funzioni pure: `presetSplit(ctx)`, `presetCinema(ctx)` e `presetFocus(ctx)`.

- `ctx = { cam: Region | null, source, range, peakAt, hook }`.
- Ogni preset restituisce livelli e `finish`.
- Applicare un preset è un passo annullabile; dopo, tutto resta modificabile a mano.
- Le misure qui sotto sono il **punto di partenza** e vanno ritoccate a occhio in B7.

### 8.1 Split *(richiede la regione cam)*

| Elemento | Misure e resa |
|---|---|
| V2 CAM | 1080×760 `cover`, in alto (y 0–760) |
| Divisore | `rect` giallo 1080×14 a y 760 |
| Hook | `label` centrato sul divisore: pillola gialla, testo inchiostro |
| V1 GIOCO | 1080×1146 `cover`, ritaglio centrale |
| Sottotitoli | terzo inferiore, dentro la zona sicura |

### 8.2 Cinema *(senza cam)*

- **Sfondo:** inchiostro (`backdrop` con blur 0), oppure sfocato su richiesta.
- **Banda superiore:** l'hook, stile `hook`, due righe al massimo.
- **V1 GIOCO:** 16:9 a tutta larghezza (1080×608, centrato a y ≈ 860), con due regole gialle da 6 px sopra e sotto.
- **Nastro sotto, senza RAG:**
  - una barra orizzontale del calore della chat, ottenuta da `heatInSpans` (gli stessi dati del misuratore);
  - un'etichetta `CHAT ×N`, dove N è il rapporto tra il picco e la mediana del run;
  - nessun messaggio, nessun nome utente.
- **Firma:** quando è attiva, il misuratore verticale a sinistra **si spegne**, per non mostrare due volte
  la stessa informazione.

### 8.3 Focus *(richiede la regione cam)*

- **V2 CAM:** a tutto schermo, `cover` 1080×1920.
- **V1 GIOCO:** PiP da 520×292 con bordo giallo, in alto a sinistra, sotto la barra TikTok.
  - Entra al picco con keyframe: scala da 0.6 a 1, `easeOut`, tra `peakAt − 0.3` e `peakAt`.
  - L'opacità sale con una rampa da 0 a 1.
  - Resta visibile fino alla fine.
- **Avviso di qualità:** se la regione cam, nella sorgente, è più bassa di 640 px, l'ingrandimento
  supererebbe 3× e l'immagine si sgranerebbe. In quel caso si propone Split.

### 8.4 Zone sicure TikTok

- `src/core/edl/safe-zones.ts` contiene `{ top, bottom, right, left }` in px.
- I preset e i sottotitoli le rispettano; l'overlay le mostra.
- **I valori non sono misurati.** Si parte provvisoriamente da:
  - top 170 (il `PIP_Y` attuale);
  - bottom 420;
  - right 140.
- In B8 si correggono su 3 screenshot reali dell'app, salvati in `docs/screenshots/`.

### 8.5 Formati classici

I sette formati attuali restano nella `PresetBar`, sotto "Classici", e passano da `migrateLegacy`.
Nessun formato va perso.

## 9. API

Tutte le risposte usano la busta `{success, data, error}` e passano dall'allowlist Host esistente.

| Metodo | Percorso | Corpo / risposta | Errori |
|---|---|---|---|
| GET | `/api/runs/:id/clips/:rank/project` | `ClipProject`; se manca, `migrateLegacy` dal `RunClip`, senza salvarlo | 404; 409 se la clip non è mai stata tagliata |
| PUT | `/api/runs/:id/clips/:rank/project` | `ClipProject` → `{ revision }` | 400 zod; 409 revisione |
| POST | `/api/runs/:id/clips/:rank/render` | `{ project }` **oppure** il corpo legacy attuale | 409 lock; 503 whisper |
| POST | `/api/runs/:id/clips/:rank/preview` | `{ project, at }` **oppure** `{ layout, at }` → JPEG | 429 |
| GET | `/api/runs/:id/clips/:rank/proxy` | mp4 (Range) | 409 generazione in corso |

- **Archiviazione:** `clip-NN.project.json` accanto alla clip, con scrittura atomica (tmp + `rename`).
  Il percorso si ricava **solo** da `rank` validato.
- **Dopo il render:**
  - `updateClipEdit` continua ad aggiornare i campi esistenti (`start`, `end`, `cuts`, `subtitles`),
    così pubblicazione e CLI non cambiano;
  - `layout` vale il kind del preset legacy, oppure `null`.
- **Publisher:** continua a richiedere `subtitles: true`.

## 10. Sicurezza

- **Filtergraph:** ci entrano solo numeri formattati.
- **Testo:** entra solo in ASS, tramite `sanitizeAssText`. Il percorso del file ASS resta quello sicuro in
  tmp (`isSafeSubtitlePath`).
- **Validazione:** zod rigoroso (`.strict()`) con limiti di dimensione, per evitare grafi enormi o
  espressioni troppo lunghe. Corpo JSON di 256 KB al massimo.
- **Rete:** server sempre su 127.0.0.1.
- **Revisione:** il Protocollo Sentinella (security-reviewer) si applica a A5 e A6.

## 11. Piano di test (TDD, copertura ≥ 80%)

| Modulo | Test |
|---|---|
| `edl/schema` | casi validi e invalidi per ogni limite; regione fuori dal fotogramma; keyframe fuori dalla sorgente; opacità non a rampa |
| `edl/evaluate` | ogni easing ai bordi e a metà; `hold`; prima e dopo i keyframe; tagli e conversione VOD→uscita |
| `edl/ops` | ogni operazione restituisce un oggetto nuovo (`Object.isFrozen` sull'input); blade + ripple ≡ `addCut` |
| `edl/compile` | **snapshot del filtergraph** per ogni preset e per ogni formato migrato; espressione campionata ≡ `evaluate` (con un mini-valutatore nei test); nessuna stringa dell'utente nel grafo |
| `edl/presets` | Split/Focus senza cam → errore chiaro; avviso di ingrandimento in Focus; zone sicure rispettate (nessun box nella zona del pulsante destro) |
| `migrateLegacy` | i 7 formati; integrazione con PSNR ≥ 40 dB (saltata senza `bin/ffmpeg`) |
| API (supertest) | GET migra senza salvare; PUT 409 sulla revisione; render con il corpo nuovo e con quello legacy; 429 e 409 invariati; proxy con Range |
| web `lib/editor` | reducer della cronologia (coalescenza, limite 100); snapping; mappa dei tasti senza conflitti |
| E2E (Playwright) | apri la clip → Split → sposta la cam → aggiungi un testo → `⌘Z` → Renderizza → file aggiornato e `subtitles` vero |

I 356 test esistenti devono restare verdi a ogni passo.

## 12. Fasi

### Fase A: motore (nessun cambiamento visibile nell'interfaccia)

1. **A1** — tipi, schema zod e `ops`; verifica dell'import runtime `web → src/core/edl`.
2. **A2** — `evaluate`, con l'interpolazione.
3. **A3** — compilatore video con gli snapshot; `migrateLegacy`; test di parità PSNR.
4. **A4** — compilatore ASS: testi, forme, `hookSlot`; `sanitizeAssText` con `upper`.
5. **A5** — archiviazione ed endpoint `project`, `render` e `preview` con il nuovo corpo. *(Sentinella)*
6. **A6** — generazione del proxy ed endpoint. *(Sentinella)*
7. **A7** — il render legacy passa dalla migrazione; rimozione di `layoutFilter`.

### Fase B: banco e layout

1. **B1** — cronologia e salvataggio automatico.
2. **B2** — `ProgramViewer`: canvas, proxy, tagli.
3. **B3** — timeline a tracce: playhead, snapping, blade/ripple, I/O, J/K/L.
4. **B4** — `SourceViewer` con ritaglio libero (sostituisce `FacecamEditor`).
5. **B5** — inspector e keyframe.
6. **B6** — livelli di testo.
7. **B7** — preset Split, Cinema e Focus con la `PresetBar`; ritocco visivo su clip vere.
8. **B8** — zone sicure misurate e overlay.
9. **B9** — E2E, quality gate e review (`typescript-reviewer`, `react-reviewer`).

Ogni passo è un commit separato, fatto **solo su conferma**.

## 13. Rischi

| Rischio | Mitigazione |
|---|---|
| Il canvas non coincide con il render (font, blur) | `evaluate` condiviso; pulsante "Fotogramma fedele"; test sulle espressioni campionate |
| Espressioni ffmpeg lunghe o lente con molti keyframe | limite di 32 per proprietà; filtri animati solo dove servono, valori costanti altrimenti |
| `rotate`/`scale` con `eval=frame` rallentano il render | usati solo se la proprietà è animata; misura del tempo di render su Mac Intel in A3 |
| Lo scrubbing del proxy è lento su Mac Intel | GOP di 0,5 s; misura in B2; ripiego a 360p |
| Le zone sicure cambiano con gli aggiornamenti di TikTok | config separata; overlay disattivabile; nuova misura quando serve |
| Regressioni nei formati esistenti | parità PSNR prima di rimuovere `layoutFilter` (A7) |

## 14. Da verificare (non bloccanti)

- Che Vite serva a runtime i moduli `src/core/edl/*` importati da `web/`. Tutto fa pensare di sì, ma non l'ho ancora provato.
- Le misure delle zone sicure (B8).
- Le prestazioni di proxy e render su Mac Intel (A3, B2).
