// Runs in every test file (setupFiles in vitest.config.ts).
//
// The app ships English in its main chunk and downloads the other eight
// languages when they are needed (src/lib/i18n.ts, design audit PERF-02).
// Tests switch language with i18n.changeLanguage, or read one with
// getFixedT, and expect its words at once, as they did when all nine were
// bundled. So in tests all nine are bundled: this mock hands i18n.ts every
// language at startup. A copy of i18n.ts evaluated again (vi.resetModules)
// gets them too, because a mock outlives resetModules.
//
// A test of the downloads themselves mocks bundled-locales back to English
// alone (src/lib/i18n-lazy.test.ts).
import { vi } from 'vitest'

vi.mock('../bundled-locales', async () => {
  const [en, zhCN, vi_, id, ko, it, el, hi, pa] = await Promise.all([
    import('../../locales/en.json'),
    import('../../locales/zh-CN.json'),
    import('../../locales/vi.json'),
    import('../../locales/id.json'),
    import('../../locales/ko.json'),
    import('../../locales/it.json'),
    import('../../locales/el.json'),
    import('../../locales/hi.json'),
    import('../../locales/pa.json'),
  ])
  return {
    BUNDLED_LOCALES: {
      en: en.default,
      'zh-CN': zhCN.default,
      vi: vi_.default,
      id: id.default,
      ko: ko.default,
      it: it.default,
      el: el.default,
      hi: hi.default,
      pa: pa.default,
    },
  }
})
