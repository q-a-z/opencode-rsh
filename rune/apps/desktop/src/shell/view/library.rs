use super::*;
use crate::shell::nav::route::LibraryPage;

pub(crate) mod artifacts;

pub(crate) fn open(s: &mut App, page: LibraryPage, tx: &mut Tx) {
    s.close_settings();
    let artifact_project = if page == LibraryPage::Artifacts {
        s.current_tab()
            .and_then(|id| s.tab(&id))
            .and_then(|tab| s.project_at(&tab.directory))
            .filter(|project| project.id != "global")
            .map(|project| std::path::PathBuf::from(&project.directory))
    } else {
        None
    };
    if let Some(tab) = s.current_tab() {
        *s.gestures.home_return_tab = Some(tab);
    }
    *s.route = Route::Library(page);
    match page {
        LibraryPage::Memories | LibraryPage::MemorySettings | LibraryPage::MemoryDreaming => { crate::plugin_host::dormant::wake_settings(s); }
        LibraryPage::Artifacts => artifacts::open(s, artifact_project),
    }
    tx.instant();
}

pub(crate) fn page(s: &App, p: &Pal, page: LibraryPage, width: f32) -> El {
    let memory = matches!(page, LibraryPage::Memories | LibraryPage::MemorySettings | LibraryPage::MemoryDreaming);
    let (title, body) = match page {
        LibraryPage::Memories | LibraryPage::MemorySettings | LibraryPage::MemoryDreaming => (
            "Memories",
            crate::plugin_host::settings_page(s, p, match page {
                LibraryPage::Memories => "rsh-memory-graph",
                LibraryPage::MemorySettings => "rsh-memory-settings",
                LibraryPage::MemoryDreaming => "rsh-memory-dreaming",
                LibraryPage::Artifacts => unreachable!(),
            }, (width > 48.0).then_some(width - 48.0))
                .map_or_else(|| text("Loading memories…").font(UI).color(p.muted), |(_, _, body)| body),
        ),
        LibraryPage::Artifacts => ("Artifacts", artifacts::view(s, p)),
    };
    let content = match page {
        LibraryPage::Memories | LibraryPage::MemorySettings | LibraryPage::MemoryDreaming => opencode_ui::scroller::scroller("library-scroll")
            .build::<App>(p, col().grow(1.0).min_h(0.0).w_full(), col().w_full().px(24.0).pb(24.0).child(body)),
        LibraryPage::Artifacts => col().w_full().grow(1.0).min_h(0.0).px(24.0).pb(24.0).child(body),
    };
    col().key(match page {
        LibraryPage::Memories | LibraryPage::MemorySettings | LibraryPage::MemoryDreaming => "workspace-memories",
        LibraryPage::Artifacts => "workspace-artifacts",
    }).w_full().h_full().min_h(0.0)
        .child(row().w_full().h(48.0).px(24.0).center_y().child(text(title).font(H2).color(p.text)))
        .children(memory.then(|| memory_tabs(p, page)))
        .child(content)
}

fn memory_tabs(p: &Pal, selected: LibraryPage) -> El {
    [(LibraryPage::Memories, "Graph"), (LibraryPage::MemorySettings, "Settings"), (LibraryPage::MemoryDreaming, "Dreaming")]
        .into_iter()
        .fold(row().w_full().px(24.0).py(8.0).gap(8.0), |tabs, (page, label)| {
            let active = page == selected;
            tabs.child(row().key(format!("memories-tab-{label}")).role("tab").label(label)
                .focusable(true).h(28.0).px(12.0).radius(6.0)
                .fill(if active { p.layer3 } else { p.layer1 })
                .hover(p.hover).center_y()
                .on_press_tx(move |s: &mut App, tx| open(s, page, tx))
                .child(text(label).font(UI).color(if active { p.text } else { p.muted })))
        })
}
