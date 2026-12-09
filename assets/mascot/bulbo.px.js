// Bulbo, the Picco mascot: a soft cream robot. Sheets: bulbo (4 moods), fx (8-bit decorations), logo.
// Build: node <pxl>/bin/pxl.js build assets/mascot/bulbo.px.js --out <scratch>; then copy the sheets here.
include("../../../../../../.claude/skills/pxl-pixel-art/examples/fonts/font5x7.px.js")

pal({ k: "#2a2033", c: "#fff4e2", C: "#efdcc2", D: "#d4b996", p: "#ff9db4", P: "#e8708f", y: "#ffe01a", Y: "#c9a400", s: "#2f2d44", S: "#4a4766", w: "#ffffff" })
ramps("kDCc", "Yy")

// The body (left half, mirrored). Outlined it is 26×26: face coordinates below are in that box.
sprite("bulbo", { mx: true, outline: "k", pivot: "bottom" }, `
  ...........y
  ..........yy
  ..........Yy
  ...........D
  ...........D
  ......cccccc
  ....cccccccc
  ...ccccccccc
  ..cccccccccc
  ..cccccccccc
  Sccccccccccc
  Sccckkcccccc
  .ccckkcccccc
  .cppcccccccc
  .cccccccckcc
  .ccccccccckk
  .ccccccccccc
  .Dcccccccccc
  .DCccccccccc
  .CCccccccccy
  ..CCcccccccy
  ...DCCCccccc
  ....DDCCCCCC
  .....kk..kkk`)

const CELL = { w: 32, h: 36 }
const BX = 3                       // body left in the cell
const REST = CELL.h - 26           // body top when standing
const mirror = (x) => 25 - x       // mirror inside the 26-wide outlined body

// Pixels given for the left side are drawn on both sides of the face.
function both(c, ox, oy, pts, color) {
  for (const [x, y] of pts) {
    c.rect(ox + x, oy + y, 1, 1, color)
    c.rect(ox + mirror(x), oy + y, 1, 1, color)
  }
}
const EYES = [[5, 12], [6, 12], [5, 13], [6, 13]]
const blink = (c, ox, oy) => { both(c, ox, oy, EYES, "c"); both(c, ox, oy, [[5, 13], [6, 13]], "k") }
const happyEyes = (c, ox, oy) => { both(c, ox, oy, EYES, "c"); both(c, ox, oy, [[4, 13], [5, 12], [6, 12], [7, 13]], "k") }
const starEyes = (c, ox, oy) => {
  both(c, ox, oy, EYES, "c")
  both(c, ox, oy, [[5, 10], [5, 11], [3, 12], [4, 12], [6, 12], [7, 12], [5, 13], [4, 14], [6, 14]], "Y")
  both(c, ox, oy, [[5, 12]], "y")
}
const openMouth = (c, ox, oy) => {
  c.rect(ox + 10, oy + 15, 6, 1, "k")
  c.rect(ox + 10, oy + 16, 6, 1, "k")
  c.rect(ox + 11, oy + 16, 4, 1, "P")
  c.rect(ox + 11, oy + 17, 4, 1, "k")
}
const bead = (c, ox, oy, color) => { c.rect(ox + 11, oy + 2, 4, 1, color); c.rect(ox + 12, oy + 1, 2, 1, color) }
const chest = (c, ox, oy, color) => c.rect(ox + 12, oy + 20, 2, 2, color)
const arms = (c, ox, oy) => {
  both(c, ox, oy, [[0, 9], [0, 10], [1, 9]], "D")
  both(c, ox, oy, [[0, 8], [1, 8]], "k")
}

// A mood: offsets (px up) per frame and what to draw on the face of each frame.
function mood(name, lifts, face) {
  anim(name, { w: CELL.w, h: CELL.h, frames: lifts.length, fps: 12 }, (c) => {
    const ox = BX
    const oy = REST - lifts[c.frame]
    c.stamp("bulbo", ox + 13, oy + 26)   // pivot: bottom centre
    face(c, ox, oy, c.frame)
  })
}

