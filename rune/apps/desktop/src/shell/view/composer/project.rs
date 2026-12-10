use super::*;
use crate::popup::{self, Item, Menu, MenuButton as _};

const TRIGGER: &str = "composer-project";

pub(super) fn header(s: &App, p: &Pal) -> Option<El> {
    let project = match &*s.route {
        Route::Session { id, .. } => s.session(id).and_then(|i| s.project_for_session(i)),
        Route::Draft(_) => s.draft_project(),
        _ => return None,
    }.filter(|p| p.id != "global");
    let name = project.map(|p| p.name.as_str()).unwrap_or(t!("server.thisComputer"));
    let chip = row().key(TRIGGER).role("button").label(format!("{}: {name}", t!("home.projects")))
        .h(23.0).max_w(240.0).px(9.0).gap(6.0).center_y().radius(12.0)
        .fill(p.layer2).hover(p.hover).focus_inset(p)
        .menu_button(TRIGGER, |s: &mut App, tx| open(s, tx))
        .child(icon(if project.is_some() { &ic::FOLDER } else { &ic::MONITOR }, 14.0).color(p.icon_muted))
        .child(text(name.to_owned()).font(UI_MED).color(p.text).shrink().truncate())
        .child(icon(&ic::CHEVRON_DOWN, 12.0).color(p.icon_muted));
    Some(row().key("composer-project-row").w_full().pt(7.0).px(14.0).child(chip))
}

fn open(s: &mut App, tx: &mut Tx) {
    let session = match &*s.route {
        Route::Session { id, .. } => s.session(id).cloned(),
        _ => None,
    };
    let owner = session.as_ref().and_then(|i| s.project_for_session(i)).or_else(|| {
        matches!(&*s.route, Route::Draft(_)).then(|| s.draft_project()).flatten()
    }).filter(|p| p.id != "global").map(|p| p.directory.clone());
    let can_move = session.as_ref().is_none_or(|i| i.parent.is_none());
    let mut menu = Menu::new(t!("composer.project.move")).width(248.0).above()
        .group(t!("composer.project.move"));
    let mut destinations: Vec<_> = crate::projects::unique_projects(s).into_iter()
        .filter(|p| p.id != "global" && !crate::start_location::is_this_computer_project(s, p))
        .map(|p| (p.directory.clone(), p.name.clone()))
        .collect();
    destinations.push((String::new(), t!("server.thisComputer").into()));
    for (index, (dir, name)) in destinations.iter().enumerate() {
        let current = if dir.is_empty() { owner.is_none() } else { owner.as_deref() == Some(dir.as_str()) };
        menu = menu.item(Item::new(format!("project:{index}"), name.clone()).checked(current).enabled(can_move && !current));
    }
    menu = menu
        .item(Item::new("new-project", t!("composer.project.new")).icon(&ic::FOLDER_ADD_LEFT))
        .separator()
        .item(Item::new("new-session", t!("command.session.new")).icon(&ic::PLUS))
        .item(Item::new("new-tab", t!("composer.project.newTab")).icon(&ic::OUTLINE_COPY))
        .separator()
        .item(Item::new("project-settings", t!("composer.project.settings")).icon(&ic::SETTINGS_GEAR));
    popup::open_drawn(s, menu, TRIGGER, tx, move |s: &mut App, picked, tx| {
        match picked {
            Some("new-project") => s.open_project_dialog(tx),
            Some("new-tab") => s.open_composer_in_new_tab(tx),
            Some("new-session") => {
                let directory = owner.as_deref().map(str::to_owned).map(Ok)
                    .unwrap_or_else(|| crate::start_location::this_computer_directory(s));
                match directory {
                    Ok(directory) => s.new_session_in(&directory, tx),
                    Err(error) => crate::status_toast::fail(s, t!("common.requestFailed"), error),
                }
            }
            Some("project-settings") => {
                if let Some(dir) = &owner {
                    s.edit_project(dir, tx);
                } else {
                    s.open_settings_page(crate::settings::pages::Page::Projects, tx);
                }
            }
            Some(action) => {
                let Some((dir, _)) = action.strip_prefix("project:").and_then(|n| n.parse::<usize>().ok())
                    .and_then(|i| destinations.get(i)) else { return };
                let directory = if dir.is_empty() { crate::start_location::this_computer_directory(s) } else { Ok(dir.clone()) };
                match directory {
                    Ok(directory) => {
                        if let Some(session) = &session {
                            super::super::location_card::move_to_directory(s, &session.id, &directory);
                        } else {
                            s.set_draft_dir(directory);
                            tx.settle();
                        }
                    }
                    Err(error) => crate::status_toast::fail(s, t!("common.requestFailed"), error),
                }
            }
            None => {}
        }
    });
}
