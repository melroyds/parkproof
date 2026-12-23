#!/usr/bin/env python3
"""
Subset the Noto Sans TTFs in public/fonts/ down to just the glyphs that the
ParkProof PDF generator actually needs for each locale.

Why this exists:
  CJK variable fonts (NotoSansSC 17MB, NotoSansKR 10MB) are too large to
  serve over CloudFront on a Reddit launch — a Chinese-speaking user
  clicking Export PDF on mobile data would wait ages for the font. Subset
  versions cover ONLY the characters that appear in our localized strings
  + ASCII + Latin-1, dropping CJK font sizes by ~98%.

How it works:
  1. Read all 9 locale JSON files under src/locales/*.json
  2. Build a per-locale set of unique Unicode codepoints from every string
     value in the JSON
  3. For each font: union the relevant locale charsets + a universal ASCII
     + Latin-1 baseline + common punctuation/digits
  4. Produce a TTF with only those glyphs, at the one weight the PDFs draw

Whole alphabets (WHOLE_SCRIPT):
  Drivers type names, notes and letters, so a font can be asked for any
  letter of its alphabet, not only the ones our strings use. Every font but
  the Chinese and Korean ones keeps the lot. Hindi and Punjabi letters also
  join into shapes that have no character of their own, and pyftsubset
  follows the font's joining rules to keep those as well.

Chinese and Korean in pieces (IN_PIECES):
  Those two are too big to keep whole in one file. So public/fonts/NotoSansSC/
  and public/fonts/NotoSansKR/ hold them in small files, for what drivers
  type, and src/lib/pdf-fonts.ts downloads only the ones a PDF needs.

  pieces.txt there says what each file has, to this script and to the app.
  Line 12 is for 12.ttf. A run of characters is written as a-b, and a
  character is in the first line that has it.

  The fewer files a name or a note needs, the smaller the download. So the
  likely characters come first, 24 to a file, with the ones that are used
  together side by side: names, the car, the street, daily life, letters.
  The first of those lines (35 in Chinese, 24 in Korean) have the characters
  our own strings also use. Chinese and Korean PDFs don't need them, the
  others do. In Chinese the rest of the 3,755 common characters of GB 2312
  follow. Everything else is in order of its number, 64 to a file.

  These files don't change with our strings, so only `--pieces` cuts them.

Output:
  Writes the subsetted TTFs to public/fonts/, and src/lib/pdf-symbols.ttf:
  arrows and other symbols from a phone's keyboard, and the box the PDFs
  print for a letter no font has. That one is built into the app.

Source fonts:
  When a full-size font exists in fonts-src/ (gitignored), the subset is
  cut from it. Without one, the script falls back to re-subsetting the
  file already in public/fonts/ in place. That fallback can only ever
  DROP glyphs: a character added to the locale JSON after the last
  full-font run never comes back, and the PDF prints a blank box. Keep
  full sources in fonts-src/ for any font whose locale strings change.
  `--fetch` downloads every full font listed in FULL_FONT_URLS.

Re-run after locale JSON edits.

Run:
  python scripts/_subset_pdf_fonts.py                 # every font, but not the pieces
  python scripts/_subset_pdf_fonts.py --pieces        # the Chinese and Korean pieces as well
  python scripts/_subset_pdf_fonts.py --fetch         # download missing full sources first
  python scripts/_subset_pdf_fonts.py --only NotoSansSC.ttf,NotoSansKR.ttf
"""
import json
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCALES_DIR = ROOT / "src" / "locales"
FONTS_DIR = ROOT / "public" / "fonts"
SOURCE_DIR = ROOT / "fonts-src"
SYMBOL_FONT = ROOT / "src" / "lib" / "pdf-symbols.ttf"

