//! Settings › Appearance (`settings/appearance/appearance.tsx`): Color scheme, Theme (with Learn
//! more), this app's accent colour and its picker, the UI, Code and Terminal fonts as 220 pt fields
//! in their own faces, Zoom and Reduce motion, and this app's Text rendering.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use opencode_i18n::t;
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::{Pal, kit};
use opencode_ui::popup::PopupHost;
use opencode_ui::style::arrow;
use rune::{El, Family, Link, LinkPaint, Span, TextEdit, TextStyle, Tx, col, el, row, text};
use rune_kit::{ColorPicker, Hsv};

use super::{BODY, header, page, select, select_some, text_field};
use crate::host::SettingsHost;
use crate::types::{CODE_FONTS, ReduceMotion, Scheme, TERMINAL_FONTS, TextRenderer, UI_FONTS, ZOOM_LEVELS};
use crate::{Settings, list, setting, setting_at, setting_with};

/// Desktop's defaults, shown as each field's placeholder (`sansDefault`, `monoDefault`,
/// `terminalDefault`, `packages/app/src/settings/model.tsx:41-45`, `opencode#64797`).
const UI_DEFAULT: &str = "SFNS + Arial Bold";
const CODE_DEFAULT: &str = "OpenMono";
const TERMINAL_DEFAULT: &str = "OpenMono";
const TERMINAL_FALLBACK: &str = "OpenMono, OpenMono Icons";

// Indices in UI_FONTS, CODE_FONTS and TERMINAL_FONTS, respectively.
const FONT_SETS: [(&str, &str, [usize; 3]); 6] = [
    ("rsh", "SFNS + Arial Bold", [4, 0, 2]),
    ("opencode", "OpenCode", [0, 0, 3]),
    ("macos", "macOS", [1, 2, 2]),
    ("inter-commit", "Inter + Commit Mono", [0, 1, 0]),
    ("openmono", "OpenMono", [2, 0, 3]),
    ("commit", "Commit Mono", [3, 1, 0]),
];

fn pick_font_set(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    let Some((_, _, [ui, code, terminal])) = FONT_SETS.iter().find(|set| set.0 == id).copied() else { return };
    s.set_font_set(ui, code, terminal, tx);
    let fields = Fields::from(s.settings());
    let fonts = &mut s.settings_pages_mut().fonts;
    fonts.ui = fields.ui;
    fonts.code = fields.code;
    fonts.terminal = fields.terminal;
}

fn current_font_set(s: &Settings) -> &str {
    if [&s.ui_font_name, &s.code_font_name, &s.terminal_font_name].into_iter().any(|name| !name.is_empty()) {
        return "custom";
    }
    let indices = [s.ui_font, s.code_font, s.terminal_font];
    FONT_SETS.iter().find(|set| set.2 == indices).map_or("custom", |set| set.0)
}

fn terminal_preview_family(st: &Settings) -> Family {
    let custom = st.terminal_font_name.trim();
    if !custom.is_empty() {
        static INTERNED: OnceLock<Mutex<HashMap<String, &'static str>>> = OnceLock::new();
        let list = format!("{}, {TERMINAL_FALLBACK}", crate::css_family(custom));
        let map = INTERNED.get_or_init(|| Mutex::new(HashMap::new()));
        if let Ok(mut guard) = map.lock() {
            if let Some(&cached) = guard.get(&list) {
                return Family::Named(cached);
            }
            if guard.len() < 32 {
                let leaked: &'static str = Box::leak(list.clone().into_boxed_str());
                guard.insert(list, leaked);
                return Family::Named(leaked);
            }
        }
        return Family::Named(TERMINAL_FALLBACK);
    }
    match st.terminal_font {
        0 => Family::Named("CommitMono, OpenMono, OpenMono Icons"),
        1 => Family::Named("IBM Plex Mono, OpenMono, OpenMono Icons"),
        2 => Family::SystemMono,
        _ => Family::Named(TERMINAL_FALLBACK),
    }
}

