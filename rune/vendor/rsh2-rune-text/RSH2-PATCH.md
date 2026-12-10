# rsh2 Rune text patch

Source: `anomalyco/rune` revision `21eaf61c68962a7e9e5f0dc851a8263ed5bfdb90`, `crates/rune-text`.

The `SFNS + Arial Bold` UI preset uses macOS `System Font` for weights below 600 and `Arial` for weights 600 and above. The patch changes font selection in `src/system/fonts.rs` and rich text shaping in `src/layout/shape.rs`. The `rune-tiny-skia-path` dependency is copied from the same Rune revision into `../tiny-skia-path`.

Both fonts are loaded from macOS at runtime. No Apple or Arial font files are bundled here.
