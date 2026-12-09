# Piano — Stile della casa: approvi, Picco monta

Stato: **proposta, in attesa di conferma** (Protocollo Mark). Data: 2026-12-09.
Riferimenti: OpusClip (AI Reframe, sottotitoli animati), Submagic (zoom a colpi). Base: montaggio M1–M8
(`docs/specs/2026-12-04-montaggio.md`).

## 1. Il problema

Le clip in `output/da-pubblicare/` (es. run `2936315381`, clip 09 e 18) sono meno belle di quelle
di OpusClip per quattro motivi visibili:

1. **Il soggetto è piccolo.** La sorgente 16:9 occupa la fascia centrale (circa 1/3 dell'altezza),
   il resto è sfondo sfocato. OpusClip ritaglia in 9:16 sul volto: il soggetto riempie lo schermo.
2. **Un'inquadratura fissa per tutta la clip.** Gli zoom a colpi (M5) esistono ma sono un comando
   manuale nell'editor: nelle clip pubblicate non ci sono.
3. **Sottotitoli piccoli e parole attaccate.** La parola attiva ha un riquadro giallo (`\bord`) che
   copre lo spazio vicino: si legge «LESFUMATURE», «SONOPASSIVO».
4. **Interfaccia affollata.** Marchio, orologio LIVE e misuratore chat per tutta la durata: con
   «1 MSG/S» il misuratore non dice nulla e l'insieme sembra una dashboard.

E un problema di flusso: dopo **Rivedi** l'utente deve scegliere formato, preset e opzioni in
**Monta**. Richiesta esplicita: **approvare deve bastare**. La clip approvata si monta da sola, con
le stesse impostazioni per tutte.

## 2. Obiettivo

> Approvo → Picco monta la clip nello **stile della casa** → la clip è pronta in Pubblica.

Lo stile della casa è **una sola** ricetta, nel codice, uguale per ogni clip. Non c'è un selettore.
L'editor resta, ma solo per le eccezioni (**Ritocca**): non è più un passaggio obbligatorio.

## 3. Lo stile della casa (la ricetta)

| Elemento | Regola |
|---|---|
| Inquadratura | Ritaglio 9:16 sul volto (S2–S3). Con 2 volti distanti: schermo diviso in verticale. Con gioco + facecam: cam sopra (1/3) e gioco sotto (2/3). Lo sfondo sfocato si usa solo se non c'è nessun volto affidabile. |
| Taglio | Proposta «Sgrossa» (M3) applicata in automatico: silenzi e attese via, entro i limiti 18–35 s. |
| Apertura | Cold open (M4) attivo quando la clip ha una frase forte che lo regge; altrimenti titolo-hook. |
| Ritmo | Zoom a colpi (M5) a ogni salto del parlato (100% ↔ 112%), più un punch-in al picco. |
| Testo | Titolo-hook grande e centrale per 0–2,5 s; sottotitoli nuovi (S4). |
| Interfaccia | Solo un piccolo marchio PICCO. Il misuratore chat compare solo nei ~3 s del picco (S5). |
| Suono | Come M6 (micro-fade ai tagli, loudnorm -14 LUFS) + pulizia voce `arnndn` (S5). |
| Finale | Loop (M8). |

## 4. Fasi (TDD, ciascuna rilasciabile)

### S1 — Ricetta pura `core/edl/house-style.ts`
- `houseProject(input) → ClipProject`: riceve la clip, il parlato (M2), la chat e la traccia dei
  volti (anche assente) e restituisce il progetto completo. È una funzione pura che compone le fasi
  esistenti: rough, cold-open, rhythm, sound, loop, presets.
- Test: stessa entrata → stesso progetto; senza volti → ripiego Cinema; durata sempre 18–35 s.

### S2 — Rilevamento volti locale (Apple Vision, gratis)
- `tools/faces/main.swift` → `bin/picco-faces` (si compila con `scripts/build-faces.sh`, `swiftc`
  è già presente). Legge il proxy 540p, usa `VNDetectFaceRectanglesRequest` 5 volte al secondo e
  scrive JSON `{t, faces:[{x,y,w,h,confidence}]}` normalizzato 0–1.
- `infra/faces.ts`: avvia il programma con timeout, valida l'output con zod e salva
  `clip-NN.faces.json`. Se il programma manca, restituisce una traccia vuota (ripiego, mai un
  errore). Test sull'adattatore con un runner finto, più un test reale facoltativo se il binario
  esiste.

### S3 — Reframe `core/edl/reframe.ts` (pura)
- **Classificazione dell'inquadratura** per tratto: `single` | `duo` | `cam+game` | `wide`.
  Euristica: numero di volti stabili, distanza tra loro, un volto piccolo e fisso in un angolo
  indica una facecam.
- **Percorso della «telecamera»**: zona morta (si muove solo se il volto esce dal 20% centrale),
  velocità massima, smussatura e niente inseguimento durante i tagli di scena. Il risultato sono
  keyframe `Animatable` x/y/scale sul layer video. Il modello dati li supporta già.
- Test con tracce sintetiche: volto fermo → nessun movimento; volto che attraversa → percorso
  liscio entro la velocità massima; tremolio sotto la soglia → ignorato; nessun volto → `wide`.

### S4 — Sottotitoli nuovi (`core/subtitles.ts`)
- **Fix delle parole attaccate** (fatto): prima il test di regressione, poi un margine o uno spazio fisso
  `\h` attorno alla parola attiva.
- Al massimo 3 parole e 16 caratteri per schermata, corpo da 104 a 144 (+40%: di più non entra in 1080 px), nel terzo inferiore
  *sopra* il video e dentro `SAFE_ZONES`.

### S5 — Interfaccia leggera e voce pulita
- Firma ridotta: solo il marchio PICCO; il misuratore chat entra ed esce attorno al picco.
- `arnndn` (modello RNNoise in `models/`) prima di loudnorm. Si può disattivare se il modello manca.

### S6 — Approvazione = montaggio
- Server: `PATCH status=approved` mette la clip in una **coda di montaggio** seriale (una alla
  volta, riusa il blocco 409). La coda costruisce il proxy se manca, poi i volti (S2), poi
  `houseProject` (S1) e il render con sottotitoli. Se la clip viene rifiutata mentre è in coda, il
  lavoro si annulla. Un errore lascia la clip approvata con il motivo visibile, e la si può
  rilanciare.
- UI: il passo 2 diventa **Ritocca** (facoltativo). La spia della clip mostra *in montaggio…* e poi
  *pronta*. Dopo il render la clip va direttamente in Pubblica.
- Un ritocco manuale nell'editor crea una revisione: la coda non la sovrascrive mai.
- Test: approvare mette in coda; rifiutare annulla; due approvazioni rapide non producono render
  doppi; con una revisione manuale non si rimonta.

## 5. Ordine consigliato
S4 (veloce, si vede subito) → S1 → S6 (il flusso nuovo funziona già con il ripiego Cinema) →
S2 → S3 (l'inquadratura vera) → S5.

## 6. Vincoli
- Nessun costo: niente API a pagamento. Vision è di sistema, RNNoise è open source.
- Tutto in locale; i volti non escono dal Mac.
- Le clip già programmate su TikTok (fino al 13/12) **non si toccano**.
- Copertura ≥ 80%; le funzioni nuove in `core/` restano pure.

## 7. Da decidere
- Rimontare nello stile nuovo le clip approvate ma non ancora programmate? (Proposta: sì, con un
  comando esplicito, non in automatico.)
