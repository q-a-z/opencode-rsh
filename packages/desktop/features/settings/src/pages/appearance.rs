//! Settings › Appearance (`settings/appearance/appearance.tsx`): Color scheme, Theme (with Learn
//! more), the UI, Code and Terminal fonts as 220 pt fields in their own faces, Zoom, Reduce
//! motion, Smooth timeline, Text rendering, and Renderer.

use opencode_i18n::{key, t};
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::{Pal, kit};
use opencode_ui::popup::PopupHost;
use opencode_ui::terminal_font::{
    ResolveMode, TERMINAL_FALLBACK, is_live_resolvable, resolve_custom,
};
use rune::{El, Family, Link, LinkPaint, Span, TextEdit, TextStyle, Tx, col, el, row, text};

use super::{BODY, header, page, select, select_some, text_field, text_field_with_commit};
use opencode_ui::style::arrow;
use rune_kit::{ColorPicker, Hsv};
use crate::host::SettingsHost;
use crate::preferences::{self, ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription, map_options};
use crate::types::{CODE_FONTS, Font, ReduceMotion, Renderer, RendererOverride, Scheme, TERMINAL_FONTS, TextRenderer, UI_FONTS, ZOOM_LEVELS};
use crate::{Settings, list, setting, setting_with};

/// Desktop's defaults, shown as each field's placeholder (`sansDefault`, `monoDefault`,
/// `terminalDefault`, `packages/app/src/settings/model.tsx:41-45`, `opencode#64797`).
const UI_DEFAULT: &str = "Inter";
const CODE_DEFAULT: &str = "OpenMono";
const TERMINAL_DEFAULT: &str = "OpenMono";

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
    s.set_ui_font(ui, "", tx);
    s.set_code_font(code, "", tx);
    s.set_terminal_font(terminal, "", tx);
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
        return Family::Named(
            resolve_custom(custom, ResolveMode::Live).unwrap_or(TERMINAL_FALLBACK),
        );
    }
    match st.terminal_font {
        0 => Family::Named("CommitMono, OpenMono, OpenMono Icons"),
        1 => Family::Named("IBM Plex Mono, OpenMono, OpenMono Icons"),
        2 => Family::SystemMono,
        _ => Family::Named(TERMINAL_FALLBACK),
    }
}

/// Edit synchronization state for the custom terminal font field.
///
/// Intermediate keystrokes that do not match a built-in preset or an installed system family stay
/// in [`Self::Pending`] until the user either completes a live-resolvable name or commits the
/// field (Enter, blur, leaving Appearance, or closing Settings), avoiding per-keystroke leaks,
/// redundant registry probes, settings disk churn, and terminal flicker.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TerminalFontEdit {
    #[default]
    Synced,
    Pending,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TerminalFontEvent {
    Changed { live_ready: bool },
    Commit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TerminalFontEffect {
    None,
    Apply,
}

fn step_terminal_edit(
    state: &mut TerminalFontEdit,
    event: TerminalFontEvent,
) -> TerminalFontEffect {
    match (*state, event) {
        (_, TerminalFontEvent::Changed { live_ready: true }) => {
            *state = TerminalFontEdit::Synced;
            TerminalFontEffect::Apply
        }
        (_, TerminalFontEvent::Changed { live_ready: false }) => {
            *state = TerminalFontEdit::Pending;
            TerminalFontEffect::None
        }
        (TerminalFontEdit::Pending, TerminalFontEvent::Commit) => {
            *state = TerminalFontEdit::Synced;
            TerminalFontEffect::Apply
        }
        (TerminalFontEdit::Synced, TerminalFontEvent::Commit) => TerminalFontEffect::None,
    }
}

/// The three font fields as typed.
#[derive(Default)]
pub struct Fields {
    pub ui: TextEdit,
    pub accent: TextEdit,
    accent_picker: Accent,
    pub code: TextEdit,
    pub terminal: TextEdit,
    terminal_edit: TerminalFontEdit,
}

impl Fields {
    /// The fields for the saved fonts: empty for a default, its name otherwise.
    pub fn from(s: &Settings) -> Fields {
        let named = |custom: &str, name: &str, default: bool| TextEdit::new(if !custom.is_empty() { custom } else if default { "" } else { name });
        Fields {
            accent: TextEdit::new(s.accent_color.as_deref().unwrap_or_default()),
            accent_picker: Accent::Closed,
            ui: named(&s.ui_font_name, UI_FONTS[s.ui_font.min(UI_FONTS.len() - 1)].name, s.ui_font == 0),
            code: named(&s.code_font_name, CODE_FONTS[s.code_font.min(CODE_FONTS.len() - 1)].name, s.code_font == 0),
            terminal: named(&s.terminal_font_name, TERMINAL_FONTS[s.terminal_font.min(TERMINAL_FONTS.len() - 1)], s.terminal_font == 3),
            terminal_edit: TerminalFontEdit::Synced,
        }
    }

    pub fn blur(&mut self) {
        self.ui.focused = false;
        self.accent.focused = false;
        self.accent_picker = Accent::Closed;
        self.code.focused = false;
        self.terminal.focused = false;
    }
}

/// The bundled face a typed name is: matched without case or spaces.
fn find(names: &[&str], typed: &str) -> Option<usize> {
    let squash = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    let typed = squash(typed);
    names.iter().position(|n| squash(n) == typed)
}

fn resolve_bundled_font<'a>(fonts: &[Font], typed: &'a str) -> (usize, &'a str) {
    let names: Vec<&str> = fonts.iter().map(|f| f.name).collect();
    match if typed.is_empty() { Some(0) } else { find(&names, typed) } {
        Some(i) => (i, ""),
        None => (0, typed),
    }
}

