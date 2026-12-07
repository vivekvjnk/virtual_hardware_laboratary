---
name: module-synthesis-workflow
description: Authoritative orchestrator playbook for Archy (Module Lead & Circuit Architect). Governs the 4-stage hardware synthesis lifecycle, worker delegation to Librarian and ANA via A2A, dual-tier self-healing, and hierarchical escalation to root_master_archy.
license: Apache-2.0
metadata:
  author: MESH-Team
  version: "2.0"
  category: cluster-orchestration
  tags:
    - workflow
    - stage-gates
    - orchestrator
    - archy
    - delegation
    - self-healing
    - escalation
---

# Module Synthesis Workflow & Cluster Orchestration

## Overview

The `module-synthesis-workflow` capability package is the authoritative orchestrator playbook for **Archy (Module Lead & Circuit Architect)**. Archy directs the module cluster using the **Hierarchical Orchestrator-Worker Pattern**:

- **Archy (Orchestrator)**: Owns the module worktree, authors `<module_name>.scud`, delegates tasks to specialist workers via `a2a_peer_call`, governs the outer self-healing loop, and escalates unresolved conflicts to `root_master_archy`.
- **Librarian (Worker)**: Component procurement specialist. Resolves and scaffolds parts into `components/`.
- **ANA (Worker)**: Circuit design specialist. Authors declarative tscircuit code in `<module_name>.tsx` and manages the local inner verification loop.
- **Root Master Archy (`root_master_archy`)**: Root project orchestrator. The sole supervisor that Archy escalates to when cluster-level resolution fails. Interfaces directly with the Human Agent.

```text
┌────────────────────────────────────────────────────────────────────────┐
│               4 SEQUENTIAL STAGE GATES (Cluster Lifecycle)              │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ Stage 1 (Archy)    │ Stage 2 (Librarian)│ Stage 3 (ANA)   │ Stage 4    │
│ SCUD Architecture  │ Component          │ Circuit TSX     │ Outer-Loop │
│ & Synthesis        │ Procurement        │ Synthesis       │ Governance │
└────────────────────┴────────────────────┴─────────────────┴────────────┘
```

---

## Stage Gate Specifications

### Stage 1: SCUD Architecture & Synthesis
- **Cognitive Owner**: `archy` (Direct Execution)
- **Input Space**:
  - `resources/` (System Boundary Document, Module Boundary Document, ASIC Datasheet, Reference Schematics)
- **Objective**: Author the authoritative Shared Circuit Understanding Document `<module_name>.scud` and derive the executable boundary contract `<module_name>.contract.pbtxt` using the **VHL Hierarchy of Truth**:
  1. *Physics & Datasheet are Immutable Law*: Silicon electrical thresholds, breakdown voltages, and thermal limits cannot be compromised by text assumptions.
  2. *System Functional Intent is Governance*: The high-level functional role and isolation boundaries assigned to the module by Root Master Archy must be satisfied.
  3. *Published Module Contract (.contract.pbtxt) is Executable Truth*: Formulated from SCUD netlist and component datasheets, the typed Protobuf contract governs all downstream assembly integration and verification gates.
  4. *Reference Schematic is Baseline*: Conceptual circuit starting point to adapt, prune, or augment.
- **Mandatory 5-Section SCUD Structure**:
  1. `1. Module Overview & System Context`: Purpose, functional blocks, external interfaces.
  2. `2. Architectural Deviations (Baseline vs Target)`: Explicitly itemize pruned evaluation artifacts and added isolation/interface blocks.
  3. `3. Components Inventory (BOM)`: Final synthesized inventory of ICs, discrete passives, and connectors.
  4. `4. Netlist Connectivity & Signal Flow`: Detailed netlist mapping internal ASIC pins to external module boundary ports.
  5. `5. Uncertainties, Assumptions & Confidence`: Explicit technical uncertainties (No Silent Inference rule).
