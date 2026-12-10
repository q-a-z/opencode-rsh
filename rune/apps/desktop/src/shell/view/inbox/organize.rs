//! Project grouping and focus order for the Inbox.

use std::collections::HashMap;

use super::{App, Folds, Group, InboxUi, Line, Order, WorkingPlacement, items, model};

pub(super) fn organize_recent(s: &App) -> bool {
    s.settings.sidebar_organize.effective() == crate::settings::Organize::Customize
}

pub(super) fn recent_project<'a>(s: &'a App, order: &Order, at: usize) -> Option<&'a model::Project> {
    s.inbox_entry_of(&order.rows[at]).and_then(|entry| entry.project).filter(|project| project.id != "global")
}

pub(super) fn recent_projects(s: &App, order: &Order, rows: &[usize]) -> Vec<Vec<usize>> {
    let mut group_at = HashMap::new();
    let mut groups = Vec::<Vec<usize>>::new();
    for &at in rows {
        let project = recent_project(s, order, at).map(|p| (&order.rows[at].server, p.id.as_str()));
        let group = *group_at.entry(project).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[group].push(at);
    }
    groups
}

pub(crate) fn visible_card_keys(s: &App, order: &Order, ui: InboxUi, drafts: &[String]) -> Vec<String> {
    let rows = items(s, order, ui, drafts.len());
    let mut keys: Vec<_> = rows.iter().filter_map(|line| match line {
        Line::Card { .. } | Line::Draft { .. } => Some(line.element_key(order, drafts)),
        _ => None,
    }).collect();
    if ui.working_placement == WorkingPlacement::Shelf {
        keys.extend(order.shows(Group::Working, Folds::from(ui)).into_iter().map(|at| order.rows[at].key.clone()));
    }
    keys
}