/// The three font fields as typed.
#[derive(Default)]
pub struct Fields {
    pub accent: TextEdit,
    pub ui: TextEdit,
    pub code: TextEdit,
    pub terminal: TextEdit,
}

impl Fields {
    /// The fields for the saved fonts: empty for a default, its name otherwise.
    pub fn from(s: &Settings) -> Fields {
        let named = |custom: &str, name: &str, default: bool| TextEdit::new(if !custom.is_empty() { custom } else if default { "" } else { name });
        Fields {
            accent: TextEdit::new(s.accent_color.as_deref().unwrap_or_default()),
            ui: named(&s.ui_font_name, UI_FONTS[s.ui_font.min(UI_FONTS.len() - 1)].name, s.ui_font == 4),
            code: named(&s.code_font_name, CODE_FONTS[s.code_font.min(CODE_FONTS.len() - 1)].name, s.code_font == 0),
            terminal: named(&s.terminal_font_name, TERMINAL_FONTS[s.terminal_font.min(TERMINAL_FONTS.len() - 1)], s.terminal_font == 3),
        }
    }

    pub fn blur(&mut self) {
        self.accent.focused = false;
        self.ui.focused = false;
        self.code.focused = false;
        self.terminal.focused = false;
    }
}

/// The 13-on-16 face a font field previews its name in.
fn face(family: Family) -> TextStyle {
    let mut t = TextStyle::new(13.0, 440.0).lh(16.0).tracking(-0.04);
    t.family = family;
    t
}

/// Settings › Appearance's accent colour picker: folded shut, or open below its row holding the
/// colour being picked. The colour is kept here rather than read back from the setting because a
/// `#rrggbb` code carries no hue at a gray and no saturation at black, so a square built from the
/// setting alone would jump to red after a drag through either (`rune-kit`'s `Hsv`).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Accent {
    #[default]
    Closed,
    Open {
        hsv: Hsv,
    },
}

/// The colour the picker opens on: the saved one, or the theme's accent while the field is empty.
fn shown_accent(st: &Settings, p: &Pal) -> Hsv {
    st.accent_color.as_deref().and_then(Hsv::from_hex).unwrap_or_else(|| Hsv::from_color(st.theme_accent(p)))
}

/// The picker's suggested colours: the project avatars' palette, so a quick pick lands on a hue the
/// app already draws elsewhere (`pages::project`'s swatch row).
fn accent_swatches(p: &Pal) -> Vec<Hsv> {
    p.avatars.iter().map(|(bg, _)| Hsv::from_color(*bg)).collect()
}

/// The bundled face a typed name is: matched without case or spaces.
fn find(names: &[&str], typed: &str) -> Option<usize> {
    let squash = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    let typed = squash(typed);
    names.iter().position(|n| squash(n) == typed)
}

fn ui_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.ui.text.trim().to_owned();
    let names: Vec<&str> = UI_FONTS.iter().map(|f| f.name).collect();
    match if typed.is_empty() { Some(4) } else { find(&names, &typed) } {
        Some(i) => s.set_ui_font(i, "", tx),
        None => s.set_ui_font(0, &typed, tx),
    }
}

fn code_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.code.text.trim().to_owned();
    let names: Vec<&str> = CODE_FONTS.iter().map(|f| f.name).collect();
    match if typed.is_empty() { Some(0) } else { find(&names, &typed) } {
        Some(i) => s.set_code_font(i, "", tx),
        None => s.set_code_font(0, &typed, tx),
    }
}

fn terminal_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.terminal.text.trim().to_owned();
    let found = if typed.is_empty() {
        Some(3)
    } else {
        find(&TERMINAL_FONTS, &typed).or_else(|| find(&[TERMINAL_DEFAULT, "CommitMono"], &typed).map(|i| [3, 0][i]))
    };
    match found {
        Some(i) => s.set_terminal_font(i, "", tx),
        None => s.set_terminal_font(3, &typed, tx),
    }
}

fn pick_scheme(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    s.set_scheme(Scheme::parse(id), tx);
}

fn pick_theme(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    s.set_theme(id, tx);
}

