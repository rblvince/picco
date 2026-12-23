#!/usr/bin/env bash
# Synthesizes Picco's 8-bit sound effects into assets/sfx/ (spec 2026-12-09 suono-8bit). Square and pulse
# waves from ffmpeg's own expression generator only: our own work, released CC0. Re-run to rebuild.
# Uses bin/ffmpeg when present, else ffmpeg on PATH. OUT overrides the destination (for auditioning).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${OUT:-assets/sfx}
mkdir -p "$OUT"
BIN=ffmpeg
if [ -x bin/ffmpeg ]; then BIN=bin/ffmpeg; fi
FF=("$BIN" -nostdin -hide_banner -loglevel error -y)
RATE=48000
# Tame the squares' aliasing above the voice band, drop the pulse wave's DC, stereo like the voice.
FINISH="highpass=f=60,lowpass=f=7000,alimiter=limit=0.9,aformat=channel_layouts=stereo"

# synth <name> <seconds> <expression of t>
synth() {
  "${FF[@]}" -f lavfi -i "aevalsrc=exprs='$3':s=$RATE:d=$2" -af "$FINISH" "$OUT/$1.wav"
}

# A square wave sweeping from f0 to f1 over d seconds: its phase, in cycles, is f0 t + (f1 - f0) t^2 / 2d.
sweep_phase() { echo "($1*t+($2-$1)*t*t/(2*$3))"; }

# Cut variants: they take turns, so no two cuts in a row sound alike.
synth whoosh 0.12 "0.13*sgn(sin(2*PI*$(sweep_phase 1100 280 0.12)))*pow(1-t/0.12,1.5)"
synth zip 0.10 "0.11*sgn(sin(2*PI*$(sweep_phase 320 1500 0.10)))*(1-t/0.10)"
synth blip 0.11 "0.09*sgn(sin(2*PI*t*if(lt(t,0.05),1047,784)))*(1-0.5*t/0.11)"
synth sweep 0.14 "0.14*if(lt(mod($(sweep_phase 900 420 0.14),1),0.25),1,-1)*pow(1-t/0.14,1.2)"

# Rise: C5 E5 G5 arpeggio resolving on C6 at the seam (lead 0.24 s), then a short tail.
synth rise 0.30 "0.08*sgn(sin(2*PI*t*if(lt(t,0.06),523,if(lt(t,0.12),659,if(lt(t,0.18),784,1047)))))*if(lt(t,0.24),1,pow(1-(t-0.24)/0.06,1.5))"

# Impact: a crunch of 8-bit noise, a square dropping 180 -> 45 Hz, and a coin-like B5 -> E6 sparkle on top.
CRUNCH="0.18*(2*random(0)-1)*lt(t,0.1)*pow(max(0,1-t/0.1),2)"
DROP="0.18*sgn(sin(2*PI*$(sweep_phase 180 45 0.3)))*pow(max(0,1-t/0.3),1.5)"
SPARKLE="0.07*gte(t,0.06)*sgn(sin(2*PI*t*if(lt(t,0.12),988,1319)))*if(lt(t,0.12),1,pow(max(0,1-(t-0.12)/0.33),2))"
synth impact 0.45 "$CRUNCH+$DROP+$SPARKLE"

echo "SFX ready in $OUT"
