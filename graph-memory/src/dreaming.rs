use crate::{Result, now, string};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

const BATCH: i64 = 8;
const CANDIDATES: i64 = 3;

pub fn migrate(tx: &Transaction<'_>) -> Result<()> {
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS dream_clock(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL, generation INTEGER NOT NULL);
         INSERT OR IGNORE INTO dream_clock VALUES(1,0,0);
         CREATE TABLE IF NOT EXISTS dream_nodes(id TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
            scope TEXT NOT NULL, seq INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS dream_node_cursor ON dream_nodes(scope,seq,id);
         CREATE TABLE IF NOT EXISTS dream_edge_version(id TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE, seq INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS dream_exact ON nodes(scope,kind,text,id);
         CREATE INDEX IF NOT EXISTS dream_edges_destination ON edges(dst,src);

         CREATE TABLE IF NOT EXISTS dream_runs(scope TEXT PRIMARY KEY, config TEXT NOT NULL DEFAULT '{}',
            location TEXT, state TEXT NOT NULL DEFAULT 'idle', token TEXT, generation INTEGER NOT NULL DEFAULT 0,
            watermark INTEGER NOT NULL DEFAULT 0, upper_seq INTEGER NOT NULL DEFAULT 0, cursor_seq INTEGER NOT NULL DEFAULT 0,
            cursor_id TEXT NOT NULL DEFAULT '', due INTEGER NOT NULL DEFAULT 0, error TEXT);
         CREATE TABLE IF NOT EXISTS dream_proposals(
            id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL,
            ra INTEGER NOT NULL, rb INTEGER NOT NULL, origin TEXT NOT NULL, explanation TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL, applied TEXT,
            UNIQUE(scope,kind,a,b,ra,rb));
         CREATE TABLE IF NOT EXISTS dream_knowledge(
            proposal TEXT PRIMARY KEY REFERENCES dream_proposals(id) ON DELETE CASCADE,
            knowledge_kind TEXT NOT NULL, text TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS dream_review ON dream_proposals(scope,state,created,id);
         CREATE TABLE IF NOT EXISTS dream_alias(id TEXT PRIMARY KEY, target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
            provenance TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS dream_undo_nodes(proposal TEXT PRIMARY KEY, id TEXT NOT NULL, text TEXT NOT NULL,
            kind TEXT NOT NULL, scope TEXT NOT NULL, pinned INTEGER NOT NULL, created INTEGER NOT NULL,
            revision INTEGER NOT NULL, source TEXT, embedding BLOB, index_key TEXT);
         CREATE TABLE IF NOT EXISTS dream_undo_edges(proposal TEXT NOT NULL, snapshot TEXT NOT NULL, src TEXT NOT NULL,
            dst TEXT NOT NULL, relation TEXT NOT NULL, PRIMARY KEY(proposal,snapshot,src,dst,relation));
         CREATE TABLE IF NOT EXISTS dream_undo_sim(proposal TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL,
            score REAL NOT NULL, PRIMARY KEY(proposal,src,dst));
         CREATE TRIGGER IF NOT EXISTS dream_new AFTER INSERT ON nodes BEGIN
            UPDATE dream_clock SET seq=seq+1 WHERE id=1;
            INSERT INTO dream_nodes VALUES(new.id,new.scope,(SELECT seq FROM dream_clock WHERE id=1));
         END;
         CREATE TRIGGER IF NOT EXISTS dream_changed AFTER UPDATE OF revision ON nodes WHEN new.revision<>old.revision BEGIN
            UPDATE dream_clock SET seq=seq+1 WHERE id=1;
            UPDATE dream_nodes SET seq=(SELECT seq FROM dream_clock WHERE id=1) WHERE id=new.id;
         END;
         CREATE TRIGGER IF NOT EXISTS dream_edge_added AFTER INSERT ON edges BEGIN
            UPDATE dream_clock SET seq=seq+1 WHERE id=1;
            INSERT INTO dream_edge_version SELECT id,(SELECT seq FROM dream_clock) FROM nodes WHERE id IN (new.src,new.dst)
              ON CONFLICT(id) DO UPDATE SET seq=excluded.seq;
            UPDATE dream_nodes SET seq=(SELECT seq FROM dream_clock) WHERE id IN (new.src,new.dst);
         END;
         CREATE TRIGGER IF NOT EXISTS dream_edge_removed AFTER DELETE ON edges BEGIN
            UPDATE dream_clock SET seq=seq+1 WHERE id=1;
            INSERT INTO dream_edge_version SELECT id,(SELECT seq FROM dream_clock) FROM nodes WHERE id IN (old.src,old.dst)
              ON CONFLICT(id) DO UPDATE SET seq=excluded.seq;
            UPDATE dream_nodes SET seq=(SELECT seq FROM dream_clock) WHERE id IN (old.src,old.dst);
         END;",
    )?;
    if tx.execute("INSERT OR IGNORE INTO kv VALUES('dreaming-v1','1')", [])? == 1 {
        tx.execute_batch(
            "INSERT INTO dream_nodes SELECT id,scope,row_number() OVER (ORDER BY id) FROM nodes;
             UPDATE dream_clock SET seq=(SELECT count(*) FROM dream_nodes) WHERE id=1;",
        )?;
    }
    Ok(())
}

pub fn reindex(tx: &Transaction<'_>) -> Result<()> {
    tx.execute(
        "UPDATE dream_clock SET generation=generation+1 WHERE id=1",
        [],
    )?;
    Ok(())
}

fn ensure(tx: &Transaction<'_>, scope: &str) -> Result<()> {
    tx.execute(
        "INSERT OR IGNORE INTO dream_runs(scope) VALUES(?1)",
        [scope],
    )?;
    Ok(())
}

fn status(tx: &Transaction<'_>, scope: &str) -> Result<Value> {
    let run = tx.query_row(
        "SELECT config,state,due,error,watermark FROM dream_runs WHERE scope=?1",
        [scope],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?,
            ))
        },
    )?;
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM dream_proposals p JOIN nodes a ON a.id=p.a AND a.scope=p.scope
            JOIN nodes b ON b.id=p.b AND b.scope=p.scope WHERE p.scope=?1 AND p.state='pending'
            AND a.revision=p.ra AND b.revision=p.rb",
        [scope],
        |r| r.get(0),
    )?;
    Ok(
        json!({"settings":serde_json::from_str::<Value>(&run.0)?,"state":run.1,"nextRun":run.2,"error":run.3,"watermark":run.4,"pending":count}),
    )
}