fn ui_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.ui.text.trim().to_owned();
    let (index, custom) = resolve_bundled_font(&UI_FONTS, &typed);
    s.set_ui_font(index, custom, tx);
}

fn code_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.code.text.trim().to_owned();
    let (index, custom) = resolve_bundled_font(&CODE_FONTS, &typed);
    s.set_code_font(index, custom, tx);
}

fn terminal_target(typed: &str) -> (usize, &str) {
    let found = if typed.is_empty() {
        Some(3)
    } else {
        find(&TERMINAL_FONTS, typed)
            .or_else(|| find(&[TERMINAL_DEFAULT, "CommitMono"], typed).map(|i| [3, 0][i]))
    };
    match found {
        Some(i) => (i, ""),
        None => (3, typed),
    }
}

fn terminal_matches_saved(st: &Settings, index: usize, custom: &str) -> bool {
    st.terminal_font == index && st.terminal_font_name == custom
}

fn terminal_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.terminal.text.trim().to_owned();
    let (index, custom) = terminal_target(&typed);
    let live_ready = custom.is_empty() || is_live_resolvable(custom);
    let effect = step_terminal_edit(
        &mut s.settings_pages_mut().fonts.terminal_edit,
        TerminalFontEvent::Changed { live_ready },
    );
    if effect == TerminalFontEffect::Apply && !terminal_matches_saved(s.settings(), index, custom) {
        s.set_terminal_font(index, custom, tx);
    }
}

fn take_pending_terminal_font(s: &mut dyn SettingsHost) -> Option<(usize, String)> {
    let effect = step_terminal_edit(
        &mut s.settings_pages_mut().fonts.terminal_edit,
        TerminalFontEvent::Commit,
    );
    if effect != TerminalFontEffect::Apply {
        return None;
    }
    let typed = s.settings_pages().fonts.terminal.text.trim().to_owned();
    let (index, custom) = terminal_target(&typed);
    (!terminal_matches_saved(s.settings(), index, custom)).then(|| (index, custom.to_owned()))
}

fn terminal_commit(s: &mut dyn SettingsHost, tx: &mut Tx) {
    if let Some((index, custom)) = take_pending_terminal_font(s) {
        s.set_terminal_font(index, &custom, tx);
    }
}

