use super::{RowContent, entries, rows};
use crate::{TimelineHost, turns};
use opencode_kit::model::{Message, Part, Transcript};

/// Finds the projected block containing an exact recorded tool call.
pub fn tool_row<S: TimelineHost>(host: &S, transcript: &Transcript, message: &str, call: &str) -> Option<String> {
    let index = transcript.messages.iter().position(|entry| {
        matches!(entry, Message::Assistant(assistant) if assistant.id == message &&
            assistant.parts.iter().any(|part| matches!(part, Part::Tool { id, .. } if id == call)))
    })?;
    let projection = rows(host, transcript);
    let detail = host.timeline_detail();
    let script_diffs = host.full_codemode(&transcript.session);
    let flatten = host.flatten_code_mode();
    let matches = |step: &turns::Step<'_>| step.tool_ref().is_some_and(|tool| tool.id == call);
    for row in projection.iter() {
        let RowContent::Turn { start, end, live, block, .. } = row.content else { continue };
        if !(start..end).contains(&index) {
            continue;
        }
        let blocks = turns::fold_with_flags(&entries(&transcript.messages[start..end], &detail), live, &detail, script_diffs, flatten);
        let hit = match blocks.get(block)? {
            turns::Block::Group { steps, .. } | turns::Block::Calls { steps, .. }
            | turns::Block::Events { steps, .. } => steps.iter().any(matches),
            turns::Block::Subagent { step, .. } => matches(step),
            turns::Block::Question { id, .. } => *id == call,
            _ => false,
        };
        if hit {
            return Some(row.key.clone());
        }
    }
    None
}
