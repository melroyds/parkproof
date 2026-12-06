#!/usr/bin/env node
// Makes the synthetic photos the e2e suite scans: Australian-style parking
// signs on a pole in a street, a fictional infringement notice marked TEST
// ONLY, and plain car and condition photos. Each is a small HTML scene
// rendered by Playwright's own Chromium and saved as a JPEG in
// e2e/fixtures/ (committed). Nothing in them is real: no real address,
// plate, person or notice.
//
//   npm run e2e:fixtures
//
// Re-making a photo changes its bytes, so the AI recordings made from it
// no longer match what the app sends: delete those recordings too (see
// e2e/README.md).
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const W = 900
const H = 1200

const GREEN = '#00843d'
const RED = '#d0202e'
const SIGN_FONT = `'Bahnschrift', 'Arial Narrow', 'Roboto Condensed', Arial, sans-serif`

// Grain, so the photos read as photos (and pass the app's sharpness check).
const NOISE = `url("data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n' color-interpolation-filters='sRGB'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 0 1'/></filter><rect width='240' height='240' filter='url(%23n)'/></svg>`,
)}")`

function page(body, extraCss = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { position: relative; font-family: ${SIGN_FONT}; }
  .grain { position: absolute; inset: 0; background-image: ${NOISE}; mix-blend-mode: overlay; opacity: 0.22; pointer-events: none; }
  .vignette { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(0,0,0,0.28) 100%); pointer-events: none; }
  ${extraCss}
  </style></head><body>${body}<div class="grain"></div><div class="vignette"></div></body></html>`
}

/** Sky, trees, a terrace front, power lines and a footpath: a Melbourne side street. */
function street(inner) {
  return `
  <div style="position:absolute;inset:0;background:linear-gradient(#7fb2e6 0%, #b9d6f2 45%, #dfe9f1 62%)"></div>
  <div style="position:absolute;left:-80px;top:120px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle at 40% 40%, #4f7f3a, #2c4f22 70%);filter:blur(3px)"></div>
  <div style="position:absolute;left:180px;top:40px;width:300px;height:300px;border-radius:50%;background:radial-gradient(circle at 50% 50%, #5d8d43, #33572a 70%);filter:blur(4px)"></div>
  <div style="position:absolute;right:-40px;top:430px;width:420px;height:420px;background:#d9c7a7;border-left:10px solid #b9a27d"></div>
  <div style="position:absolute;right:60px;top:500px;width:120px;height:170px;background:#40515e;border:10px solid #f3efe6"></div>
  <div style="position:absolute;right:230px;top:500px;width:90px;height:170px;background:#3a4955;border:10px solid #f3efe6"></div>
  <div style="position:absolute;right:-40px;top:400px;width:460px;height:40px;background:#8c6b4a"></div>
  <div style="position:absolute;left:0;right:0;top:140px;height:2px;background:#2b2b2b;transform:rotate(-4deg)"></div>
  <div style="position:absolute;left:0;right:0;top:210px;height:2px;background:#2b2b2b;transform:rotate(-2deg)"></div>
  <div style="position:absolute;left:0;right:0;bottom:0;height:230px;background:repeating-linear-gradient(90deg,#a9a49b 0 148px,#8f8a82 148px 151px),#a9a49b"></div>
  <div style="position:absolute;left:0;right:0;bottom:225px;height:12px;background:#c9c4b9"></div>
  <div style="position:absolute;left:0;right:0;bottom:237px;height:60px;background:#5e8a3c"></div>
  <div style="position:absolute;inset:0;transform:perspective(1500px) rotateY(-9deg) rotateX(2deg);transform-origin:50% 50%">
    <div style="position:absolute;left:${W / 2 - 18}px;top:0;width:36px;height:${H}px;background:linear-gradient(90deg,#6f747a,#c9ced3 35%,#9aa0a6 60%,#5d6268)"></div>
    ${inner}
  </div>`
}

/** A white sign plate on the pole. `content` is its legend. */
function plate(content, { top = 150, height = 720, width = 560 } = {}) {
  return `
  <div style="position:absolute;left:${(W - width) / 2}px;top:${top}px;width:${width}px;height:${height}px;background:#fbfbf8;border-radius:22px;box-shadow:0 10px 26px rgba(0,0,0,0.35), inset 0 0 0 6px #fbfbf8, inset 0 0 0 9px #1c1c1c">
    <div style="position:absolute;left:50%;top:22px;width:22px;height:22px;margin-left:-11px;border-radius:50%;background:radial-gradient(circle at 35% 35%, #eee, #777)"></div>
    <div style="position:absolute;left:50%;bottom:22px;width:22px;height:22px;margin-left:-11px;border-radius:50%;background:radial-gradient(circle at 35% 35%, #eee, #777)"></div>
    <div style="position:absolute;inset:60px 30px 60px 30px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center">
      ${content}
    </div>
  </div>`
}

const line = (text, color, size, extra = '') =>
  `<div style="color:${color};font-size:${size}px;font-weight:700;font-stretch:condensed;letter-spacing:1px;line-height:1;${extra}">${text}</div>`

/** A double-headed arrow: the rule applies on both sides of the sign. */
const arrow = (color) => `
  <svg width="420" height="64" viewBox="0 0 420 64" style="flex-shrink:0"><path d="M6 32 L66 4 L66 22 L354 22 L354 4 L414 32 L354 60 L354 42 L66 42 L66 60 Z" fill="${color}"/></svg>`

const sign2pLegend = `
  ${line('2P', GREEN, 300, 'margin-top:10px')}
  ${line('AT ALL TIMES', GREEN, 70)}
  <div style="height:26px"></div>
  ${arrow(GREEN)}`

/** A thumb over the lower third of the photo, out of focus, as when it slips over the lens. */
const thumb = `
  <div style="position:absolute;left:-160px;top:470px;width:780px;height:980px;border-radius:48% 52% 40% 45%;background:radial-gradient(ellipse at 66% 18%, #f3cfb4 0%, #e0ad8c 34%, #c08867 68%, #94634a 100%);transform:rotate(-30deg);filter:blur(9px);box-shadow:0 -10px 40px rgba(60,30,10,0.35)"></div>
  <div style="position:absolute;left:300px;top:520px;width:230px;height:180px;border-radius:50% 50% 45% 45%;background:radial-gradient(ellipse at 50% 35%, #f7e0d2, #e6bca4 70%);transform:rotate(-30deg);filter:blur(8px);opacity:0.75"></div>`

const permitLegend = `
  <div style="background:${RED};color:#fff;padding:18px 30px 14px;border-radius:8px;font-size:86px;font-weight:700;font-stretch:condensed;line-height:0.95;letter-spacing:2px">PERMIT<br>ZONE</div>
  ${line('AREA 25', RED, 128, 'margin-top:10px;white-space:nowrap')}
  ${line('AT ALL TIMES', RED, 64)}
  <div style="height:16px"></div>
  ${arrow(RED)}`

const clearwayLegend = `
  ${line('CLEARWAY', RED, 112, 'margin-top:6px')}
  ${line('7 - 9 AM', RED, 132)}
  ${line('MON - FRI', RED, 96)}
  ${line('TOW AWAY AREA', '#1c1c1c', 54, 'margin-top:12px')}
  <div style="height:10px"></div>
  ${arrow(RED)}`

/** A grey paling fence on a nature strip: no sign anywhere. */
const fence = `
  <div style="position:absolute;inset:0;background:linear-gradient(#8fbbe6, #d4e4f1 40%)"></div>
  <div style="position:absolute;left:-60px;top:60px;width:380px;height:380px;border-radius:50%;background:radial-gradient(circle, #56843f, #2e5226 70%);filter:blur(4px)"></div>
  <div style="position:absolute;right:-90px;top:20px;width:460px;height:460px;border-radius:50%;background:radial-gradient(circle, #4c7a37, #284a20 70%);filter:blur(4px)"></div>
  <div style="position:absolute;left:0;right:0;top:300px;height:560px;background:repeating-linear-gradient(90deg,#9a8f80 0 70px,#867b6d 70px 74px,#a39887 74px 140px,#7c7264 140px 145px)"></div>
  <div style="position:absolute;left:0;right:0;top:300px;height:560px;background:repeating-linear-gradient(0deg, rgba(0,0,0,0.05) 0 3px, transparent 3px 11px)"></div>
  <div style="position:absolute;left:0;right:0;top:420px;height:22px;background:#6d6357"></div>
  <div style="position:absolute;left:0;right:0;top:740px;height:22px;background:#6d6357"></div>
  <div style="position:absolute;left:0;right:0;top:860px;height:110px;background:#5b8b3d"></div>
  <div style="position:absolute;left:0;right:0;bottom:0;height:240px;background:repeating-linear-gradient(90deg,#aaa59b 0 148px,#918c84 148px 151px)"></div>`

/** The fictional notice: Testville City Council, made-up numbers, TEST ONLY everywhere. */
const notice = `
  <div style="position:absolute;inset:0;background:radial-gradient(ellipse at 50% 40%, #6b5a48, #3b3027 80%)"></div>
  <div style="position:absolute;left:70px;top:90px;width:760px;height:1020px;background:#fdfcf7;box-shadow:0 18px 40px rgba(0,0,0,0.5);transform:rotate(-2.5deg);font-family:Arial, sans-serif;color:#1d1d1d;padding:46px 50px;box-sizing:border-box;overflow:hidden">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div>
        <div style="font-size:40px;font-weight:700;letter-spacing:1px">TESTVILLE CITY COUNCIL</div>
        <div style="font-size:22px;margin-top:6px;color:#444">A fictional council, for software testing</div>
      </div>
      <div style="border:4px solid ${RED};color:${RED};font-size:34px;font-weight:800;padding:8px 14px;transform:rotate(4deg)">TEST ONLY</div>
    </div>
    <div style="margin-top:34px;background:#1d1d1d;color:#fff;font-size:36px;font-weight:700;padding:12px 18px;letter-spacing:1px">PARKING INFRINGEMENT NOTICE</div>
    <table style="width:100%;margin-top:22px;border-collapse:collapse;font-size:27px;line-height:1.3">
      <tr><td style="padding:7px 0;color:#555;width:42%">Notice number</td><td style="font-weight:700">TV-0000-1234</td></tr>
      <tr><td style="padding:7px 0;color:#555">Date of offence</td><td style="font-weight:700">14/11/2026</td></tr>
      <tr><td style="padding:7px 0;color:#555">Time of offence</td><td style="font-weight:700">3:33 PM</td></tr>
      <tr><td style="padding:7px 0;color:#555">Location</td><td style="font-weight:700">1 Example Street, Testville</td></tr>
      <tr><td style="padding:7px 0;color:#555">Offence code</td><td style="font-weight:700">0000</td></tr>
      <tr><td style="padding:7px 0;color:#555">Offence</td><td style="font-weight:700">Parked for longer than indicated (2P)</td></tr>
      <tr><td style="padding:7px 0;color:#555">Vehicle registration</td><td style="font-weight:700">TEST00</td></tr>
      <tr><td style="padding:7px 0;color:#555">Penalty</td><td style="font-weight:700">$0.00</td></tr>
      <tr><td style="padding:7px 0;color:#555">Pay by</td><td style="font-weight:700">12/12/2026</td></tr>
      <tr><td style="padding:7px 0;color:#555">Issuing officer</td><td style="font-weight:700">0000</td></tr>
    </table>
    <div style="margin-top:30px;font-size:22px;color:#444;line-height:1.4;border-top:2px solid #ccc;padding-top:18px">
      SAMPLE NOTICE FOR SOFTWARE TESTING. NOT A REAL INFRINGEMENT NOTICE. Testville City Council does not exist, and nothing on this page is payable.
    </div>
    <div style="position:absolute;left:70px;top:470px;font-size:124px;font-weight:900;color:rgba(208,32,46,0.16);transform:rotate(-28deg);letter-spacing:6px;white-space:nowrap">TEST ONLY</div>
  </div>`

/** A plain small hatchback in profile, with a blank plate. */
function car({ color = '#2f6f9f', view = 'side' } = {}) {
  const ground = `
    <div style="position:absolute;inset:0;background:linear-gradient(#a9c8e6, #e6eef5 46%)"></div>
    <div style="position:absolute;left:0;right:0;top:520px;bottom:0;background:linear-gradient(#5d5d5d, #3f3f3f)"></div>
    <div style="position:absolute;left:0;right:0;top:520px;height:14px;background:#d7d2c6"></div>
    <div style="position:absolute;left:0;right:0;top:1010px;height:10px;background:repeating-linear-gradient(90deg,#eee 0 90px,transparent 90px 170px)"></div>`
  if (view === 'side') {
    return `${ground}
      <div style="position:absolute;left:90px;top:610px;width:720px;height:200px;border-radius:70px 90px 40px 40px;background:linear-gradient(${color}, #1f4766)"></div>
      <div style="position:absolute;left:230px;top:500px;width:400px;height:150px;border-radius:90px 110px 10px 10px;background:linear-gradient(${color}, #24506f)"></div>
      <div style="position:absolute;left:265px;top:525px;width:155px;height:100px;border-radius:60px 10px 6px 6px;background:linear-gradient(#cfe3f1,#7f9fb5)"></div>
      <div style="position:absolute;left:435px;top:525px;width:165px;height:100px;border-radius:10px 80px 6px 6px;background:linear-gradient(#cfe3f1,#7f9fb5)"></div>
      <div style="position:absolute;left:180px;top:740px;width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,#bbb 0 28%,#222 30% 64%,#111 66%)"></div>
      <div style="position:absolute;left:580px;top:740px;width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,#bbb 0 28%,#222 30% 64%,#111 66%)"></div>
      <div style="position:absolute;left:770px;top:650px;width:40px;height:34px;border-radius:8px;background:#ffe9a8"></div>`
  }
  const lamp = view === 'front' ? '#fff6d8' : '#c0182a'
  return `${ground}
    <div style="position:absolute;left:150px;top:560px;width:600px;height:330px;border-radius:60px 60px 40px 40px;background:linear-gradient(${color}, #1f4766)"></div>
    <div style="position:absolute;left:230px;top:440px;width:440px;height:170px;border-radius:80px 80px 10px 10px;background:linear-gradient(${color}, #24506f)"></div>
    <div style="position:absolute;left:265px;top:465px;width:370px;height:120px;border-radius:50px 50px 6px 6px;background:linear-gradient(#cfe3f1,#7f9fb5)"></div>
    <div style="position:absolute;left:185px;top:640px;width:130px;height:60px;border-radius:20px;background:${lamp}"></div>
    <div style="position:absolute;left:585px;top:640px;width:130px;height:60px;border-radius:20px;background:${lamp}"></div>
    <div style="position:absolute;left:360px;top:760px;width:180px;height:56px;background:#f5f5f0;border:4px solid #333;border-radius:6px"></div>
    <div style="position:absolute;left:170px;top:880px;width:110px;height:70px;border-radius:12px;background:#111"></div>
    <div style="position:absolute;left:620px;top:880px;width:110px;height:70px;border-radius:12px;background:#111"></div>`
}

/** A close-up of a door panel with a scratch: the condition grid's "Close-up". */
const scratch = `
  <div style="position:absolute;inset:0;background:linear-gradient(160deg,#3a7fb3,#2a5f88 50%,#1d4566)"></div>
  <div style="position:absolute;left:0;right:0;top:430px;height:8px;background:rgba(255,255,255,0.35)"></div>
  <div style="position:absolute;left:180px;top:620px;width:520px;height:10px;background:linear-gradient(90deg,transparent,#e9eef2 15%,#c9d1d8 80%,transparent);transform:rotate(-9deg);filter:blur(0.6px)"></div>
  <div style="position:absolute;left:260px;top:650px;width:300px;height:5px;background:linear-gradient(90deg,transparent,#dde4ea 30%,transparent);transform:rotate(-7deg)"></div>`

/** A coffee cup on a table: something that isn't a notice. */
const cup = `
  <div style="position:absolute;inset:0;background:repeating-linear-gradient(90deg,#8a5a35 0 120px,#7a4e2d 120px 124px,#94643d 124px 250px,#734a2b 250px 255px)"></div>
  <div style="position:absolute;left:250px;top:330px;width:400px;height:520px;border-radius:30px 30px 120px 120px;background:linear-gradient(90deg,#d9d6cf,#fbfaf6 40%,#e7e3dc 80%,#c5c1b8)"></div>
  <div style="position:absolute;left:250px;top:300px;width:400px;height:80px;border-radius:50%;background:radial-gradient(ellipse,#4a2c17 0 55%,#f2efe9 57%)"></div>
  <div style="position:absolute;left:610px;top:430px;width:170px;height:230px;border-radius:50%;border:34px solid #ece9e2;border-left-color:transparent"></div>
  <div style="position:absolute;left:180px;top:800px;width:540px;height:120px;border-radius:50%;background:rgba(0,0,0,0.25);filter:blur(12px);z-index:-1"></div>`

const SCENES = [
  { file: 'sign-2p.jpg', html: page(street(plate(sign2pLegend))) },
  { file: 'sign-2p-thumb.jpg', html: page(street(plate(sign2pLegend)) + thumb) },
  { file: 'no-sign-fence.jpg', html: page(fence) },
  { file: 'sign-permit-area-25.jpg', html: page(street(plate(permitLegend, { height: 760, top: 130 }))) },
  { file: 'sign-clearway.jpg', html: page(street(plate(clearwayLegend, { height: 760, top: 130 }))) },
  { file: 'notice-test-only.jpg', html: page(notice) },
  { file: 'car.jpg', html: page(car({ view: 'side' })) },
  { file: 'condition-front.jpg', html: page(car({ view: 'front' })) },
  { file: 'condition-rear.jpg', html: page(car({ view: 'rear', color: '#2f6f9f' })) },
  { file: 'condition-left.jpg', html: page(`<div style="position:absolute;inset:0;transform:scaleX(-1)">${car({ view: 'side' })}</div>`) },
  {
    file: 'condition-right.jpg',
    html: page(`<div style="position:absolute;inset:0;transform:scale(1.2) translate(-40px,30px)">${car({ view: 'side' })}</div>`),
  },
  { file: 'condition-detail.jpg', html: page(scratch) },
  { file: 'not-a-notice-cup.jpg', html: page(cup) },
]

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  const tab = await context.newPage()
  for (const scene of SCENES) {
    await tab.setContent(scene.html, { waitUntil: 'load' })
    await tab.screenshot({ path: path.join(OUT, scene.file), type: 'jpeg', quality: 86 })
    console.log(`[e2e:fixtures] ${scene.file}`)
  }
} finally {
  await browser.close()
}