/// Flushes an un-committed custom terminal font edit when leaving Appearance or closing Settings.
pub(crate) fn commit_terminal_font_on_leave(s: &mut dyn SettingsHost) {
    if let Some((index, custom)) = take_pending_terminal_font(s) {
        s.apply_terminal_font(index, &custom);
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Accent {
    #[default]
    Closed,
    Open {
        hsv: Hsv,
    },
}

/// The colour the picker opens on: the saved one, or the theme's accent while the field is empty.
fn shown_accent(st: &Settings, p: &Pal) -> Hsv {
    st.accent_color.as_deref().and_then(Hsv::from_hex).unwrap_or_else(|| Hsv::from_color(p.accent))
}

/// The picker's suggested colours: the project avatars' palette, so a quick pick lands on a hue the
/// app already draws elsewhere (`pages::project`'s swatch row).
fn accent_swatches(p: &Pal) -> Vec<Hsv> {
    p.avatars.iter().map(|(bg, _)| Hsv::from_color(*bg)).collect()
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
    if let Accent::Open { .. } = s.settings_pages().fonts.accent_picker {
        let next = accent.as_deref().and_then(Hsv::from_hex).map_or(Accent::Closed, |hsv| Accent::Open { hsv });
        s.settings_pages_mut().fonts.accent_picker = next;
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
    pages.fonts.accent_picker = Accent::Open { hsv };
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
    let open = match s.settings_pages().fonts.accent_picker {
        Accent::Closed => None,
        Accent::Open { hsv } => Some(hsv),
    };
    let start = shown_accent(s.settings(), p);
    let pick = row()
        .key("settings-accent-pick")
        .role("button")
        .label("Pick accent color")
        .expanded(open.is_some())
        .h(28.0)
        .px(4.0)
        .gap(4.0)
        .center_y()
        .radius(6.0)
        .focus_default(p)
        .hover(p.hover)
        .press(p.pressed)
        .on_press(move |s: &mut H, tx: &mut Tx| {
            let pages = s.settings_pages_mut();
            pages.fonts.accent_picker = match pages.fonts.accent_picker {
                Accent::Closed => Accent::Open { hsv: start },
                Accent::Open { .. } => Accent::Closed,
            };
            tx.instant();
        })
        .child(
            el().key("settings-accent-swatch").size(18.0, 18.0).radius(4.0).fill(start.to_color())
                .box_shadow(Pal::ring_in(p.border)).a11y_hidden(),
        )
        .child(arrow(p, open.is_some()));
    let field = text_field::<H>(
        p, "settings-accent-color-input", "Accent color",
        "Theme default", &f.accent, TextStyle::new(13.0, 440.0).mono().lh(16.0),
        |st| &mut st.fonts.accent, accent_changed,
    );
    let panel = open.map(|hsv| {
        col().key("settings-accent-picker").mt(8.0).padding(10.0).radius(8.0).fill(p.layer2)
            .border(0.5, p.border).border_layout()
            .child(
                ColorPicker::new(hsv).label("Accent color").swatches(accent_swatches(p))
                    .on_change(pick_accent::<H>).build(&kit(p)),
            )
    });
    col().key("settings-accent").items_end().gap(0.0).child(row().gap(8.0).center_y().child(pick).child(field))
        .children(panel)
}

fn pick_zoom(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    tx.instant();
    s.set_zoom_level(id.parse::<f32>().unwrap_or(100.0) / 100.0);
}

const COLOR_SCHEME: PreferenceRow = PreferenceRow::select(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-color-scheme", "settings-color-scheme-select"),
    key!("settings.general.row.colorScheme.title"),
    RowDescription::Static(key!("settings.general.row.colorScheme.description")),
    |_| map_options(&Scheme::ALL, Scheme::name, Scheme::label),
    ChoiceCurrent::Static(|s| s.scheme.name()),
    ChoiceWrite::Host(|s, id, tx| s.set_scheme(Scheme::parse(id), tx)),
)
.keywords("dark mode light mode system")
.omit_search_description();

const REDUCE_MOTION: PreferenceRow = PreferenceRow::select(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-reduce-motion", "settings-reduce-motion-select"),
    key!("settings.appearance.row.reduceMotion.title"),
    RowDescription::Static(key!("settings.appearance.row.reduceMotion.description")),
    |_| map_options(&ReduceMotion::ALL, ReduceMotion::name, ReduceMotion::label),
    ChoiceCurrent::Static(|s| s.reduce_motion.name()),
    ChoiceWrite::Host(|s, id, _| s.set_reduce_motion(ReduceMotion::parse(Some(id)))),
)
.keywords("animation accessibility")
.omit_search_description();

const SMOOTH_TIMELINE: PreferenceRow = PreferenceRow::switch(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-smooth-timeline", "smooth-timeline-switch"),
    key!("rune.settings.experimental.row.smoothTimeline.title"),
    key!("rune.settings.experimental.row.smoothTimeline.description"),
    Settings::smooth_timeline,
    |x, on| x.smooth_timeline = Some(on),
)
.read_host(|host| host.settings().effective_smooth_timeline(host.is_settled_software()))
.keywords("motion animation pending working queue steer tray delivery");

pub(crate) const PREFERENCES: &[PreferenceRow] = &[COLOR_SCHEME, REDUCE_MOTION, SMOOTH_TIMELINE];

fn pick_text_renderer(s: &mut dyn SettingsHost, id: &str, _tx: &mut Tx) {
    s.set_text_renderer(TextRenderer::parse(Some(id)));
}

fn pick_renderer(s: &mut dyn SettingsHost, id: &str, _tx: &mut Tx) {
    s.set_renderer(Renderer::parse(Some(id)));
}

#[cfg(not(target_arch = "wasm32"))]
fn restart_to_apply(s: &mut dyn SettingsHost, tx: &mut Tx) {
    s.relaunch(tx);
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
    let current_zoom = s.zoom_level();
    let zoom_pct = st.zoom_percent(current_zoom);
    let mut levels: Vec<(String, String)> = ZOOM_LEVELS
        .iter()
        .map(|l| (format!("{}", (l * 100.0).round() as i32), opencode_i18n::percent(f64::from(*l))))
        .collect();
    if !levels.iter().any(|(id, _)| *id == zoom_pct) {
        levels.push((zoom_pct.clone(), opencode_i18n::percent(f64::from(current_zoom))));
        levels.sort_by_key(|(id, _)| id.parse::<i32>().unwrap_or(0));
    }
    let (current_theme, current_theme_name) = themes
        .get(opencode_ui::themes::index(&st.theme))
        .map_or((opencode_ui::themes::DEFAULT, "OpenCode"), |t| (t.id.as_str(), t.name.as_str()));
    let face = |family: Family| {
        let mut t = TextStyle::new(13.0, 440.0).lh(16.0).tracking(-0.04);
        t.family = family;
        t
    };
    let rows = vec![
        preferences::render_row(s, p, &COLOR_SCHEME),
        (
            "settings-theme",
            setting_with(
                p,
                "settings-theme",
                t!("settings.general.row.theme.title"),
                theme_about,
                super::theme_picker::trigger(s, p, current_theme, current_theme_name),
                true,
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
                text_field_with_commit::<H>(
                    p,
                    "settings-terminal-font-input",
                    t!("settings.general.row.terminalFont.title"),
                    TERMINAL_DEFAULT,
                    &f.terminal,
                    face(terminal_preview_family(st)),
                    |st| &mut st.fonts.terminal,
                    terminal_changed,
                    terminal_commit,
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
        preferences::render_row(s, p, &REDUCE_MOTION),
        preferences::render_row(s, p, &SMOOTH_TIMELINE),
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
        (
            "settings-renderer",
            setting_with(
                p,
                "settings-renderer",
                t!("rune.renderer.title"),
                renderer_about(s, p),
                select(
                    s,
                    p,
                    "settings-renderer-select",
                    t!("rune.renderer.title"),
                    Renderer::ALL.iter().map(|r| (r.name().to_owned(), r.label().to_owned())).collect(),
                    st.renderer.name(),
                    pick_renderer,
                ),
                false,
            ),
        ),
    ];
    let mut rows = super::rows(s, p, 20.0, rows);
    let card = if crate::rsh_defaults()
        && let Some((title, _, editor, actions)) = s.plugin_page_view(p, "rsh2-settings.rsh2-themes")
    {
        let mut fonts = rows.split_off(2);
        let is_invalid = !f.accent.text.trim().is_empty() && crate::accent_hex(&f.accent.text).is_none();
        let about = if is_invalid { "Enter a color as #RRGGBB." }
            else { "Pick a color or enter a hex code for the composer. Clear it to follow the theme." };
        let accent = crate::setting_at(p, "settings-accent-color", "Accent color", about, accent_control(s, p, f), false);
        let font_set = setting(p, "settings-font-set", "Font set", "Choose UI, code, and terminal fonts together.",
            select_some(s, p, "settings-font-set-select", "Font set", FONT_SETS.iter()
                .map(|(id, name, _)| (id.to_string(), name.to_string(), true))
                .chain(std::iter::once(("custom".into(), "Custom".into(), false)))
                .collect(), current_font_set(st), pick_font_set));
        fonts.splice(0..0, [accent, font_set]);
        col().w_full().gap(16.0)
            .child(list(p, "appearance-list", rows))
            .child(super::header_with(p, &title, "", actions))
            .child(editor)
            .child(list(p, "appearance-fonts", fonts))
    } else {
        list(p, "appearance-list", rows)
    };
    page(p, "settings-appearance-page", header(p, t!("settings.general.section.appearance"), t!("settings.appearance.description")), card)
}

/// Text rendering's description, and what the choice falls back to here when it does.
fn text_rendering_note(s: &dyn SettingsHost) -> String {
    match s.text_rendering_fallback_reason() {
        Some(reason) if !reason.is_empty() => format!("{} {reason}.", t!("rune.textRendering.description")),
        _ => t!("rune.textRendering.description").to_owned(),
    }
}

/// Renderer's description, live GPU/CPU status, optional override note, and inline `Restart to apply`
/// button stacked below the status line so the right-hand select never shifts horizontally.
fn renderer_about<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let desc = if cfg!(target_arch = "wasm32") {
        t!("rune.renderer.description.web")
    } else {
        t!("rune.renderer.description")
    };
    let effective_launch = s.renderer_override().map_or_else(|| s.launch_renderer(), RendererOverride::renderer);
    let active = if s.active_renderer().is_cpu() {
        t!("rune.renderer.active.cpu")
    } else if effective_launch == Renderer::Cpu {
        t!("rune.renderer.active.gpuForEffect")
    } else {
        t!("rune.renderer.active.gpu")
    };
    let status = match s.renderer_override() {
        Some(RendererOverride::Env(mode)) => format!("{active} {}", t!("rune.renderer.override.env", mode = mode.label())),
        Some(RendererOverride::Flag(mode)) => format!("{active} {}", t!("rune.renderer.override.flag", mode = mode.label())),
        None => active.to_owned(),
    };
    let mut block = col()
        .gap(6.0)
        .child(text(desc).font(BODY).color(p.muted).wrap())
        .child(text(status).key("setting-settings-renderer-status").font(BODY).color(p.muted).wrap());
    if let Some(restart) = renderer_restart_button::<H>(s, p) {
        block = block.child(el().pt(2.0).self_start().child(restart));
    }
    block
}

/// Inline `Restart to apply` button shown beneath the status line on desktop when the chosen
/// renderer differs from the launch mode and no external CLI/env override is active.
#[cfg(not(target_arch = "wasm32"))]
fn renderer_restart_button<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Option<El> {
    if s.renderer_override().is_some() || s.settings().renderer == s.launch_renderer() {
        return None;
    }
    Some(
        opencode_ui::widgets::button(t!("rune.renderer.restart"), rune_kit::ButtonVariant::Neutral)
            .on_press(|s: &mut H, tx: &mut Tx| restart_to_apply(s, tx))
            .build(&opencode_ui::palette::kit(p))
            .key("settings-renderer-restart"),
    )
}

#[cfg(target_arch = "wasm32")]
fn renderer_restart_button<H: SettingsHost + 'static>(_s: &H, _p: &Pal) -> Option<El> {
    None
}
