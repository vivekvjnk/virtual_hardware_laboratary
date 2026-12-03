# VHL Workspace Module Knowledge Base

The Workspace module (`src/workspace/`) is the central orchestrator of the VHL Native Substrate. It coordinates project lifecycle, Git worktree isolation, SQLite audit ledgers, MESH multi-cluster agent processes, and the Express REST/RPC API consumed by `vhl-webui`.

## Core Components

### 1. `WorkspaceManager` ([`workspaceManager.ts`](workspaceManager.ts))
Authoritative controller of project filesystem structures and Git worktrees:
- **Worktree Lifecycle**: Establishes `<project>_root` on trunk and independent `<project>_<module>` worktrees on dedicated feature branches.
- **Authoritative SQLite Ledger**: Manages `<project>/.vhl/state.db`, initializing schemas for `project_modules`, `artifact_snapshots`, `semantic_operations`, and `project_settings`.
- **Module Provisioning**: Creates standardized module directories (`modules/<name>/`) and provisions agent clusters.
- **Compatibility**: Exported as both `WorkspaceManager` and `VHLWorkspaceManager` from `workspaceManager.ts`.

### 2. `VHLWebUI` ([`vhlWebUI.ts`](vhlWebUI.ts))
Express-based REST and RPC service running on port `3022`:
- **API Server**: Handles dashboard aggregation, project creation/loading, module queries, and agent messaging.
- **Circuit Visualization**: Serves `@tscircuit/runframe` `fsMap` via `GET /api/projects/:projectId/modules/:moduleName/circuit` and parsed evaluation JSON via `/circuit-json`.
- **Live Dev Server**: Spawns and manages `tsci dev` instances on port `3021`.
- **File System RPC**: Exposes local filesystem operations (`readFile`, `writeFile`, `listFiles`) for the WebUI editor.
- **Project Validation**: Implements `isValidVhlProject()` enforcing VHL project ground rules.

### 3. `ClusterSupervisor` ([`clusterSupervisor.ts`](clusterSupervisor.ts))
In-process supervisor daemon managing the operational lifecycle of autonomous MESH agent cluster hosts:
- **Port Management**: Deterministically assigns port 8000 to root assembly and ports 8001..8050 to module clusters with dynamic collision probing.
- **Roster Generation**: Dispatches `cluster_roster.json` into each worktree's `.agents/` directory for peer discovery.
- **Lifecycle Transitions**: Coordinates state transitions (`stopped` -> `starting` -> `running` / `error` -> `stopped`) with health checks, SIGTERM/SIGKILL escalation, and crash recovery.
- **Interfaces**: Fully typed via dedicated `clusterInterfaces.ts`.

### 4. Cluster Scaffolding ([`clusterScaffolding.ts`](clusterScaffolding.ts))
Scaffolds agent nodes and workflow contracts with strict separation of data and code:
- **Data-Driven Configuration**: ECP definitions and canonical skills are loaded from `templates/cluster_ecps.json`.
- **External Workflow Templates**: Synthesis workflow contracts are rendered from `templates/workflows/module_synthesis.md` and `assembly_synthesis.md`.
- **Declarative Agent Cards**: Rendered from `templates/agent_cards/` into `.agents/well_known/`.
- **Utilities**: Modular helper functions in `scaffoldingUtils.ts`.

### 5. Project Context ([`projectContext.ts`](projectContext.ts))
Provides global, shared `ProjectState`:
- Tracks `project_id`, `project_name`, `project_root`, `worktrees`, `artifacts`, and `synthesis_status: { is_synthesizable, is_synthesis_completed }`.

---

## Architectural Workflows

### 1. Project Initialization & Loading
1. `POST /api/create-project` or `POST /api/load-project` is received by `VHLWebUI`.
2. `isValidVhlProject` verifies directory structure against VHL ground rules.
3. `WorkspaceManager.loadProject()` discovers modules and initializes Git worktrees.
4. `ClusterSupervisor.generateClusterRoster()` registers clusters and writes `cluster_roster.json` to all worktrees.
5. `ClusterSupervisor.startAllClusters()` boots MESH host instances on allocated ports.
6. `projectContext` is updated with active worktree mappings and `synthesis_status`.

### 2. Autonomous Module Synthesis & Evaluation
1. Module orchestrator (`archy`) authors `modules/<module>/<module>.scud`.
2. Librarian resolves component footprints into `modules/<module>/imports/`.
3. Ana synthesizes `modules/<module>/<module>.tsx` and verifies it using `vhl-circuit-evaluator`.
4. Worktree commits are recorded in SQLite ledger using `vhl_record_operation`.
