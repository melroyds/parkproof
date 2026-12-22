import wasmUrl from 'harfbuzzjs/dist/harfbuzz.wasm?url'

/**
 * HarfBuzz, the text shaper inside Chrome, Firefox and Android: which glyphs
 * a word is drawn with, and where each one goes. pdf-shaping.ts uses it to
 * spell Hindi and Punjabi in the PDFs.
 *
 * harfbuzzjs ships it as WebAssembly with a JavaScript wrapper. This module
 * takes the .wasm only and calls HarfBuzz's own C functions, because the
 * wrapper downloads the .wasm while it is being imported: one failed
 * download would stay failed until the app reloads. The tests check these
 * glyphs against the wrapper's. Both licences ask for a notice wherever the
 * .wasm goes: public/harfbuzz-license.txt.
 */

/** The C functions used here. Every number is an address, a count or an id. */
type HarfBuzz = {
  memory: WebAssembly.Memory
  __wasm_call_ctors: () => void
  malloc: (bytes: number) => number
  free: (address: number) => void
  hb_blob_create: (data: number, bytes: number, mode: number, userData: number, destroy: number) => number
  hb_face_create: (blob: number, index: number) => number
  hb_font_create: (face: number) => number
  hb_font_set_scale: (font: number, x: number, y: number) => void
  hb_buffer_create: () => number
  hb_buffer_destroy: (buffer: number) => void
  hb_buffer_add_utf16: (buffer: number, text: number, length: number, from: number, count: number) => void
  hb_buffer_set_direction: (buffer: number, direction: number) => void
  hb_buffer_set_script: (buffer: number, script: number) => void
  hb_shape: (font: number, buffer: number, features: number, featureCount: number) => void
  hb_buffer_get_length: (buffer: number) => number
  hb_buffer_get_glyph_infos: (buffer: number, length: number) => number
  hb_buffer_get_glyph_positions: (buffer: number, length: number) => number
}

const READ_ONLY = 1 // HB_MEMORY_MODE_READONLY
const LEFT_TO_RIGHT = 4 // HB_DIRECTION_LTR
/** ISO 15924 codes, packed into a number the way HarfBuzz takes them: Deva is Hindi's script, Guru is Punjabi's. */
const SCRIPTS = { Deva: 0x44657661, Guru: 0x47757275 }
export type Script = keyof typeof SCRIPTS

let hb: HarfBuzz | null = null
let loading: Promise<void> | null = null

/** Downloads HarfBuzz, once. Rejects when it can't, and the next call tries again. */
export function loadHarfBuzz(): Promise<void> {
  loading ??= download().catch((err: unknown) => {
    loading = null
    throw err
  })
  return loading
}

async function download(): Promise<void> {
  const res = await fetch(wasmUrl)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {
    env: {
      emscripten_resize_heap: growMemory,
      _abort_js: stop,
      _setitimer_js: () => 0,
      _emscripten_runtime_keepalive_clear: () => {},
    },
    wasi_snapshot_preview1: { proc_exit: stop },
  })
  hb = instance.exports as unknown as HarfBuzz
  hb.__wasm_call_ctors()
}

/** HarfBuzz starts small and asks for the memory it needs. 1 means it got it. */
function growMemory(bytes: number): number {
  const { memory } = loaded()
  try {
    memory.grow(Math.ceil((bytes - memory.buffer.byteLength) / 65536))
    return 1
  } catch {
    return 0
  }
}

function stop(): never {
  throw new Error('HarfBuzz stopped')
}

function loaded(): HarfBuzz {
  if (!hb) throw new Error('HarfBuzz is not loaded')
  return hb
}

/** Opens a font for shapeWord. It stays open: HarfBuzz reads the file from its own memory. */
export function openFont(file: Uint8Array): number {
  const { memory, malloc, hb_blob_create, hb_face_create, hb_font_create, hb_font_set_scale } = loaded()
  const address = malloc(file.length)
  new Uint8Array(memory.buffer, address, file.length).set(file)
  const font = hb_font_create(hb_face_create(hb_blob_create(address, file.length, READ_ONLY, 0, 0), 0))
  // Measure in 1/1000 of the font size, the unit PDF uses.
  hb_font_set_scale(font, 1000, 1000)
  return font
}

export type Glyph = {
  /** The glyph's number in the font. */
  id: number
  /** Where the letters it stands for start in the word. Glyphs drawn together for the same letters share it. */
  at: number
  /** How far it moves the pen, and its offset from the pen, in 1/1000 of the font size. */
  advance: number
  x: number
  y: number
}

/** The glyphs for one word, in the order they're drawn. */
export function shapeWord(font: number, script: Script, word: string): Glyph[] {
  const hb = loaded()
  const address = hb.malloc(word.length * 2)
  const text = new Uint16Array(hb.memory.buffer, address, word.length)
  for (let i = 0; i < word.length; i++) text[i] = word.charCodeAt(i)

  const buffer = hb.hb_buffer_create()
  hb.hb_buffer_add_utf16(buffer, address, word.length, 0, word.length)
  hb.free(address)
  hb.hb_buffer_set_direction(buffer, LEFT_TO_RIGHT)
  hb.hb_buffer_set_script(buffer, SCRIPTS[script])
  hb.hb_shape(font, buffer, 0, 0)

  // Five 32-bit numbers a glyph in each: id, _, cluster, _, _ and x advance, y advance, x offset, y offset, _.
  const count = hb.hb_buffer_get_length(buffer)
  const infos = new Uint32Array(hb.memory.buffer, hb.hb_buffer_get_glyph_infos(buffer, 0), count * 5)
  const places = new Int32Array(hb.memory.buffer, hb.hb_buffer_get_glyph_positions(buffer, 0), count * 5)
  const glyphs = Array.from({ length: count }, (_, i) => ({
    id: infos[i * 5],
    at: infos[i * 5 + 2],
    advance: places[i * 5],
    x: places[i * 5 + 2],
    y: places[i * 5 + 3],
  }))
  hb.hb_buffer_destroy(buffer)
  return glyphs
}
