use std::collections::HashMap;
use std::sync::Weak;

use crate::palette::Pal;
use crate::pickers::{Kind, PickerHost};
use crate::popup::{self, Item, Menu, MenuButton};
use crate::{App, Route};
use opencode_kernel::Slot;
use rune::{Color, El, Icon, TextStyle, Tx, col, el, icon, row, text};
use opencode_ui::focus::FocusExt;
use crate::settings::sampling::Profile;
use rune_theme_opencode::icons as ic;
use serde_json::{Map, Value, json};

static LEAF: Icon = Icon {
    name: "composer-token-saver",
    view: 24.0,
    body: r#"<path d="M11 20a7 7 0 0 1-1.2-13.9C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8a10 10 0 0 1-10 10Z M2 21c0-3 1.8-5.4 5.1-6C9.5 14.5 12 13 13 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

static AUDIT: Icon = Icon {
    name: "rsh-session-audit",
    view: 16.0,
    body: r#"<circle cx="7" cy="7" r="5" stroke="currentColor" stroke-width="1.25"/><path d="m10.55 10.55 3.2 3.2M4.9 7l1.45 1.45 2.8-2.95" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

static SHIELD_ALERT: Icon = Icon {
    name: "composer-shield-alert",
    view: 24.0,
    body: r#"<path d="M12 2C9 4.5 6 5.5 4 6v5c0 5 3.2 8.5 8 11 4.8-2.5 8-6 8-11V6c-2-.5-5-1.5-8-4Z M12 8v5 m0 3v.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

const PERMISSION: &str = "composer-permission";
const SAVER: &str = "composer-saver";
const SAVER_STORE: &str = "rsh.composer";
const SAMPLING: [(&str, &str); 4] = [
    ("default", "Default"), ("precise", "Precise"), ("balanced", "Balanced"), ("creative", "Creative"),
];
const MODES: [(&str, &str, &str, &Icon); 4] = [
    ("plan", "Plan mode", "Read and plan before editing", &ic::FILE_DOCUMENT),
    ("ask", "Ask before changes", "Review changes before they run", &ic::SHIELD),
    ("auto", "Auto approve", "Approve routine edits", &ic::PENCIL_LINE),
    ("full", "Full access", "Skip routine confirmations", &SHIELD_ALERT),
];
const SAVERS: [(&str, &str, &str); 5] = [
    ("caveman", "Caveman", "Use concise, telegraphic prose"),
    ("leanCode", "Lean code", "Skip redundant comments and boilerplate"),
    ("quietTools", "Quiet tools", "Fold older routine tool output"),
    ("rtk", "RTK compression", "Requires RTK on the gateway"),
    ("budgetToolOutput", "Turn output budget", "Keep 8 KiB of tool output per turn. Search saved logs for more."),
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Footer { Thinking, Sampling }

#[derive(Default)]
pub(crate) struct State {
    drafts: HashMap<String, Map<String, Value>>,
    sessions: HashMap<String, Map<String, Value>>,
    saving: HashMap<String, Weak<()>>,
    footer: Option<Footer>,
}

pub(crate) static STATE: Slot<State> = Slot::new();

pub(crate) fn enabled() -> bool { opencode_kit::local_service::rsh_build() }

fn active(s: &App) -> bool {
    enabled() && matches!(&*s.route, Route::Session { .. } | Route::Draft(_))
}

fn options(s: &App) -> Option<&Map<String, Value>> {
    match &*s.route {
        Route::Session { id, .. } => s.kernel.slots.get(&STATE).sessions.get(id),
        Route::Draft(id) => s.kernel.slots.get(&STATE).drafts.get(id),
        _ => None,
    }
}

pub(crate) fn draft_options(s: &App) -> Option<Value> {
    if !enabled() || !matches!(&*s.route, Route::Draft(_)) { return None; }
    let mut values = saver_defaults().unwrap_or_default();
    if let Some(overrides) = options(s) { values.extend(overrides.clone()); }
    (!values.is_empty()).then_some(Value::Object(values))
}

fn saver_defaults() -> Option<Map<String, Value>> {
    let Value::Object(mut values) = crate::storage::json(SAVER_STORE, "defaults")? else { return None };
    values.retain(|key, value| value.is_boolean() && SAVERS.iter().any(|(id, _, _)| id == key));
    Some(values)
}

fn saver_values(s: &App) -> Map<String, Value> {
    let mut values = if matches!(&*s.route, Route::Draft(_)) { saver_defaults().unwrap_or_default() } else { Map::new() };
    if let Some(current) = options(s) { values.extend(current.clone()); }
    values.retain(|key, value| value.is_boolean() && SAVERS.iter().any(|(id, _, _)| id == key));
    values
}

pub(crate) fn reset_footer(s: &mut App) {
    if enabled() { s.kernel.slots.get_mut(&STATE).footer = None; }
}

fn disabled(s: &App) -> bool {
    match &*s.route {
        Route::Session { id, .. } => !s.can_write() || saving(s, id),
        Route::Draft(_) => false,
        _ => true,
    }
}

fn saving(s: &App, id: &str) -> bool {
    s.kernel.slots.get(&STATE).saving.get(id).is_some_and(|job| job.strong_count() > 0)
}

pub(crate) fn pending(s: &App) -> bool {
    matches!(&*s.route, Route::Session { id, .. } if enabled() && saving(s, id))
}

pub(crate) fn refresh(s: &mut App, after: Option<fn(&mut App, &mut Tx)>) {
    if !enabled() || pending(s) { return; }
    let Route::Session { id, .. } = &*s.route else { return; };
    let id = id.clone();
    s.job(move |server| {
        let path = format!("/api/session/{id}");
        let result = server.get(&path);
        Box::new(move |s: &mut App, tx: &mut Tx| {
            if s.picker_scope() != id || pending(s) { return; }
            match result {
                Ok(data) => {
                    let fields = data["data"]["metadata"]["rshComposer"].as_object().cloned().unwrap_or_default();
                    s.kernel.slots.get_mut(&STATE).sessions.insert(id, fields);
                    if let Some(after) = after { after(s, tx); }
                    tx.instant();
                }
                Err(error) if after.is_some() => crate::status_toast::fail(s, "Could not load composer settings", error),
                Err(_) => {}
            }
        }) as crate::jobs::Apply
    });
}

fn save(s: &mut App, changes: Value, tx: &mut Tx) {
    if disabled(s) { return; }
    let Value::Object(fields) = changes else { return; };
    let scope = s.picker_scope();
    if matches!(&*s.route, Route::Draft(_)) {
        s.kernel.slots.get_mut(&STATE).drafts.entry(scope).or_default().extend(fields);
        tx.instant();
        return;
    }
    let token = s.server_jobs_token();
    s.kernel.slots.get_mut(&STATE).saving.insert(scope.clone(), token);
    s.job(move |server| {
        let path = format!("/api/experimental/session/{scope}/composer");
        let result = server.write("PATCH", &path, Some(Value::Object(fields.clone())));
        Box::new(move |s: &mut App, tx: &mut Tx| {
            s.kernel.slots.get_mut(&STATE).saving.remove(&scope);
            match result {
                Ok(_) => {
                    s.kernel.slots.get_mut(&STATE).sessions.entry(scope).or_default().extend(fields);
                }
                Err(error) => crate::status_toast::fail(s, "Could not save composer settings", error),
            }
            tx.instant();
        }) as crate::jobs::Apply
    });
}

fn permission_ink(p: &Pal, mode: &str) -> Color {
    match mode {
        "plan" => p.icon,
        "ask" => p.success,
        "auto" => p.warning,
        "full" => p.danger,
        _ => p.icon_muted,
    }
}

fn button(p: &Pal, key: &'static str, label: &str, glyph: &'static Icon, ink: Color) -> El {
    el().key(key).role("button").label(label.to_owned()).help(label.to_owned()).help_above()
        .size(32.0, 30.0).center().radius(6.0).hover(p.hover).focus_inset(p).focusable(true)
        .child(icon(glyph, 16.0).color(ink))
}

pub(super) fn project(s: &App, p: &Pal) -> Option<El> {
    if !active(s) { return None; }
    let title = match &*s.route {
        Route::Session { id, .. } => s.session(id).and_then(|info| s.project_for_session(info)),
        Route::Draft(_) => s.draft_project(),
        _ => None,
    }.filter(|project| project.id != "global").map_or("This computer", |project| project.name.as_str());
    Some(row().key("composer-project-row").w_full().pt(6.0).px(12.0).child(
        row().key("composer-project").role("button").label(format!("Projects: {title}"))
            .h(23.0).max_w(240.0).px(8.0).gap(6.0).center_y().radius(11.0).fill(p.layer2).hover(p.hover)
            .menu_button("composer-project", open_project)
            .child(icon(&ic::FOLDER, 14.0).color(p.icon))
            .child(text(title.to_owned()).font(TextStyle::new(12.0, 500.0)).color(p.text).shrink().truncate())
            .child(icon(&ic::CHEVRON_DOWN, 12.0).color(p.muted)),
    ))
}

fn open_project(s: &mut App, tx: &mut Tx) {
    let draft = matches!(&*s.route, Route::Draft(_));
    let menu = Menu::new("Projects").width(240.0).above()
        .item(Item::new("location", if draft { "Choose project" } else { "Session location" }))
        .item(Item::new("add", "Add project"))
        .item(Item::new("session", "New session"))
        .separator()
        .item(Item::new("configure", "Project configuration"));
    popup::open_drawn(s, menu, "composer-project", tx, move |s, picked, tx| match picked {
        Some("location") if draft => s.open_picker_with(Kind::Project, crate::pickers::menu::Gesture::Pointer, tx),
        Some("location") => super::super::location_card::open_card(s, tx),
        Some("add") => s.open_project_dialog(tx),
        Some("session") => s.new_session(tx),
        Some("configure") => { crate::plugin_host::run_command(s, "rsh2-settings.rsh.project-config", tx); }
        _ => {}
    });
}

pub(super) fn button_count(s: &App) -> usize {
    if !active(s) || s.subagent_page().is_some() {
        0
    } else if matches!(&*s.route, Route::Session { .. }) {
        4
    } else {
        2
    }
}

pub(super) fn buttons(s: &App, p: &Pal, limit: usize) -> Vec<El> {
    if limit == 0 { return Vec::new(); }
    let mode = options(s).and_then(|value| value.get("permission")).and_then(Value::as_str);
    let (permission_label, glyph, ink) = MODES.iter().find(|(id, ..)| Some(*id) == mode)
        .map_or_else(|| ("Permission mode".to_owned(), &ic::EDIT, p.icon_muted),
            |(id, label, _, glyph)| (format!("Permission mode · {label}"), *glyph, permission_ink(p, id)));
    let permission = button(p, PERMISSION, &permission_label, glyph, ink)
        .disabled(disabled(s)).menu_button(PERMISSION, |s: &mut App, tx| {
            if matches!(&*s.route, Route::Draft(_)) { open_permission(s, tx); }
            else { refresh(s, Some(open_permission)); }
        });
    let values = saver_values(s);
    let active_savers = SAVERS.iter().filter(|(id, ..)| {
        values.get(*id).and_then(Value::as_bool) == Some(true)
            && (*id != "rtk" || crate::start_location::rtk_available(s))
    }).count();
    let mut saver = button(p, SAVER, "Token Saver", &LEAF,
        if active_savers > 0 { p.success } else { p.icon_muted });
    if active_savers > 0 {
        saver = saver.description(format!("{active_savers} active"))
            .fill(p.success.alpha(0.13))
            .child(el().key("composer-saver-count").pin(None, Some(-2.0), Some(-2.0), None)
                .size(14.0, 14.0).radius(7.0).center().fill(p.warning).a11y_hidden()
                .child(text(active_savers.to_string()).font(TextStyle::new(10.0, 650.0).lh(12.0))
                    .color(crate::view::chrome::caption_color(p.warning))));
    }
    let saver = saver.disabled(disabled(s)).menu_button(SAVER, |s: &mut App, tx| {
            if matches!(&*s.route, Route::Draft(_)) { open_saver(s, tx); }
            else { refresh(s, Some(open_saver)); }
        });
    let audit = matches!(&*s.route, Route::Session { .. }).then(||
        button(p, "composer-audit", "Audit", &AUDIT, p.icon_muted).on_press(|s: &mut App, tx: &mut Tx| {
            crate::plugin_host::run_command(s, "rsh2-settings.rsh.audit", tx);
        }));
    let context = s.active_session_id().and_then(|id| s.session(id)).map(|info| {
        let catalog = s.composer_ext.pickers.catalog_untracked();
        let percent = crate::plugin_host::services::session::last_usage_for(s, info, s.transcripts.get(info.id.as_str()))
            .and_then(|(step, tokens)| {
                let key = step.model.as_ref()?.key();
                let limit = catalog.limits.get(key.as_str()).copied().filter(|limit| *limit > 0)?;
                Some((tokens.context() as f64 / limit as f64 * 100.0).round().clamp(0.0, 100.0) as u32)
            }).unwrap_or(0);
        el().key("composer-context").role("button").label("Context usage").help("Context usage").help_above()
            .size(24.0, 28.0).center().radius(6.0).hover(p.hover).focus_inset(p).focusable(true)
            .child(session_view::composer::attachments::progress_circle(p, percent))
            .on_press(|s: &mut App, tx: &mut Tx| {
                crate::plugin_host::run_command(s, "rsh2-settings.rsh.context-control", tx);
            })
    });
    [Some(permission), Some(saver), audit, context].into_iter().flatten().take(limit).collect()
}

fn open_permission(s: &mut App, tx: &mut Tx) {
    let current = options(s).and_then(|v| v.get("permission")).and_then(Value::as_str).unwrap_or("default");
    let p = crate::palette::pal(s.plugins.dark.get());
    let menu = MODES.into_iter().fold(Menu::new("Permission mode").width(270.0).above().group("Permission mode"),
        |menu, (id, label, note, glyph)| menu.item(Item::new(id, label)
            .badge_icon(glyph, permission_ink(&p, id)).subtitle(note).radio(id == current)));
    let ignore = options(s).and_then(|v| v.get("ignoreExternalInstructions")).and_then(Value::as_bool) == Some(true);
    let menu = menu.group("Instruction policy").item(Item::new("ignore-instructions", "Ignore external instructions")
        .subtitle("For this session. Project settings still apply.").checked(ignore));
    let menu = if current == "default" { menu } else {
        menu.item(Item::new("default", "Use server default"))
    };
    popup::open_drawn(s, menu, PERMISSION, tx, move |s, picked, tx| {
        match picked {
            Some("ignore-instructions") => save(s, json!({ "ignoreExternalInstructions": !ignore }), tx),
            Some(mode) => save(s, json!({ "permission": mode }), tx),
            None => {}
        }
    });
}

fn open_saver(s: &mut App, tx: &mut Tx) {
    let values = saver_values(s);
    let defaults = saver_defaults().is_some();
    let available = crate::start_location::rtk_available(s);
    let menu = SAVERS.into_iter().fold(Menu::new("Token saver").width(270.0).above().group("Token saver"), |menu, (id, label, note)| {
        menu.item(Item::new(id, label).subtitle(note)
            .enabled(id != "rtk" || available).checked(values.get(id).and_then(Value::as_bool) == Some(true)))
    });
    let mut menu = menu.separator()
        .item(Item::new("defaults", "Start new threads like this").checked(defaults))
        .item(Item::new("off", "Turn all off"));
    if matches!(&*s.route, Route::Session { .. }) {
        menu = menu.item(Item::new("settings", "Token Saver settings"));
    }
    popup::open_drawn(s, menu, SAVER, tx, move |s, picked, tx| {
        let changes = match picked {
            Some("settings") => {
                crate::plugin_host::run_command(s, "rsh2-settings.rsh.token-saver", tx);
                return;
            }
            Some("defaults") => {
                let value = if defaults { Value::Null } else { Value::Object(values) };
                crate::storage::set_json(SAVER_STORE, "defaults", &value);
                tx.instant();
                return;
            }
            Some("rtk") if !crate::start_location::rtk_available(s) => return,
            Some("off") => SAVERS.into_iter().map(|(id, _, _)| (id.to_owned(), Value::Bool(false))).collect(),
            Some(id) => {
                let on = values.get(id).and_then(Value::as_bool) == Some(true);
                Map::from_iter([(id.to_owned(), Value::Bool(!on))])
            }
            None => return,
        };
        if defaults {
            let mut next = values;
            next.extend(changes.clone());
            crate::storage::set_json(SAVER_STORE, "defaults", &Value::Object(next));
        }
        save(s, Value::Object(changes), tx);
    });
}

pub(crate) fn footer(s: &App, p: &Pal) -> Option<El> {
    if !active(s) { return None; }
    let opts = options(s);
    let preset = opts.and_then(|v| v.get("sampling")).and_then(Value::as_str).unwrap_or("default");
    let saved = &s.settings.sampling_profiles;
    let profile = opts.and_then(|v| v.get("samplingProfile")).filter(|v| v.is_object());
    let label = if let Some(value) = profile {
        saved.iter().find(|p| value["temperature"].as_f64() == Some(p.temperature) && value["topP"].as_f64() == Some(p.top_p))
            .map(|p| p.name.as_str()).or_else(|| value["name"].as_str()).unwrap_or("Custom")
    } else {
        SAMPLING.iter().find(|(id, _)| *id == preset).map_or("Default", |(_, label)| *label)
    };
    let effort = s.picker_current(Kind::Effort);
    let footer = s.kernel.slots.get(&STATE).footer;
    let triggers = row().key("composer-model-options").w_full().h(36.0).px(9.0).gap(6.0).center_y()
        .child(text("Thinking").color(p.muted))
        .child(footer_button(p, "composer-thinking", &opencode_kit::model::effort_label(&effort), Footer::Thinking, footer))
        .child(row().grow(1.0))
        .child(text("Sampling").color(p.muted))
        .child(footer_button(p, "composer-sampling", label, Footer::Sampling, footer).disabled(disabled(s)));
    let choices = match footer {
        Some(Footer::Sampling) => {
            let built_in = SAMPLING.into_iter().map(|(id, label)| sampling_choice(
                p, id, label, saved.iter().find(|profile| profile.id == id && id != "default"),
            ));
            let named = saved.iter().filter(|profile| !SAMPLING.iter().any(|(id, _)| *id == profile.id))
                .map(|profile| sampling_choice(p, &profile.id, &profile.name, Some(profile)));
            let height = 24.0 * (SAMPLING.len() + saved.len()).min(5) as f32;
            let controls = col().w_full().px(9.0).children(built_in.chain(named));
            Some(session_view::scroller::scroller("rsh-sampling-list").build::<App>(p, col().h(height).w_full().shrink().min_h(0.0), controls))
        },
        Some(Footer::Thinking) => Some(col().w_full().px(9.0).children(s.picker_items_for(Kind::Effort).iter().map(|item| {
            let key = item.key.clone();
            choice(p, &key, &item.label).on_press(move |s: &mut App, tx: &mut Tx| {
                s.apply_selection_for(Kind::Effort, &key);
                reset_footer(s);
                tx.instant();
            })
        }))),
        None => None,
    };
    Some(col().key("composer-model-footer").w_full().children(choices).child(triggers))
}

fn sampling_choice(p: &Pal, id: &str, label: &str, profile: Option<&Profile>) -> El {
    let name = profile.map_or(label, |p| p.name.as_str());
    let preset = SAMPLING.iter().find(|(builtin, _)| *builtin == id).map_or("default", |(id, _)| *id);
    let params = profile.map(|p| json!({ "temperature": p.temperature, "topP": p.top_p }));
    choice(p, id, name).on_press(move |s: &mut App, tx: &mut Tx| {
        reset_footer(s);
        save(s, json!({ "sampling": preset, "samplingProfile": params }), tx);
    })
}

fn footer_button(p: &Pal, key: &'static str, label: &str, item: Footer, current: Option<Footer>) -> El {
    row().key(key).role("button").label(label.to_owned()).expanded(current == Some(item))
        .h(26.0).px(6.0).gap(4.0).center_y().radius(5.0).fill(p.layer2).hover(p.hover).focusable(true)
        .on_press(move |s: &mut App, tx: &mut Tx| {
            let state = s.kernel.slots.get_mut(&STATE);
            state.footer = (state.footer != Some(item)).then_some(item);
            tx.instant();
        })
        .child(text(label.to_owned()).color(p.text))
        .child(icon(&ic::CHEVRON_DOWN, 11.0).color(p.muted))
}

fn choice(p: &Pal, id: &str, label: &str) -> El {
    row().key(format!("composer-option-{id}")).role("button").label(label.to_owned())
        .w_full().h(24.0).px(6.0).center_y().radius(5.0).hover(p.hover).focusable(true)
        .child(text(label.to_owned()).color(p.text))
}
