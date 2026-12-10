//! Prompt direction and interruption markers for timeline rows.

use super::*;

/// An abort or interruption, which Desktop doesn't report as an error: the turn's tail says
/// Interrupted instead (`tail::turn_tail`).
pub fn interrupted(kind: &str) -> bool {
    let k = kind.to_lowercase();
    k.contains("abort") || k.contains("interrupt")
}

/// The direction of the prompt message `mi` answers (the last prompt at or before it), which its
/// reply reads in until its own words arrive.
pub(super) fn prompt_dir(t: &Transcript, mi: usize) -> Option<rune::Direction> {
    let upto = (mi + 1).min(t.messages.len());
    t.messages[..upto].iter().rev().find_map(|m| match m {
        Message::User { text, .. } => Some(rune::Direction::of(text)),
        _ => None,
    })?
}
