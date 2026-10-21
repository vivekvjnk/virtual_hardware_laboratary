# VHL Multi-Cluster Agent Hierarchy & 4-Tier Escalation Architecture

> **Document Version:** 1.0.0  
> **Date:** October 2026  
> **Status:** Authoritative Architectural Specification  
> **Target Subsystem:** `vhl-runtime-mosaic`  
> **Key Pattern:** Hierarchical Orchestrator-Worker Pattern with Single-Responsibility ECPs  

---

## 1. Executive Summary

The Virtual Hardware Laboratory (VHL) autonomous multi-agent hardware synthesis platform organizes multi-agent execution into **isolated Agent Clusters** corresponding to hardware modules and top-level board assemblies.

To prevent cognitive clutter, circular execution loops, and token bloat across agents, the system strictly enforces:
1. **Hierarchical Orchestrator-Worker Pattern**: Clear separation between high-level architectural orchestrators and domain-specialist workers.
2. **One Primary Workflow ECP per Agent (1:1 Mapping)**: Every agent is assigned exactly one primary lifecycle workflow capability package that defines its operating procedures, eliminating redundant cross-agent prompt injection.
3. **4-Tier Escalation Ladder**: A bounded escalation hierarchy ($\le 3$ attempts per tier) guaranteeing that technical issues are resolved at the lowest viable level of abstraction, completely isolating the Human Agent from low-level compiler and syntax noise.

---

## 2. System-Wide Agent Topology

```text
                               ┌────────────────────────────────┐
                               │          Human Agent           │
                               │      (Product Authority)       │
                               └───────────────▲────────────────┘
                                               │ (Tier 4: HIL Escalation Only)
                               ┌───────────────▼────────────────┐
                               │       root_master_archy        │
                               │   (Root Project Orchestrator)  │
                               └───────────────▲────────────────┘
                                               │
               ┌───────────────────────────────┴───────────────────────────────┐
               │ (Tier 3: Cluster Escalation)                                  │ (Tier 3: Cluster Escalation)
 ┌─────────────▼───────────────┐                                 ┌─────────────▼───────────────┐
 │            archy            │                                 │       assembly_archy        │
 │ (Module Cluster Orchestrator│                                 │(Assembly Cluster Orchestrator│
 └──────┬─────────────┬────────┘                                 └─────────────┬───────────────┘
        │             │                                                        │
        │ (Tier 2)    │ (Tier 2)                                               │ (Tier 2)
 ┌──────▼──────┐ ┌────▼────────┐                                        ┌──────▼────────┐
 │  librarian  │ │     ana     │                                        │  assembly_ana │
 │ (Procurement│ │ (TSX Design │                                        │ (Interconnect │
 │   Worker)   │ │ & Inner Eval│                                        │ Router Worker)│
 └─────────────┘ └─────────────┘                                        └───────────────┘
                        │ (Tier 1: Autonomous Inner Loop)
                 [<= 3 Local Rectification Attempts]
```

### Architectural Roles:
- **`root_master_archy`**: The highest-authority agent in the project. Supervises all module and assembly clusters, arbitrates cross-cluster conflicts, and acts as the **sole interface** to the Human Agent.
- **Module `archy` / Assembly `assembly_archy`**: Cluster Orchestrators. Own their dedicated Git worktrees, author Shared Circuit Understanding Documents (`.scud`), delegate work to specialist workers, and govern the cluster-level self-healing loop.
- **`librarian`**: Specialist Worker under Archy. Scours JLCPCB registries and imports verified component footprints into `components/`.
- **`ana` / `assembly_ana`**: Specialist Worker under Archy. Translates SCUD specifications into declarative tscircuit TSX code and executes autonomous inner-loop compiler/DRC verification.
- **`layout_engineer` / `assembly_layout`**: Physical Layout Specialist Worker under Archy. Drives macro floorplanning, Cypress GPU placement, and physical DRC validation.

---

## 3. The 4-Tier Escalation Ladder