# Full-size originals (Google Fonts, SIL Open Font License). Variable
# fonts, the same families the committed subsets were first cut from.
FULL_FONT_URLS = {
    "NotoSansSC.ttf": "https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
    "NotoSansKR.ttf": "https://github.com/google/fonts/raw/main/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf",
    "NotoSans.ttf": "https://github.com/google/fonts/raw/main/ofl/notosans/NotoSans%5Bwdth,wght%5D.ttf",
    "NotoSansDevanagari.ttf": "https://github.com/google/fonts/raw/main/ofl/notosansdevanagari/NotoSansDevanagari%5Bwdth,wght%5D.ttf",
    "NotoSansGurmukhi.ttf": "https://github.com/google/fonts/raw/main/ofl/notosansgurmukhi/NotoSansGurmukhi%5Bwdth,wght%5D.ttf",
}

# The weight every PDF is drawn in.
REGULAR = 400

# Map of font filename → locale codes whose strings should be included.
# Vietnamese + Greek share NotoSans.ttf (the file covers both scripts).
FONT_LOCALES = {
    "NotoSansSC.ttf": ["zh-CN"],
    "NotoSansKR.ttf": ["ko"],
    "NotoSans.ttf": ["vi", "el", "en"],   # Latin Ext + Greek + Vietnamese
    "NotoSansDevanagari.ttf": ["hi"],
    "NotoSansGurmukhi.ttf": ["pa"],
}

# Fonts that keep a whole alphabet, whatever the locale strings use, because
# drivers can type any of it.
#
# NotoSans.ttf: every Latin, Greek and Cyrillic letter, with the accents,
# punctuation, currency signs and fractions typed beside them. Vietnamese and
# Greek PDFs print in it, and so does a name in any of these alphabets in the
# other languages' PDFs (src/lib/pdf-text.ts). The characters that show
# nothing (U+034F, the zero-width spaces, the direction marks) stay out,
# because jsPDF would draw them.
#
# The other two: src/lib/pdf-shaping.ts joins their letters. U+0964 and U+0965
# end a sentence in both scripts, U+200C and U+200D steer how letters join
# (the font's own rules look for U+200D), U+20B9 is the rupee sign, and U+25CC
# is the circle under a stray vowel sign.
WHOLE_SCRIPT = {
    "NotoSans.ttf": [
        *range(0x0100, 0x034F), *range(0x0350, 0x0530), *range(0x1E00, 0x2000),
        *range(0x2010, 0x2028), *range(0x2030, 0x205F), *range(0x2070, 0x2190), 0x2212,
        *range(0xFB00, 0xFB07),
    ],
    "NotoSansDevanagari.ttf": [*range(0x0900, 0x0980), 0x200C, 0x200D, 0x20B9, 0x25CC],
    "NotoSansGurmukhi.ttf": [0x0964, 0x0965, *range(0x0A00, 0x0A80), 0x200C, 0x200D, 0x20B9, 0x25CC],
}

# Fonts whose letters src/lib/pdf-shaping.ts joins, by the rules in their
# layout tables. jsPDF never reads those tables.
JOINED = {"NotoSansDevanagari.ttf", "NotoSansGurmukhi.ttf"}

# Fonts whose file has our own strings' characters only, with the whole font
# beside it in pieces.
IN_PIECES = {"NotoSansSC.ttf", "NotoSansKR.ttf"}

# What SYMBOL_FONT has: symbols phone keyboards offer and parking signs show,
# which neither Helvetica nor NotoSans.ttf can draw. And a space to follow them.
SYMBOLS = " ←↑→↓↔↕↖↗↘↙√∆∞≈≠≤≥※■▪▲▼◆◇○●★☆✓"

# Baseline glyphs every font should keep, regardless of locale content.
# ASCII covers numbers / English punctuation / the verbatim ASCII parts of
# any localized string. Latin-1 covers occasional € £ ° etc. Common symbols
# cover the ✓ → curly quotes the UI sprinkles in.
def baseline_chars() -> set[str]:
    chars: set[str] = set()
    # ASCII printable
    chars.update(chr(c) for c in range(0x20, 0x7F))
    # Latin-1 supplement (covers Italian/Indonesian accented chars in case
    # those strings also slip into a non-Latin font's subset)
    chars.update(chr(c) for c in range(0xA0, 0x100))
    # Frequently-used Unicode characters in the UI (arrows, checkmarks,
    # curly quotes, em dashes, ellipsis)
    chars.update("→✓×←⋯…—–“”‘’•·©®°·′″≈≥≤≠⌀⚠")
    return chars


