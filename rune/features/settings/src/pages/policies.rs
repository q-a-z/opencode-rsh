use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use opencode_ui::widgets;
use rune::{El, col, text};
use rune_kit::ButtonVariant;

use super::{Page, header, page_with, project};
use crate::host::SettingsHost;
use crate::{list, setting, switch};

fn toggle_auto_accept(s: &mut dyn SettingsHost) {
    s.set_auto_accept(!s.settings().auto_accept);
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let rows = super::rows(
        s,
        p,
        12.0,
        vec![(
            "settings-auto-accept-permissions",
            setting(
                p,
                "settings-auto-accept-permissions",
                "Automatically approve permission requests",
                "Applies to all projects unless a project overrides it. Changes here take effect immediately.",
                switch(p, "auto-accept-switch", s.settings().auto_accept)
                    .on_press(|s: &mut H| toggle_auto_accept(s)),
            ),
        )],
    );
    let general = list(p, "settings-policy-defaults-list", rows);
    let mut project_rows = Vec::new();
    for (id, on) in &s.settings().project_auto_accept {
        let project = s.projects().iter().find(|project| &project.id == id);
        let name = project.map_or(id.as_str(), |project| project.name.as_str());
        let control = if let Some(project) = project {
            let directory = project.directory.clone();
            widgets::button("Project settings", ButtonVariant::Neutral)
                .on_press_tx(move |s: &mut H, tx| {
                    super::open_page(
                        s,
                        Page::Project(directory.clone(), project::Tab::General),
                        tx,
                    )
                })
                .build(opencode_ui::palette::kit(p))
        } else {
            text("Project unavailable").color(p.muted).into()
        };
        project_rows.push((
            id.as_str(),
            setting(
                p,
                &format!("settings-policy-project-{id}"),
                name,
                if *on {
                    "Automatically approve: On"
                } else {
                    "Automatically approve: Off"
                },
                control,
            ),
        ));
    }
    let body = col()
        .w_full()
        .gap(10.0)
        .child(general)
        .children((!project_rows.is_empty()).then(|| {
            super::section(
                p,
                "settings-policy-projects",
                Some("Project overrides"),
                list(
                    p,
                    "settings-policy-projects-list",
                    super::rows(s, p, 12.0, project_rows),
                ),
            )
        }))
        .children(s.plugin_sections_for_page(p, "policies"));
    page_with(
        p,
        "settings-policies-page",
        header(
            p,
            "Policies & approvals",
            "Review agent tool rules and approval behavior.",
        ),
        body,
        true,
    )
}
