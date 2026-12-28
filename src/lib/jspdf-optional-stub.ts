/**
 * Stands in for html2canvas, canvg and DOMPurify. jsPDF loads them only for
 * doc.html() and doc.addSvgAsImage(), and ParkProof calls neither, so
 * vite.config.ts points all three here and the build leaves them out: about
 * 370 kB that the service worker downloaded to every phone (design audit
 * PERF-04). src/lib/precache-rules.test.ts fails if the app starts calling
 * either. Should one be called anyway, this says why it can't work.
 */
function leftOut(): never {
  throw new Error('This build leaves out what jsPDF needs for html() and addSvgAsImage(): see the alias in vite.config.ts')
}
// The parts jsPDF calls on canvg and DOMPurify.
leftOut.fromString = leftOut
leftOut.sanitize = leftOut

export default leftOut
