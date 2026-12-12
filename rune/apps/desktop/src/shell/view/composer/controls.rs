use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::*;
use crate::popup::{self, Item, Menu, MenuButton as _};
use crate::settings::pages::sampling;

const STORE: &str = "rsh.composer";
const PERMISSION: &str = "composer-permission";
const IGNORE_EXTERNAL_INSTRUCTIONS: &str = "ignore-external-instructions";
const SAVER: &str = "composer-saver";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Options {
    #[serde(skip_serializing_if = "Option::is_none")]
    permission: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sampling: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sampling_profile: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ignore_external_instructions: Option<bool>,
    caveman: bool,
    lean_code: bool,
    quiet_tools: bool,
    budget_tool_output: bool,
    rtk: bool,
}

#[derive(Default)]
pub(crate) struct State {
    drafts: HashMap<String, Options>,
    pending: HashMap<String, Write>,
    footer: Option<Footer>,
    context_hover: Option<(String, model::ModelRef)>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Footer { Thinking, Sampling }

#[derive(Clone, Copy, PartialEq, Eq)]
enum Write { Other, Sampling, BeforeReset, ResetSampling }

pub(crate) static STATE: opencode_kernel::Slot<State> = opencode_kernel::Slot::new();

pub(crate) fn enabled(s: &App) -> bool {
    !s.live() || crate::start_location::composer_capabilities(s).is_some()
}

fn defaults(s: &App) -> Option<Options> {
    s.persists().then(|| crate::storage::json(STORE, "defaults")).flatten()
        .and_then(|v| serde_json::from_value(v).ok())
}

fn current(s: &App) -> Options {
    match &*s.route {
        Route::Session { id, .. } => {
            let mut options = session_options(s, id);
            let state = s.kernel.slots.get(&STATE);
            if matches!(state.pending.get(id), Some(Write::BeforeReset | Write::ResetSampling)) {
                options.sampling = None;
                options.sampling_profile = None;
            }
            options
        }
        Route::Draft(id) => s.kernel.slots.get(&STATE).drafts.get(id).cloned().or_else(|| defaults(s)).unwrap_or_default(),
        _ => Options::default(),
    }
}

fn session_options(s: &App, id: &str) -> Options {
    s.session(id).and_then(|i| serde_json::from_value(i.metadata["rshComposer"].clone()).ok()).unwrap_or_default()
}

pub(crate) fn draft_options(s: &App) -> Option<Value> {
    if !enabled(s) || !matches!(&*s.route, Route::Draft(_)) { return None }
    let options = current(s);
    (options != Options::default()).then(|| serde_json::to_value(options).expect("serializable composer options"))
}

pub(crate) fn pending(s: &App) -> bool {
    matches!(&*s.route, Route::Session { id, .. } if s.kernel.slots.get(&STATE).pending.contains_key(id))
}

pub(crate) fn reset_sampling(s: &mut App) {
    if !enabled(s) { return; }
    let mut options = current(s);
    let changed = options.sampling_profile.take().is_some() || options.sampling.as_deref().is_some_and(|id| id != "default");
    options.sampling = None;
    match &*s.route {
        Route::Draft(id) if changed => {
            s.kernel.slots.get_mut(&STATE).drafts.insert(id.to_owned(), options);
        }
        Route::Session { .. } if !s.live() && changed => {
            update(s, options, sampling_default(), &mut Tx::default());
        }
        Route::Session { id, .. } if s.can_write() => {
            let id = id.to_owned();
            let state = s.kernel.slots.get_mut(&STATE);
            match state.pending.get(&id) {
                Some(Write::Sampling) => { state.pending.insert(id, Write::BeforeReset); }
                Some(Write::Other) if changed => { state.pending.insert(id, Write::BeforeReset); }
                None if changed => write(s, id, sampling_default(), Write::ResetSampling),
                _ => {}
            }
        }
        _ => {}
    }
}

fn sampling_default() -> Value {
    serde_json::json!({ "sampling": "default" })
}

fn write(s: &mut App, id: String, changes: Value, kind: Write) {
    s.kernel.slots.get_mut(&STATE).pending.insert(id.clone(), kind);
    s.job(move |server| {
        let result = server.patch_composer(&id, changes);
        Box::new(move |s: &mut App, tx: &mut Tx| {
            let state = s.kernel.slots.get_mut(&STATE);
            let reset_waiting = state.pending.remove(&id) == Some(Write::BeforeReset);
            match result {
                Ok(()) => {
                    if kind == Write::ResetSampling
                        && let Some(session) = s.sessions.iter_mut().find(|i| i.id == id)
                        && let Some(composer) = session.metadata["rshComposer"].as_object_mut()
                    {
                        composer.remove("samplingProfile");
                        composer.insert("sampling".into(), Value::String("default".into()));
                    }
                    if !reset_waiting { s.fetch_info(&id); }
                }
                Err(error) => crate::status_toast::fail(s, t!("common.requestFailed"), error),
            }
            if reset_waiting {
                write(s, id, sampling_default(), Write::ResetSampling);
            }
            tx.instant();
        }) as crate::jobs::Apply
    });
}

fn update(s: &mut App, options: Options, changes: Value, tx: &mut Tx) {
    match &*s.route {
        Route::Draft(id) => {
            s.kernel.slots.get_mut(&STATE).drafts.insert(id.to_owned(), options);
            tx.instant();
        }
        Route::Session { id, .. } => {
            let id = id.to_owned();
            if !s.live() {
                let value = serde_json::to_value(options).expect("serializable composer options");
                if let Some(session) = s.sessions.iter_mut().find(|i| i.id == id) {
                    if !session.metadata.is_object() { session.metadata = serde_json::json!({}); }
                    session.metadata["rshComposer"] = value;
                }
                tx.instant();
                return;
            }
            if s.can_write() && !pending(s) {
                let kind = if changes.get("sampling").is_some() { Write::Sampling } else { Write::Other };
                write(s, id, changes, kind);
            }
        }
        _ => {}
    }
}

static LEAF: Icon = Icon {
    name: "composer-token-saver",
    view: 24.0,
    body: r#"<path d="M11 20a7 7 0 0 1-1.2-13.9C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8a10 10 0 0 1-10 10Z M2 21c0-3 1.8-5.4 5.1-6C9.5 14.5 12 13 13 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

static SHIELD_ALERT: Icon = Icon {
    name: "composer-shield-alert",
    view: 24.0,
    body: r#"<path d="M12 2C9 4.5 6 5.5 4 6v5c0 5 3.2 8.5 8 11 4.8-2.5 8-6 8-11V6c-2-.5-5-1.5-8-4Z M12 8v5 m0 3v.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

struct PermissionMode {
    id: &'static str,
    name: &'static str,
    note: &'static str,
    glyph: &'static Icon,
    ink: Color,
}

fn permission_modes(p: &Pal) -> [PermissionMode; 4] {
    [
        PermissionMode {
            id: "plan", name: t!("composer.permission.plan"), note: t!("composer.permission.planNote"),
            glyph: &ic::FILE_DOCUMENT, ink: p.icon,
        },
        PermissionMode {
            id: "ask", name: t!("composer.permission.ask"), note: t!("composer.permission.askNote"),
            glyph: &ic::SHIELD, ink: p.success,
        },
        PermissionMode {
            id: "auto", name: t!("composer.permission.auto"), note: t!("composer.permission.autoNote"),
            glyph: &ic::PENCIL_LINE, ink: p.warning,
        },
        PermissionMode {
            id: "full", name: t!("composer.permission.full"), note: t!("composer.permission.fullNote"),
            glyph: &SHIELD_ALERT, ink: p.danger,
        },
    ]
}

pub(super) fn buttons(s: &App, p: &Pal) -> Vec<El> {
    if !enabled(s) || !matches!(&*s.route, Route::Session { .. } | Route::Draft(_)) || s.subagent_page().is_some() {
        return Vec::new();
    }
    let value = current(s);
    let modes = permission_modes(p);
    let permission = t!("composer.permission");
    let (permission_name, glyph, ink) = modes.iter()
        .find(|mode| Some(mode.id) == value.permission.as_deref())
        .map_or_else(
            || (permission.to_owned(), &ic::EDIT, p.icon_muted),
            |mode| (format!("{permission} · {}", mode.name), mode.glyph, mode.ink),
        );
    let saver = t!("composer.saver");
    let active_savers = [value.caveman, value.lean_code, value.quiet_tools, value.rtk && rtk_available(s), value.budget_tool_output]
        .into_iter().filter(|enabled| *enabled).count();
    let saver_button = if active_savers == 0 {
        button(p, SAVER, saver, &LEAF, p.icon_muted, pending(s))
    } else {
        let count = opencode_i18n::integer(active_savers as i64);
        button(p, SAVER, &format!("{saver} ({count})"), &LEAF, p.success, pending(s))
            .fill(p.success.alpha(0.13))
            .child(el().key("composer-saver-count").pin(None, Some(-2.0), Some(-2.0), None)
                .size(14.0, 14.0).radius(7.0).center().fill(p.warning).a11y_hidden()
                .child(text(count).font(TextStyle::new(10.0, 650.0).lh(12.0))
                    .color(crate::view::chrome::caption_color(p.warning))))
    };
    vec![
        button(p, PERMISSION, &permission_name, glyph, ink, pending(s))
            .menu_button(PERMISSION, move |s: &mut App, tx| open_permissions(s, tx, &modes)),
        saver_button.menu_button(SAVER, open_saver),
    ]
}

fn button(p: &Pal, key: &str, name: &str, glyph: &'static Icon, ink: Color, disabled: bool) -> El {
    el().key(key.to_owned()).role("button").label(name.to_owned()).help(name.to_owned()).help_above()
        .size(32.0, 30.0).center().radius(6.0).focus_inset(p).hover(p.hover).disabled(disabled)
        .child(icon(glyph, 16.0).key(glyph.name).color(ink))
}

fn open_permissions(s: &mut App, tx: &mut Tx, modes: &[PermissionMode; 4]) {
    if pending(s) { return }
    let value = current(s);
    let menu = modes.iter().fold(Menu::new(t!("composer.permission")).above().width(270.0)
        .group(t!("composer.permission")), |m, mode| {
            m.item(Item::new(mode.id, mode.name).description(mode.note)
                .tinted_icon(mode.glyph, mode.ink).radio(value.permission.as_deref() == Some(mode.id)))
        });
    let menu = if crate::start_location::supports_external_instruction_filter(s) {
        menu.group("Instruction policy")
            .item(Item::new(IGNORE_EXTERNAL_INSTRUCTIONS, "Ignore external instructions")
                .description("For this session. Project settings also apply.")
                .checked(value.ignore_external_instructions == Some(true)))
    } else {
        menu
    };
    popup::open_drawn(s, menu, PERMISSION, tx, move |s: &mut App, picked, tx| {
        if let Some(mode) = picked {
            if mode == IGNORE_EXTERNAL_INSTRUCTIONS {
                let mut options = current(s);
                let ignore = options.ignore_external_instructions != Some(true);
                options.ignore_external_instructions = Some(ignore);
                update(s, options, serde_json::json!({ "ignoreExternalInstructions": ignore }), tx);
                return;
            }
            let mut options = current(s);
            if options.permission.as_deref() == Some(mode) { return; }
            options.permission = Some(mode.to_owned());
            update(s, options, serde_json::json!({ "permission": mode }), tx);
        }
    });
}

fn rtk_available(s: &App) -> bool {
    crate::start_location::composer_capabilities(s).unwrap_or(false)
}

pub(super) fn context_usage(s: &App, p: &Pal, model: &model::ModelRef, scope: &str) -> El {
    let tokens = last_context(s).map(|tokens| tokens.context());
    let capacity = s.composer_ext.pickers.limits.get(&model.key()).copied().filter(|n| *n > 0);
    let percent = capacity.zip(tokens).map_or(0, |(limit, used)| ((used as f64 / limit as f64) * 100.0).round() as u32);
    let model = model.clone();
    let key = super::super::header::scoped(scope, "composer-context");
    row().key(key.clone()).label(t!("composer.context")).h(28.0).w(24.0).min_w(24.0)
        .center()
        .child(session_view::composer::attachments::progress_circle_with_track(p, percent, p.icon_muted))
        .on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
            let hover = &mut s.kernel.slots.get_mut(&STATE).context_hover;
            if inside {
                *hover = Some((key.clone(), model.clone()));
            } else if hover.as_ref().is_some_and(|(anchor, _)| anchor == &key) {
                *hover = None;
            }
            tx.instant();
        })
}

fn last_context(s: &App) -> Option<&model::Tokens> {
    let id = s.active_session_id()?;
    s.transcripts.get(id).and_then(|transcript| {
        let boundary = s.session(id).and_then(|session| session.revert.as_deref());
        session_view::usage::last_with_usage(transcript, boundary, |message| s.holds(id, message))
    }).map(|(_, tokens)| tokens)
}

pub(crate) fn context_card(s: &App, p: &Pal) -> Option<El> {
    let (anchor, model) = s.kernel.slots.get(&STATE).context_hover.as_ref()?;
    let capacity = s.composer_ext.pickers.limits.get(&model.key()).copied().filter(|n| *n > 0);
    let tokens = last_context(s);
    let used = tokens.map_or(0, model::Tokens::context);
    let fraction = capacity.map_or(0.0, |limit| used as f64 / limit as f64);
    let total = match capacity {
        Some(limit) => format!("{} / {} ({:.0}%)", model::tokens_short(used), model::tokens_short(limit), fraction * 100.0),
        None => format!("{} / —", model::tokens_short(used)),
    };
    let line = |name: &str, value: String| row().w_full().gap(12.0).center_y().justify_between()
        .child(text(name.to_owned()).font(UI_MED).color(p.muted))
        .child(text(value).font(UI_MED).color(p.text));
    let mut card = col().key("composer-context-card").role("tooltip").w(300.0).px(14.0).py(14.0).gap(10.0)
        .radius(10.0).fill(p.layer1).border(1.0, p.border).elevate(p.floating)
        .child(line("Context window", total))
        .child(row().w_full().h(5.0).radius(3.0).fill(p.q.layer4).child(
            el().w(272.0 * fraction.clamp(0.0, 1.0) as f32).h(5.0).radius(3.0).fill(p.accent),
        ));
    if let Some(tokens) = tokens {
        for (name, count) in [("Uncached input", tokens.input), ("Cache read", tokens.cache_read),
            ("Cache write", tokens.cache_write), ("Output", tokens.output)] {
            card = card.child(line(name, model::tokens_short(count)));
        }
        let input = tokens.input + tokens.cache_read + tokens.cache_write;
        if input > 0 {
            card = card.child(line("Cache hit rate · last step", format!("{:.1}%", tokens.cache_read as f64 / input as f64 * 100.0)));
        }
    } else {
        card = card.child(text("Usage appears after the model responds.").font(UI_MED).color(p.muted));
    }
    Some(card.anchored_fit(anchor.clone(), rune::Side::Top, rune::Align::End, 6.0))
}

fn open_saver(s: &mut App, tx: &mut Tx) {
    if pending(s) { return }
    let value = current(s);
    let autostart = defaults(s).is_some();
    let mut menu = Menu::new(t!("composer.saver")).above().width(270.0).rows_before_scroll(13.0)
        .group(t!("composer.saver"))
        .item(Item::new("caveman", t!("composer.saver.caveman")).description(t!("composer.saver.cavemanNote")).checked(value.caveman))
        .item(Item::new("lean", t!("composer.saver.lean")).description(t!("composer.saver.leanNote")).checked(value.lean_code))
        .item(Item::new("quiet", t!("composer.saver.quiet")).description(t!("composer.saver.quietNote")).checked(value.quiet_tools))
        .item(Item::new("rtk", t!("composer.saver.rtk")).description(t!("composer.saver.rtkNote")).checked(value.rtk).enabled(rtk_available(s)));
    if crate::start_location::supports_turn_output_budget(s) {
        menu = menu.item(Item::new("budget", t!("rune.composer.saver.budget")).description(t!("rune.composer.saver.budgetNote")).checked(value.budget_tool_output));
    }
    let menu = menu
        .separator()
        .item(Item::new("autostart", t!("composer.saver.autostart")).checked(autostart))
        .item(Item::new("off", t!("composer.saver.off")));
    popup::open_drawn(s, menu, SAVER, tx, move |s: &mut App, picked, tx| {
        let previous = current(s);
        let mut next = previous.clone();
        match picked {
            Some("caveman") => next.caveman = !next.caveman,
            Some("lean") => next.lean_code = !next.lean_code,
            Some("quiet") => next.quiet_tools = !next.quiet_tools,
            Some("budget") => next.budget_tool_output = !next.budget_tool_output,
            Some("rtk") => next.rtk = !next.rtk,
            Some("off") => {
                next.caveman = false;
                next.lean_code = false;
                next.quiet_tools = false;
                next.budget_tool_output = false;
                next.rtk = false;
            }
            Some("autostart") => {
                if s.persists() {
                    let defaults = Options { permission: None, sampling: None, sampling_profile: None, ..next };
                    crate::storage::set_json(STORE, "defaults", &if autostart { Value::Null } else { serde_json::to_value(defaults).expect("serializable composer defaults") });
                }
                tx.instant();
                return;
            }
            _ => return,
        }
        if autostart && s.persists() {
            let defaults = Options { permission: None, sampling: None, sampling_profile: None, ..next.clone() };
            crate::storage::set_json(STORE, "defaults", &serde_json::to_value(defaults).expect("serializable composer defaults"));
        }
        let changes: serde_json::Map<String, Value> = [
            ("caveman", previous.caveman, next.caveman),
            ("leanCode", previous.lean_code, next.lean_code),
            ("quietTools", previous.quiet_tools, next.quiet_tools),
            ("budgetToolOutput", previous.budget_tool_output, next.budget_tool_output),
            ("rtk", previous.rtk, next.rtk),
        ].into_iter().filter(|(_, before, after)| before != after)
            .map(|(key, _, after)| (key.to_owned(), Value::Bool(after))).collect();
        if !changes.is_empty() {
            update(s, next, Value::Object(changes), tx);
        }
    });
}

pub(crate) fn reset_footer(s: &mut App) {
    s.kernel.slots.get_mut(&STATE).footer = None;
}

pub(crate) fn sampling_footer(s: &App, p: &Pal) -> Option<El> {
    if !enabled(s) || !matches!(&*s.route, Route::Draft(_) | Route::Session { .. }) { return None }
    let selection = s.selection();
    let effort = if selection.model.variant.is_empty() { t!("common.default").into() } else { model::capitalize(&selection.model.variant) };
    let value = current(s);
    let supports_profiles = crate::start_location::supports_sampling_profiles(s);
    let profiles = if supports_profiles {
        sampling::profiles(&s.settings.sampling_profiles)
    } else {
        sampling::presets().to_vec()
    };
    let snapshot = value.sampling_profile.as_ref().and_then(sampling::Profile::from_json);
    let selected = snapshot.as_ref().map(|p| p.id.as_str())
        .or(value.sampling.as_deref()).unwrap_or("default");
    let selected_name = snapshot.as_ref().map(|p| p.name.as_str())
        .or_else(|| profiles.iter().find(|p| p.id == selected).map(|p| p.name.as_str()))
        .unwrap_or(t!("common.default"));
    let open = s.kernel.slots.get(&STATE).footer;
    let label = |text_label: &str| text(text_label.to_owned()).font(UI).color(p.faint);
    let triggers = row().key("composer-model-options").w_full().h(36.0).px(12.0).gap(8.0).center_y()
        .child(label(t!("composer.thinking")))
        .child(footer_button(p, "composer-thinking", effort, Footer::Thinking, open, !s.has_effort()))
        .child(spacer())
        .child(label(t!("composer.sampling")))
        .child(footer_button(p, "composer-sampling", selected_name.to_owned(), Footer::Sampling, open, pending(s)));
    let options = match open {
        Some(Footer::Sampling) => {
            let mut rows = col().key("sampling-choices").w_full().px(9.0)
                .child(footer_choice(p, "default", t!("common.default").to_owned(), selected == "default")
                    .on_press_tx(|s: &mut App, tx| choose_sampling(s, None, tx)));
            let height = 25.0 * (profiles.len() + 1).min(6) as f32;
            for profile in profiles {
                rows = rows.child(footer_choice(p, &profile.id, profile.name.clone(), selected == profile.id)
                    .on_press_tx(move |s: &mut App, tx| choose_sampling(s, Some(&profile), tx)));
            }
            Some(session_view::scroller::scroller("sampling-profile-scroll")
                .build::<App>(p, col().h(height).w_full().shrink().min_h(0.0), rows))
        }
        Some(Footer::Thinking) => {
            let model_key = s.composer_ext.pickers.standard_key(&selection.model.key());
            let mut rows = col().key("thinking-choices").w_full().px(9.0);
            let default = (String::new(), t!("common.default").to_owned());
            let variants = s.composer_ext.pickers.models.iter().find(|m| m.key == model_key)
                .into_iter().flat_map(|m| m.variants.iter()).filter(|v| *v != "default")
                .map(|v| (v.clone(), model::capitalize(v)));
            for (variant, name) in std::iter::once(default).chain(variants) {
                let key = model_key.clone();
                let selected = variant == selection.model.variant || (variant.is_empty() && selection.model.variant == "default");
                rows = rows.child(footer_choice(p, &variant, name, selected)
                    .on_press_tx(move |s: &mut App, tx| {
                        s.pickers_mut().stage_effort(&key, &variant);
                        s.apply_selection_for(Kind::Model, &key);
                        reset_footer(s);
                        tx.instant();
                    }));
            }
            Some(rows)
        }
        None => None,
    };
    Some(col().key("composer-model-footer").w_full().children(options).child(triggers))
}

fn choose_sampling(s: &mut App, profile: Option<&sampling::Profile>, tx: &mut Tx) {
    let mut options = current(s);
    options.sampling = match profile.map(|p| p.id.as_str()) {
        Some(id @ ("precise" | "balanced" | "creative")) => Some(id.to_owned()),
        Some(_) => None,
        None => Some("default".into()),
    };
    options.sampling_profile = profile.filter(|_| crate::start_location::supports_sampling_profiles(s))
        .map(sampling::Profile::to_json);
    let sampling = options.sampling_profile.clone().unwrap_or_else(||
        Value::String(options.sampling.clone().unwrap_or_else(|| "default".into())));
    reset_footer(s);
    update(s, options, serde_json::json!({ "sampling": sampling }), tx);
}

fn footer_button(p: &Pal, key: &str, name: String, kind: Footer, open: Option<Footer>, disabled: bool) -> El {
    row().key(key.to_owned()).role("button").label(name.clone()).expanded(open == Some(kind))
        .px(8.0).h(26.0).max_w(130.0).gap(4.0).center_y().radius(6.0).fill(p.layer2).hover(p.hover).focus_inset(p).disabled(disabled)
        .on_press_tx(move |s: &mut App, tx| {
            let state = s.kernel.slots.get_mut(&STATE);
            state.footer = (state.footer != Some(kind)).then_some(kind);
            tx.instant();
        })
        .child(text(name).font(UI).color(p.text).shrink().truncate())
        .child(icon(&ic::CHEVRON_DOWN, 12.0).color(p.icon_muted))
}

fn footer_choice(p: &Pal, key: &str, label: String, selected: bool) -> El {
    row().key(format!("composer-option-{key}")).role("button").label(label.clone())
        .w_full().h(25.0).px(8.0).center_y().radius(5.0).focus_inset(p).hover(p.hover)
        .fill(if selected { p.pressed } else { Color::TRANSPARENT })
        .child(text(label).font(UI).color(p.text).shrink().truncate())
}
