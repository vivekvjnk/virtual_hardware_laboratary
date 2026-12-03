# VHL Backend Native Substrate Agent Knowledge Base

The `vhl_backend` package provides the deterministic execution substrate, Git worktree orchestration, MESH multi-cluster agent supervision, and Express REST/RPC API for the Virtual Hardware Laboratory (VHL) system.

## 1. Subsystem Architecture Overview

`vhl_backend` operates as a unified native substrate consolidating workspace management, multi-agent cluster supervision, and circuit design tooling.

```
+-----------------------------------------------------------------------------------+
|                                  vhl-webui (Frontend)                             |
+-----------------------------------------------------------------------------------+
                                   | HTTP REST / RPC (Port 3022)
                                   v
+-----------------------------------------------------------------------------------+
|                             VHL Backend Native Substrate                          |
|                                                                                   |
|  +--------------------+   +-----------------------+   +------------------------+  |
|  |     VHLWebUI       |   |   WorkspaceManager    |   |   ClusterSupervisor    |  |
|  | (Express REST/RPC) |   | (Worktrees & SQLite)  |   | (MESH Cluster Host Mgr)|  |
|  +--------------------+   +-----------------------+   +------------------------+  |
|            |                          |                            |              |
+------------|--------------------------|----------------------------|--------------+
             |                          |                            |
             v                          v                            v
    tsci dev (Port 3021)       Git Worktrees &            MESH Autonomous Clusters
   Circuit Runframe Live       .vhl/state.db Ledger      - Root Assembly (Port 8000)
                                                         - Modules (Ports 8001..8050)
                                                         - A2A Peer Communication
```

---

## 2. Core Modules & Responsibilities

| Module | Location | Role |
| :--- | :--- | :--- |
| **`workspace`** | `src/workspace/` | Core application layer: `VHLWebUI` (Express API), `WorkspaceManager` (Git worktree & SQLite ledger lifecycle), `ClusterSupervisor` (process management for MESH cluster nodes), and `clusterScaffolding` (declarative agent cards and workflows). |
| **`runtime`** | `src/runtime/` | Substrate filesystem management for persistent component libraries and `tscircuit` toolchain execution. |
| **`editor`** | `src/editor/` | Filesystem abstractions (`localFilesystem.ts`) supporting secure RPC file manipulation (`readFile`, `writeFile`, `listFiles`) for WebUI editor sessions. |
| **`config`** | `src/config/` | Centralized paths, port numbers (`API_PORT = 3022`, `TSC_DEV_PORT = 3021`), and network configuration. |
| **`utils`** | `src/utils/` | File hashing, workspace helpers, and CLI interaction utilities. |

---

## 3. Project Structure & Universal Worktree Invariant

Every VHL User Project maintains a standardized, universal worktree layout:
- **System boundary:** `system-boundary.md` at root worktree, defining global electrical specs, pin mappings, and module interfaces.
- **Dedicated Assemblies:** `assemblies/<assembly_name>/` (containing `<assembly_name>.scud`, `<assembly_name>.tsx`, and layout artifacts).
- **Dedicated Modules:** `modules/<module_name>/` (containing `<module_name>.scud`, `<module_name>.tsx`, and `imports/`).
- **Authoritative Database:** `<project_dir>/.vhl/state.db` (SQLite ledger storing `project_modules`, `artifact_snapshots`, `semantic_operations`, and `project_settings`).
- **Worktree Branches:** Git worktrees mapped under project directory:
  - `<project_id>_root`: Root assembly worktree on trunk branch.
  - `<project_id>_<module_name>`: Isolated feature branches for module development.

### Structural Validation (`isValidVhlProject`)
A valid VHL project must satisfy at least one of:
1. Presence of authoritative `.vhl/state.db`.
2. Presence of `<project_id>_root` worktree with `.vhl/state.db`.
3. Standardized layout with `system-boundary.md`, non-empty `modules/`, or non-empty `assemblies/`.
4. Standalone/Direct Git repository (`.git`) containing circuit markers (`index.circuit.tsx`, `tscircuit.config.json`, or `.tsx`/`.scud` definitions).

---

## 4. Multi-Cluster Architecture & Supervision

Rather than routing through an external WebSocket relay daemon, agents operate within isolated MESH host clusters supervised in-process by `ClusterSupervisor`:

- **Root Assembly Cluster (`port 8000`)**:
  Operates flat triad (`<asm>_archy`, `<asm>_ana`, `<asm>_layout`) in the root worktree for top-level system boundary ingestion, submodule wiring, and PCB floorplanning.
- **Module Clusters (`ports 8001..8050`)**:
  Operate autonomous triads (`archy`, `librarian`, `ana`) in dedicated module worktrees for SCUD generation, footprint resolution, and TSX component synthesis.
- **Cross-Cluster Communication**:
  Agents discover peer clusters using `cluster_roster.json` written into `.agents/` of each worktree, dialing peer agents asynchronously via `a2a_peer_call`.

---

## 5. WebUI API Reference (`src/workspace/vhlWebUI.ts`)

The Express server listening on port `3022` exposes REST and RPC endpoints consumed by `vhl-webui`:

### Client Identity & Health
- `POST /api/identify`: Identifies client role.
- `POST /api/heartbeat`: Health check ping.
- `GET /api/project-state`: Returns active project ID, worktree paths, recent database artifact snapshots, and `synthesis_status: { is_synthesizable, is_synthesis_completed }`.

### Project & Module Lifecycle
- `GET /api/dashboard`: Aggregates project summaries, module counts from `.vhl/state.db`, and validation status.
- `POST /api/create-project`: Initializes a new project directory, unzips optional baseline archive, configures Git worktrees, and seeds `.vhl/state.db`.
- `POST /api/load-project`: Validates project structure, loads Git worktrees, generates `cluster_roster.json`, and starts MESH agent clusters.
- `POST /api/get-modules`: Queries authoritative `.vhl/state.db` for registered project modules.
- `POST /api/projects/:projectId/modules`: Stages module resources and invokes `addModule()` to provision Git worktrees and scaffold agent clusters.

### Circuit Visualization & Editing
- `GET /api/projects/:projectId/modules/:moduleName/circuit`: Constructs virtual in-memory file map (`fsMap`) resolving `modules/<module>/<module>.tsx` (or legacy fallback) and `imports/` for `@tscircuit/runframe` rendering.
- `GET /api/projects/:projectId/modules/:moduleName/circuit-json`: Returns parsed `circuit.json` evaluation output.
- `POST /api/vhl-editor/rpc`: Secure remote filesystem RPC (`readFile`, `writeFile`, `listFiles`) for code editing.

### Cluster Management
- `GET /api/clusters`: Returns runtime status of all registered agent clusters.
- `POST /api/clusters/start-all`: Boots all registered clusters.
- `POST /api/clusters/:id/start`: Boots an individual cluster by ID.
- `POST /api/clusters/:id/stop`: Gracefully terminates an individual cluster by ID.

---

## 6. Execution & Verification

### Running Substrate
```bash
# Build TypeScript
npm run build

# Start Native Substrate
npm start
# or with tsx in dev mode:
npm run dev
```

### Running Test Suite
```bash
# Run all Vitest suites
npx vitest run

# Run specific E2E test suites
npx vitest run tests/e2e/project_load.test.ts
npx vitest run tests/e2e/native_substrate.test.ts
npx vitest run tests/e2e/multi_cluster.test.ts
```
