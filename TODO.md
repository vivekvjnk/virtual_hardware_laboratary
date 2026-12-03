# VHL Backend Task & Technical Debt Ledger

## Completed Tasks

- [x] 1. AGENTS.md is outdated. (Updated root AGENTS.md and src/workspace/AGENTS.md with current native substrate, MESH multi-cluster architecture, and Express REST/RPC API reference)
- [x] 2. Merge "src/workspace/vhlWorkspaceManager.ts" and "src/workspace/workspaceManager.ts" (Consolidated implementation into workspaceManager.ts, exporting both WorkspaceManager and VHLWorkspaceManager; deleted vhlWorkspaceManager.ts and updated all references across tests, skills, and tools)
- [x] 3. vhl_backend/src/workspace/vhlWebUI.ts:
  - [x] getProjectModules: Removed redundant fallback paths; now queries only authoritative `<projectDir>/.vhl/state.db`.
  - [x] setupGatewayServer: Removed websocket gateway server, http-proxy dependency, and related configs.
  - [x] captureSnapshots: Removed unused snapshot method.
  - [x] generateManifest & getFileHash: Removed manifest and file hash generation methods.
  - [x] getCircuitJson: Rebuilt path search aligning with universal worktree layout (`modules/${moduleName}/circuit.json`, `dist/`, etc.) with legacy fallback support; exposed via `/api/projects/:projectId/modules/:moduleName/circuit-json`.
  - [x] getProjectModules: All redundant sqlite db path checks removed. Single authoritative location: `<projectDir>/.vhl/state.db`.
  - [x] isValidVhlProject: Redesigned ground rules: validates presence of `.vhl/state.db`, root worktree with `.vhl/state.db`, universal layout (`system-boundary.md`, non-empty `modules/`, or non-empty `assemblies/`), or direct Git repository with circuit files.
- [x] 4. vhl_backend/src/workspace/projectContext.ts:
  - [x] In `ProjectState`: removed `circuit_name`, `backend_status`, `runtime_status`.
  - [x] Added `synthesis_status: { is_synthesizable: boolean; is_synthesis_completed: boolean; }`.
- [x] 5. vhl_backend/src/workspace/fileOperations.ts: Outdated file; removed.
- [x] 6. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/types.ts: Outdated file; removed.
- [x] 7. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterSupervisor.ts:
  - [x] Added detailed lifecycle documentation (allocation -> starting -> running -> stopping / error).
  - [x] Added clean documentation on design patterns (Supervisor Pattern, State Machine, Registry Pattern, Dynamic Port Allocation).
  - [x] Moved `ClusterInstance`, `ClusterInfo`, `ClusterRoster`, `ClusterStatus`, and `ClusterType` interfaces to dedicated `clusterInterfaces.ts`.
- [x] 8. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterScaffolding.ts:
  - [x] Separated concerns: extracted ECP and canonical skill lists into data configuration `templates/cluster_ecps.json`.
  - [x] Moved workflow contracts out of inline code into dedicated template files: `templates/workflows/module_synthesis.md` and `templates/workflows/assembly_synthesis.md`.
  - [x] Extracted rendering and provisioning helpers into `scaffoldingUtils.ts`.

---

## Backlog & Future Improvements (Discovered during Codebase Exploration)

- [ ] 9. `src/workspace/workspaceManager.ts` - Modernize `addModule` to Universal Worktree Layout:
  - `addModule()` (lines ~461–487) currently creates the legacy nested folder layout: `<moduleDir>/Workspace/resources`, `<moduleDir>/Workspace/imports`, and symlinks to `system-boundary.md`.
  - Refactor to create modules directly at `modules/<moduleName>/` containing `<moduleName>.scud`, `<moduleName>.tsx`, and `imports/`, eliminating redundant `Workspace/` subdirectories per `docs/project_structure_migration_guideline.md`.
  - Clean up obsolete `this.circuit_name: Record<string, string>` and `${mod}.circuit_name` queries in `loadProject` and `closeProject`.

- [ ] 10. `src/workspace/workspaceManager.ts` - Filesystem-First Module & Assembly Discovery:
  - `loadProject()` and `setupWorktrees()` currently rely solely on rows populated in SQLite `project_modules`. For projects cloned or created externally, modules and assemblies on disk are not discovered.
  - Implement filesystem discovery helpers: `discoverModulesOnDisk(worktreePath)` (scanning `modules/*` for `.scud`/`.tsx`) and `discoverAssembliesOnDisk(worktreePath)` (scanning `assemblies/*`).
  - Implement SQLite reconciliation (`syncStateDbWithFilesystem()`) to register newly discovered modules into `.vhl/state.db` as `ACTIVE`.