def chars_from_json(path: Path) -> set[str]:
    """Walk a locale JSON and collect every character in every string value."""
    chars: set[str] = set()
    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    def walk(obj) -> None:
        if isinstance(obj, str):
            chars.update(obj)
        elif isinstance(obj, dict):
            for v in obj.values():
                walk(v)
        elif isinstance(obj, list):
            for v in obj:
                walk(v)

    walk(data)
    return chars


def fetch_full_fonts() -> None:
    """Download any missing full-size source font into fonts-src/."""
    import urllib.request

    SOURCE_DIR.mkdir(exist_ok=True)
    for name, url in FULL_FONT_URLS.items():
        dest = SOURCE_DIR / name
        if dest.is_file():
            continue
        print(f"  ↓ fetching {name}")
        urllib.request.urlretrieve(url, dest)


def pin_weight(source: Path, dest: Path, mark_overlaps: bool) -> None:
    """Save `source` at regular weight and its default width. jsPDF draws one weight.

    The Chinese and Korean fonts open at their thinnest, 100.

    `mark_overlaps` flags outlines that may cross themselves, which makes some
    readers smooth their edges a little differently.
    """
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer

    # recalcTimestamp=False: the same input always gives the same file.
    font = TTFont(source, recalcTimestamp=False)
    if "fvar" in font:
        axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
        # A font that changes weight changes its name with it.
        rename = axes["wght"] != REGULAR
        axes["wght"] = REGULAR
        overlap = instancer.OverlapMode.KEEP_AND_SET_FLAGS if mark_overlaps else instancer.OverlapMode.KEEP_AND_DONT_SET_FLAGS
        instancer.instantiateVariableFont(font, axes, inplace=True, overlap=overlap, updateFontNames=rename)
    font.save(dest)


def cut(job: tuple[Path, Path, str]) -> None:
    """Write some characters of a one-weight font as a font with only what jsPDF reads."""
    from fontTools import subset

    source, dest, chars = job
    options = subset.Options()
    options.hinting = False
    options.layout_features = []
    # Only the characters asked for. It would add the other half of a bracket.
    options.bidi_closure = False
    options.drop_tables += ["BASE", "GDEF", "GPOS", "GSUB", "STAT", "gasp", "vhea", "vmtx"]
    # The font licence travels with every file.
    options.name_IDs = [0, 1, 2, 4, 6, 13, 14]
    # No date in it: every run gives the same file.
    options.recalc_timestamp = False
    font = subset.load_font(source, options)
    subsetter = subset.Subsetter(options)
    # The space keeps jsPDF happy with a file that has no character up to U+FFFF.
    subsetter.populate(text=f" {chars}")
    subsetter.subset(font)
    subset.save_font(font, dest, options)
    # Windows can't delete a file that is open.
    font.close()


def read_pieces(path: Path) -> list[str]:
    """The characters of each piece, from its line in pieces.txt."""
    taken: set[str] = set()
    pieces = []
    for line in path.read_text(encoding="utf-8").splitlines():
        spelt_out = re.sub("(.)-(.)", lambda run: "".join(map(chr, range(ord(run[1]), ord(run[2]) + 1))), line)
        pieces.append("".join(ch for ch in spelt_out if ch not in taken))
        taken.update(spelt_out)
    return pieces


