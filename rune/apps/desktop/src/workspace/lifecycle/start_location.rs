//! Where Ctrl+N and New session open a draft (Settings › New sessions start in): the project on
//! screen in its default worktree, a new worktree or wherever its last session started, or the
//! folder the server was started in. A server's folder is its default location
//! (`GET /api/location` with no directory, `packages/server/src/location.ts`), read when its
//! stream opens and again after it comes back.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use opencode_kit::client::Request;
use opencode_kit::model::LocationInfo;
use opencode_kit::servers::ServerKey;

use crate::settings::{StartIn, Worktree};
use crate::{App, Source};

/// Each server's default directory, once it has said, plus which servers have already triggered
/// the one-shot empty-model catalog refresh on initial `DefaultDirectory`.
#[derive(Default)]
pub struct ServerDirectories {
    locations: HashMap<ServerKey, LocationInfo>,
    refreshed_empty: HashSet<ServerKey>,
}

pub(crate) static SERVER_DIRECTORIES: opencode_kernel::Slot<ServerDirectories> = opencode_kernel::Slot::new();

/// Asks the server the turn works against for its default directory.
pub(crate) fn ask(s: &App) {
    if let Source::Live { requests: Some(r), .. } = &*s.source {
        r.send(Request::DefaultDirectory).ok();
    }
}

pub(crate) fn answered(s: &mut App, location: LocationInfo) {
    let directory = location.directory.clone();
    if directory.is_empty() {
        return;
    }
    let server = crate::servers::runtime::current();
    let unassigned = location.project_id == "global";
    let prev = s.kernel.slots.get_mut(&SERVER_DIRECTORIES).locations.insert(server.clone(), location);
    // Only backfill drafts on this server that defaulted to `$HOME` before this server's first
    // `DefaultDirectory` reply arrived; never rewrite another server's drafts or an intentional
    // `$HOME` draft picked after initial connect.
    if prev.is_none() && s.projects.is_empty() && crate::arg("--directory").is_none()
        && (unassigned || !crate::view::sidebar::projects::enabled(s))
    {
        let home = (*s.home).clone();
        if *s.default_dir == home && !s.tabs.iter().any(|t| t.server != server) {
            *s.default_dir = directory.clone();
        }
        let mut updated = false;
        for tab in s.tabs.iter_mut() {
            if tab.server == server && tab.is_draft() && tab.directory == home {
                tab.directory.clone_from(&directory);
                updated = true;
            }
        }
        if updated {
            s.save_tabs();
        }
    }
    // Retry empty model catalogs at most once per server on initial `DefaultDirectory` so a server
    // with zero configured models does not fire four catalog GETs on every reconnect.
    if s.composer_ext.pickers.models.is_empty()
        && s.kernel.slots.get_mut(&SERVER_DIRECTORIES).refreshed_empty.insert(server)
    {
        crate::connect::picker_reads::refresh(s);
    }
}

/// The default directory of the server the turn works against.
pub(crate) fn server_directory(s: &App) -> Option<&str> {
    server_location(s).map(|location| location.directory.as_str())
}

fn server_location(s: &App) -> Option<&LocationInfo> {
    s.kernel.slots.get(&SERVER_DIRECTORIES).locations.get(&crate::servers::runtime::current())
}

pub(crate) fn composer_capabilities(s: &App) -> Option<bool> {
    server_location(s)?.rsh_composer
}

pub(crate) fn supports_sampling_profiles(s: &App) -> bool {
    !s.live() || server_location(s).is_some_and(|location| location.sampling_profiles)
}
pub(crate) fn supports_external_instruction_filter(s: &App) -> bool {
    !s.live() || server_location(s).is_some_and(|location| location.ignore_external_instructions)
}

pub(crate) fn supports_turn_output_budget(s: &App) -> bool {
    !s.live() || server_location(s).is_some_and(|location| location.turn_output_budget)
}

/// A session without a project owns one working directory under the user's app data.
pub(crate) fn this_computer_directory(s: &App) -> Result<String, String> {
    #[cfg(target_arch = "wasm32")]
    {
        return server_directory(s).map(str::to_owned).ok_or_else(|| "No server directory is available".to_owned());
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let root = Path::new(s.home.as_str()).join(".opencode-rsh/workspace");
        std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
        for _ in 0..4 {
            let mut bytes = [0_u8; 16];
            getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            let directory = root.join(uuid::Uuid::from_bytes(bytes).to_string());
            match std::fs::create_dir(&directory) {
                Ok(()) => return Ok(directory.to_string_lossy().into_owned()),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error.to_string()),
            }
        }
        Err("Could not allocate a unique workspace directory".to_owned())
    }
}

pub(crate) fn is_this_computer_directory(s: &App, directory: &str) -> bool {
    let root = Path::new(s.home.as_str()).join(".opencode-rsh/workspace");
    Path::new(directory)
        .strip_prefix(root)
        .ok()
        .and_then(|suffix| {
            let mut parts = suffix.components();
            let first = parts.next()?;
            (uuid::Uuid::parse_str(&first.as_os_str().to_string_lossy()).is_ok()
                && parts.all(|part| matches!(part, std::path::Component::Normal(_))))
            .then_some(())
        })
        .is_some()
}

pub(crate) fn is_this_computer_project(s: &App, project: &opencode_kit::model::Project) -> bool {
    if is_this_computer_directory(s, &project.directory) {
        return true;
    }
    let directory = Path::new(&project.directory);
    directory.file_name().is_some_and(|name| name == "Default Project")
        || project.directory == *s.home
        || (!s.settings.default_project_directory.is_empty()
            && project.directory == s.settings.default_project_directory)
}

pub(crate) fn is_this_computer_location(s: &App, directory: &str) -> bool {
    is_this_computer_directory(s, directory)
        || s.projects.iter().any(|project| {
            is_this_computer_project(s, project)
                && Path::new(directory).starts_with(Path::new(&project.directory))
        })
}

/// The folder a new draft opens in, given the one the page is on (`here`): the server's default
/// directory, or the page's project in its main checkout unless the draft goes to a new or last
/// used worktree (`App::apply_default_destination`). Before the server has said where it
/// started, Default directory falls back to the page's folder and asks.
pub(crate) fn resolve(s: &App, here: Option<String>) -> Option<String> {
    match s.settings.start_in {
        StartIn::Directory => match server_directory(s) {
            Some(dir) => Some(dir.to_owned()),
            None => {
                ask(s);
                here
            }
        },
        StartIn::Project => {
            let picked = match s.settings.worktree {
                Worktree::Default => here.map(|dir| s.project_at(&dir).map_or(dir, |p| p.directory.clone())),
                Worktree::New | Worktree::LastUsed => here,
            };
            picked.or_else(|| match server_directory(s) {
                Some(dir) => Some(dir.to_owned()),
                None => {
                    ask(s);
                    None
                }
            })
        }
    }
}
