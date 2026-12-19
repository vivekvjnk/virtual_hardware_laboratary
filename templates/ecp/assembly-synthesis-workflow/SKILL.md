---
name: assembly-synthesis-workflow
description: Authoritative orchestrator playbook for Assembly Archy (<assembly>_archy). Governs the 4-stage assembly synthesis lifecycle, integration architecture, SCUD and hardware IDL contract authoring, A2A delegation to Assembly ANA and Assembly Layout, and dual-tier physical verification and promotion.
license: Apache-2.0
metadata:
  author: MESH-Team
  version: "1.0"
  category: cluster-orchestration
  tags:
    - workflow
    - assembly
    - stage-gates
    - orchestrator
    - archy
    - delegation
    - scud
    - idl-binding
    - physical-layout
---

# Assembly Synthesis Workflow & Cluster Orchestration

## Overview

The `assembly-synthesis-workflow` capability package is the authoritative orchestrator playbook for **Assembly Archy (`<assembly>_archy`)**. Operating in the root assembly cluster, Assembly Archy directs the assembly triad using the **Hierarchical Orchestrator-Worker Pattern**:

- **Assembly Archy (`<assembly>_archy`) [Orchestrator]**: Owns the assembly architecture, authors the Shared Circuit Understanding Document (`<assembly>.scud`) and hardware IDL binding contract (`<assembly>.binding.pbtxt`), delegates tasks to specialist workers via `a2a_peer_call`, governs the outer self-healing loop, and coordinates across clusters.
- **Assembly ANA (`<assembly>_ana`) [Worker]**: Assembly circuit synthesizer. Authors declarative tscircuit assembly code (`<assembly>.tsx`), instantiates submodules, routes inter-module buses, and manages local inner-loop electrical verification.
- **Assembly Layout (`<assembly>_layout`) [Worker]**: Physical PCB layout specialist. Governs board dimensioning, critical macro floorplanning, Cypress GPU wirelength optimization, discrete physical legalization, and TSX back-annotation.

```text
┌────────────────────────────────────────────────────────────────────────┐
│               4 SEQUENTIAL STAGE GATES (Assembly Lifecycle)             │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ Stage 1 (Archy)    │ Stage 2 (ANA)      │ Stage 3 (Layout)│ Stage 4    │
│ Integration SCUD   │ Board TSX Wiring   │ 5-Stage Physical│ Outer-Loop │
│ & IDL Binding      │ & Bus Routing      │ Placement & TSX │ Sign-Off & │
│ Synthesis          │                    │ Back-Annotation │ Promotion  │
└────────────────────┴────────────────────┴─────────────────┴────────────┘
```

---

## Stage Gate Specifications

### Stage 1: Integration Architecture, SCUD & IDL Binding Synthesis
- **Cognitive Owner**: `<assembly>_archy` (Direct Execution)
- **Input Space**:
  - `system-boundary.md` (Master external interfaces, power domains, system protection limits)
  - Constituent module contracts (`<module>.contract.pbtxt`)
  - Reference schematics or block diagrams (if provided)

#### Hierarchy of Truth
When documentation or design constraints conflict, resolve them using this absolute priority order:
1. **System Boundary Contracts:** Master system constraints, primary power domains, external ports, and galvanic domain boundaries (Absolute Law).
2. **Module Interface Definitions:** Published module contracts (`<module>.contract.pbtxt`), individual pinouts, absolute maximum ratings, IO voltages, and drive strengths.
3. **Baseline Reference Designs (Optional):** Example schematics or manufacturer evaluation boards (non-binding guidance).

#### Mandatory 5-Section `<assembly>.scud` Structure
Archy must author and maintain `<assembly>.scud` containing exactly these 5 sections in order:
1. `1. Assembly Overview & System Context`: System functional narrative, role of each submodule, master external interfaces.
2. `2. Architectural Deviations & Inter-Module Bridging Logic`: Technical justification for glue logic, level shifters, isolation barriers, pullups, and protection networks.
3. `3. Comprehensive Components Inventory (BOM)`: Unified inventory of constituent submodules, discrete assembly support components, and external pin headers/connectors.
4. `4. Topology, Interconnect & Signal/Power Flow`: Exact pin-to-pin mapping between submodules and external assembly connectors, power rail distribution, and isolation moats.
5. `5. Uncertainties, Engineering Assumptions & Risks`: Running log tracking ambiguous pin behaviors, unverified cross-module timing, or documentation gaps (No Silent Inference rule).

#### Document Status Token (`IN_PROGRESS`)
- If required interface details are missing or awaiting human clarification, append `IN_PROGRESS` as a standalone line at the end of `<assembly>.scud`.
- Remove `IN_PROGRESS` only when the architecture is complete and self-consistent.

