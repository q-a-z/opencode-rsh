//! First-launch draft under This computer.

use std::sync::atomic::{AtomicBool, Ordering};

use rune::Tx;

use crate::{App, Route};

/// Set once a window took the first launch's draft, so a reconnect doesn't again.
static FIRST_LAUNCH: AtomicBool = AtomicBool::new(false);

/// A new profile's first window opens a draft in its own workspace.
pub(super) fn first_launch(s: &mut App, tx: &mut Tx) {
    if !s.window.fresh || !s.persists() || *s.route != Route::Home || !s.tabs.is_empty() || !crate::servers::list().is_empty() {
        return;
    }
    if FIRST_LAUNCH.swap(true, Ordering::Relaxed) {
        return;
    }
    let Ok(directory) = crate::start_location::this_computer_directory(s) else { return };
    s.new_session_in(&directory, tx);
    s.composer.focused = true;
}