The escalation ladder enforces bounded problem resolution at every layer. No agent may bypass an intermediate tier.

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                              THE 4-TIER ESCALATION LADDER                              │
├──────┬──────────────────────┬────────────────────────────┬─────────────┬───────────────┤
│ Tier │ Actor                │ Scope of Responsibility    │ Max Bounds  │ Next Target   │
├──────┼──────────────────────┼────────────────────────────┼─────────────┼───────────────┤
│  1   │ ANA (Worker)         │ Code syntax, net typos,    │ <= 3 inner  │ Module Archy  │
│      │                      │ unrouted ports, TS errors  │ attempts    │               │
├──────┼──────────────────────┼────────────────────────────┼─────────────┼───────────────┤
│  2   │ Archy (Cluster Lead) │ Component procurement,     │ <= 3 cluster│ root_master_  │
│      │                      │ SCUD netlists, BOM defects │ attempts    │ archy         │
├──────┼──────────────────────┼────────────────────────────┼─────────────┼───────────────┤
│  3   │ root_master_archy    │ Inter-module boundaries,   │ Autonomous  │ Human Agent   │
│      │ (Project Lead)       │ project architecture       │ resolution  │               │
├──────┼──────────────────────┼────────────────────────────┼─────────────┼───────────────┤
│  4   │ Human Agent          │ Product trade-offs,        │ Final HIL   │ System        │
│      │ (Engineer/User)      │ spec modifications         │ authority   │ Settlement    │
└──────┴──────────────────────┴────────────────────────────┴─────────────┴───────────────┘
```

### Tier 1: Inner-Loop Code Verification (ANA)
- **Executor**: `ana` using `vhl-circuit-evaluator` CLI tool.
- **Scope**: Local syntax errors (`SYNTAX_ERROR`), dangling nets, missing traces to ports (`UNROUTED_PORT`), pin label mismatches (`COMPONENT_PIN_MISMATCH`), and TypeScript types (`TYPE_ERROR`).
- **Autonomy**: ANA possesses complete autonomy to modify `<module_name>.tsx` and re-evaluate. ANA **never** interrupts Archy with trivial compilation failures during the inner loop.
- **Bounding & Exit Criteria**:
  - `ACCEPT`: ANA reports successful completion to Archy.
  - `Exhaustion (> 3 attempts)`: ANA halts and escalates to Archy with error diagnostics.

### Tier 2: Cluster Arbitration & Outer Loop (Archy)
- **Executor**: `archy` orchestrating `librarian` and `ana`.
- **Trigger**: Escalation from ANA due to:
  1. Inner-loop exhaustion (3 consecutive compiler failures).
  2. Specification ambiguities or contradictions in `<module_name>.scud`.
  3. Component defects (`UNRESOLVED_IMPORT` or invalid footprint in `components/`).
- **Archy Actions**:
  - *Component Defect*: Re-delegates targeted fix to `librarian` via `a2a_peer_call`.
  - *SCUD / Netlist Ambiguity*: Resolves discrepancy using the Hierarchy of Truth, updates `<module_name>.scud`, and issues revised guidance to `ana`.
  - *Circuit Topology Defect*: Provides architectural structural guidance to `ana`.
- **Bounding & Exit Criteria**:
  - Maximum **3 cluster iterations**.
  - If resolved: Archy records semantic operation `CIRCUIT_EVALUATION` to SQLite (`.vhl/state.db`) and commits to Git.
  - If unresolved after 3 attempts: Archy escalates to `root_master_archy`.

### Tier 3: Project-Wide Arbitration (`root_master_archy`)
- **Executor**: `root_master_archy` operating at project root.
- **Trigger**: Escalation from a module or assembly Archy due to:
  1. Cluster self-healing exhaustion (3 failed outer loops).
  2. Inter-module boundary contradictions (e.g. Module A UART pins mismatch Module B transceiver pins).
  3. System-level physical or electrical constraint violations.
- **Root Master Actions**:
  - Evaluates issue against full project context (`system-boundary.md`, inter-cluster roster, overall BOM).
  - Arbitrates autonomously if resolution falls within project specifications (e.g. adjusting boundary contracts, reassigning GPIOs, swapping component families).
- **Bounding & Exit Criteria**:
  - If resolvable: Dispatches authoritative directives back to cluster Archies.
  - If fundamentally irreconcilable: Prepares structured technical brief and escalates to Tier 4 (Human Agent).

### Tier 4: Human-in-the-Loop (Human Agent)
- **Executor**: Human Engineer.
- **Trigger**: Fundamental product trade-offs, conflicting hardware constraints with no technical solution, or obsolete/unprocurable primary silicon.
- **Protocol**:
  - Only `root_master_archy` may interface with the Human Agent.
  - The escalation brief must contain:
    1. **Root Cause**: Explicit diagnostic logs and conflicting specifications.
    2. **Execution History**: Summary of what ANA, Librarian, and Archy attempted across tiers.
    3. **Actionable Options**: 2–3 concrete, mutually exclusive engineering alternatives.

---

## 4. Agent Capability & ECP Matrix (1:1 Mapping)

Every agent maintains exactly one primary workflow ECP tailored to its operational responsibilities, complemented only by essential utility tool skills:

| Agent | Scope | Primary Workflow ECP (1:1) | Tool & Utility Skills | Communication Authority |
|---|---|---|---|---|
| **`root_master_archy`** | Entire Project Root | `project-orchestrator-workflow` | `vhl-workspace-ops`, `a2a-peer-dialing` | May dial cluster Archies; Sole dialer to Human |
| **`archy`** | Module Worktree | **`module-synthesis-workflow`** | `schematic-asset-analyst`, `vhl-workspace-ops`, `a2a-peer-dialing` | Dials `librarian`, `ana`, and `root_master_archy` |
| **`librarian`** | Module Worktree | **`component-procurement-workflow`** | `tsci-component-resolver`, `vhl-workspace-ops`, `a2a-peer-dialing` | Dials strictly `archy` |
| **`ana`** | Module Worktree | **`tscircuit-circuit-designer`** | `vhl-circuit-evaluator`, `vhl-workspace-ops`, `a2a-peer-dialing` | Dials strictly `archy` |
| **`layout_engineer`** | Module Worktree | **`cypress-pcb-placer`** | `circuit-json-analysis`, `circuitjson-bookshelf-converter`, `vhl-workspace-ops`, `a2a-peer-dialing` | Dials strictly `archy` |
| **`assembly_archy`** | Root Board Worktree | **`assembly-orchestrator-workflow`** | `vhl-workspace-ops`, `a2a-peer-dialing` | Dials assembly workers and `root_master_archy` |
| **`assembly_ana`** | Root Board Worktree | **`tscircuit-circuit-designer`** | `vhl-circuit-evaluator`, `vhl-workspace-ops`, `a2a-peer-dialing` | Dials strictly `assembly_archy` |

---

## 5. Sequential Lifecycle Gates & Definitions of Done (DoD)

```text
┌───────────────┐     ┌───────────────┐     ┌───────────────┐     ┌───────────────┐
│ STAGE GATE 1  │────►│ STAGE GATE 2  │────►│ STAGE GATE 3  │────►│ STAGE GATE 4  │
│  SCUD Synthesis│     │  Procurement  │     │  TSX Synthesis│     │  Verification │
│   (Archy)     │     │  (Librarian)  │     │     (ANA)     │     │(Archy Outer & │
│               │     │               │     │               │     │  ANA Inner)   │
└───────────────┘     └───────────────┘     └───────────────┘     └───────────────┘
```

### Stage Gate 1: SCUD Architecture & Synthesis
- **Owner**: `archy` (Direct execution)
- **DoD**:
  1. `<module_name>.scud` generated under `<module_name>/Workspace/<module_name>.scud`.
  2. Contains all 5 mandatory sections:
     - `1. Module Overview & System Context`
     - `2. Architectural Deviations (Baseline vs Target)`
     - `3. Components Inventory (BOM)`
     - `4. Netlist Connectivity & Signal Flow`
     - `5. Uncertainties, Assumptions & Confidence`
  3. Adheres strictly to the **Hierarchy of Truth**:
     - *Boundary is Law* > *Datasheet is Law* > *Reference Schematic is Baseline*.

### Stage Gate 2: Component Procurement
- **Owner**: `librarian` (Worker delegated by Archy)
- **DoD**:
  1. All non-trivial ICs, sensors, and connectors from SCUD Section 3 are resolved into `components/<Name>.tsx`.
  2. Built-in primitives (resistors, capacitors, inductors, diodes, LEDs) are excluded from procurement.
  3. Every imported part passes syntax verification.
  4. Appended `### Library Mapping` table in `<module_name>.scud` contains zero `missing` statuses.

