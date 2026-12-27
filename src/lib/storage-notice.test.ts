// @vitest-environment happy-dom
//
// What quota recovery deleted on this device, kept for History until the
// driver closes it there (audit A11Y-09): lib/storage-notice.ts. The counts
// add up until it is closed, the time is the latest loss, it is still there
// after a reload, and a bad stored value reads as no notice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STORAGE_NOTICE_EVENT,
  STORAGE_NOTICE_KEY,
  clearStorageNotice,
  loadStorageNotice,
  recordStorageLoss,
} from './storage-notice'

const MON = new Date('2026-12-21T04:00:00.000Z')
const SUN = new Date('2026-12-27T04:04:00.000Z')

beforeEach(() => {
  localStorage.clear()
})
afterEach(() => {
  localStorage.clear()
})

describe('recordStorageLoss', () => {
  it('keeps what went, and when', () => {
    expect(recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 0 }, MON)).toEqual({
      at: MON.toISOString(),
      evicted: 2,
      trimmedPhotosFrom: 0,
    })
    expect(JSON.parse(localStorage.getItem(STORAGE_NOTICE_KEY)!)).toEqual({ at: MON.toISOString(), evicted: 2, trimmedPhotosFrom: 0 })
  })

  it('adds a later loss to the notice until it is closed: the counts add up, the time is the latest', () => {
    recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 1 }, MON)
    recordStorageLoss({ evicted: 1, trimmedPhotosFrom: 3 }, SUN)
    expect(loadStorageNotice()).toEqual({ at: SUN.toISOString(), evicted: 3, trimmedPhotosFrom: 4 })
    clearStorageNotice()
    expect(loadStorageNotice()).toBeNull()
    expect(localStorage.getItem(STORAGE_NOTICE_KEY)).toBeNull()
    // After a close, the next loss starts a new notice.
    recordStorageLoss({ evicted: 0, trimmedPhotosFrom: 1 }, SUN)
    expect(loadStorageNotice()).toEqual({ at: SUN.toISOString(), evicted: 0, trimmedPhotosFrom: 1 })
  })

  it('a report that lost nothing records nothing', () => {
    expect(recordStorageLoss({ evicted: 0, trimmedPhotosFrom: 0 }, MON)).toBeNull()
    expect(localStorage.getItem(STORAGE_NOTICE_KEY)).toBeNull()
  })

  it('tells this tab when the notice changes, so History updates while it is open', () => {
    const heard = vi.fn()
    window.addEventListener(STORAGE_NOTICE_EVENT, heard)
    try {
      recordStorageLoss({ evicted: 1, trimmedPhotosFrom: 0 }, MON)
      clearStorageNotice()
      expect(heard).toHaveBeenCalledTimes(2)
    } finally {
      window.removeEventListener(STORAGE_NOTICE_EVENT, heard)
    }
  })

  it('never throws when even the notice can\'t be stored: the toast has said it anyway', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // A Storage-shaped stand-in (happy-dom's localStorage defeats vi.spyOn).
    const full = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError')
      },
      removeItem: () => {},
      clear: () => {},
    } as Storage
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!
    Object.defineProperty(globalThis, 'localStorage', { value: full, configurable: true })
    try {
      expect(recordStorageLoss({ evicted: 1, trimmedPhotosFrom: 0 }, MON)).toBeNull()
      expect(warn).toHaveBeenCalled()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', real)
    }
  })
})

describe('loadStorageNotice', () => {
  it('reads what an earlier visit stored (the notice outlives a reload)', () => {
    localStorage.setItem(STORAGE_NOTICE_KEY, JSON.stringify({ at: SUN.toISOString(), evicted: 1, trimmedPhotosFrom: 2 }))
    expect(loadStorageNotice()).toEqual({ at: SUN.toISOString(), evicted: 1, trimmedPhotosFrom: 2 })
  })

  it.each([
    ['not JSON', '{'],
    ['not an object', '3'],
    ['no time', JSON.stringify({ evicted: 1, trimmedPhotosFrom: 0 })],
    ['a time that is not one', JSON.stringify({ at: 'yesterday', evicted: 1, trimmedPhotosFrom: 0 })],
    ['nothing lost', JSON.stringify({ at: SUN.toISOString(), evicted: 0, trimmedPhotosFrom: 0 })],
  ])('%s reads as no notice', (_name, raw) => {
    localStorage.setItem(STORAGE_NOTICE_KEY, raw)
    expect(loadStorageNotice()).toBeNull()
  })

  it('a count that is not a whole number above 0 reads as 0', () => {
    localStorage.setItem(STORAGE_NOTICE_KEY, JSON.stringify({ at: SUN.toISOString(), evicted: -2, trimmedPhotosFrom: 1.5 }))
    expect(loadStorageNotice()).toBeNull()
    localStorage.setItem(STORAGE_NOTICE_KEY, JSON.stringify({ at: SUN.toISOString(), evicted: '2', trimmedPhotosFrom: 3 }))
    expect(loadStorageNotice()).toEqual({ at: SUN.toISOString(), evicted: 0, trimmedPhotosFrom: 3 })
  })
})