fn start(tx: &Transaction<'_>, scope: &str) -> Result<()> {
    tx.execute(
        "UPDATE dream_runs SET state='running',token=?2,error=NULL,cursor_id=char(1114111),cursor_seq=watermark,
          upper_seq=(SELECT seq FROM dream_clock),generation=(SELECT generation FROM dream_clock)
          WHERE scope=?1 AND state<>'running'",
        params![scope, uuid::Uuid::new_v4().to_string()],
    )?;
    Ok(())
}

fn proposed(
    tx: &Transaction<'_>,
    scope: &str,
    kind: &str,
    pair: (&str, i64, &str, i64),
    origin: &str,
    explanation: &str,
) -> Result<()> {
    let (a, ra, b, rb) = pair;
    let (a, ra, b, rb) = if a < b {
        (a, ra, b, rb)
    } else {
        (b, rb, a, ra)
    };
    tx.execute(
        "INSERT OR IGNORE INTO dream_proposals(id,scope,kind,a,b,ra,rb,origin,explanation,created)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![
            uuid::Uuid::new_v4().to_string(),
            scope,
            kind,
            a,
            b,
            ra,
            rb,
            origin,
            explanation,
            now()
        ],
    )?;
    Ok(())
}

fn step(tx: &Transaction<'_>, scope: &str) -> Result<Value> {
    let run = tx.query_row(
        "SELECT state,token,cursor_seq,cursor_id,upper_seq,generation,config,location FROM dream_runs WHERE scope=?1",
        [scope], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_,i64>(2)?,
            r.get::<_,String>(3)?,r.get::<_,i64>(4)?,r.get::<_,i64>(5)?,r.get::<_,String>(6)?,r.get::<_,Option<String>>(7)?)),
    )?;
    if run.0 != "running" {
        return Ok(Value::Null);
    }
    let generation: i64 = tx.query_row("SELECT generation FROM dream_clock", [], |r| r.get(0))?;
    if generation != run.5 {
        tx.execute(
            "UPDATE dream_runs SET state='idle',token=NULL WHERE scope=?1",
            [scope],
        )?;
        start(tx, scope)?;
        return Ok(Value::Null);
    }
    let config: Value = serde_json::from_str(&run.6)?;
    let external = config["model"].is_object();
    let mut stmt = tx.prepare(
        "SELECT n.id,n.revision,n.kind,n.text,d.seq FROM dream_nodes d JOIN nodes n USING(id)
         WHERE d.scope=?1 AND (d.seq,d.id)>(?2,?3) AND d.seq<=?4 ORDER BY d.seq,d.id LIMIT ?5",
    )?;
    let rows = stmt
        .query_map(
            params![scope, run.2, run.3, run.4, if external { 1 } else { BATCH }],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            },
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let Some(mut last) = rows.first() else {
        tx.execute(
            "UPDATE dream_runs SET state='completed',token=NULL,watermark=upper_seq,
            due=?2+COALESCE(json_extract(config,'$.intervalMinutes'),0)*60000 WHERE scope=?1",
            params![scope, now()],
        )?;
        return Ok(Value::Null);
    };
    let mut candidates = Vec::new();
    let started = Instant::now();
    for (index, row) in rows.iter().enumerate() {
        if index > 0 && started.elapsed() >= Duration::from_millis(20) {
            break;
        }
        let (id, revision, kind, text, _) = row;
        last = row;
        let duplicates = tx.prepare("SELECT n.id,n.revision FROM nodes n JOIN dream_nodes d USING(id)
            WHERE n.scope=?1 AND n.kind=?2 AND n.text=?3 AND n.id<>?4 AND d.seq<=?5 ORDER BY n.id LIMIT ?6")?
            .query_map(params![scope,kind,text,id,run.4,CANDIDATES], |r| Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (other, rev) in duplicates {
            proposed(
                tx,
                scope,
                "merge",
                (id, *revision, &other, rev),
                "exact",
                "Identical memory text and kind.",
            )?;
        }
        let neighbors = tx.prepare(
            "WITH neighbors(id, score) AS (
                SELECT dst,score FROM similarity_links WHERE src=?2
                UNION ALL SELECT src,score FROM similarity_links WHERE dst=?2
             ), anchors(id) AS (
                SELECT e.dst FROM edges e JOIN nodes n ON n.id=e.dst
                    WHERE e.src=?2 AND n.kind='entity' AND n.scope=?1 LIMIT 2
             ), candidates(id, ranking) AS (
                SELECT id,score+1 FROM neighbors
                UNION ALL SELECT e.src,1.0 FROM anchors JOIN edges e ON e.dst=anchors.id LIMIT 40
             )
             SELECT n.id,n.revision,substr(n.text,1,1000),max(c.ranking)
             FROM candidates c JOIN nodes n USING(id) JOIN dream_nodes d USING(id)
             WHERE n.scope=?1 AND n.id<>?2 AND n.text<>?3 AND d.seq<=?4
               AND NOT EXISTS(SELECT 1 FROM edges WHERE (src=?2 AND dst=n.id) OR (src=n.id AND dst=?2))
             GROUP BY n.id ORDER BY max(c.ranking) DESC,n.id LIMIT ?5",
        )?.query_map(params![scope,id,text,run.4,CANDIDATES], |r| {
            Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,String>(2)?,r.get::<_,f64>(3)?))
        })?.collect::<rusqlite::Result<Vec<_>>>()?;
        for (other, rev, excerpt, rank) in neighbors {
            if external {
                candidates.push(json!({"id":other,"revision":rev,"text":excerpt}));
            } else if rank > 1.0 {
                proposed(
                    tx,
                    scope,
                    "link",
                    (id, *revision, &other, rev),
                    "semantic",
                    "Semantic similarity in the current embedding index.",
                )?;
            } else {
                proposed(
                    tx,
                    scope,
                    "link",
                    (id, *revision, &other, rev),
                    "entity",
                    "The memories refer to a common entity.",
                )?;
            }
        }
    }
    if external && !candidates.is_empty() {
        let location: Value =
            serde_json::from_str(run.7.as_deref().ok_or("missing Dreaming location")?)?;
        return Ok(
            json!({"token":run.1,"generation":generation,"location":location,"model":config["model"],
            "anchor":{"id":last.0,"revision":last.1,"text":last.3.chars().take(1000).collect::<String>()},
            "cursor":last.4,"candidates":candidates}),
        );
    }
    tx.execute(
        "UPDATE dream_runs SET cursor_seq=?2,cursor_id=?3 WHERE scope=?1",
        params![scope, last.4, last.0],
    )?;
    Ok(Value::Null)
}

