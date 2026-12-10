//! Project sessions across the main panel when its sidebar is folded.

use super::*;
use crate::session_menu::{Spot, Target};
use crate::session_menu::preferences;

static PIN: Icon = Icon {
    name: "collapsed-session-pin",
    view: 16.0,
    body: r#"<path d="M5 2.5h6l-1 4 2 2v1H4v-1l2-2-1-4ZM8 9.5v4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// A session's project is its persisted owner, including a worktree of that project. Sessions
/// without one share the This computer scope. Child sessions stay under their parent in the
/// session page instead of becoming another top-level tab.
fn project_sessions<'a>(s: &'a App, active: &str) -> Vec<&'a SessionInfo> {
    let Some(open) = s.session(active) else {
        return Vec::new();
    };
    let project = s.project_for_session(open).map(|p| p.id.as_str());
    let server = crate::servers::runtime::active(s);
    let mut sessions: Vec<_> = s
        .sessions
        .iter()
        .filter(|info| {
            info.parent.is_none()
                && info.archived.is_none()
                && !is_automation(&info.title)
                && !preferences::hidden(server, &info.id)
                && s.project_for_session(info).map(|p| p.id.as_str()) == project
        })
        .collect();
    let pins = &s.project_state.recent.pins;
    sessions.sort_by_key(|info| {
        let key = crate::view::sidebar::state::key(server.as_str(), &info.id);
        (pins.iter().position(|pin| pin == &key).unwrap_or(usize::MAX), std::cmp::Reverse(s.recent_page.time(info)), &info.id)
    });
    sessions
}

/// The collapsed sidebar's session tabs. The existing tab store remains untouched: it tracks
/// opened tabs across layouts, while this strip is the current project's full session list.
pub(super) fn bar(s: &App, p: &Pal) -> Option<El> {
    if *s.sidebar_open || !s.shows_sidebar() || s.settings_open() || s.narrow() {
        return None;
    }
    let Route::Session { id, .. } = &*s.route else {
        return None;
    };
    let sessions = project_sessions(s, id);
    if sessions.is_empty() {
        return None;
    }
    let active = s.root_of(id);
    let server = crate::servers::runtime::active(s);
    let tabs = sessions.into_iter().map(|info| {
        let session = info.id.clone();
        let title = title_of(info);
        let selected = active == session;
        let pin_key = crate::view::sidebar::state::key(server.as_str(), &session);
        let pinned = s.project_state.recent.pins.contains(&pin_key);
        let target = Target::on(server, &session, Spot::Row);
        let mark = s.tab_status(&session).map(|status| {
            let color = match status {
                TabStatus::Busy => p.info,
                TabStatus::Attention => p.warning,
                TabStatus::Unread => p.bg_accent,
                TabStatus::Failed => p.danger,
            };
            el().key("status").size(6.0, 6.0).radius(3.0).fill(color)
        });
        col()
            .key(format!("collapsed-session-{session}"))
            .role("tab")
            .label(title.clone())
            .help(title.clone())
            .focus_selected(selected)
            .h(41.0)
            .max_w(220.0)
            .focus_inset(p)
            .on_press_tx(move |s: &mut App, tx: &mut Tx| s.open(&session, tx))
            .on_secondary_press(move |s: &mut App, press, tx| {
                crate::session_menu::open_sidebar(s, target.clone(), press, tx);
            })
            .child(
                row()
                    .h(39.0)
                    .px(12.0)
                    .gap(6.0)
                    .center_y()
                    .radius(4.0)
                    .hover(if selected {
                        Color::TRANSPARENT
                    } else {
                        p.hover
                    })
                    .hover_motion(INSTANT, INSTANT)
                    .child(
                        text(title)
                            .font(TextStyle::new(13.0, if selected { 530.0 } else { 440.0 }))
                            .color(if selected { p.text } else { p.muted })
                            .truncate()
                            .min_w(0.0),
                    )
                    .children(pinned.then(|| {
                        icon(&PIN, 12.0)
                            .key("pin")
                            .color(p.icon_muted)
                            .label_static("Pinned session")
                    }))
                    .children(mark),
            )
            .child(
                el().w_full()
                    .h(2.0)
                    .fill(if selected { p.text } else { Color::TRANSPARENT }),
            )
    });
    let strip = el()
        .key("collapsed-project-tabs")
        .role("tablist")
        .label(opencode_i18n::t!("titlebar.tabs"))
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .scroll_x()
        .scroll_edge_fade(12.0)
        .child(
            row()
                .key("collapsed-project-tabs-list")
                .h(41.0)
                .gap(4.0)
                .center_y()
                .children(tabs),
        );
    Some(
        col()
            .key("collapsed-project-tabs-bar")
            .w_full()
            .h(42.0)
            .shrink()
            .child(
                row()
                    .w_full()
                    .h(41.0)
                    .pl(chrome().collapsed_slot() + 20.0)
                    .pr(56.0)
                    .center_y()
                    .child(strip),
            )
            .child(el().w_full().h(1.0).fill(p.border_muted)),
    )
}