def cut_pieces(pinned: Path, folder: Path) -> None:
    """Cut the whole font into the files that pieces.txt in `folder` asks for."""
    for old in folder.glob("*.ttf"):
        old.unlink()
    jobs = [(pinned, folder / f"{line}.ttf", chars) for line, chars in enumerate(read_pieces(folder / "pieces.txt"), 1)]
    with ProcessPoolExecutor() as pool:
        list(pool.map(cut, jobs, chunksize=8))
    size = sum(dest.stat().st_size for _, dest, _ in jobs)
    print(f"  ✓ {folder.name}/: {sum(len(chars) for *_, chars in jobs)} characters in {len(jobs)} pieces, {size/1024/1024:.1f} MB")


def subset_font(source: Path, font_path: Path, chars: set[str], pieces: bool) -> tuple[int, int]:
    """Subset `source` into `font_path`. Returns (source_size, new_size)."""
    joined = font_path.name in JOINED
    orig_size = source.stat().st_size
    pinned_path = font_path.with_suffix(".pinned.ttf")
    # Only the joined ones have the flags. Vietnamese and Greek pages then look
    # exactly as they did when the PDFs drew the variable font.
    pin_weight(source, pinned_path, mark_overlaps=joined)
    if font_path.name in IN_PIECES:
        print(f"  → subsetting {font_path.name} from {source.parent.name}/ ({len(chars)} glyphs)...")
        try:
            cut((pinned_path, font_path, "".join(chars)))
            if pieces:
                cut_pieces(pinned_path, font_path.with_suffix(""))
        finally:
            pinned_path.unlink(missing_ok=True)
        return orig_size, font_path.stat().st_size
    # pyftsubset takes a `--unicodes` arg as comma-separated hex codes.
    unicodes = ",".join(f"{ord(c):04X}" for c in sorted(chars))
    out_path = font_path.with_suffix(".subset.ttf")

    # `--no-hinting` strips the hinting table — a big size saver. Hinting
    # only matters at small pixel sizes on low-DPI screens; in a PDF
    # rendered to a printer the hinting is irrelevant.
    cmd = [
        sys.executable, "-m", "fontTools.subset",
        str(pinned_path),
        f"--unicodes={unicodes}",
        f"--output-file={out_path}",
        "--no-hinting",
        "--desubroutinize",
        "--name-IDs=*",
        "--name-legacy",
        "--name-languages=*",
        "--retain-gids",
        "--no-recalc-bounds",
        "--drop-tables+=DSIG" + ("" if joined else ",GSUB,GPOS,GDEF"),
    ]
    print(f"  → subsetting {font_path.name} from {source.parent.name}/ ({len(chars)} glyphs)...")
    try:
        subprocess.run(cmd, check=True, capture_output=True)
    finally:
        pinned_path.unlink(missing_ok=True)
    out_path.replace(font_path)
    new_size = font_path.stat().st_size
    return orig_size, new_size


