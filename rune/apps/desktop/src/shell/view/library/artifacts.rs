use std::ffi::{OsStr, OsString};
use std::path::PathBuf;
use std::time::Duration;

use opencode_kernel::Slot;
use rune::{TextEdit, Tx};
use rune_kit::{ButtonVariant, TextInput};
use crate::popup::{self, Item, Menu};

use super::*;

mod files;
use files::{Entry, Folder, PreviewData};

pub(crate) static ARTIFACTS: Slot<State> = Slot::new();

#[derive(Default)]
pub(crate) struct State {
    folder: Option<Folder>,
    rows: Vec<Entry>,
    picked: Option<OsString>,
    clipboard: Option<Transfer>,
    form: Form,
    input: TextEdit,
    preview: Preview,
    activity: Activity,
    error: Option<String>,
}

#[derive(Default)]
enum Preview {
    #[default]
    Empty,
    Loading,
    Text(String),
    Image(rune::image::Pixels),
    Unsupported,
    Error(String),
}

#[derive(Clone)]
struct Transfer {
    folder: Folder,
    name: OsString,
    moving: bool,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Form {
    #[default]
    Closed,
    CreateFolder,
    Rename,
    Delete,
}

#[derive(Default, PartialEq, Eq)]
enum Activity {
    #[default]
    Idle,
    Loading,
    Writing,
}

fn local(s: &App) -> bool {
    cfg!(target_os = "macos") && matches!(&*s.source, crate::Source::Live { server, .. } if server.is_local())
}

fn navigate(s: &mut App, folder: Folder) {
    let a = s.kernel.slots.get_mut(&ARTIFACTS);
    a.folder = Some(folder);
    a.rows.clear();
    a.picked = None;
    a.preview = Preview::Empty;
    a.form = Form::Closed;
    refresh(s);
}

pub(super) fn open(s: &mut App, project: Option<PathBuf>) {
    if let Some(project) = project {
        navigate(s, Folder { project, relative: PathBuf::new() });
    } else {
        refresh(s);
    }
}

pub(super) fn refresh(s: &mut App) {
    if !local(s) { return; }
    let choice = s.kernel.slots.get(&ARTIFACTS).folder.clone().filter(|folder| {
        s.projects.iter().any(|p| std::path::Path::new(&p.directory) == folder.project)
    });
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    state.folder = choice.clone();
    state.error = None;
    let Some(folder) = choice else {
        state.rows.clear();
        state.activity = Activity::Idle;
        return;
    };
    state.activity = Activity::Loading;
    let send = s.deliverer();
    let result = rune::task::spawn_after("list-artifacts", Duration::ZERO, move || {
        let listing = folder.list();
        send(Box::new(move |s, tx| {
            let state = s.kernel.slots.get_mut(&ARTIFACTS);
            if state.folder.as_ref() != Some(&folder) || state.activity != Activity::Loading { return; }
            state.activity = Activity::Idle;
            match listing {
                Ok(rows) => {
                    if state.picked.as_ref().is_some_and(|name| !rows.iter().any(|entry| &entry.name == name)) {
                        state.picked = None;
                        state.preview = Preview::Empty;
                    }
                    state.rows = rows;
                    let preview = state.picked.clone().filter(|name| state.rows.iter().any(|entry| &entry.name == name && !entry.folder));
                    if let Some(name) = preview {
                        state.preview = Preview::Loading;
                        load_preview(s, folder.clone(), name);
                    }
                }
                Err(error) => {
                    state.rows.clear();
                    state.error = Some(error.to_string());
                }
            }
            tx.instant();
        }));
    });
    if let Err(error) = result { failed_to_start(s, error.to_string()); }
}

fn failed_to_start(s: &mut App, error: String) {
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    state.activity = Activity::Idle;
    state.error = Some(error);
}

fn work(s: &mut App, action: impl FnOnce(Folder) -> std::io::Result<()> + Send + 'static, clear_transfer: bool) {
    if !local(s) || !s.can_write() { return; }
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    if state.activity != Activity::Idle { return; }
    let Some(folder) = state.folder.clone() else { return };
    state.activity = Activity::Writing;
    state.error = None;
    let send = s.deliverer();
    let result = rune::task::spawn_after("change-artifact", Duration::ZERO, move || {
        let result = action(folder.clone());
        send(Box::new(move |s, tx| {
            let state = s.kernel.slots.get_mut(&ARTIFACTS);
            if state.folder.as_ref() != Some(&folder) { return; }
            state.activity = Activity::Idle;
            match result {
                Ok(()) => {
                    if clear_transfer { state.clipboard = None; }
                    state.form = Form::Closed;
                    state.preview = Preview::Empty;
                    refresh(s);
                }
                Err(error) => state.error = Some(error.to_string()),
            }
            tx.instant();
        }));
    });
    if let Err(error) = result { failed_to_start(s, error.to_string()); }
}

fn form(s: &mut App, mode: Form, tx: &mut Tx) {
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    state.error = None;
    state.form = mode;
    state.input = TextEdit::new(match mode {
        Form::Rename => state.picked.as_deref().and_then(OsStr::to_str).unwrap_or_default(),
        _ => "",
    });
    if matches!(mode, Form::CreateFolder | Form::Rename) {
        state.input.focused = true;
        tx.focus("artifact-name", true);
    }
    tx.instant();
}

fn submit(s: &mut App) {
    let state = s.kernel.slots.get(&ARTIFACTS);
    let form = state.form;
    let input = OsString::from(&state.input.text);
    let picked = state.picked.clone();
    work(s, move |folder| {
        let root = folder.path(form == Form::CreateFolder)?;
        if form == Form::CreateFolder { return std::fs::create_dir(files::child(&root, &input)?); }
        let Some(picked) = picked else { return Ok(()) };
        let path = files::child(&root, &picked)?;
        let ty = files::existing(&path)?;
        match form {
            Form::Rename => files::rename(&path, &files::child(&root, &input)?),
            Form::Delete if ty.is_dir() => std::fs::remove_dir_all(path),
            Form::Delete => std::fs::remove_file(path),
            _ => Ok(()),
        }
    }, false);
}

fn transfer(s: &mut App, moving: bool) {
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    if let (Some(folder), Some(name)) = (state.folder.clone(), state.picked.clone()) {
        state.clipboard = Some(Transfer { folder, name, moving });
    }
}

fn paste(s: &mut App, into: Option<OsString>) {
    let Some(clip) = s.kernel.slots.get(&ARTIFACTS).clipboard.clone() else { return };
    let moving = clip.moving;
    work(s, move |folder| {
        let from = files::child(&clip.folder.path(false)?, &clip.name)?;
        files::existing(&from)?;
        let destination = match into {
            Some(ref name) => files::child(&folder.path(false)?, name)?,
            None => folder.path(true)?,
        };
        let to = files::child(&destination, &clip.name)?;
        if clip.moving { files::rename(&from, &to) } else { files::copy(&from, &to) }
    }, moving);
}

#[derive(Clone, Copy)]
enum ReadAction { Open, Preview, Reveal }

fn read_action(s: &mut App, action: ReadAction) {
    if !local(s) { return; }
    let state = s.kernel.slots.get(&ARTIFACTS);
    let (Some(folder), Some(name)) = (state.folder.clone(), state.picked.clone()) else { return };
    let send = s.deliverer();
    let result = rune::task::spawn_after("open-artifact", Duration::ZERO, move || {
        let result = (|| {
            let path = files::child(&folder.path(false)?, &name)?;
            files::existing(&path)?;
            let mut command = match action {
                ReadAction::Preview => {
                    let mut command = std::process::Command::new("/usr/bin/qlmanage");
                    command.arg("-p");
                    command
                }
                _ => std::process::Command::new("/usr/bin/open"),
            };
            if matches!(action, ReadAction::Reveal) { command.arg("-R"); }
            let status = command.arg(path).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status()?;
            if !status.success() { return Err(std::io::Error::other("macOS could not open this artifact")); }
            Ok(())
        })();
        send(Box::new(move |s, tx| {
            let state = s.kernel.slots.get_mut(&ARTIFACTS);
            if state.folder.as_ref() != Some(&folder) || state.picked.as_ref() != Some(&name) { return; }
            match result {
                Ok(()) => {},
                Err(error) => state.error = Some(error.to_string()),
            }
            tx.instant();
        }));
    });
    if let Err(error) = result { s.kernel.slots.get_mut(&ARTIFACTS).error = Some(error.to_string()); }
}

fn load_preview(s: &mut App, folder: Folder, name: OsString) {
    let send = s.deliverer();
    let result = rune::task::spawn_after("preview-artifact", Duration::ZERO, move || {
        let preview = (|| files::preview(&files::child(&folder.path(false)?, &name)?))();
        send(Box::new(move |s, tx| {
            let state = s.kernel.slots.get_mut(&ARTIFACTS);
            if state.folder.as_ref() != Some(&folder) || state.picked.as_ref() != Some(&name) { return; }
            state.preview = match preview {
                Ok(PreviewData::Text(value)) => Preview::Text(value),
                Ok(PreviewData::Image { width, height, rgba }) => {
                    let pixels = rune::image::Pixels::new();
                    pixels.set(width, height, rgba);
                    Preview::Image(pixels)
                }
                Ok(PreviewData::Unsupported) => Preview::Unsupported,
                Err(error) => Preview::Error(error.to_string()),
            };
            tx.instant();
        }));
    });
    if let Err(error) = result { s.kernel.slots.get_mut(&ARTIFACTS).preview = Preview::Error(error.to_string()); }
}

fn select(s: &mut App, name: &OsStr, tx: &mut Tx) {
    let state = s.kernel.slots.get_mut(&ARTIFACTS);
    if state.activity != Activity::Idle || !state.rows.iter().any(|entry| entry.name == name) { return; }
    if state.picked.as_deref() == Some(name) { return; }
    let folder = state.folder.clone();
    let file = state.rows.iter().any(|entry| entry.name == name && !entry.folder);
    state.picked = Some(name.to_os_string());
    state.form = Form::Closed;
    state.preview = if file { Preview::Loading } else { Preview::Empty };
    state.error = None;
    if file && let Some(folder) = folder { load_preview(s, folder, name.to_os_string()); }
    tx.instant();
}

fn open_selected(s: &mut App) {
    let state = s.kernel.slots.get(&ARTIFACTS);
    let (Some(folder), Some(name)) = (state.folder.clone(), state.picked.clone()) else { return };
    if state.rows.iter().any(|entry| entry.name == name && entry.folder) {
        navigate(s, Folder { relative: folder.relative.join(name), ..folder });
    } else {
        read_action(s, ReadAction::Open);
    }
}

fn project_menu(s: &mut App, tx: &mut Tx) {
    let projects: Vec<_> = s.projects.iter().filter(|project| project.id != "global").map(|project| (project.name.clone(), PathBuf::from(&project.directory))).collect();
    let mut menu = Menu::new("Projects");
    for (index, (name, _)) in projects.iter().enumerate() {
        menu = menu.item(Item::new(format!("project-{index}"), name.clone()));
    }
    popup::open(s, menu, "artifact-project-switch", tx, move |s: &mut App, picked, tx| {
        let Some(index) = picked.and_then(|id| id.strip_prefix("project-")).and_then(|id| id.parse::<usize>().ok()) else { return };
        let Some((_, project)) = projects.get(index) else { return };
        navigate(s, Folder { project: project.clone(), relative: PathBuf::new() });
        tx.instant();
    });
}

fn context_menu(s: &mut App, name: Option<OsString>, at: impl Into<rune::PopupAnchor>, tx: &mut Tx) {
    let state = s.kernel.slots.get(&ARTIFACTS);
    if state.activity != Activity::Idle { return; }
    let Some(folder) = state.folder.clone() else { return };
    let selected = name.as_ref().and_then(|name| state.rows.iter().find(|entry| &entry.name == name));
    if name.is_some() && selected.is_none() { return; }
    let writable = s.can_write();
    let has_clipboard = state.clipboard.is_some();
    let mut menu = Menu::new(name.as_ref().map_or("Folder".to_owned(), |name| name.to_string_lossy().into_owned()));
    if let Some(entry) = selected {
        menu = menu.item(Item::new("open", "Open"));
        if !entry.folder { menu = menu.item(Item::new("preview", "Quick Look")); }
        menu = menu.separator()
            .item(Item::new("copy", "Copy"))
            .item(Item::new("move", "Move").enabled(writable));
        if entry.folder { menu = menu.item(Item::new("paste-into", "Paste into folder").enabled(writable && has_clipboard)); }
        menu = menu.item(Item::new("rename", "Rename…").enabled(writable))
            .separator()
            .item(Item::new("reveal", "Show in Finder"))
            .item(Item::new("delete", "Delete…").enabled(writable));
    } else {
        menu = menu.item(Item::new("new-folder", "New folder").enabled(writable))
            .item(Item::new("paste", "Paste").enabled(writable && has_clipboard))
            .separator()
            .item(Item::new("refresh", "Refresh"));
    }
    if let Some(name) = &name { select(s, name, tx); }
    popup::open(s, menu, at, tx, move |s: &mut App, picked, tx| {
        if s.kernel.slots.get(&ARTIFACTS).folder.as_ref() != Some(&folder) { return; }
        match picked {
            Some("open") => open_selected(s),
            Some("preview") => read_action(s, ReadAction::Preview),
            Some("copy") => transfer(s, false),
            Some("move") => transfer(s, true),
            Some("paste-into") => paste(s, name.clone()),
            Some("rename") => form(s, Form::Rename, tx),
            Some("reveal") => read_action(s, ReadAction::Reveal),
            Some("delete") => form(s, Form::Delete, tx),
            Some("new-folder") => form(s, Form::CreateFolder, tx),
            Some("paste") => paste(s, None),
            Some("refresh") => refresh(s),
            _ => {}
        }
        tx.instant();
    });
}

fn size_label(size: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = size as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 { format!("{size} B") } else { format!("{value:.1} {}", UNITS[unit]) }
}

fn button(key: &'static str, label: &'static str, enabled: bool, p: &Pal, run: impl Fn(&mut App, &mut Tx) + 'static) -> El {
    opencode_ui::widgets::button(label, ButtonVariant::Neutral).disabled(!enabled).on_press_tx(run).build(crate::palette::kit(p)).key(key)
}

pub(super) fn view(s: &App, p: &Pal) -> El {
    let mut body = col().key("artifact-manager").w_full().h_full().min_h(0.0).gap(14.0);
    if !local(s) {
        return body.child(text("Artifacts are available for projects on this Mac.").font(UI).color(p.muted));
    }
    let a = s.kernel.slots.get(&ARTIFACTS);
    let idle = a.activity == Activity::Idle;
    let writable = idle && s.can_write();
    let project_name = a.folder.as_ref().and_then(|folder| s.projects.iter().find(|project| std::path::Path::new(&project.directory) == folder.project).map(|project| project.name.as_str())).unwrap_or("Choose project");
    body = body.child(row().key("artifact-toolbar").w_full().gap(8.0).center_y()
        .child(opencode_ui::widgets::button(project_name, ButtonVariant::Neutral)
            .disabled(!idle)
            .on_press_tx(|s: &mut App, tx| project_menu(s, tx))
            .build(crate::palette::kit(p)).key("artifact-project-switch"))
        .child(spacer())
        .child(button("artifact-new-folder", "New folder", writable && a.folder.is_some(), p, |s, tx| form(s, Form::CreateFolder, tx)))
        .child(button("artifact-paste", "Paste", writable && a.folder.is_some() && a.clipboard.is_some(), p, |s, _| paste(s, None)))
        .child(button("artifact-refresh", "Refresh", idle && a.folder.is_some(), p, |s, _| refresh(s))));
    let Some(folder) = a.folder.as_ref() else {
        return body.child(text("Choose a project to browse its files.").font(UI).color(p.muted));
    };
    let parent = folder.relative.parent().map(|relative| Folder { relative: relative.into(), ..folder.clone() });
    let location = folder.project.join(&folder.relative).display().to_string();
    body = body.child(row().key("artifact-location").w_full().gap(10.0).center_y()
        .children(parent.map(|parent| button("artifact-up", "Back", idle, p, move |s, _| navigate(s, parent.clone()))))
        .child(text(location).key("artifact-path").font(UI_SMALL).color(p.muted).grow(1.0).min_w(0.0).truncate()));
    if let Some(clip) = &a.clipboard {
        let action = if clip.moving { "Move" } else { "Copy" };
        body = body.child(text(format!("{action} {} · open a destination folder and choose Paste", clip.name.to_string_lossy())).font(UI_SMALL).color(p.muted));
    }
    if a.form != Form::Closed {
        let editing_name = a.form != Form::Delete;
        let label = match a.form {
            Form::CreateFolder => "Create folder",
            Form::Rename => "Rename",
            _ => "Confirm delete",
        };
        let form = row().key("artifact-form").wrap().gap(8.0).center_y()
            .children(editing_name.then(|| TextInput::new(&a.input).label("Name")
                .on_edit(|s: &mut App| &mut s.kernel.slots.get_mut(&ARTIFACTS).input)
                .build(crate::palette::kit(p)).key("artifact-name").w(220.0)))
            .children((!editing_name).then(|| text(format!("Delete {}?", a.picked.as_deref().unwrap_or_default().to_string_lossy())).font(UI).color(p.text)))
            .child(button("artifact-confirm", label, writable && (!editing_name || !a.input.text.trim().is_empty()), p, |s, _| submit(s)))
            .child(button("artifact-cancel", "Cancel", idle, p, |s, tx| form(s, Form::Closed, tx)));
        body = body.child(form);
    }
    if let Some(error) = &a.error { body = body.child(text(error.clone()).font(UI).color(p.danger).wrap()); }
    if !idle { body = body.child(text("Working…").font(UI).color(p.muted)); }
    let mut rows = col().key("artifact-files").role("list").w_full().gap(2.0)
        .child(row().key("artifact-columns").w_full().h(28.0).px(12.0).center_y()
            .child(text("Name").font(UI_SMALL).color(p.muted).grow(1.0))
            .child(text("Size").font(UI_SMALL).color(p.muted).w(72.0))
            .child(spacer().w(28.0)));
    for (index, entry) in a.rows.iter().enumerate() {
        let label = entry.name.to_string_lossy().into_owned();
        let name = entry.name.clone();
        let opened_name = name.clone();
        let menu_name = name.clone();
        let dots_name = name.clone();
        let active = a.picked.as_ref() == Some(&entry.name);
        rows = rows.child(row().key(format!("artifact-entry-{index}")).role("button").label(label.clone())
            .w_full().h(38.0).px(12.0).gap(10.0).center_y().radius(7.0).focusable(true).focus_inset(p)
            .fill(if active { p.pressed } else { Color::TRANSPARENT }).hover(p.hover)
            .on_press_tx(move |s: &mut App, tx| select(s, &name, tx))
            .on_double_press_tx(move |s: &mut App, tx| {
                select(s, &opened_name, tx);
                open_selected(s);
            })
            .on_secondary_press(move |s: &mut App, press: rune::PointerPress, tx: &mut Tx| context_menu(s, Some(menu_name.clone()), press, tx))
            .child(icon(if entry.folder { &ic::FOLDER } else { &ic::FILE_DOCUMENT }, 17.0).color(if entry.folder { p.icon } else { p.icon_muted }))
            .child(text(label).font(UI).color(p.text).grow(1.0).min_w(0.0).truncate())
            .child(text(if entry.folder { "—".to_owned() } else { size_label(entry.size) }).font(UI_SMALL).color(p.muted).w(72.0))
            .child(row().key(format!("artifact-options-{index}")).role("button").label("More options")
                .w(28.0).h(28.0).center().radius(5.0).hover(p.hover).focusable(true).focus_inset(p)
                .on_press_tx(move |s: &mut App, tx| context_menu(s, Some(dots_name.clone()), format!("artifact-options-{index}"), tx))
                .child(icon(&ic::OUTLINE_DOTS, 17.0).color(p.icon_muted))));
    }
    if idle && a.rows.is_empty() && a.error.is_none() {
        rows = rows.child(text("This folder is empty.").font(UI).color(p.muted).padding(12.0));
    }
    let list = opencode_ui::scroller::scroller("artifact-list-scroll").build::<App>(
        p, col().grow(1.0).min_h(0.0).w_full(), rows,
    );
    let selected = a.picked.as_ref().and_then(|name| a.rows.iter().find(|entry| &entry.name == name));
    let mut preview = col().key("artifact-preview").w(360.0).h_full().min_h(0.0).padding(16.0).gap(12.0)
        .radius(10.0).fill(p.layer1).border(1.0, p.border_muted).border_layout()
        .child(text("Preview").font(H2).color(p.text));
    if let Some(entry) = selected {
        preview = preview
            .child(text(entry.name.to_string_lossy().into_owned()).font(UI).color(p.text).w_full().wrap())
            .child(text(if entry.folder { "Folder".to_owned() } else { size_label(entry.size) }).font(UI_SMALL).color(p.muted));
        if entry.folder {
            preview = preview.child(text("Double-click to open this folder.").font(UI_SMALL).color(p.muted).wrap());
        } else {
            let content = match &a.preview {
                Preview::Empty | Preview::Loading => text("Loading preview…").font(UI).color(p.muted),
                Preview::Text(value) => text(value.clone()).key("artifact-preview-text").font(CODE).color(p.text).wrap(),
                Preview::Image(pixels) => el().key("artifact-preview-image").w_full().h(380.0).pixels_fit(pixels, rune::SurfaceFit::Fit),
                Preview::Unsupported => text("No inline preview for this file.").font(UI).color(p.muted),
                Preview::Error(error) => text(error.clone()).font(UI_SMALL).color(p.danger).wrap(),
            };
            preview = preview.child(opencode_ui::scroller::scroller("artifact-preview-scroll").build::<App>(
                p, col().grow(1.0).min_h(0.0).w_full(), col().w_full().child(content),
            ));
            if matches!(a.preview, Preview::Unsupported | Preview::Error(_)) {
                preview = preview.child(button("artifact-quick-look", "Quick Look", idle, p, |s, _| read_action(s, ReadAction::Preview)));
            }
        }
    } else {
        preview = preview.child(text("Select a file to preview it here.").font(UI).color(p.muted).wrap());
    }
    body.child(row().key("artifact-browser").w_full().grow(1.0).min_h(0.0).gap(16.0)
        .child(col().grow(1.0).min_w(0.0).h_full().min_h(0.0).child(list))
        .child(preview))
}
