//! Decode server event stream lines into client events.

use super::*;

/// One line of the event stream as the app hears it: a `data:` line's event, or nothing for a
/// heartbeat, a comment or a line it can't read.
pub(super) fn event_line(line: &str) -> Option<Incoming> {
    let data = line.strip_prefix("data:")?;
    let mut v = serde_json::from_str::<Value>(data.trim()).ok()?;
    let ty = v["type"].as_str().unwrap_or("").to_owned();
    if ty.is_empty() || ty == "server.heartbeat" {
        return None;
    }
    let mut data = v["data"].take();
    // Compaction and notice events keep `eventID`; execution events use `executionEventID` for sound dedup.
    if let Some(id) = v["id"].as_str() {
        if ty.starts_with("session.compaction.") || crate::model::is_notice_event(&ty) { data["eventID"] = id.into(); }
        else if ty.starts_with("session.execution.") { data["executionEventID"] = id.into(); }
    }
    // When a request was asked, for the inbox's waiting age.
    if ty.starts_with("session.execution.") || matches!(ty.as_str(), "session.created" | "permission.asked" | "form.created" | "session.archived") {
        data["eventCreated"] = v["created"].clone();
    }
    // The location an event is about (a branch change's folder, the location `location.shutdown`
    // evicted, a location-scoped catalog update).
    let location = v["location"].take();
    if !location.is_null() && (data.is_object() || data.is_null()) {
        data["eventLocation"] = location;
    }
    Some(Incoming::Event { ty, data })
}
