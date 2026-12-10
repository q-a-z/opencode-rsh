# Graph Memories for rsh2

`opencode-rsh-memory` is the Apple Silicon memory process. The development gateway starts it lazily over private stdin/stdout pipes. It owns the SQLite store, migration from the earlier manual graph, extraction queue and graph validation, ONNX inference, vector index, and ranked search. The gateway runs model-provider requests with its existing credential and model resolution. Provider credentials are never given to the memory process or persisted in its database.

The database is `$XDG_DATA_HOME/opencode-rsh/rsh-insights/graph-memory.sqlite`. A process lock prevents two workers from owning the same database. A different dev profile has a separate store. The previous `memory.json` is imported once in a transaction. Global graph entries remain global. Newly extracted entries use the project of their source session, or global scope when the session has no project.

## ARM64 dev build

From the rsh2 root:

```sh
cargo build --locked --release --manifest-path graph-memory/Cargo.toml
python3 rune/rsh2-dev/start_backend.py \
  --repo gateway-composer \
  --memory-worker graph-memory/target/release/opencode-rsh-memory \
  --memory-model /path/to/multilingual-minilm-l12-v2
```

The model directory holds `model_int8.onnx` and `tokenizer.json` for the bundled `paraphrase-multilingual-MiniLM-L12-v2` int8 model. Those are the model files under `rsh-desktop/assets/models/multilingual-minilm-l12-v2` in the RSH source tree. Set `OPENCODE_RSH_MEMORY_BINARY` and `OPENCODE_RSH_MEMORY_MODEL` to the same executable and directory when packaging an ARM64 Rune application with `rune/apps/desktop/scripts/build-app.sh`. With a bundled worker, the CLI resolves it next to itself and loads the model from the bundle's Resources.

Open **Settings → Graph Memories → Memory settings**. Built-in embeddings and recall are enabled initially. Extraction requires choosing **Session model** or an external provider and model. External embeddings use the selected provider's OpenAI-compatible `/embeddings` route. Selecting it can send stored facts for indexing and search terms for recall to that provider. Search and extraction use the current session/project scope. The settings page shows embedding validation, indexing status, failed extraction jobs and per-session read/write switches. Retried jobs resume when the runner for their location is active.

Graph Memories offers a native Rune canvas and a separate list mode. The graph inspector shows the sorted node list, zoom controls and timeline. A double-click or **Isolate links** focuses the reachable neighborhood. The depth selector supports one to three hops and all reachable nodes. Use the relationship chips to filter the displayed edges. **Hives** groups records around linked entities. Session-order and embedding-similarity edges are derived and can be filtered like stored relationships. The canvas draws up to 3,000 nodes, while list mode remains paginated.

The optional Dreaming feature has a separate design in [dreaming-plan.md](../docs/dreaming-plan.md).