- [ ] 11. `src/workspace/vhlWebUI.ts` - Clean Up Dashboard SQLite Fallback & Stub Endpoints:
  - `GET /api/dashboard` (lines ~470–475) still falls back to checking `path.join(projectPath, `${project.id}_root`, '.vhl', 'state.db')`. Remove this fallback and enforce the single authoritative `<projectPath>/.vhl/state.db` path.
  - `POST /api/trigger-workflow` is a hardcoded stub returning `{ status: 'Workflow 1 triggered' }`. Wire it to dispatch real synthesis workflows to target clusters via A2A or MESH RPC.
  - Deprecate or document legacy no-op endpoints `POST /api/identify` and `POST /api/heartbeat` (relics from the retired WebSocket relay).

- [ ] 12. `src/editor/localFilesystem.ts` - Path Traversal Hardening & Project Scoping:
  - `resolvePath()` checks `resolved.startsWith(this.workspaceRoot)`, which is vulnerable to sibling prefix bypass (e.g., `/workspace_secret` passes check for `/workspace`). Enforce path separator boundary: `resolved.startsWith(this.workspaceRoot + path.sep)`.
  - Add `fs.realpath` verification to prevent symlink traversal outside the workspace boundary.
  - Scope `LocalFileSystemProvider` to the active project root directory rather than global `this.workspaceDir` so editor navigation stays confined to the loaded project.

- [ ] 13. Dead Code Elimination in `src/`:
  - `src/runtime/tscircuit.ts`: Empty 0-byte file; delete it.
  - `src/runtime/libraryFs.ts`: Unreferenced file management module from legacy librarian; delete or migrate.
  - `src/utils/cliInteraction.ts`: 270 lines of unused interactive CLI handling that leaves `handler_debug.log` in cwd; delete it.
  - `src/utils/hashing.ts`: Directory/file SHA256 utilities previously used for manifests, now unreferenced; evaluate whether to delete or keep as shared utility.
  - `src/mcp/ui_snapshot/`: Standalone MCP server (port 8083) disconnected from the current MESH multi-cluster architecture; determine whether to deprecate or update.

- [ ] 14. `start.sh` - Port Alignment & Process Management Cleanup:
  - Port range mismatch: `start.sh` scans and kills module cluster ports `8100..8150`, but `ClusterSupervisor` allocates ports `8001..8050`. Update `start.sh` port scanning to cover `8001..8050`.
  - `start.sh` launches `dist/mcp/ui_snapshot/index.js` on port 8083 and refers to the main process as `WS_SERVER_PID`; update labels to reflect the Native Substrate Express API.

- [ ] 15. `package.json` - Dependency Cleanup:
  - Remove unused dependencies: `archiver`, `@types/archiver`, `http-proxy`, `@types/http-proxy`, `ws`, `@types/ws`, `sharp`, and `ky`.
  - Remove `jest` and `ts-jest` from `devDependencies` since testing has migrated to `vitest`.
  - Remove obsolete script `"start:ui_snapshot": "tsx src/mcp/ui_snapshot/index.ts"`.

- [ ] 16. `Dockerfile` & `docker-compose.yml` - Container Configuration Overhaul:
  - `Dockerfile` fails to build because it references non-existent `packages` directory (`COPY packages ./packages`) and non-existent `requirements.txt`.
  - Outdated `EXPOSE` directives in `Dockerfile` (exposing legacy ports 8080–8083, 1080, 3020) and `docker-compose.yml` need updating to export API port `3022`, dev server port `3021`, and MESH cluster ports `8000..8050`.
  - Remove duplicate `VHL_WORKSPACE_DIR` in `docker-compose.yml` and rename service from `vhl-runtime` to `vhl-backend`.

- [ ] 17. `vhl_frontend` - Alignment with Backend Native Substrate:
  - `ProjectStateView.tsx`: Update state interface and UI to display `synthesis_status: { is_synthesizable, is_synthesis_completed }` instead of deprecated `backend_status` and `runtime_status` (which currently show "Offline").
  - `App.tsx`: Remove 5-second polling of obsolete `/api/identify` and `/api/heartbeat`. Add proper error handling and toast notifications when `POST /api/load-project` rejects an invalid project.
  - `CircuitCanvas.tsx`: Ensure circuit canvas uses `/circuit-json` where appropriate and supports the standardized module paths without relying on global CSS resets.