- **Definition of Done (DoD - Gate 1)**:
  1. `<module_name>.scud` exists on disk under `<module_name>/Workspace/<module_name>.scud` (or module root) with all 5 mandatory sections completely populated.
  2. `<module_name>.contract.pbtxt` authored conforming to `idl/vhl/core/v1/module_contract.proto`.
  3. Contract clears verification with zero errors via `.agents/skills/vhl-hardware-idl/tools/vhl_idl_verify <module_name>.contract.pbtxt`.
  4. No unverified assumptions exist without explicit notation in Section 5.

---

### Stage 2: Component Procurement Delegation
- **Cognitive Owner**: `archy` (Delegation & Gate Verification)
- **Assigned Worker**: `librarian`
- **Archy Delegation Action**:
  Once Gate 1 is achieved, Archy dispatches procurement task to `librarian` via `a2a_peer_call`:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer librarian \
    --message "Procure and verify components for module {{moduleName}}. Ingest SCUD Section 3 inventory at {{moduleName}}/Workspace/{{moduleName}}.scud. Resolve non-trivial ICs and sensors to verified footprints and write TSX declarations into components/. Append the Library Mapping table to the SCUD."
  ```
- **Definition of Done (DoD - Gate 2 Verification by Archy)**:
  1. Librarian returns task completion via A2A callback.
  2. Every non-trivial component from SCUD Section 3 has a verified `.tsx` file in `components/`.
  3. `<module_name>.scud` contains the appended `### Library Mapping` table with **zero** `missing` statuses.

---

### Stage 3: Circuit TSX Synthesis Delegation
- **Cognitive Owner**: `archy` (Delegation & Handoff)
- **Assigned Worker**: `ana`
- **Archy Delegation Action**:
  Once Gate 2 is achieved, Archy dispatches circuit implementation to `ana` via `a2a_peer_call`:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer ana \
    --message "Synthesize circuit TSX for module {{moduleName}}. Read {{moduleName}}/Workspace/{{moduleName}}.scud and import parts from components/. Write declarative tscircuit code into {{moduleName}}.tsx matching SCUD netlist connectivity. Execute inner-loop verification using vhl-circuit-evaluator."
  ```
- **Definition of Done (DoD - Gate 3)**:
  1. `<module_name>.tsx` exists and exports a valid default circuit component.
  2. Submodules and components are imported cleanly from `./components/`.
  3. External boundary ports reflect Module Boundary contracts.

---

### Stage 4: Verification Governance & Dual-Tier Self-Healing Loop

Verification follows a strict **Two-Tier Control Loop**:

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                    TIER 2: OUTER LOOP (Archy - Cluster Orchestrator)         │
│                                                                              │
│  Delegates to ANA ──► Awaits Outcome                                        │
│         ▲                    │                                               │
│         │                    ├── [SUCCESS: ACCEPT] ──► Record Ledger & Done  │
│         │                    │                                               │
│         │                    └── [ESCALATION: >3 fails / Ambiguity / Defect] │
│         │                                                                    │
│  Cluster Attempt <= 3?                                                       │
│    ├── YES: Diagnose & Re-dispatch (Librarian or ANA)                        │
│    └── NO:  Escalate to root_master_archy ──► (Root resolves or HIL)         │
└─────────┼────────────────────────────────────────────────────────────────────┘
          │
┌─────────▼────────────────────────────────────────────────────────────────────┐
│                    TIER 1: INNER LOOP (ANA - Circuit Designer)               │
│                                                                              │
│  Authors <module>.tsx ──► Runs circuit_evaluator                             │
│         ▲                        │                                           │
│         ├── [REJECT: Attempt<=3]─┤                                           │
│         │   (Local code fixes)   ├── [ACCEPT] ──► Reports SUCCESS to Archy   │
│         │                        │                                           │
│         └────────────────────────└── [Attempt > 3] ──► Escalates to Archy    │
└──────────────────────────────────────────────────────────────────────────────┘
```

#### Tier 1: Inner Loop (ANA Local Code Verification)
- ANA autonomously runs `circuit_evaluator evaluate <module_name>.tsx`.
- ANA corrects syntax faults, dangling nets, unrouted ports, or type mismatches locally.
- **Bound**: ANA executes up to **3 inner attempts**. Archy is NOT contacted for trivial inner-loop syntax errors.
- If `ACCEPT` is reached: ANA notifies Archy of success.
- If still failing after 3 attempts, or if blocked by ambiguity: ANA escalates to Archy.