fn accent_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let value = s.settings_pages().fonts.accent.text.trim();
    let accent = if value.is_empty() {
        None
    } else if let Some(hex) = crate::accent_hex(value) {
        Some(hex.to_ascii_lowercase())
    } else {
        return;
    };
    // Typing never opens the picker, but an open one follows the code: left on its own value it
    // would paint the colour it had before the field was cleared or edited.
    if let Accent::Open { .. } = s.settings_pages().accent {
        let next = accent.as_deref().and_then(Hsv::from_hex).map_or(Accent::Closed, |hsv| Accent::Open { hsv });
        s.settings_pages_mut().accent = next;
    }
    if s.settings().accent_color != accent {
        crate::change_settings(s, |settings| settings.accent_color = accent);
        tx.instant();
    }
}

/// Applies a colour the open picker produced: the setting, the hex field's text so it shows what was
/// picked, and the picker's own colour so its square follows the next frame.
fn pick_accent<H: SettingsHost + 'static>(s: &mut H, hsv: Hsv, tx: &mut Tx) {
    let code = hsv.hex();
    if s.settings().accent_color.as_deref() != Some(code.as_str()) {
        crate::change_settings(s, |settings| settings.accent_color = Some(code));
    }
    let pages = s.settings_pages_mut();
    ColorPicker::sync_hex(&mut pages.fonts.accent, hsv);
    pages.accent = Accent::Open { hsv };
    tx.instant();
}

/// The accent row's control: the swatch, which folds the picker open, the hex field as typed, and
/// the picker under them while it is open. The row keeps its control at the title's top
/// (`setting_at` with `centred = false`) so opening adds the panel below rather than pushing the
/// swatch and field down the row.
///
/// Desktop's row is the hex field alone (`settings/appearance/appearance.tsx`), so the picker is
/// this app's addition to that field, not a copy of it: the square, strip and swatches all write the
/// same `accent_color` the field does, and the field stays editable.
fn accent_control<H: SettingsHost + 'static>(s: &H, p: &Pal, f: &Fields) -> El {
    let open = match s.settings_pages().accent {
        Accent::Closed => None,
        Accent::Open { hsv } => Some(hsv),
    };
    let start = shown_accent(s.settings(), p);
    let pick = row()
        .key("settings-accent-pick")
        .role("button")
        .label(t!("settings.appearance.accentColor.pick"))
        .expanded(open.is_some())
        .h(28.0)
        .px(4.0)
        .gap(4.0)
        .center_y()
        .radius(6.0)
        .focus_default(p)
        .hover(p.hover)
        .press(p.pressed)
        .on_press_tx(move |s: &mut H, tx: &mut Tx| {
            let pages = s.settings_pages_mut();
            pages.accent = match pages.accent {
                Accent::Closed => Accent::Open { hsv: start },
                Accent::Open { .. } => Accent::Closed,
            };
            tx.instant();
        })
        .child(
            el().key("settings-accent-swatch").size(18.0, 18.0).radius(4.0).fill(s.settings().theme_accent(p))
                .box_shadow(Pal::ring_in(p.border)).a11y_hidden(),
        )
        .child(arrow(p, open.is_some()));
    let field = text_field::<H>(
        p, "settings-accent-color-input", t!("settings.appearance.accentColor"),
        t!("settings.appearance.accentColor.default"), &f.accent, face(Family::Mono),
        |st| &mut st.fonts.accent, accent_changed,
    );
    let panel = open.map(|hsv| {
        col().key("settings-accent-picker").mt(8.0).padding(10.0).radius(8.0).fill(p.layer2)
            .border(0.5, p.border).border_layout()
            .child(
                ColorPicker::new(hsv).label(t!("settings.appearance.accentColor")).swatches(accent_swatches(p))
                    .on_change(pick_accent::<H>).build(kit(p)),
            )
    });
    col().key("settings-accent").items_end().gap(0.0).child(row().gap(8.0).center_y().child(pick).child(field))
        .children(panel)
}

fn pick_zoom(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    tx.instant();
    s.set_zoom_level(id.parse::<f32>().unwrap_or(100.0) / 100.0);
}