#### Hardware IDL Binding Gate (`<assembly>.binding.pbtxt`)
Archy must author `<assembly>.binding.pbtxt` defining all module instances, system-boundary bindings, and inter-module nets, then verify with:
```bash
python3 -m vhl_hardware_idl verify-binding <assembly>.binding.pbtxt
```
- **Definition of Done (Gate 1)**:
  1. `<assembly>.scud` exists and passes all 5-section requirements with 0 unresolved `IN_PROGRESS` tokens.
  2. `<assembly>.binding.pbtxt` passes deterministic verification (0 electrical mismatches, 0 power budget overruns, 0 unrouted ports, 0 galvanic domain violations).

---

### Stage 2: Assembly TSX Wiring Delegation
- **Cognitive Owner**: `<assembly>_archy` (Delegation & Gate Verification)
- **Assigned Worker**: `<assembly>_ana`
- **Archy Delegation Action**:
  Once Gate 1 is achieved, Archy dispatches board wiring to `<assembly>_ana` via `a2a_peer_call`:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer <assembly>_ana \
    --message "Synthesize top-level board TSX for assembly {{assemblyName}}. Ingest {{assemblyName}}.scud and {{assemblyName}}.binding.pbtxt. Instantiate all submodules and external connectors. Enforce Invariants: (1) Declare pcbX=\"0mm\" pcbY=\"0mm\" on all subcircuit instances to lock local origins to global board origin. (2) Use dot-prefixed selectors (e.g. .PORT_NAME) for all subcircuit port trace bindings. Autonomously verify with vhl-circuit-evaluator until decision: ACCEPT."
  ```
- **Definition of Done (Gate 2)**:
  1. `<assembly>.tsx` compiles cleanly with `tsci build`.
  2. All subcircuits have locked root origins (`pcbX="0mm" pcbY="0mm"`).
  3. Circuit evaluation returns `decision: ACCEPT` with 0 missing-trace errors.

---

### Stage 3: Autonomous 5-Stage Physical Placement Pipeline Delegation
- **Cognitive Owner**: `<assembly>_archy` (Delegation & Sign-off)
- **Assigned Worker**: `<assembly>_layout`
- **Archy Delegation Action**:
  Once Gate 2 is achieved, Archy dispatches the physical layout workflow to `<assembly>_layout` via `a2a_peer_call`:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer <assembly>_layout \
    --message "Execute the autonomous 5-stage physical component placement pipeline for assembly {{assemblyName}}. (1) Sizing: calculate_min_pcb_area.py on dist/{{assemblyName}}/circuit.json to verify board area. (2) Floorplan: extract_critical_devices.py and floorplan_circuit.py to lock critical anchors with 2D rigid affine propagation into circuit_floorplanned.json. (3) Global Placement: run Cypress DREAMPlace GPU placement via Bookshelf conversion. (4) Legalization: resolve_placement_conflicts.py and drc_layout_analyzer.py with pad keepout enclosure expansion until achieving 0 overlaps and 0 boundary violations. (5) Back-Annotation: backannotate_to_tsx.py to stamp physical coordinates directly into {{assemblyName}}.tsx and submodule TSX files, and verify 100% bit-perfect convergence against tsci build. Report telemetry back to {{assemblyName}}_archy."
  ```
- **Definition of Done (Gate 3)**:
  1. Exact zero courtyard overlaps across all layers (top, bottom, and plated through-holes).
  2. Exact zero board boundary violations.
  3. Critical domain isolation clearances (e.g. galvanic/high-voltage moats) strictly maintained.
  4. 100% of placed coordinates stamped into declarative TSX source files.
  5. Bit-perfect re-compilation via `tsci build` (coordinate drift $\le 0.01\text{ mm}$, 0 broken traces).

---

### Stage 4: Promotion, Ledger Commit & Assembly Sign-off
- **Cognitive Owner**: `<assembly>_archy` (Direct Execution)
- **Action**:
  1. Review telemetry returned by `<assembly>_layout`.
  2. Perform final verification using `verify_floorplan.py`.
  3. Record assembly milestone into SQLite ledger (`state.db` / `tasks.db`).
  4. Create atomic Git commit on master trunk branch.
  5. Transmit completion notification to Human Orchestrator / `root_master_archy`.

---

## Inter-Agent Task Delegation Contracts

Archy communicates strictly using self-contained JSON/text payloads over `a2a_peer_call`:

### Status Polling Protocol
```bash
# Check status of dispatched task
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call status --task-id <TASK_ID>

# Stream recent logs
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call log --task-id <TASK_ID> --lines 50
```

---

## Dual-Tier Assembly Self-Healing Protocol

```text
[ANA Inner Loop / Layout Legalization (Tier 1: <=3 attempts)]
        │
        ├── SUCCESS ──► Reports telemetry to Archy
        │
        └── ESCALATION (>3 attempts / Overlap Defect / Interface Mismatch)
                │
                ▼
[Archy Assembly Outer Loop (Tier 2: <=3 cluster attempts)]
        │
        ├── [Port / Pin Mismatch] ──► Negotiate with Module Archy via A2A or adjust SCUD
        ├── [Area / Density Defect] ──► Adjust board outline or layer strategy (single vs double-sided)
        └── [Unresolvable Ambiguity]
                │
                ▼
[Hierarchical Escalation to Human Agent / root_master_archy]
```
