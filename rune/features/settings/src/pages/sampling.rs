use opencode_i18n::t;
use opencode_ui::palette::Pal;
use rune::{El, TextEdit, Tx, col, row};
use serde_json::{Value, json};

use super::{BODY, ghost_button, header_with, page, text_field};
use crate::{SettingsHost, change_settings, list, setting};

#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub temperature: f64,
    pub top_p: f64,
}

impl Profile {
    pub fn from_json(value: &Value) -> Option<Self> {
        let id = value["id"].as_str()?.trim();
        let name = value["name"].as_str()?.trim();
        let temperature = value["temperature"].as_f64()?;
        let top_p = value["topP"].as_f64()?;
        if id.is_empty() || name.is_empty() || !valid(temperature, top_p) {
            return None;
        }
        Some(Self { id: id.into(), name: name.into(), temperature, top_p })
    }

    pub fn to_json(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "temperature": self.temperature, "topP": self.top_p })
    }
}

fn valid(temperature: f64, top_p: f64) -> bool {
    (0.0..=2.0).contains(&temperature) && (0.0..=1.0).contains(&top_p)
}

pub fn presets() -> [Profile; 3] {
    [
        ("precise", t!("composer.sampling.precise"), 0.2, 0.9),
        ("balanced", t!("composer.sampling.balanced"), 0.7, 0.95),
        ("creative", t!("composer.sampling.creative"), 1.15, 1.0),
    ].map(|(id, name, temperature, top_p)| Profile { id: id.into(), name: name.into(), temperature, top_p })
}

pub fn profiles(saved: &[Profile]) -> Vec<Profile> {
    let defaults = presets();
    defaults.iter().map(|p| saved.iter().find(|saved| p.id == saved.id).unwrap_or(p).clone())
        .chain(saved.iter().filter(|p| defaults.iter().all(|d| p.id != d.id)).cloned())
        .collect()
}

enum Target {
    New,
    Existing(String),
}

#[derive(Default)]
pub struct State {
    target: Option<Target>,
    name: TextEdit,
    temperature: TextEdit,
    top_p: TextEdit,
}

impl State {
    fn new_profile() -> Self {
        Self {
            target: Some(Target::New),
            temperature: TextEdit::new("0.7"),
            top_p: TextEdit::new("0.95"),
            ..Default::default()
        }
    }

    fn edit(profile: &Profile) -> Self {
        Self {
            target: Some(Target::Existing(profile.id.clone())),
            name: TextEdit::new(&profile.name),
            temperature: TextEdit::new(profile.temperature.to_string()),
            top_p: TextEdit::new(profile.top_p.to_string()),
        }
    }

    fn values(&self) -> Option<(&str, f64, f64)> {
        let name = self.name.text.trim();
        let parse = |text: &str| text.trim().replace(',', ".").parse::<f64>().ok();
        let temperature = parse(&self.temperature.text)?;
        let top_p = parse(&self.top_p.text)?;
        (!name.is_empty() && valid(temperature, top_p)).then_some((name, temperature, top_p))
    }

    pub(super) fn blur(&mut self) {
        self.name.focused = false;
        self.temperature.focused = false;
        self.top_p.focused = false;
    }
}

fn save(s: &mut dyn SettingsHost, _tx: &mut Tx) {
    let editor = &s.settings_pages().sampling;
    let (Some(target), Some((name, temperature, top_p))) = (&editor.target, editor.values()) else { return };
    let id = match target {
        Target::New => opencode_kit::client::session_id().replacen("ses_", "profile_", 1),
        Target::Existing(id) => id.clone(),
    };
    let profile = Profile { id, name: name.into(), temperature, top_p };
    change_settings(s, |settings| {
        if let Some(previous) = settings.sampling_profiles.iter_mut().find(|p| p.id == profile.id) {
            *previous = profile;
        } else {
            settings.sampling_profiles.push(profile);
        }
    });
    s.settings_pages_mut().sampling = State::default();
}

fn editor<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Option<El> {
    let editor = &s.settings_pages().sampling;
    editor.target.as_ref()?;
    let name = t!("settings.sampling.name");
    let temperature = t!("settings.sampling.temperature");
    let top_p = t!("settings.sampling.topP");
    let controls = row().w_full().gap(8.0).justify_end()
        .child(ghost_button::<H>(p, "settings-sampling-cancel", t!("common.cancel"), None, false, true,
            |s, _| s.settings_pages_mut().sampling = State::default()))
        .child(ghost_button::<H>(p, "settings-sampling-save", t!("common.save"), None, false, editor.values().is_some(), save));
    Some(list(p, "settings-sampling-editor", vec![
        setting(p, "sampling-name", name, "", text_field::<H>(p, "sampling-name-input", name, "", &editor.name, BODY,
            |s| &mut s.sampling.name, |_, _| {})),
        setting(p, "sampling-temperature", temperature, "0–2", text_field::<H>(p, "sampling-temperature-input", temperature, "0.7",
            &editor.temperature, BODY, |s| &mut s.sampling.temperature, |_, _| {})),
        setting(p, "sampling-top-p", top_p, "0–1", text_field::<H>(p, "sampling-top-p-input", top_p, "0.95",
            &editor.top_p, BODY, |s| &mut s.sampling.top_p, |_, _| {})),
        controls,
    ]))
}

pub fn view<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let saved = &s.settings().sampling_profiles;
    let defaults = presets();
    let rows = profiles(saved).into_iter().map(|profile| {
        let id = &profile.id;
        let built_in = defaults.iter().any(|d| &d.id == id);
        let values = format!("{} {} · {} {}", t!("settings.sampling.temperature"), profile.temperature, t!("settings.sampling.topP"), profile.top_p);
        let edit = profile.clone();
        let remove = id.clone();
        let actions = row().gap(8.0)
            .child(ghost_button::<H>(p, &format!("sampling-edit-{id}"), t!("common.edit"), None, false, true,
                move |s, _| s.settings_pages_mut().sampling = State::edit(&edit)))
            .children(saved.iter().any(|p| &p.id == id).then(|| {
                let label = if built_in { t!("common.reset") } else { t!("common.delete") };
                ghost_button::<H>(p, &format!("sampling-remove-{id}"), label, None, true, true, move |s, _| {
                    change_settings(s, |settings| settings.sampling_profiles.retain(|p| p.id != remove));
                    s.settings_pages_mut().sampling = State::default();
                })
            }));
        setting(p, &format!("sampling-profile-{id}"), &profile.name, &values, actions)
    }).collect();
    let add = ghost_button::<H>(p, "settings-sampling-add", t!("settings.sampling.add"), None, false, true,
        |s, _| s.settings_pages_mut().sampling = State::new_profile());
    page(p, "settings-sampling-page", header_with(p, t!("settings.sampling.title"), t!("settings.sampling.description"), Some(add)),
        col().w_full().gap(16.0).children(editor(s, p)).child(list(p, "settings-sampling-profiles", rows)))
}