fn pick_reduce_motion(s: &mut dyn SettingsHost, id: &str, _tx: &mut Tx) {
    s.set_reduce_motion(ReduceMotion::parse(Some(id)));
}

fn pick_text_renderer(s: &mut dyn SettingsHost, id: &str, _tx: &mut Tx) {
    s.set_text_renderer(TextRenderer::parse(Some(id)));
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let st = s.settings();
    let f = &s.settings_pages().fonts;
    let themes = opencode_ui::themes::all();
    let desc = t!("settings.general.row.theme.description");
    let more = t!("common.learnMore");
    let theme_text = format!("{desc} {more}");
    let more_start = desc.len() + 1;
    let theme_about = text(theme_text)
        .key("settings-theme-docs")
        .font(BODY)
        .color(p.muted)
        .wrap()
        .spans(vec![Span::new(more_start, more_start + more.len()).color(p.accent)])
        .link(Link::new(more_start..more_start + more.len(), "https://opencode.ai/docs/themes").role("link").label(more).hover(LinkPaint::new().color(p.accent_hover)))
        .on_link(|s: &mut H, url: &str, tx: &mut Tx| crate::open_external(s, url, tx));
    let current_zoom = s.zoom();
    let zoom_pct = st.zoom_percent(current_zoom);
    let mut levels: Vec<(String, String)> = ZOOM_LEVELS
        .iter()
        .map(|l| (format!("{}", (l * 100.0).round() as i32), opencode_i18n::percent(f64::from(*l))))
        .collect();
    if !levels.iter().any(|(id, _)| *id == zoom_pct) {
        levels.push((zoom_pct.clone(), opencode_i18n::percent(f64::from(current_zoom))));
        levels.sort_by_key(|(id, _)| id.parse::<i32>().unwrap_or(0));
    }
    let current_theme = themes
        .get(opencode_ui::themes::index(&st.theme))
        .map_or(opencode_ui::themes::DEFAULT, |t| t.id.as_str());
    let mut rows = vec![
        (
            "settings-color-scheme",
            setting(
                p,
                "settings-color-scheme",
                t!("settings.general.row.colorScheme.title"),
                t!("settings.general.row.colorScheme.description"),
                select(
                    s,
                    p,
                    "settings-color-scheme-select",
                    t!("settings.general.row.colorScheme.title"),
                    Scheme::ALL.iter().map(|c| (c.name().to_owned(), c.label().to_owned())).collect(),
                    st.scheme.name(),
                    pick_scheme,
                ),
            ),
        ),
        (
            "settings-theme",
            setting_with(
                p,
                "settings-theme",
                t!("settings.general.row.theme.title"),
                theme_about,
                select(
                    s,
                    p,
                    "settings-theme-select",
                    t!("settings.general.row.theme.title"),
                    themes.iter().map(|t| (t.id.clone(), t.name.clone())).collect(),
                    current_theme,
                    pick_theme,
                ),
                true,
            ),
        ),
        (
            "settings-accent-color",
            setting_at(
                p,
                "settings-accent-color",
                t!("settings.appearance.accentColor"),
                if !f.accent.focused && !f.accent.text.trim().is_empty() && crate::accent_hex(&f.accent.text).is_none() {
                    t!("settings.appearance.accentColor.invalid")
                } else {
                    t!("settings.appearance.accentColor.description")
                },
                accent_control::<H>(s, p, f),
                false,
            ),
        ),
        (
            "settings-font-set",
            setting(
                p,
                "settings-font-set",
                t!("settings.appearance.fontSet"),
                t!("settings.appearance.fontSet.description"),
                select_some(s, p, "settings-font-set-select", t!("settings.appearance.fontSet"),
                    FONT_SETS.iter().map(|(id, name, _)| (id.to_string(), name.to_string(), true))
                        .chain(std::iter::once(("custom".into(), t!("settings.appearance.fontSet.custom").into(), false)))
                        .collect(),
                    current_font_set(st),
                    pick_font_set,
                ),
            ),
        ),
        (
            "settings-ui-font",
            setting(
                p,
                "settings-ui-font",
                t!("settings.general.row.uiFont.title"),
                t!("settings.general.row.uiFont.description"),
                text_field::<H>(p, "settings-ui-font-input", t!("settings.general.row.uiFont.title"), UI_DEFAULT, &f.ui, face(Family::Sans), |st| &mut st.fonts.ui, ui_changed),
            ),
        ),
        (
            "settings-code-font",
            setting(
                p,
                "settings-code-font",
                t!("settings.general.row.font.title"),
                t!("settings.general.row.font.description"),
                text_field::<H>(p, "settings-code-font-input", t!("settings.general.row.font.title"), CODE_DEFAULT, &f.code, face(Family::Mono), |st| &mut st.fonts.code, code_changed),
            ),
        ),
        (
            "settings-terminal-font",
            setting(
                p,
                "settings-terminal-font",
                t!("settings.general.row.terminalFont.title"),
                t!("settings.general.row.terminalFont.description"),
                text_field::<H>(
                    p,
                    "settings-terminal-font-input",
                    t!("settings.general.row.terminalFont.title"),
                    TERMINAL_DEFAULT,
                    &f.terminal,
                    face(terminal_preview_family(st)),
                    |st| &mut st.fonts.terminal,
                    terminal_changed,
                ),
            ),
        ),
        (
            "settings-zoom",
            setting(
                p,
                "settings-zoom",
                t!("settings.appearance.row.zoom.title"),
                t!("settings.appearance.row.zoom.description"),
                select(s, p, "settings-zoom-select", t!("settings.appearance.row.zoom.title"), levels, &zoom_pct, pick_zoom),
            ),
        ),
        (
            "settings-reduce-motion",
            setting(
                p,
                "settings-reduce-motion",
                t!("settings.appearance.row.reduceMotion.title"),
                t!("settings.appearance.row.reduceMotion.description"),
                select(
                    s,
                    p,
                    "settings-reduce-motion-select",
                    t!("settings.appearance.row.reduceMotion.title"),
                    ReduceMotion::ALL.iter().map(|m| (m.name().to_owned(), m.label().to_owned())).collect(),
                    st.reduce_motion.name(),
                    pick_reduce_motion,
                ),
            ),
        ),
        (
            "settings-text-renderer",
            setting(
                p,
                "settings-text-renderer",
                t!("rune.textRendering.title"),
                &text_rendering_note(s),
                select_some(
                    s,
                    p,
                    "settings-text-renderer-select",
                    t!("rune.textRendering.title"),
                    TextRenderer::ALL
                        .iter()
                        .map(|r| match r.support() {
                            rune::SmoothingSupport::No(reason) => (r.name().to_owned(), format!("{} \u{2014} {reason}", r.label()), false),
                            _ => (r.name().to_owned(), r.label().to_owned(), true),
                        })
                        .collect(),
                    st.text_renderer.name(),
                    pick_text_renderer,
                ),
            ),
        ),
    ];
    let theme_sections = s.plugin_sections_for_page(p, "appearance");
    let body = if theme_sections.is_empty() {
        list(p, "appearance-list", super::rows(s, p, 20.0, rows))
    } else {
        let rest = rows.split_off(2);
        col()
            .w_full()
            .gap(32.0)
            .child(list(p, "appearance-theme-list", super::rows(s, p, 20.0, rows)))
            .children(theme_sections)
            .child(list(p, "appearance-rest-list", super::rows(s, p, 20.0, rest)))
    };
    page(p, "settings-appearance-page", header(p, t!("settings.general.section.appearance"), t!("settings.appearance.description")), body)
}

/// Text rendering's description, and what the choice falls back to here when it does.
fn text_rendering_note(s: &dyn SettingsHost) -> String {
    match s.text_rendering_fallback_reason() {
        Some(reason) if !reason.is_empty() => format!("{} {reason}.", t!("rune.textRendering.description")),
        _ => t!("rune.textRendering.description").to_owned(),
    }
}
