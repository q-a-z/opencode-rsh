function colors(bg, deep, surface, raised,
    text, muted, faint, accent, border,
    success, warning, danger) {
    return {
        "background-bg-base": bg,
        "background-bg-deep": deep,
        "background-bg-layer-01": surface,
        "background-bg-layer-02": raised,
        "background-bg-layer-03": raised,
        "background-bg-layer-04": raised,
        "background-bg-button-neutral": surface,
        "surface-raised-stronger-non-alpha": raised,
        "surface-raised-base-hover": raised,
        "text-text-base": text,
        "text-strong": text,
        "text-stronger": text,
        "text-text-muted": muted,
        "text-base": muted,
        "text-text-faint": faint,
        "text-weak": faint,
        "icon-icon-base": text,
        "icon-icon-muted": muted,
        "icon-icon-faint": faint,
        "background-bg-accent": accent,
        "text-text-accent": accent,
        "icon-icon-accent": accent,
        "icon-interactive-base": accent,
        "border-border-focus": accent,
        "border-border-base": border,
        "border-border-muted": border,
        "state-fg-success": success,
        "state-border-success": success,
        "state-fg-warning": warning,
        "state-border-warning": warning,
        "state-fg-danger": danger,
        "state-border-danger": danger,
    };
}

const zcodeLight = colors("#f8f8f8", "#f0f0f0", "#ffffff", "#ffffff", "#262626", "#595959", "#17171766", "#0b7fff", "#0d0d0d1a", "#1e8a3e", "#e07b00", "#e03131")
const zcodeDark = colors("#161616", "#292929", "#363636", "#363636", "#f5f5f5", "#b3b3b3", "#d4d4d499", "#4099ff", "#ffffff1a", "#46bf72", "#ff8a30", "#ff5c5c")
zcodeLight["text-sidebar-action"] = "#262626"
zcodeDark["text-sidebar-action"] = "#f5f5f5"
zcodeDark["background-bg-composer"] = "#2b2b2b"
zcodeDark["text-composer-placeholder"] = "#5e5e5e"
zcodeDark["background-bg-composer-submit"] = "#ffffff"
zcodeDark["text-composer-model"] = "#f5f5f5"
const claudeLight = colors("#f9f9f7", "#f0efec", "#ffffff", "#f6f6f4", "#20201f", "#6d6b67", "#97958d", "#d97757", "#d2d1c7", "#1e9e3c", "#98801f", "#cd2054")
const claudeDark = colors("#191919", "#232323", "#303030", "#383835", "#efefef", "#a0a0a0", "#8e8e8e", "#d97757", "#454442", "#32d74b", "#ffd014", "#ff2c56")
claudeDark["text-sidebar-action"] = "#efefef"
claudeDark["background-bg-composer"] = "#303030"
claudeDark["text-composer-placeholder"] = "#8e8e8e"
claudeDark["text-composer-model"] = "#efefef"
const codexLight = colors("#ffffff", "#f9f9f9", "#f9f9f9", "#ededed", "#0d0d0d", "#5d5d5d", "#8f8f8f", "#3a83f7", "#cdcdcd", "#00a240", "#b8802b", "#de4a43")
const codexDark = colors("#0d0d0d", "#181818", "#212121", "#292929", "#f8f8f8", "#aaaaaa", "#8f8f8f", "#3a83f7", "#353535", "#42dec2", "#f9dc78", "#ff6363")

const warmAshLight = colors("#f8f5f0", "#ece7df", "#ffffff", "#f1ebe4", "#292521", "#655d55", "#82786d", "#a86d3e", "#d6ccc1", "#377d4b", "#a86d3e", "#bc4a42")
const warmAshDark = colors("#201e1c", "#2d2925", "#38332e", "#423b35", "#f4f0e9", "#c5b9ab", "#a99d90", "#d9a875", "#51483f", "#7cb787", "#d9a875", "#db827b")
warmAshDark["text-sidebar-action"] = "#f4f0e9"
warmAshDark["background-bg-composer"] = "#38332e"
warmAshDark["text-composer-model"] = "#f4f0e9"

const cloudLight = colors("#f6f7f8", "#e8ebee", "#ffffff", "#f0f3f5", "#20262b", "#59666f", "#697680", "#277fc8", "#cbd2d7", "#258547", "#b36b25", "#c33f45")
cloudLight["text-sidebar-action"] = "#20262b"
cloudLight["background-bg-composer"] = "#ffffff"
cloudLight["text-composer-model"] = "#20262b"
const cloudDark = cloudLight

codexLight["syntax-keyword"] = "#ab4f7a";
codexDark["syntax-keyword"] = "#f8a6c8";
codexLight["syntax-primitive"] = "#ac4f23";
codexDark["syntax-primitive"] = "#f1a275";
codexLight["syntax-string"] = "#3a843f";
codexDark["syntax-string"] = "#83d197";
codexLight["syntax-variable"] = "#643cae";
codexDark["syntax-variable"] = "#b897f4";
codexLight["syntax-property"] = "#b8802b";
codexDark["syntax-property"] = "#f9dc78";
codexLight["syntax-type"] = "#1f4e94";
codexDark["syntax-type"] = "#63a8f8";

exports.presets = [
    { id: "zcode", name: "ZCode", light: zcodeLight, dark: zcodeDark },
    { id: "claude", name: "Claude", light: claudeLight, dark: claudeDark },
    { id: "codex", name: "Codex Deep", light: codexLight, dark: codexDark },
    { id: "warm-ash", name: "Warm Ash", light: warmAshLight, dark: warmAshDark },
    { id: "cloud-light", name: "Cloud Light", light: cloudLight, dark: cloudDark },
];

exports.tokens = [
    { id: "background-bg-base", label: "Window background" },
    { id: "background-bg-deep", label: "Deep background" },
    { id: "background-bg-layer-01", label: "Panel background" },
    { id: "background-bg-layer-02", label: "Raised surface" },
    { id: "background-bg-composer", label: "Composer background" },
    { id: "background-bg-composer-submit", label: "Composer submit" },
    { id: "background-bg-button-neutral", label: "Neutral button" },
    { id: "background-bg-accent", label: "Accent background" },
    { id: "text-text-base", label: "Primary text" },
    { id: "text-text-muted", label: "Secondary text" },
    { id: "text-text-faint", label: "Faint text" },
    { id: "text-sidebar-action", label: "Sidebar actions" },
    { id: "text-composer-placeholder", label: "Composer placeholder" },
    { id: "text-composer-model", label: "Composer model" },
    { id: "text-text-accent", label: "Accent text" },
    { id: "text-text-inverse", label: "Text on strong colour" },
    { id: "icon-icon-base", label: "Primary icons" },
    { id: "icon-icon-muted", label: "Muted icons" },
    { id: "icon-icon-accent", label: "Accent icons" },
    { id: "border-border-base", label: "Borders" },
    { id: "border-border-strong", label: "Strong borders" },
    { id: "border-border-focus", label: "Focus ring" },
    { id: "state-fg-info", label: "Info" },
    { id: "state-fg-success", label: "Success" },
    { id: "state-fg-warning", label: "Warning" },
    { id: "state-fg-danger", label: "Danger" },
    { id: "syntax-keyword", label: "Code keywords" },
    { id: "syntax-string", label: "Code strings" },
    { id: "syntax-comment", label: "Code comments" },
    { id: "syntax-type", label: "Code types" },
    { id: "syntax-variable", label: "Code variables" },
];
