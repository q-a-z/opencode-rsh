//! The Element sidebar: pinned sessions, project folders, and sessions without a project.

use std::collections::{HashMap, HashSet};

use super::{recent, recent_view, rows, *};
use crate::session_menu::preferences;

pub(crate) fn enabled(s: &App) -> bool {
    match s.tab_layout() {
        crate::layout_state::TabLayout::Inbox => {
            s.settings.sidebar_organize.effective() == crate::settings::Organize::Customize
        }
        crate::layout_state::TabLayout::Vertical => {
            s.settings.sidebar_organize.effective() == crate::settings::Organize::List
                || s.settings.sidebar_organize == crate::settings::Organize::Projects
        }
        _ => false,
    }
}

struct Sessions<'a> {
    pinned: Vec<&'a SessionInfo>,
    projects: Vec<(&'a model::Project, Vec<&'a SessionInfo>)>,
    unassigned: Vec<&'a SessionInfo>,
}

fn sessions(s: &App) -> Sessions<'_> {
    let server = crate::servers::runtime::active(s);
    let visible = |i: &&SessionInfo| {
        i.parent.is_none()
            && i.archived.is_none()
            && !crate::view::is_automation(&i.title)
            && !preferences::hidden(server, &i.id)
    };
    let pinned: Vec<_> = crate::tabs::pins::state(s)
        .doc
        .refs()
        .filter(|pin| pin.server == *server)
        .filter_map(|pin| s.session(&pin.session_id))
        .filter(visible)
        .collect();
    let pinned_ids: HashSet<_> = pinned.iter().map(|i| i.id.as_str()).collect();
    let mut latest: Vec<_> = s
        .sessions
        .iter()
        .filter(visible)
        .filter(|i| !pinned_ids.contains(i.id.as_str()))
        .collect();
    latest.sort_by_key(|i| (std::cmp::Reverse(s.recent_page.time(i)), &i.id));

    let projects: Vec<_> = s
        .used_projects()
        .into_iter()
        .filter(|p| p.id != "global")
        .collect();
    let open: HashSet<_> = projects.iter().map(|p| p.id.as_str()).collect();
    let mut grouped: HashMap<&str, Vec<&SessionInfo>> = HashMap::new();
    let mut unassigned = Vec::new();
    for session in latest {
        match s.project_for_session(session).filter(|p| p.id != "global") {
            Some(project) if open.contains(project.id.as_str()) => {
                grouped.entry(&project.id).or_default().push(session);
            }
            Some(_) => unassigned.push(session),
            None => unassigned.push(session),
        }
    }

    Sessions {
        pinned,
        projects: projects
            .into_iter()
            .map(|project| {
                let rows = grouped.remove(project.id.as_str()).unwrap_or_default();
                (project, rows)
            })
            .collect(),
        unassigned,
    }
}

fn project_key(s: &App, project: &model::Project) -> String {
    format!(
        "folder:{}:{}",
        crate::servers::runtime::active(s).as_str(),
        project.directory
    )
}

fn collapsed(s: &App, key: &str) -> bool {
    recent_view::current(s).collapsed.iter().any(|k| k == key)
}

pub(crate) fn visible_uids(s: &App) -> Vec<String> {
    let Sessions {
        pinned,
        projects,
        unassigned,
    } = sessions(s);
    let server = crate::servers::runtime::active(s);
    pinned
        .into_iter()
        .chain(
            projects
                .into_iter()
                .filter(|(p, _)| !collapsed(s, &project_key(s, p)))
                .flat_map(|(_, rows)| rows),
        )
        .chain(unassigned)
        .flat_map(|session| {
            std::iter::once(crate::tabs::session_uid(server, &session.id))
                .chain(aliases(s, server, &session.id).map(|id| id.to_owned()))
        })
        .chain(recent::draft_tabs(s).into_iter().map(|tab| tab.uid()))
        .collect()
}

