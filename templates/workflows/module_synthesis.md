# Module Synthesis Workflow Contract: {{moduleName}}

> **Project:** {{projectId}}  
> **Module Worktree:** {{worktreePath}}  
> **Architecture:** MESH Multi-Cluster Autonomous Triad  

---

## 1. Cluster Roles & Responsibilities

- **Lead Orchestrator (`archy`)**: Directs the synthesis lifecycle, translates visual and boundary requirements into `{{moduleName}}.scud`, and coordinates domain workers.
- **Component Specialist (`librarian`)**: Ingests the SCUD component inventory, resolves footprints, and populates `{{moduleName}}/Workspace/imports/`.
- **Circuit Implementer (`ana`)**: Generates `{{moduleName}}.tsx`, runs deterministic circuit evaluation, and rectifies compiler and DRC errors.

---

## 2. Stage Gates & Definitions of Done (DoD)

### Stage 1: SCUD Synthesis & Boundary Ingestion
- **Assigned Peer**: `archy`
- **Definition of Done**:
  1. `{{moduleName}}.scud` exists under `{{moduleName}}/Workspace/` with all 5 mandatory sections.
  2. All external boundary ports and power domains are explicitly mapped.
  3. Hardware IDL contract authored and verified via `vhl_idl_verify {{moduleName}}.contract.pbtxt`.
  4. No dangling or unresolved uncertainties remain in Section 5 (or escalated to HIL).
  5. Literal string `IN_PROGRESS` is removed from the file.

### Stage 2: Component & Footprint Resolution
- **Assigned Peer**: `librarian`
- **Definition of Done**:
  1. Every non-trivial IC, sensor, and connector in the SCUD is resolved to a verified footprint.
  2. Verified TSX components exist under `{{moduleName}}/Workspace/imports/`.
  3. Pin labels and polarities match manufacturer datasheets.
  4. SCUD is updated with the `Library Mapping` table.

### Stage 3: TSX Circuit Synthesis & Verification
- **Assigned Peer**: `ana`
- **Definition of Done**:
  1. `{{moduleName}}.tsx` exports a valid React component representing the synthesized circuit.
  2. Synchronous circuit evaluation via `circuit_evaluator evaluate {{moduleName}}.tsx` returns decision `ACCEPT`.
  3. Zero compilation errors, missing footprints, or DRC violations.
  4. Output circuit JSON is generated under `dist/`.

### Stage 4: Promotion & Semantic Ledger Commitment
- **Assigned Peer**: `archy`
- **Definition of Done**:
  1. Semantic operation recorded in SQLite ledger using `vhl_record_operation`.
  2. Worktree Git branch is committed and ready for stable trunk integration.