mood("bulbo_idle", [0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0], (c, ox, oy, f) => {
  if (f === 9) blink(c, ox, oy)
  if (f >= 3 && f <= 6) chest(c, ox, oy, "Y")
})
mood("bulbo_hype", [0, 2, 4, 5, 4, 2, 0, 0], (c, ox, oy, f) => {
  bead(c, ox, oy, f % 2 ? "w" : "y")
  chest(c, ox, oy, f % 2 ? "y" : "w")
})
mood("bulbo_peak", [0, 3, 7, 10, 10, 10, 9, 6, 2, 0], (c, ox, oy, f) => {
  starEyes(c, ox, oy)
  openMouth(c, ox, oy)
  arms(c, ox, oy)
  bead(c, ox, oy, f % 2 ? "w" : "y")
  chest(c, ox, oy, "w")
})
mood("bulbo_laugh", [0, 1, 0, 1, 0, 1, 0, 0], (c, ox, oy, f) => {
  happyEyes(c, ox, oy)
  if (f % 2 === 1) openMouth(c, ox, oy)
})

// ── Decorations: 12×24 cells, 6 frames; hearts and arrows rise inside the cell ─────────────────────
const FX = { w: 12, h: 24 }
sprite("_heart", { outline: "k" }, `
  pp.pp
  ppppp
  ppppp
  .ppp.
  ..p..`)
sprite("_arrow", { outline: "k" }, `
  ..y..
  .yyy.
  yyyyy
  .yyy.
  .yyy.
  .yyy.`)
sprite("_bolt", { outline: "k" }, `
  ..yyy
  .yyy.
  yyyyy
  ..yy.
  .yy..
  .y...`)

function fx(name, draw) {
  anim(name, { w: FX.w, h: FX.h, frames: 6, fps: 12 }, (c) => draw(c, c.frame))
}
fx("fx_heart", (c, f) => { if (f < 5) c.stamp("_heart", 2, 16 - f * 3) })
fx("fx_arrow", (c, f) => { if (f < 5) c.stamp("_arrow", 2, 14 - f * 3) })
fx("fx_bolt", (c, f) => { if (f !== 2 && f !== 5) c.stamp("_bolt", 2, 7) })
fx("fx_spark", (c, f) => {
  const r = [0, 1, 2, 3, 2, 1][f]
  const color = f === 3 ? "w" : "y"
  c.rect(6 - r, 12, 2 * r + 1, 1, color)
  c.rect(6, 12 - r, 1, 2 * r + 1, color)
})
fx("fx_plus", (c, f) => { if (f < 5) c.text(1, 14 - f * 2, "+1", f < 4 ? "y" : "Y") })

// ── Logo: the head and PICCO in a 5×7 pixel face ─────────────────────────────────────────────────
// The badge sits over the video: the word goes on a yellow plate with an ink edge, the Bulbo overlaps its left end.
sprite("logo", { w: 66, h: 28 }, (c) => {
  c.rect(16, 9, 50, 15, "k")
  c.rect(17, 10, 48, 13, "y")
  c.rect(17, 21, 48, 1, "Y")
  c.text(30, 13, "PICCO", "k", { font: "5x7" })
  c.stamp("bulbo", 13, 27)
})
// 90 px square: scaled ×12 it is exactly the 1080 px TikTok profile picture.
sprite("logo_profile", { w: 90, h: 90 }, (c) => {
  c.rect(0, 0, 90, 90, "y")
  c.stamp("bulbo", 45, 50)
  c.text(31, 58, "PICCO", "k", { font: "5x7" })
})

// ── Sheets: one row per mood / decoration, frames left to right ──────────────────────────────────
sheet("bulbo_sheet", ["bulbo_idle", "bulbo_hype", "bulbo_peak", "bulbo_laugh"], { rows: "tag" })
sheet("fx_sheet", ["fx_heart", "fx_arrow", "fx_bolt", "fx_spark", "fx_plus"], { rows: "tag" })
