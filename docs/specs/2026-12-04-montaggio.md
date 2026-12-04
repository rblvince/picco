# Piano — Il montaggio vero (da "finestra con grafiche" a clip montata)

Stato: **proposta, in attesa di conferma** (Protocollo Mark). Data: 2026-12-04.

## 1. Diagnosi: cosa fa oggi Picco

| Fase | Oggi | Giudizio da montatore |
|---|---|---|
| Selezione | picco della chat → finestra fissa: 12 s prima, 6 s dopo, 18–35 s (`core/clips.ts`) | La chat reagisce in ritardo e la finestra è cieca al parlato: parte a metà frase, chiude prima della risata o la trascina. |
| Taglio | `range` + `cuts` (ripple delete manuale) + `blades` | Esiste solo **sottrarre** in ordine cronologico. Niente riordino, niente taglio automatico, niente snap alle parole. Di fatto nessuno taglia. |
| Inquadratura | preset per **tutta** la clip (Split/Cinema/Focus); keyframe a mano | Un solo piano per 30 s. Il ritmo visivo è zero, salvo il punch-in. |
| Enfasi | un punch-in di zoompan al picco | Unico "colpo" della clip, sempre uguale. |
| Testo | sottotitoli whisper a parola con evidenziazione, titolo-hook, barra di avanzamento | Buono: è la parte più matura. |
| Audio | `loudnorm -14 LUFS`, fade del loop | Corretto ma piatto: niente SFX, niente micro-fade ai tagli (rischio click). |
| Finale | dissolvenza in loop sul primo fotogramma | Funziona solo se l'inizio "regge" un rewatch: oggi l'inizio è casuale. |

**Il nodo:** il modello dati (`range` + `cuts`) descrive *una porzione di VOD con dei buchi*, non *una sequenza di inquadrature*. Finché resta così, ogni funzione di montaggio è un ripiego.

## 2. Cosa farebbe il miglior montatore

1. **Hook nei primi 1–2 s.** Si apre sul momento più forte (o sulla frase che lo promette), poi si torna indietro: *cold open*.
2. **Zero aria morta.** Silenzi > 0,3–0,4 s, "ehm", ripetizioni, attese: via. Una clip da 32 s diventa 20 s più densa.
3. **Jump cut mascherati.** Ogni taglio nel parlato alterna inquadratura (100 % ↔ 115 %), così il salto diventa ritmo.
4. **Un piano per battuta.** Setup in Cinema, reazione in Focus (faccia), payoff di nuovo sul gioco: il layout cambia **per segmento**.
5. **Enfasi sulle parole, non solo sul picco.** Zoom, scossa, SFX (whoosh, impatto, scratch) sulle parole chiave e sulla reazione.
6. **Testa e coda sul parlato.** Si entra a inizio frase, si esce subito dopo la reazione.
7. **Loop pensato.** L'ultima battuta si aggancia alla prima.

## 3. Piano di implementazione (fasi TDD, ciascuna rilasciabile)

### Fase M1 — Motore a segmenti (EDL v2) · *fondamenta, nessun cambiamento visivo*
- `ClipProject.segments`: lista **ordinata** di `{ id, source: Span, framing?, layout? }` al posto di `range` + `cuts`.
- Migrazione v1 → v2 pura e testata, con parità di render per i progetti salvati.
- Compilatore: `concatHead` già fa trim + concat, va solo aperto all'ordine arbitrario; `toOutputTime`/`vodTimeAt` lavorano sui segmenti.
- Keyframe e sottotitoli restano in tempo VOD: un segmento ripetuto (cold open) li riusa.
- Micro-fade audio di 2 frame a ogni giunta (niente click).
- **Rischio principale:** è il cambio più invasivo; va fatto per primo e da solo.

### Fase M2 — Analisi del parlato per clip
- Riuso di `transcribeClip` (cache whisper esistente): indice parole, **silenzi**, **riempitivi** ("ehm", "cioè", "tipo"…, lista configurabile), ripetizioni ravvicinate.
- Energia audio (`ebur128`, già misurato in taste) per trovare la reazione vera vicino a `peakAt`.
- Funzione pura `speechMap` con test su trascrizioni finte.

### Fase M3 — «Sgrossa»: primo montaggio automatico
- Un pulsante produce una **proposta** di segmenti, mostrata come diff sulla timeline, accettabile in blocco o taglio per taglio:
  - testa all'inizio della frase che prepara il momento; coda a fine reazione + 0,5 s;
  - via silenzi > 0,35 s (con 0,08 s di respiro) e riempitivi;
  - durata obiettivo 15–35 s (`durationAdvice`).
- Tagli agganciati ai confini di parola; annullabile in un passo.

### Fase M4 — Hook / cold open
- Sceglie 1,5–3 s attorno alla reazione (energia + chat + parola forte) e li **antepone** come segmento, con taglio secco + flash o breve "rewind".
- Il titolo-hook della firma si sposta su quel segmento.
- Interruttore in Finitura: «Apri sul picco».

### Fase M5 — Ritmo visivo per segmento
- Zoom-cut alternato automatico sui jump cut (100/112/100…), centrato sul volto se c'è la cam.
- Layout per segmento (Cinema → Focus sulla reazione → Cinema), proposto da M3/M4.
- Il punch-in diventa un'"enfasi" assegnabile a qualsiasi parola.

### Fase M6 — Suono
- SFX **locali e gratuiti** (CC0) in `assets/sfx/`: whoosh sui cambi di piano, impatto sull'enfasi.
- `audio.cues[]` nell'EDL (tempo VOD + id suono), mix con ducking leggero.
- Sottotitoli: parole chiave in giallo Picco e scala sulle parole enfatizzate.

### Fase M7 — Montaggio da trascrizione (UI)
- Pannello testo accanto alla timeline: cancellare parole = tagliare; trascinare una frase = riordinare.
- Tasti J/K/L, ripple trim ai bordi dei segmenti, snap a parole.

### Fase M8 — Chiusura del cerchio
- Loop intelligente: coda scelta per rientrare nella prima battuta.
- Il dataset taste registra quali proposte di Sgrossa vengono accettate → soglie apprese.

## 4. Ordine consigliato

| # | Fase | Peso | Valore immediato |
|---|---|---|---|
| 1 | M1 segmenti | alto | nessuno visibile, sblocca tutto |
| 2 | M2 + M3 Sgrossa | medio | **il salto più grande**: clip corte e dense |
| 3 | M4 cold open | medio | trattenimento nei primi secondi |
| 4 | M5 ritmo visivo | medio | i tagli diventano stile |
| 5 | M6 suono | basso-medio | rifinitura percepita |
| 6 | M7 testo | alto | velocità di lavoro |
| 7 | M8 | basso | migliora col tempo |

## 5. Vincoli
- Nessuna API a pagamento: whisper locale, ffmpeg (`-nostdin`), SFX CC0 locali.
- Ogni automatismo è una **proposta** annullabile.
- Copertura ≥ 80 %, parità di render per i progetti esistenti.

## 6. Da verificare
- Prestazioni di `concat` con 20–40 segmenti sul Mac.
- Whisper sui riempitivi italiani (tende a ometterli).
- Anteprima canvas e seek con segmenti riordinati.
