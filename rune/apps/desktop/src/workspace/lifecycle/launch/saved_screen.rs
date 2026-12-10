//! Deferred persistence of the first screen snapshot.

use super::*;

/// Writes the saved first screen once it's due (`SavedWrite`): what the server lists now, for
/// the next launch's first frame.
pub(super) fn saved_write(s: &mut App) {
    let SavedWrite::Owed { at } = s.launch.saved_write else { return };
    // The timer's wake may come a moment early.
    if *s.clock + 0.05 < at {
        return;
    }
    s.launch.saved_write = SavedWrite::Idle;
    saved_list::save(s);
    saved_catalog::save(s);
    saved_gutters::save(s);
}