def make_symbol_font(source: Path, path: Path) -> None:
    """Write a font with SYMBOLS, copied from `source` at regular weight, and an empty box (U+25A1)."""
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib import TTFont

    original = TTFont(source)
    names = original.getBestCmap()
    outlines = original.getGlyphSet(location={"wght": 400})
    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    widths = {".notdef": 700}
    for symbol in SYMBOLS:
        outline = outlines[names[ord(symbol)]]
        pen = TTGlyphPen(None)
        outline.draw(pen)
        glyphs[f"uni{ord(symbol):04X}"] = pen.glyph()
        widths[f"uni{ord(symbol):04X}"] = round(outline.width)

    # The box is as tall as a capital letter. Its inside runs the other way round, which cuts it out.
    pen = TTGlyphPen(None)
    for corners in [(70, 0), (70, 700), (630, 700), (630, 0)], [(130, 60), (570, 60), (570, 640), (130, 640)]:
        pen.moveTo(corners[0])
        for corner in corners[1:]:
            pen.lineTo(corner)
        pen.closePath()
    glyphs["uni25A1"] = pen.glyph()
    widths["uni25A1"] = 700

    font = FontBuilder(original["head"].unitsPerEm, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap({int(name[3:], 16): name for name in glyphs if name != ".notdef"})
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics({name: (widths[name], getattr(glyph, "xMin", 0)) for name, glyph in glyphs.items()})
    font.setupHorizontalHeader(ascent=880, descent=-120)
    # The font licence travels with the outlines.
    licence = {key: original["name"].getDebugName(id) for key, id in [("copyright", 0), ("licenseDescription", 13), ("licenseInfoURL", 14)]}
    font.setupNameTable({**licence, "familyName": "ParkProof Symbols", "styleName": "Regular", "psName": "ParkProofSymbols"})
    font.setupOS2(sTypoAscender=880, sTypoDescender=-120, sCapHeight=700, sxHeight=500)
    font.setupPost(keepGlyphNames=False)
    # No dates in it: every run gives the same file.
    font.font["head"].created = font.font["head"].modified = 0
    font.font.recalcTimestamp = False
    font.save(path)


def main() -> None:
    args = sys.argv[1:]
    only: set[str] | None = None
    if "--only" in args:
        only = set(args[args.index("--only") + 1].split(","))
    if "--fetch" in args:
        fetch_full_fonts()
    pieces = "--pieces" in args

    if not LOCALES_DIR.is_dir():
        print(f"ERROR: locales dir not found: {LOCALES_DIR}", file=sys.stderr)
        sys.exit(1)
    if not FONTS_DIR.is_dir():
        print(f"ERROR: fonts dir not found: {FONTS_DIR}", file=sys.stderr)
        sys.exit(1)

    # Build per-locale char sets once.
    locale_chars: dict[str, set[str]] = {}
    for json_path in sorted(LOCALES_DIR.glob("*.json")):
        code = json_path.stem
        locale_chars[code] = chars_from_json(json_path)
        print(f"locale {code}: {len(locale_chars[code])} unique chars")

    base = baseline_chars()

    print()
    print("Subsetting fonts (per-font glyph union of mapped locales + baseline)…")
    total_before = 0
    total_after = 0
    for font_name, locales in FONT_LOCALES.items():
        if only is not None and font_name not in only:
            continue
        font_path = FONTS_DIR / font_name
        source = SOURCE_DIR / font_name
        if not source.is_file():
            if not font_path.is_file():
                print(f"  ! skip {font_name} (not present)")
                continue
            if pieces and font_name in IN_PIECES:
                sys.exit(f"ERROR: the pieces of {font_name} are cut from the full font. Run with --fetch.")
            print(f"  ! {font_name}: no full source in fonts-src/, re-subsetting in place (can only drop glyphs)")
            source = font_path
        union_chars = set(base)
        for loc in locales:
            if loc in locale_chars:
                union_chars |= locale_chars[loc]
        union_chars.update(chr(c) for c in WHOLE_SCRIPT.get(font_name, []))
        orig, new = subset_font(source, font_path, union_chars, pieces)
        total_before += orig
        total_after += new
        pct = (1 - new / orig) * 100 if orig else 0
        print(
            f"  ✓ {font_name}: {orig/1024:.0f} KB → {new/1024:.0f} KB "
            f"({pct:.1f}% reduction)"
        )

    if only is None or SYMBOL_FONT.name in only:
        source = SOURCE_DIR / "NotoSansSC.ttf"
        if source.is_file():
            make_symbol_font(source, SYMBOL_FONT)
            print(f"  ✓ {SYMBOL_FONT.name}: {SYMBOL_FONT.stat().st_size} bytes")
        else:
            print(f"  ! {SYMBOL_FONT.name}: no full NotoSansSC.ttf in fonts-src/, left as it is")

    print()
    saved_mb = (total_before - total_after) / 1024 / 1024
    print(
        f"Done. Total before: {total_before/1024/1024:.1f} MB · "
        f"after: {total_after/1024/1024:.1f} MB · "
        f"saved: {saved_mb:.1f} MB."
    )


if __name__ == "__main__":
    main()