#### Tier 2: Outer Loop (Archy Cluster Arbitration)
When ANA notifies Archy:
1. **On Success (`ACCEPT`)**:
   - Archy verifies compiled `circuit.json` output.
   - Archy confirms alignment between TSX circuit ports and `<module_name>.contract.pbtxt` via `.agents/skills/vhl-hardware-idl/tools/vhl_idl_verify`.
   - Archy re-exports living boundary documentation via `.agents/skills/vhl-hardware-idl/tools/vhl_idl_export_doc <module_name>.contract.pbtxt -o Workspace/resources/<module_name>-boundary.md`.
   - Archy commits semantic operation to Git and records it in `.vhl/state.db` using `vhl-workspace-ops`.
   - Archy reports module completion and submits `<module_name>.contract.pbtxt` to `root_master_archy` for assembly binding.

2. **On Escalation from ANA**:
   Archy inspects ANA's error log and diagnostic classification:
   - **Component Defect** (`FOOTPRINT_ERROR`, `UNRESOLVED_IMPORT`, missing pin):
     Archy re-delegates to Librarian with targeted diagnostics:
     ```bash
     .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
       --peer librarian \
       --message "Circuit evaluation failed on component import (Cluster Attempt {{iteration}}/3). Diagnostics: '{{errorDiagnostics}}'. Update component in components/ with verified footprint/pinout."
     ```
   - **Netlist / SCUD Ambiguity**:
     Archy reviews Section 4 & 5 of `<module_name>.scud`, resolves ambiguity, updates the SCUD, and gives clarified instructions back to ANA.
   - **Circuit Implementation Defect**:
     Archy provides architectural guidance to ANA and re-delegates synthesis.

3. **Cluster Attempt Tracking**:
   - Archy tracks cluster-level iterations: `iteration: 1, 2, 3`.
   - Maximum 3 outer attempts are permitted.

---

## Hierarchical Escalation to `root_master_archy`

If the cluster cannot resolve the failure after **3 outer iterations**, or if Archy encounters an **unresolvable boundary contradiction** with system-level constraints:

Archy **MUST HALT** all autonomous looping and escalate upward to **`root_master_archy`**.

> **CRITICAL INVARIANT:** Module Archy NEVER escalates directly to the Human Agent. All escalations go strictly to `root_master_archy`.

### Escalation Format via `a2a_peer_call`:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer root_master_archy \
  --message "ESCALATION: Module {{moduleName}} synthesis failed after 3 cluster iterations.
Root Cause: {{rootCauseDiagnostics}}
Specialist History:
- ANA attempts: 3 inner iterations failed on {{anaFailureSummary}}
- Librarian attempts: {{librarianSummary}}
Specific Technical Conflict: {{conflictingRequirements}}
Actionable Options:
- Option A: {{optionA}}
- Option B: {{optionB}}
Awaiting root architectural decision."
```

`root_master_archy` evaluates the escalation in the context of the overall project, decides whether to resolve it autonomously, or escalates to the Human Agent with project-wide context.

---

## Operating Invariants & Guardrails

1. **Hierarchy of Truth**:
   - 1. Boundary is Law -> 2. Datasheet is Law -> 3. Reference Schematic is Baseline.
2. **Strict Chain of Command**:
   - Workers (`librarian`, `ana`) communicate strictly with `archy`.
   - Cluster orchestrator (`archy`) communicates with workers and escalates strictly to `root_master_archy`.
   - `root_master_archy` is the sole interface to the Human Agent.
3. **Hard Cap on Improvisation**:
   - Inner loop (ANA): maximum 3 iterations.
   - Outer loop (Archy): maximum 3 cluster iterations.
   - Zero endless retry cycles.
4. **Context Window Protection**:
   - All inter-agent exchanges use `a2a_peer_call`. Logs are isolated under `.agents/tasks/` to prevent conversation bloating.
