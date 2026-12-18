use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

struct Fixture {
    root: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("rsh-memory-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).expect("scratch directory");
        Self { root }
    }

    fn worker(&self) -> Worker {
        self.worker_with_stderr(Stdio::inherit())
    }

    fn worker_with_stderr(&self, stderr: Stdio) -> Worker {
        let mut process = Command::new(env!("CARGO_BIN_EXE_opencode-rsh-memory"))
            .arg(&self.root)
            .arg(&self.root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(stderr)
            .spawn()
            .expect("start memory worker");
        let input = process.stdin.take();
        let output = BufReader::new(process.stdout.take().expect("worker stdout"));
        Worker {
            process,
            input,
            output,
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

struct Worker {
    process: Child,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
}

impl Worker {
    fn reply(&mut self, operation: &str, scope: &str, body: Value) -> Value {
        let input = self.input.as_mut().expect("worker stdin");
        writeln!(
            input,
            "{}",
            json!({"id":1,"op":operation,"scope":scope,"body":body})
        )
        .expect("write request");
        let mut line = String::new();
        self.output.read_line(&mut line).expect("read reply");
        serde_json::from_str(&line).expect("valid reply")
    }

    fn call(&mut self, operation: &str, scope: &str, body: Value) -> Value {
        let reply = self.reply(operation, scope, body);
        assert!(reply["error"].is_null(), "{reply}");
        reply["result"].clone()
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.input.take();
        let _ = self.process.wait();
    }
}

#[test]
fn first_graph_request_succeeds_after_previous_worker_releases_database() {
    let fixture = Fixture::new();
    let mut previous = fixture.worker();
    previous.call("action", "global", json!({"type":"add","text":"saved memory"}));

    let mut next = fixture.worker_with_stderr(Stdio::piped());
    let mut stderr = BufReader::new(next.process.stderr.take().expect("worker stderr"));
    let mut waiting = String::new();
    stderr.read_line(&mut waiting).expect("worker lock status");
    assert_eq!(waiting.trim(), "Graph Memories is waiting for its database lock");
    drop(previous);

    let graph = next.call("graph", "global", Value::Null);
    assert_eq!(graph["nodes"][0]["text"], "saved memory");
}

#[test]
fn recall_snapshots_survive_restart_and_cannot_be_restored_by_a_stale_writer_after_clear() {
    let fixture = Fixture::new();
    let query = json!({"session":"session","messages":["turn"]});
    let mut worker = fixture.worker();
    let initial = worker.call("recallSnapshots", "project:a", query.clone());
    let snapshot = json!({
        "session":"session","message":"turn","epoch":initial["epoch"],
        "value":{"text":"saved memory","nodeIDs":["source"]}
    });
    for scope in ["project:a", "project:b"] {
        assert_eq!(worker.call("saveRecallSnapshot", scope, snapshot.clone()), true);
    }
    drop(worker);
    let mut worker = fixture.worker();
    assert_eq!(worker.call("recallSnapshots", "project:a", query.clone())["entries"]["turn"]["text"], "saved memory");
    worker.call("clearScope", "project:a", Value::Null);
    assert_eq!(worker.call("recallSnapshots", "project:a", query.clone())["entries"], json!({}));
    assert_eq!(worker.call("saveRecallSnapshot", "project:a", snapshot), false);
    assert_eq!(worker.call("recallSnapshots", "project:b", query.clone())["entries"]["turn"]["text"], "saved memory");
    worker.call("clearScope", "global", Value::Null);
    assert_eq!(worker.call("recallSnapshots", "project:b", query)["entries"], json!({}));
}

#[test]
fn clear_scope_removes_only_selected_memories_and_all_removes_every_scope() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    for scope in ["global", "project:a", "project:b"] {
        worker.call("action", scope, json!({"type":"add","text":scope}));
        worker.call(
            "enqueue",
            scope,
            json!({"id":scope,"scope":scope,"sessionID":scope,"location":"local","text":"pending"}),
        );
    }
    let graph = worker.call("clearScope", "project:a", Value::Null);
    assert_eq!(graph["nodes"].as_array().unwrap().len(), 1); // Global is visible in a project.
    let all = worker.call("graph", "__all__", Value::Null);
    assert_eq!(all["nodes"].as_array().unwrap().len(), 2);
    let claim = worker.call("claim", "global", json!({"location":"local"}));
    assert_ne!(claim["id"], "project:a");
    worker.call("clearScope", "global", Value::Null);
    assert_eq!(
        worker.call("graph", "project:b", Value::Null)["nodes"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    worker.call("clearScope", "__all__", Value::Null);
    assert!(
        worker.call("graph", "__all__", Value::Null)["nodes"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        worker
            .call("claim", "global", json!({"location":"local"}))
            .is_null()
    );
    assert!(!worker.reply("clearScope", "invalid", Value::Null)["error"].is_null());
}

#[test]
fn legacy_import_is_idempotent_and_semantic_search_respects_scope() {
    let fixture = Fixture::new();
    std::fs::write(
        fixture.root.join("memory.json"),
        json!({"nodes":[{"id":"legacy","text":"old global note","created":1,"pinned":true}],"edges":[]}).to_string(),
    ).unwrap();
    let mut worker = fixture.worker();
    assert_eq!(
        worker.call("graph", "global", Value::Null)["nodes"][0]["id"],
        "legacy"
    );
    let left = worker.call(
        "action",
        "project:a",
        json!({"type":"add","text":"chamomile tea"}),
    );
    let right = worker.call(
        "action",
        "project:b",
        json!({"type":"add","text":"jasmine tea"}),
    );
    let id = |graph: &Value| graph["nodes"][1]["id"].as_str().unwrap().to_owned();
    for graph in [&left, &right] {
        worker.call(
            "index",
            "global",
            json!({"id":id(graph),"revision":1,"key":"fixture:2","vector":[1.0,0.0]}),
        );
    }
    let search = |worker: &mut Worker, scope| {
        worker.call(
            "search",
            scope,
            json!({"key":"fixture:2","text":"beverage","vector":[1.0,0.0]}),
        )
    };
    let result = search(&mut worker, "project:a");
    assert_eq!(result["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(result["nodes"][0]["id"], id(&left));
    assert!(
        search(&mut worker, "global")["nodes"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    drop(worker);

    let mut reopened = fixture.worker();
    let graph = reopened.call("graph", "project:a", Value::Null);
    assert_eq!(graph["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(graph["nodes"][0]["pinned"], true);
    assert_eq!(
        search(&mut reopened, "project:a")["nodes"][0]["id"],
        id(&left)
    );
}

#[test]
fn restarted_claim_and_duplicate_completion_create_one_graph() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    worker.call("enqueue","global",json!({"id":"turn-1","scope":"project:a","sessionID":"s1","location":"local","text":"source"}));
    assert_eq!(
        worker.call("claim", "global", json!({"location":"local"}))["id"],
        "turn-1"
    );
    drop(worker);

    let mut worker = fixture.worker();
    assert_eq!(
        worker.call("claim", "global", json!({"location":"local"}))["id"],
        "turn-1"
    );
    let result = json!({"id":"turn-1","response":json!({"facts":[{"text":"A fact"},{"text":"A second fact"}],
        "links":[{"from":0,"to":1,"relation":"supports"}]}).to_string()});
    worker.call("finish", "global", result.clone());
    worker.call("finish", "global", result);
    let graph = worker.call("graph", "project:a", Value::Null);
    assert_eq!(graph["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(graph["edges"][0]["relation"], "supports");
    assert!(
        worker
            .call("claim", "global", json!({"location":"local"}))
            .is_null()
    );
}

#[test]
fn extraction_batches_completed_turns_within_the_same_session_and_scope() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let turn = |id, session, scope| json!({"id":id,"sessionID":session,"scope":scope,"location":"local","text":id,"every":2});
    worker.call("enqueue", "global", turn("first", "session-a", "project:a"));
    worker.call(
        "enqueue",
        "global",
        turn("different-session", "session-b", "project:a"),
    );
    worker.call(
        "enqueue",
        "global",
        turn("different-project", "session-a", "project:b"),
    );
    assert!(
        worker
            .call("claim", "global", json!({"location":"local"}))
            .is_null()
    );
    worker.call(
        "enqueue",
        "global",
        turn("second", "session-a", "project:a"),
    );
    let job = worker.call("claim", "global", json!({"location":"local"}));
    assert_eq!(job["id"], "second");
    assert_eq!(
        serde_json::from_str::<Value>(job["text"].as_str().unwrap()).unwrap(),
        json!(["first", "second"])
    );
    assert!(
        worker
            .call("claim", "global", json!({"location":"local"}))
            .is_null()
    );
}

#[test]
fn graph_distinguishes_entities_from_facts_and_rebuilds_computed_links() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let a = worker.call(
        "action",
        "project:a",
        json!({"type":"add","text":"first topic"}),
    );
    let b = worker.call(
        "action",
        "project:a",
        json!({"type":"add","text":"second topic","kind":"decision"}),
    );
    let c = worker.call(
        "action",
        "project:a",
        json!({"type":"add","text":"topic name","kind":"entity"}),
    );
    let node_id = |graph: &Value, text| {
        graph["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["text"] == text)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let first = node_id(&a, "first topic");
    let second = node_id(&b, "second topic");
    let entity = node_id(&c, "topic name");
    for id in [&first, &second, &entity] {
        worker.call(
            "index",
            "global",
            json!({"id":id,"revision":1,"key":"fixture:2","vector":[1.0,0.0]}),
        );
    }
    let graph = worker.call(
        "action",
        "project:a",
        json!({"type":"link","from":first,"to":entity,"relation":"about"}),
    );
    assert_eq!(
        graph["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == entity)
            .unwrap()["kind"],
        "entity"
    );
    let links = graph["edges"].as_array().unwrap();
    assert_eq!(links.len(), 2);
    assert!(
        links
            .iter()
            .any(|edge| edge["relation"] == "similar" && edge["computed"] == true)
    );
    let edited = worker.call(
        "action",
        "project:a",
        json!({"type":"edit","id":first,"text":"edited topic"}),
    );
    assert_eq!(edited["edges"].as_array().unwrap().len(), 1);
    assert_eq!(edited["edges"][0]["relation"], "about");
}

#[test]
fn dreaming_survives_restart_and_merges_only_on_approval() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let scope = "project:a";
    for scope in [scope, scope, "project:b", "global"] {
        worker.call("action", scope, json!({"type":"add","text":"Same fact"}));
    }
    assert_eq!(worker.call("dreamDue", "global", Value::Null), json!([]));
    worker.call(
        "dreamConfigure",
        scope,
        json!({"settings":{"enabled":true,"intervalMinutes":0},"location":{"directory":"/tmp"}}),
    );
    assert_eq!(
        worker.call("dreamStart", scope, Value::Null)["state"],
        "running"
    );
    worker.call("dreamStep", scope, Value::Null);
    drop(worker);

    let mut worker = fixture.worker();
    assert_eq!(
        worker.call("dreamDue", "global", Value::Null),
        json!([scope])
    );
    worker.call("dreamStep", scope, Value::Null);
    let list = worker.call("dreamReview", scope, Value::Null);
    assert_eq!(list.as_array().unwrap().len(), 1);
    let proposal = &list[0];
    assert_eq!(proposal["kind"], "merge");
    assert_eq!(
        worker.call("dreamReview", "project:b", Value::Null),
        json!([])
    );
    assert_eq!(
        worker.call("graph", scope, Value::Null)["nodes"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    worker.call(
        "rememberRecall",
        scope,
        json!({"id":"session-a","nodeIDs":[proposal["b"]]}),
    );
    worker.call("dreamApply", scope, json!({"id":proposal["id"]}));
    assert_eq!(
        worker.call("graph", scope, Value::Null)["nodes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        worker.call("recalled", scope, json!({"id":"session-a"}))[0]["text"],
        "Same fact"
    );
    worker.call("dreamUndo", scope, json!({"id":proposal["id"]}));
    assert_eq!(
        worker.call("graph", scope, Value::Null)["nodes"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn dreaming_cancellation_invalidates_an_external_response_across_restart() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    for text in ["first fact", "related fact"] {
        worker.call("action", "global", json!({"type":"add","text":text}));
    }
    let graph = worker.call("graph", "global", Value::Null);
    for node in graph["nodes"].as_array().unwrap() {
        worker.call(
            "index",
            "global",
            json!({"id":node["id"],"revision":1,"key":"fixture:2","vector":[1.0,0.0]}),
        );
    }
    worker.call(
        "dreamConfigure",
        "global",
        json!({"settings":{"enabled":true,"intervalMinutes":0,
        "model":{"providerID":"fixture","modelID":"test"}},"location":{"directory":"/tmp"}}),
    );
    worker.call("dreamStart", "global", Value::Null);
    let job = worker.call("dreamStep", "global", Value::Null);
    assert!(job["token"].is_string());
    assert_eq!(worker.call("dreamAuthorize", "global", job.clone()), true);
    worker.call("dreamCancel", "global", Value::Null);
    drop(worker);
    let mut worker = fixture.worker();
    assert_eq!(worker.call("dreamFinish","global",json!({"job":job,"result":[{"candidate":0,"kind":"contradiction","explanation":"Conflict."}]})),false);
    assert_eq!(worker.call("dreamReview", "global", Value::Null), json!([]));
}

#[test]
fn dreaming_knowledge_requires_independent_sources_and_approval_before_recall() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let scope = "project:knowledge";
    for text in [
        "Project Atlas documents release decisions in ADRs",
        "Project Atlas records release decisions as ADRs",
    ] {
        worker.call("action", scope, json!({"type":"add","text":text}));
    }
    let graph = worker.call("graph", scope, Value::Null);
    let db = rusqlite::Connection::open(fixture.root.join("graph-memory.sqlite")).unwrap();
    for (index, node) in graph["nodes"].as_array().unwrap().iter().enumerate() {
        db.execute(
            "UPDATE nodes SET source=?2 WHERE id=?1",
            rusqlite::params![node["id"].as_str(), format!("session-{index}")],
        )
        .unwrap();
        worker.call(
            "index",
            scope,
            json!({"id":node["id"],"revision":1,"key":"fixture:2","vector":[1.0,0.0]}),
        );
    }
    worker.call(
        "dreamConfigure",
        scope,
        json!({"settings":{"enabled":true,"intervalMinutes":0,
        "model":{"providerID":"fixture","modelID":"test"}},"location":{"directory":"/tmp"}}),
    );
    worker.call("dreamStart", scope, Value::Null);
    let job = worker.call("dreamStep", scope, Value::Null);
    assert_eq!(job["candidates"].as_array().unwrap().len(), 1);
    worker.call(
        "dreamFinish",
        scope,
        json!({"job":job,"result":[{"candidate":0,"kind":"knowledge",
        "knowledgeType":"workflow","text":"Record Project Atlas release decisions in ADRs.",
        "explanation":"Both sessions describe the same release documentation practice."}]}),
    );
    let proposal = &worker.call("dreamReview", scope, Value::Null)[0];
    assert_eq!(proposal["kind"], "knowledge");
    assert_eq!(proposal["knowledgeType"], "workflow");
    assert_eq!(
        proposal["knowledge"],
        "Record Project Atlas release decisions in ADRs."
    );
    assert_eq!(
        worker.call(
            "dreamKnowledge",
            scope,
            json!({"text":"Atlas release decisions"})
        ),
        json!([])
    );
    worker.call("dreamApply", scope, json!({"id":proposal["id"]}));
    let recalled = worker.call(
        "dreamKnowledge",
        scope,
        json!({"text":"Atlas release decisions"}),
    );
    assert_eq!(
        recalled[0]["text"],
        "Record Project Atlas release decisions in ADRs."
    );
    assert_eq!(recalled[0]["sources"].as_array().unwrap().len(), 2);
    assert_eq!(
        worker.call(
            "dreamKnowledge",
            "project:other",
            json!({"text":"Atlas release decisions"})
        ),
        json!([])
    );
    db.execute(
        "UPDATE nodes SET revision=revision+1 WHERE id=?1",
        [graph["nodes"][0]["id"].as_str().unwrap()],
    )
    .unwrap();
    assert_eq!(
        worker.call(
            "dreamKnowledge",
            scope,
            json!({"text":"Atlas release decisions"})
        ),
        json!([])
    );
    worker.call("dreamUndo", scope, json!({"id":proposal["id"]}));
    assert_eq!(
        worker.call(
            "dreamKnowledge",
            scope,
            json!({"text":"Atlas release decisions"})
        ),
        json!([])
    );
}

#[test]
fn dreaming_rejects_knowledge_from_a_single_session() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let scope = "project:single-session";
    for text in [
        "Atlas uses ADRs for releases",
        "Atlas release decisions go in ADRs",
    ] {
        worker.call("action", scope, json!({"type":"add","text":text}));
    }
    let graph = worker.call("graph", scope, Value::Null);
    let db = rusqlite::Connection::open(fixture.root.join("graph-memory.sqlite")).unwrap();
    for node in graph["nodes"].as_array().unwrap() {
        db.execute(
            "UPDATE nodes SET source='one-session' WHERE id=?1",
            [node["id"].as_str().unwrap()],
        )
        .unwrap();
        worker.call(
            "index",
            scope,
            json!({"id":node["id"],"revision":1,"key":"fixture:2","vector":[1.0,0.0]}),
        );
    }
    worker.call(
        "dreamConfigure",
        scope,
        json!({"settings":{"enabled":true,"intervalMinutes":0,
        "model":{"providerID":"fixture","modelID":"test"}},"location":{"directory":"/tmp"}}),
    );
    worker.call("dreamStart", scope, Value::Null);
    let job = worker.call("dreamStep", scope, Value::Null);
    worker.call("dreamFinish", scope, json!({"job":job,"result":[{"candidate":0,"kind":"knowledge",
        "knowledgeType":"workflow","text":"Record Atlas release decisions in ADRs.","explanation":"Repeated practice."}]}));
    assert_eq!(worker.call("dreamReview", scope, Value::Null), json!([]));
}

#[test]
fn dreaming_commits_proposals_and_cursor_together_and_refuses_conflicting_undo() {
    let fixture = Fixture::new();
    let mut worker = fixture.worker();
    let scope = "project:a";
    for text in ["Same", "Same", "Neighbor"] {
        worker.call("action", scope, json!({"type":"add","text":text}));
    }
    worker.call(
        "dreamConfigure",
        scope,
        json!({"settings":{"enabled":true,"intervalMinutes":1},"location":{"directory":"/tmp"}}),
    );
    let db = rusqlite::Connection::open(fixture.root.join("graph-memory.sqlite")).unwrap();
    db.execute("UPDATE dream_runs SET due=0 WHERE scope=?1", [scope])
        .unwrap();
    assert_eq!(
        worker.call("dreamDue", "global", Value::Null),
        json!([scope])
    );
    let token = || {
        db.query_row(
            "SELECT token FROM dream_runs WHERE scope=?1",
            [scope],
            |r| r.get::<_, String>(0),
        )
        .unwrap()
    };
    let scheduled = token();
    worker.call("dreamStart", scope, Value::Null);
    assert_eq!(scheduled, token());
    db.execute_batch("CREATE TRIGGER test_dream_abort BEFORE UPDATE OF cursor_seq ON dream_runs
        WHEN new.cursor_seq>old.cursor_seq BEGIN SELECT RAISE(ABORT,'test transaction fault'); END;").unwrap();
    assert!(worker.reply("dreamStep", scope, Value::Null)["error"].is_string());
    assert_eq!(worker.call("dreamReview", scope, Value::Null), json!([]));
    db.execute_batch("DROP TRIGGER test_dream_abort;").unwrap();
    drop(worker);

    let mut worker = fixture.worker();
    worker.call("dreamStep", scope, Value::Null);
    worker.call("dreamStep", scope, Value::Null);
    let list = worker.call("dreamReview", scope, Value::Null);
    let proposal = &list[0];
    assert_eq!(list.as_array().unwrap().len(), 1);
    let a = proposal["a"].as_str().unwrap();
    let graph = worker.call("graph", scope, Value::Null);
    let neighbor = graph["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["text"] == "Neighbor")
        .unwrap()["id"]
        .as_str()
        .unwrap();
    worker.call("dreamApply", scope, json!({"id":proposal["id"]}));
    worker.call(
        "action",
        scope,
        json!({"type":"link","from":a,"to":neighbor,"relation":"added later"}),
    );
    assert!(worker.reply("dreamUndo", scope, json!({"id":proposal["id"]}))["error"].is_string());
    assert_eq!(
        worker.call("graph", scope, Value::Null)["edges"][0]["relation"],
        "added later"
    );
}
