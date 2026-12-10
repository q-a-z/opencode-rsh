--!strict

-- ZCode, Claude and Codex start from the installed app bundles: ZCode app.asar
-- out/renderer/assets/styles-BEahjHZQ.css (.theme-zai-light/dark), Claude app.asar
-- .vite/renderer/main_window/assets/MainWindowPage-lhEHjHfd.css (--cds-*), and
-- Codex webview.asar webview/assets/async/1fb245946cf5.css (--gray-* and
-- --color-codex-syntax-*). Rune uses different semantic token names, so these
-- source values are assigned to their corresponding Rune surfaces. Codex Deep,
-- Warm Ash and Cloud Light follow the user-selected visual comparison palettes.

local function colors(bg: string, deep: string, surface: string, raised: string,
    text: string, muted: string, faint: string, accent: string, border: string,
    success: string, warning: string, danger: string): { [string]: string }
    return {
        ["background-bg-base"] = bg,
        ["background-bg-deep"] = deep,
        ["background-bg-layer-01"] = surface,
        ["background-bg-layer-02"] = raised,
        ["background-bg-layer-03"] = raised,
        ["background-bg-layer-04"] = raised,
        ["background-bg-button-neutral"] = surface,
        ["surface-raised-stronger-non-alpha"] = raised,
        ["surface-raised-base-hover"] = raised,
        ["text-text-base"] = text,
        ["text-strong"] = text,
        ["text-stronger"] = text,
        ["text-text-muted"] = muted,
        ["text-base"] = muted,
        ["text-text-faint"] = faint,
        ["text-weak"] = faint,
        ["icon-icon-base"] = text,
        ["icon-icon-muted"] = muted,
        ["icon-icon-faint"] = faint,
        ["background-bg-accent"] = accent,
        ["text-text-accent"] = accent,
        ["icon-icon-accent"] = accent,
        ["icon-interactive-base"] = accent,
        ["border-border-focus"] = accent,
        ["border-border-base"] = border,
        ["border-border-muted"] = border,
        ["state-fg-success"] = success,
        ["state-border-success"] = success,
        ["state-fg-warning"] = warning,
        ["state-border-warning"] = warning,
        ["state-fg-danger"] = danger,
        ["state-border-danger"] = danger,
    }
end

local zcodeLight = colors("#f8f8f8", "#f0f0f0", "#ffffff", "#ffffff", "#262626", "#595959", "#17171766", "#0b7fff", "#0d0d0d1a", "#1e8a3e", "#e07b00", "#e03131")
-- The source app's sidebar is a subdued #292929 against #161616 content.
-- #363636 is a secondary surface, not the sidebar's full-height base.
local zcodeDark = colors("#161616", "#292929", "#363636", "#363636", "#f5f5f5", "#b3b3b3", "#d4d4d499", "#4099ff", "#ffffff1a", "#46bf72", "#ff8a30", "#ff5c5c")
zcodeLight["text-sidebar-action"] = "#262626"
zcodeDark["text-sidebar-action"] = "#f5f5f5"
zcodeDark["background-bg-composer"] = "#2b2b2b"
zcodeDark["text-composer-placeholder"] = "#5e5e5e"
zcodeDark["background-bg-composer-submit"] = "#ffffff"
zcodeDark["text-composer-model"] = "#f5f5f5"
local claudeLight = colors("#f9f9f7", "#f0efec", "#ffffff", "#f6f6f4", "#20201f", "#6d6b67", "#97958d", "#d97757", "#d2d1c7", "#1e9e3c", "#98801f", "#cd2054")
local claudeDark = colors("#191919", "#232323", "#303030", "#383835", "#efefef", "#a0a0a0", "#8e8e8e", "#d97757", "#454442", "#32d74b", "#ffd014", "#ff2c56")
claudeDark["text-sidebar-action"] = "#efefef"
claudeDark["background-bg-composer"] = "#303030"
claudeDark["text-composer-placeholder"] = "#8e8e8e"
claudeDark["text-composer-model"] = "#efefef"
local codexLight = colors("#ffffff", "#f9f9f9", "#f9f9f9", "#ededed", "#0d0d0d", "#5d5d5d", "#8f8f8f", "#3a83f7", "#cdcdcd", "#00a240", "#b8802b", "#de4a43")
local codexDark = colors("#0d0d0d", "#181818", "#212121", "#292929", "#f8f8f8", "#aaaaaa", "#8f8f8f", "#3a83f7", "#353535", "#42dec2", "#f9dc78", "#ff6363")

local warmAshLight = colors("#f8f5f0", "#ece7df", "#ffffff", "#f1ebe4", "#292521", "#655d55", "#82786d", "#a86d3e", "#d6ccc1", "#377d4b", "#a86d3e", "#bc4a42")
local warmAshDark = colors("#201e1c", "#2d2925", "#38332e", "#423b35", "#f4f0e9", "#c5b9ab", "#a99d90", "#d9a875", "#51483f", "#7cb787", "#d9a875", "#db827b")
warmAshDark["text-sidebar-action"] = "#f4f0e9"
warmAshDark["background-bg-composer"] = "#38332e"
warmAshDark["text-composer-model"] = "#f4f0e9"

local cloudLight = colors("#f6f7f8", "#e8ebee", "#ffffff", "#f0f3f5", "#20262b", "#59666f", "#697680", "#277fc8", "#cbd2d7", "#258547", "#b36b25", "#c33f45")
cloudLight["text-sidebar-action"] = "#20262b"
cloudLight["background-bg-composer"] = "#ffffff"
cloudLight["text-composer-model"] = "#20262b"
-- Variant 11 is intentionally light even when the OS is in dark mode.
local cloudDark = cloudLight

codexLight["syntax-keyword"], codexDark["syntax-keyword"] = "#ab4f7a", "#f8a6c8"
codexLight["syntax-primitive"], codexDark["syntax-primitive"] = "#ac4f23", "#f1a275"
codexLight["syntax-string"], codexDark["syntax-string"] = "#3a843f", "#83d197"
codexLight["syntax-variable"], codexDark["syntax-variable"] = "#643cae", "#b897f4"
codexLight["syntax-property"], codexDark["syntax-property"] = "#b8802b", "#f9dc78"
codexLight["syntax-type"], codexDark["syntax-type"] = "#1f4e94", "#63a8f8"

return {
    { id = "zcode", name = "ZCode", light = zcodeLight, dark = zcodeDark },
    { id = "claude", name = "Claude", light = claudeLight, dark = claudeDark },
    { id = "codex", name = "Codex Deep", light = codexLight, dark = codexDark },
    { id = "warm-ash", name = "Warm Ash", light = warmAshLight, dark = warmAshDark },
    { id = "cloud-light", name = "Cloud Light", light = cloudLight, dark = cloudDark },
}