### Stage Gate 3: Circuit TSX Synthesis
- **Owner**: `ana` (Worker delegated by Archy)
- **DoD**:
  1. Declarative tscircuit code authoring strictly in `<module_name>.tsx`.
  2. All non-trivial components imported from `./components/<Name>.tsx`.
  3. Circuit topology structured via BFS with Degree Centrality (BFS-DC).
  4. External boundary ports reflect Module Boundary specification with exact names and directions.

### Stage Gate 4: Verification & Settlement
- **Owner**: `ana` (Tier 1 inner verification) + `archy` (Tier 2 governance & settlement)
- **DoD**:
  1. `circuit_evaluator evaluate <module_name>.tsx` returns `decision: ACCEPT` and `status: Success`.
  2. Valid `circuit.json` generated on disk.
  3. Zero unrouted boundary ports or fatal DRC errors.
  4. Semantic operation `CIRCUIT_EVALUATION` recorded in `.vhl/state.db` and committed to Git.

---

## 6. Communication & Context Window Protection Invariants

1. **Strict Downward & Upward Delegation**:
   - Workers (`ana`, `librarian`) never communicate with sibling workers directly; all coordination flows through `archy`.
   - Cluster orchestrators (`archy`) never communicate with the Human Agent directly; all escalations flow through `root_master_archy`.
2. **Asynchronous A2A Dialing**:
   - All inter-agent tasks and status checks are performed via `a2a_peer_call`.
   - Delegation payloads are self-contained contracts referencing filesystem artifacts.
3. **Causal Log Isolation**:
   - Detailed logs and conversation history reside under `.agents/tasks/`, preventing prompt context bloat during multi-turn syntheses.
4. **Deterministic Substrate Execution**:
   - Code evaluation and Git commits are strictly deterministic operations executed via VHL substrate tools, eliminating cognitive hallucination in verification states.
