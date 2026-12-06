import { defineConfig } from '@vite-pwa/assets-generator/config'

// The app icons in public/ (pwa-*.png, maskable-icon-512x512.png,
// apple-touch-icon-180x180.png, favicon.ico) are made from the vault app
// icon by this config, and committed. They used to be gitignored and made
// only on one machine, so a deploy from a fresh clone shipped none: every
// icon URL fell through to index.html, Chrome found no usable icon and made
// no install offer, and reminders and the iPhone Home Screen had no icon
// (src/lib/app-icons.test.ts now fails on a checkout without them).
//
// After changing public/parkproof-app-icon.svg, run
//   npx pwa-assets-generator
// and commit the six files it writes.
//
// The tile is full-bleed art, so nothing is padded. The maskable and Apple
// icons are flattened onto the vault green, so their corners are filled:
// Android and iOS cut their own shape out of them.
const VAULT = '#073B25'

export default defineConfig({
  preset: {
    transparent: {
      sizes: [64, 192, 512],
      favicons: [[64, 'favicon.ico']],
      padding: 0,
    },
    maskable: {
      sizes: [512],
      padding: 0,
      resizeOptions: { background: VAULT },
    },
    apple: {
      sizes: [180],
      padding: 0,
      resizeOptions: { background: VAULT },
    },
  },
  images: ['public/parkproof-app-icon.svg'],
})