fn authorized(tx: &Transaction<'_>, scope: &str, job: &Value) -> Result<bool> {
    let token = string(job, "token", 128)?;
    let ok: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM dream_runs WHERE scope=?1 AND token=?2 AND state='running'
          AND generation=(SELECT generation FROM dream_clock) AND (cursor_seq,cursor_id)<(?3,?4)
          AND json_type(config,'$.model')='object')",
        params![
            scope,
            token,
            job["cursor"].as_i64(),
            job["anchor"]["id"].as_str()
        ],
        |r| r.get(0),
    )?;
    if !ok {
        return Ok(false);
    }
    let mut check =
        tx.prepare("SELECT EXISTS(SELECT 1 FROM nodes WHERE scope=?1 AND id=?2 AND revision=?3)")?;
    for node in
        std::iter::once(&job["anchor"]).chain(job["candidates"].as_array().into_iter().flatten())
    {
        if !check.query_row(
            params![scope, string(node, "id", 128)?, node["revision"].as_i64()],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn finish(tx: &Transaction<'_>, scope: &str, body: &Value) -> Result<Value> {
    let job = &body["job"];
    if !authorized(tx, scope, job)? {
        return Ok(json!(false));
    }
    if body["error"].as_bool() == Some(true) {
        tx.execute("UPDATE dream_runs SET state='failed',token=NULL,error='Analysis failed. Check the Dreaming model.',
            due=?2+COALESCE(json_extract(config,'$.intervalMinutes'),1)*60000 WHERE scope=?1",params![scope,now()])?;
        return Ok(json!(true));
    }
    let pairs = body["result"]
        .as_array()
        .filter(|v| v.len() <= CANDIDATES as usize)
        .ok_or("invalid analysis result")?;
    let options = job["candidates"].as_array().ok_or("invalid candidates")?;
    for proposal in pairs {
        let candidate = proposal["candidate"]
            .as_u64()
            .and_then(|i| options.get(i as usize))
            .ok_or("invalid candidate")?;
        let kind = string(proposal, "kind", 20)?;
        if !matches!(kind, "link" | "contradiction" | "knowledge") {
            return Err("invalid analysis operation".into());
        }
        let note = string(proposal, "explanation", 400)?;
        if kind == "knowledge" {
            let knowledge_kind = string(proposal, "knowledgeType", 20)?;
            if !matches!(knowledge_kind, "rule" | "workflow" | "domain") {
                return Err("invalid knowledge type".into());
            }
            let text = string(proposal, "text", 600)?;
            if text.trim().is_empty() {
                return Err("empty knowledge".into());
            }
            let distinct: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM nodes a JOIN nodes b ON b.id=?3 AND b.scope=?1
                 WHERE a.id=?2 AND a.scope=?1 AND a.source IS NOT NULL AND b.source IS NOT NULL
                 AND a.source<>b.source AND a.kind<>'entity' AND b.kind<>'entity'
                 AND NOT EXISTS(SELECT 1 FROM edges e WHERE e.relation='contradicts'
                    AND ((e.src=a.id AND e.dst=b.id) OR (e.src=b.id AND e.dst=a.id))))",
                params![
                    scope,
                    job["anchor"]["id"].as_str(),
                    candidate["id"].as_str()
                ],
                |r| r.get(0),
            )?;
            let disputed = pairs.iter().any(|other| {
                other["candidate"] == proposal["candidate"] && other["kind"] == "contradiction"
            });
            if !distinct || disputed {
                continue;
            }
        }
        proposed(
            tx,
            scope,
            kind,
            (
                string(&job["anchor"], "id", 128)?,
                job["anchor"]["revision"]
                    .as_i64()
                    .ok_or("invalid revision")?,
                string(candidate, "id", 128)?,
                candidate["revision"].as_i64().ok_or("invalid revision")?,
            ),
            "model",
            note,
        )?;
        if kind == "knowledge" {
            let a = string(&job["anchor"], "id", 128)?;
            let b = string(candidate, "id", 128)?;
            let ra = job["anchor"]["revision"]
                .as_i64()
                .ok_or("invalid revision")?;
            let rb = candidate["revision"].as_i64().ok_or("invalid revision")?;
            let (a, ra, b, rb) = if a < b {
                (a, ra, b, rb)
            } else {
                (b, rb, a, ra)
            };
            tx.execute(
                "INSERT OR IGNORE INTO dream_knowledge(proposal,knowledge_kind,text)
                 SELECT id,?6,?7 FROM dream_proposals WHERE scope=?1 AND kind='knowledge'
                 AND a=?2 AND ra=?3 AND b=?4 AND rb=?5",
                params![
                    scope,
                    a,
                    ra,
                    b,
                    rb,
                    proposal["knowledgeType"].as_str(),
                    proposal["text"].as_str()
                ],
            )?;
        }
    }
    tx.execute(
        "UPDATE dream_runs SET cursor_seq=?2,cursor_id=?3 WHERE scope=?1",
        params![scope, job["cursor"].as_i64(), job["anchor"]["id"].as_str()],
    )?;
    Ok(json!(true))
}

fn decide(tx: &Transaction<'_>, scope: &str, body: &Value, operation: &str) -> Result<Value> {
    let id = string(body, "id", 128)?;
    let (kind, a, b, ra, rb, state, applied) = tx
        .query_row(
            "SELECT kind,a,b,ra,rb,state,applied FROM dream_proposals WHERE id=?1 AND scope=?2",
            params![id, scope],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                ))
            },
        )
        .optional()?
        .ok_or("proposal not found in this scope")?;
    let generation: i64 = tx.query_row("SELECT generation FROM dream_clock", [], |r| r.get(0))?;
    let load = |memory: &str| {
        tx.query_row(
            "SELECT revision,pinned,source FROM nodes WHERE id=?1 AND scope=?2",
            params![memory, scope],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()
    };
    let edge_version = |id: &str| -> Result<i64> {
        Ok(tx
            .query_row(
                "SELECT seq FROM dream_edge_version WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0))
    };
    let relation = if kind == "contradiction" {
        "contradicts"
    } else {
        "related_to"
    };
    if kind == "knowledge" {
        if operation == "dreamUndo" {
            if state != "applied" {
                return Err("only applied proposals can be undone".into());
            }
            tx.execute(
                "UPDATE dream_proposals SET state='undone',applied=NULL WHERE id=?1",
                [id],
            )?;
            return Ok(json!(true));
        }
        if state != "pending" {
            return Err("proposal is already resolved".into());
        }
        if operation == "dreamReject" {
            tx.execute(
                "UPDATE dream_proposals SET state='rejected' WHERE id=?1",
                [id],
            )?;
            return Ok(json!(true));
        }
        let left = load(&a)?.ok_or("source memory no longer exists")?;
        let right = load(&b)?.ok_or("source memory no longer exists")?;
        if left.0 != ra || right.0 != rb {
            return Err("source memory changed since this proposal".into());
        }
        if (left.1 || right.1) && body["confirmPinned"].as_bool() != Some(true) {
            return Err("confirm changes to pinned memories".into());
        }
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM dream_knowledge WHERE proposal=?1)",
            [id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err("knowledge draft is missing".into());
        }
        tx.execute(
            "UPDATE dream_proposals SET state='applied',applied='{}' WHERE id=?1",
            [id],
        )?;
        return Ok(json!(true));
    }
    if operation == "dreamUndo" {
        if state != "applied" {
            return Err("only applied proposals can be undone".into());
        }
        let expected: Value = serde_json::from_str(applied.as_deref().ok_or("missing undo data")?)?;
        let left = load(&a)?.ok_or("the memory changed after applying")?;
        if expected["revision"].as_i64() != Some(left.0) {
            return Err("the memory changed after applying".into());
        }
        if expected["edgeVersion"].as_i64() != Some(edge_version(&a)?) {
            return Err("relationships changed after applying".into());
        }
        if kind == "merge" {
            if expected["generation"].as_i64() != Some(generation) || load(&b)?.is_some() {
                return Err("the memory or embedding index changed after applying".into());
            }
            let differs: bool = tx.query_row(
                "WITH current AS (SELECT src,dst,relation FROM edges WHERE src=?2 OR dst=?2),
                      expected AS (SELECT src,dst,relation FROM dream_undo_edges WHERE proposal=?1 AND snapshot='expected')
                 SELECT EXISTS(SELECT * FROM current EXCEPT SELECT * FROM expected)
                     OR EXISTS(SELECT * FROM expected EXCEPT SELECT * FROM current)",
                params![id,a], |r| r.get(0),
            )?;
            let aliases: i64 = tx.query_row(
                "SELECT count(*) FROM dream_alias WHERE target=?1",
                [&a],
                |r| r.get(0),
            )?;
            if differs || expected["aliases"].as_i64() != Some(aliases) {
                return Err("relationships changed after applying".into());
            }
            tx.execute(
                "DELETE FROM dream_alias WHERE id=?1 AND target=?2",
                params![b, a],
            )?;
            tx.execute("DELETE FROM edges WHERE src=?1 OR dst=?1", [&a])?;
            tx.execute(
                "UPDATE nodes SET pinned=?2,revision=revision+1 WHERE id=?1",
                params![a, expected["pin"].as_bool()],
            )?;
            tx.execute("INSERT INTO nodes(id,text,kind,scope,pinned,created,revision,source,embedding,index_key)
                SELECT id,text,kind,scope,pinned,created,revision+1,source,embedding,index_key FROM dream_undo_nodes WHERE proposal=?1",[id])?;
            tx.execute("INSERT INTO edges SELECT src,dst,relation FROM dream_undo_edges WHERE proposal=?1 AND snapshot='before'",[id])?;
            tx.execute("INSERT OR REPLACE INTO similarity_links
                SELECT s.src,s.dst,s.score FROM dream_undo_sim s JOIN nodes a ON a.id=s.src JOIN nodes b ON b.id=s.dst
                WHERE s.proposal=?1 AND a.index_key=b.index_key",[id])?;
        } else {
            let right = load(&b)?.ok_or("the memory changed after applying")?;
            if rb != right.0 {
                return Err("the memory changed after applying".into());
            }
            let removed = tx.execute(
                "DELETE FROM edges WHERE src=?1 AND dst=?2 AND relation=?3",
                params![a, b, relation],
            )?;
            if removed != 1 {
                return Err("the relationship changed after applying".into());
            }
        }
        tx.execute(
            "UPDATE dream_proposals SET state='undone',applied=NULL WHERE id=?1",
            [id],
        )?;
        for table in ["dream_undo_nodes", "dream_undo_edges", "dream_undo_sim"] {
            tx.execute(&format!("DELETE FROM {table} WHERE proposal=?1"), [id])?;
        }
        return Ok(json!(true));
    }
    if state != "pending" {
        return Err("proposal is already resolved".into());
    }
    if operation == "dreamReject" {
        tx.execute(
            "UPDATE dream_proposals SET state='rejected' WHERE id=?1",
            [id],
        )?;
        return Ok(json!(true));
    }
    let left = load(&a)?.ok_or("memory no longer exists")?;
    let right = load(&b)?.ok_or("memory no longer exists")?;
    if left.0 != ra || right.0 != rb {
        return Err("a memory changed since this proposal".into());
    }
    if (left.1 || right.1) && body["confirmPinned"].as_bool() != Some(true) {
        return Err("confirm changes to pinned memories".into());
    }
    let applied = if kind == "merge" {
        let nested: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM dream_alias WHERE target=?1)",
            [&b],
            |r| r.get(0),
        )?;
        if nested {
            return Err("the duplicate has already absorbed another memory".into());
        }
        tx.execute("INSERT INTO dream_undo_nodes
            SELECT ?1,id,text,kind,scope,pinned,created,revision,source,embedding,index_key FROM nodes WHERE id=?2",params![id,b])?;
        tx.execute(
            "INSERT INTO dream_undo_edges
            SELECT ?1,'before',src,dst,relation FROM edges WHERE src IN (?2,?3) OR dst IN (?2,?3)",
            params![id, a, b],
        )?;
        tx.execute("INSERT INTO dream_undo_sim SELECT ?1,src,dst,score FROM similarity_links WHERE src=?2 OR dst=?2",params![id,b])?;
        tx.execute("INSERT OR IGNORE INTO edges
            SELECT CASE WHEN src=?2 THEN ?1 ELSE src END, CASE WHEN dst=?2 THEN ?1 ELSE dst END, relation FROM edges
            WHERE (src=?2 OR dst=?2) AND src NOT IN (SELECT ?1) AND dst NOT IN (SELECT ?1)",params![a,b])?;
        tx.execute(
            "INSERT INTO dream_alias VALUES(?1,?2,?3)",
            params![
                b,
                a,
                json!({"sources":[left.2,right.2],"proposal":id}).to_string()
            ],
        )?;
        tx.execute("DELETE FROM nodes WHERE id=?1", [&b])?;
        tx.execute(
            "UPDATE nodes SET pinned=?2,revision=revision+1 WHERE id=?1",
            params![a, left.1 || right.1],
        )?;
        tx.execute(
            "INSERT INTO dream_undo_edges
            SELECT ?1,'expected',src,dst,relation FROM edges WHERE src=?2 OR dst=?2",
            params![id, a],
        )?;
        let aliases: i64 = tx.query_row(
            "SELECT count(*) FROM dream_alias WHERE target=?1",
            [&a],
            |r| r.get(0),
        )?;
        json!({"revision":ra+1,"pin":left.1,"generation":generation,"aliases":aliases,"edgeVersion":edge_version(&a)?})
    } else {
        if tx.execute(
            "INSERT OR IGNORE INTO edges VALUES(?1,?2,?3)",
            params![a, b, relation],
        )? != 1
        {
            return Err("the relationship already exists".into());
        }
        json!({"revision":ra,"edgeVersion":edge_version(&a)?})
    };
    tx.execute(
        "UPDATE dream_proposals SET state='applied',applied=?2 WHERE id=?1",
        params![id, applied.to_string()],
    )?;
    Ok(json!(true))
}

pub fn handle(db: &mut Connection, operation: &str, scope: &str, body: &Value) -> Result<Value> {
    let tx = db.transaction()?;
    if operation == "dreamDue" {
        tx.execute("UPDATE dream_runs SET state='running',token=lower(hex(randomblob(16))),error=NULL,
            cursor_id=char(1114111),cursor_seq=watermark,upper_seq=(SELECT seq FROM dream_clock),generation=(SELECT generation FROM dream_clock)
            WHERE state<>'running' AND due<=?1 AND json_extract(config,'$.enabled')=1
            AND json_extract(config,'$.intervalMinutes')>0", [now()])?;
        let scopes = tx
            .prepare("SELECT scope FROM dream_runs WHERE state='running' ORDER BY scope")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        tx.commit()?;
        return Ok(json!(scopes));
    }
    ensure(&tx, scope)?;
    let result = match operation {
        "dreamStatus" => status(&tx, scope)?,
        "dreamConfigure" => {
            let settings = &body["settings"];
            let enabled = settings["enabled"]
                .as_bool()
                .ok_or("invalid enabled value")?;
            let interval = settings["intervalMinutes"]
                .as_i64()
                .filter(|n| (0..=10080).contains(n))
                .ok_or("invalid interval")?;
            if !settings["model"].is_null() {
                if !enabled {
                    return Err("enable Dreaming before allowing a model".into());
                }
                string(&settings["model"], "providerID", 256)?;
                string(&settings["model"], "modelID", 256)?;
            }
            let location = body["location"].as_object().ok_or("missing location")?;
            let config =
                json!({"enabled":enabled,"intervalMinutes":interval,"model":settings["model"]});
            tx.execute(
                "UPDATE dream_runs SET config=?2,location=?3,due=?4,token=NULL,
                state=CASE WHEN state='running' THEN 'cancelled' ELSE state END WHERE scope=?1",
                params![
                    scope,
                    config.to_string(),
                    json!(location).to_string(),
                    now() + interval * 60000
                ],
            )?;
            status(&tx, scope)?
        }
        "dreamStart" => {
            let enabled: bool = tx.query_row("SELECT COALESCE(json_extract(config,'$.enabled'),0) FROM dream_runs WHERE scope=?1",[scope],|r|r.get(0))?;
            if !enabled {
                return Err("Dreaming is disabled".into());
            }
            start(&tx, scope)?;
            status(&tx, scope)?
        }
        "dreamCancel" => {
            tx.execute("UPDATE dream_runs SET state='cancelled',token=NULL,
                due=?2+COALESCE(json_extract(config,'$.intervalMinutes'),0)*60000 WHERE scope=?1 AND state='running'",
                params![scope,now()])?;
            status(&tx, scope)?
        }
        "dreamStep" => step(&tx, scope)?,
        "dreamAuthorize" => json!(authorized(&tx, scope, body)?),
        "dreamFinish" => finish(&tx, scope, body)?,
        "dreamApply" | "dreamReject" | "dreamUndo" => decide(&tx, scope, body, operation)?,
        "dreamReview" => {
            let offset = body["offset"].as_i64().unwrap_or(0).max(0);
            let mut list = tx.prepare(
                "SELECT p.id,p.kind,p.a,p.b,p.origin,p.explanation,p.state,
                    substr(a.text,1,1000),substr(COALESCE(b.text,u.text),1,1000),COALESCE(a.pinned,0) OR COALESCE(b.pinned,0),
                    k.knowledge_kind,k.text
                 FROM dream_proposals p LEFT JOIN nodes a ON a.id=p.a AND a.scope=p.scope
                    LEFT JOIN nodes b ON b.id=p.b AND b.scope=p.scope
                    LEFT JOIN dream_undo_nodes u ON u.proposal=p.id
                    LEFT JOIN dream_knowledge k ON k.proposal=p.id
                 WHERE p.scope=?1 AND (p.state='applied' OR (p.state='pending' AND a.revision=p.ra AND b.revision=p.rb))
                 ORDER BY p.state DESC,p.created DESC,p.id LIMIT 40 OFFSET ?2",
            )?;
            let rows = list.query_map(params![scope,offset], |r| Ok(json!({
                "id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"a":r.get::<_,String>(2)?,"b":r.get::<_,String>(3)?,
                "origin":r.get::<_,String>(4)?,"explanation":r.get::<_,String>(5)?,"state":r.get::<_,String>(6)?,
                "left":r.get::<_,Option<String>>(7)?,"right":r.get::<_,Option<String>>(8)?,"pinned":r.get::<_,bool>(9)?,
                "knowledgeType":r.get::<_,Option<String>>(10)?,"knowledge":r.get::<_,Option<String>>(11)?
            })))?.collect::<rusqlite::Result<Vec<_>>>()?;
            json!(rows)
        }
        "dreamKnowledge" => {
            let query = string(body, "text", 4000)?.to_lowercase();
            let words: Vec<_> = query
                .split(|c: char| !c.is_alphanumeric())
                .filter(|word| word.chars().count() >= 3)
                .collect();
            let mut list = tx.prepare(
                "SELECT p.id,p.scope,k.knowledge_kind,k.text,p.a,p.b,a.text,b.text FROM dream_proposals p
                 JOIN dream_knowledge k ON k.proposal=p.id
                 JOIN nodes a ON a.id=p.a AND a.scope=p.scope AND a.revision=p.ra
                 JOIN nodes b ON b.id=p.b AND b.scope=p.scope AND b.revision=p.rb
                 WHERE p.state='applied' AND (p.scope=?1 OR p.scope='global') ORDER BY p.created DESC LIMIT 500",
            )?;
            let rows = list.query_map([scope], |r| Ok((json!({
                "id":r.get::<_,String>(0)?,"scope":r.get::<_,String>(1)?,"type":r.get::<_,String>(2)?,
                "text":r.get::<_,String>(3)?,"sources":[r.get::<_,String>(4)?,r.get::<_,String>(5)?]
            }),r.get::<_,String>(6)?,r.get::<_,String>(7)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let mut rows: Vec<_> = rows
                .into_iter()
                .filter(|(row, left, right)| {
                    let searchable =
                        format!("{} {left} {right}", row["text"].as_str().unwrap_or(""))
                            .to_lowercase();
                    words.iter().any(|word| searchable.contains(word))
                })
                .map(|(row, _, _)| row)
                .collect();
            rows.truncate(8);
            json!(rows)
        }
        _ => return Err("unknown Dreaming operation".into()),
    };
    tx.commit()?;
    Ok(result)
}