pub(super) fn view(s: &App, p: &Pal) -> El {
    let Sessions {
        pinned,
        projects,
        unassigned,
    } = sessions(s);
    let drafts = recent::draft_tabs(s);
    let mut content = col().key("project-sidebar-list").w_full().gap(8.0);
    if !pinned.is_empty() {
        content = content.child(section(
            s,
            p,
            "pinned-sessions",
            t!("sidebar.recent.pinned"),
            &pinned,
        ));
    }
    // The Projects header's folder-add action uses the same server-aware picker as
    // HomeProjectsPanel (packages/app/src/home/projects/view.tsx).
    let add_project = crate::view::home::projects::icon_button(
        p,
        "sidebar-new-project",
        t!("composer.project.new"),
        &ic::FOLDER_ADD_LEFT,
        false,
    )
    .size(28.0, 28.0)
    .focus_inset(p)
    .help(t!("composer.project.new"))
    .on_press_tx(crate::view::home::projects::add_project);
    content = content.child(
        row()
            .key("sidebar-projects-header")
            .w_full()
            .h(28.0)
            .pr(4.0)
            .center_y()
            .child(
                rows::section_title(p, "sidebar-projects-title", t!("home.projects"))
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .child(add_project),
    );
    for (project, rows) in projects {
        let key = project_key(s, project);
        let folded = collapsed(s, &key);
        let active = folded
            && rows.iter().any(|session| {
                s.active_session_id()
                    .is_some_and(|id| s.root_of(id) == session.id)
                    || matches!(s.tab_status(&session.id), Some(crate::TabStatus::Busy))
            });
        let unread = folded
            && rows.iter().any(|session| {
                session.unread()
                    || crate::session_menu::unread::manual(
                        s,
                        crate::servers::runtime::active(s),
                        &session.id,
                    )
                    || matches!(
                        s.tab_status(&session.id),
                        Some(crate::TabStatus::Unread | crate::TabStatus::Failed)
                    )
            });
        content = content.child(
            col()
                .key(format!("section-{key}"))
                .w_full()
                .gap(0.0)
                .child(folder(p, project, &key, folded, active, unread))
                .children((!folded).then(|| session_rows(s, p, &rows))),
        );
    }
    content = content.child(section(
        s,
        p,
        "this-computer-sessions",
        t!("server.thisComputer"),
        &unassigned,
    ));
    if !drafts.is_empty() {
        content = content.child(recent::drafts_section(s, p, &drafts, false));
    }
    let viewport = col().grow(1.0).shrink().min_h(0.0);
    let scroll = session_view::scroller::scroller("project-sidebar-scroll")
        .build::<App>(p, viewport, content);
    col()
        .key("project-sidebar")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(scroll)
}

fn section(s: &App, p: &Pal, key: &str, title: &str, sessions: &[&SessionInfo]) -> El {
    col()
        .key(key.to_owned())
        .role("group")
        .label(title.to_owned())
        .w_full()
        .gap(2.0)
        .child(rows::section_title(p, &format!("{key}-title"), title))
        .child(session_rows(s, p, sessions))
}

fn session_rows(s: &App, p: &Pal, sessions: &[&SessionInfo]) -> El {
    let server = crate::servers::runtime::active(s);
    let active_tab = s.current_tab();
    col().w_full().children(sessions.iter().flat_map(|session| {
        let current = !s.settings_open()
            && s.active_session_id()
                .is_some_and(|id| s.root_of(id) == session.id);
        let render = |key, active| {
            rows::session_row(
                s,
                p,
                key,
                rows::SessionRow {
                    server,
                    session,
                    active,
                    open_tab: false,
                label: Some(rows::session_age(s, session)),
                    depth: 0,
                    project: None,
                    project_tree: true,
                compact: true,
                },
            )
        };
        let base_active = current
            && active_tab
                .as_deref()
                .is_none_or(|id| id == crate::tabs::session_uid(server, &session.id));
        let mut rendered = vec![render(
            format!("sidebar-session-{}", session.id),
            base_active,
        )];
        for alias in aliases(s, server, &session.id) {
            let select_id = alias.to_owned();
            let close_id = select_id.clone();
            let close = el()
                .key("close")
                .role("button")
                .label_static(t!("common.closeTab"))
                .size(22.0, 22.0)
                .center()
                .radius(5.0)
                .hover(p.hover)
                .focus_inset(p)
                .on_press_tx(move |s: &mut App, tx| s.close_tab(&close_id, tx))
                .child(icon(&ic::CLOSE, 12.0).color(p.faint));
            rendered.push(
                row()
                    .key(format!("sidebar-{alias}"))
                    .w_full()
                    .center_y()
                    .child(
                        render(
                            format!("entry-{alias}"),
                            current && active_tab.as_deref() == Some(alias),
                        )
                        .grow(1.0)
                        .shrink()
                        .on_press_tx(move |s: &mut App, tx| s.select_tab(&select_id, tx)),
                    )
                    .child(close),
            );
        }
        rendered
    }))
}

fn aliases<'a>(
    s: &'a App,
    server: &'a opencode_kit::servers::ServerKey,
    id: &'a str,
) -> impl Iterator<Item = &'a str> {
    s.tabs
        .iter()
        .filter(|tab| tab.is(server, id))
        .filter_map(|tab| tab.alias.as_deref())
}

fn folder(
    p: &Pal,
    project: &model::Project,
    key: &str,
    folded: bool,
    active: bool,
    unread: bool,
) -> El {
    let toggle = key.to_owned();
    let id = project.id.clone();
    let menu_dir = project.directory.clone();
    let new_dir = menu_dir.clone();
    let header = row()
        .key("toggle")
        .role("button")
        .label(project.name.clone())
        .expanded(!folded)
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h(26.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(6.0)
        .focus_inset(p)
        .on_press_tx(move |s: &mut App, tx: &mut Tx| {
            recent_view::toggle_collapsed(s, &toggle);
            tx.instant();
        })
        .on_secondary_press(move |s: &mut App, press, tx| {
            crate::view::home::projects::open_sidebar_project_menu(s, &id, &menu_dir, press, tx);
        })
        .child(icon(&ic::FOLDER, 16.0).color(p.icon_muted))
        .child(
            text(project.name.clone())
                .font(rows::PROJECT)
                .color(p.muted)
                .shrink()
                .truncate()
                .dir(rune::Direction::Auto),
        );
    let create = crate::view::home::projects::icon_button(
        p,
        &format!("{key}-new"),
        t!("project.browse.newSession"),
        &ic::EDIT,
        false,
    )
    .on_press_tx(move |s: &mut App, tx: &mut Tx| s.new_session_in(&new_dir, tx))
    .group_opacity(0.0, 1.0);
    let mut folder = row()
        .key(format!("head-{key}"))
        .w_full()
        .pr(4.0)
        .center_y()
        .radius(6.0)
        .hover_group()
        .child(header);
    if active {
        folder = folder.child(
            el().key("active")
                .size(9.0, 9.0)
                .radius(5.0)
                .border(1.5, p.bg_accent),
        );
    }
    if unread {
        folder = folder.child(
            el().key("unread")
                .size(6.0, 6.0)
                .radius(3.0)
                .fill(p.bg_accent),
        );
    }
    folder.child(create)
}
