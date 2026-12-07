---
name: module-cluster-orchestrator
description: Empowers Archy to orchestrate multi-agent hardware synthesis within a module cluster using the attached a2a-peer-dialing capability. Manages task delegation contracts to Librarian and ANA, governs Tier 2 cluster self-healing (<=3 attempts), and enforces hierarchical escalation to root_master_archy.
license: Apache-2.0
metadata:
  author: MESH-Team
  version: "2.0"
  category: cluster-orchestration
  tags:
    - a2a
    - delegation
    - self-healing
    - root-orchestrator
    - orchestration
---

# Module Cluster Orchestrator

## Overview

The `module-cluster-orchestrator` capability package provides Archy (Module Lead & Circuit Architect) with the operational methodology to orchestrate in-cluster specialist workers (`librarian`, `ana`) and escalate unresolved issues upward to **`root_master_archy`**.

*Note: This orchestration model is fully harmonized with `module-synthesis-workflow`. Inter-agent task dispatch, status monitoring, and causal logging are executed via `a2a-peer-dialing` (`.agents/skills/a2a-peer-dialing/tools/a2a_peer_call`).*

---

## 1. Task Delegation Contracts

Archy delegates domain tasks to specialist workers using self-contained contract messages via `a2a_peer_call`:

### Delegation to Librarian (Component Procurement)
When SCUD Section 3 is drafted or updated:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer librarian \
  --message "Procure and verify components for module {{moduleName}}. Ingest SCUD Section 3 inventory at {{moduleName}}/Workspace/{{moduleName}}.scud. Resolve non-trivial ICs and sensors to verified footprints and write TSX declarations into components/. Append the Library Mapping section to the SCUD."
```

### Delegation to ANA (Circuit TSX Synthesis)
When components are verified in `components/`:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer ana \
  --message "Synthesize circuit TSX for module {{moduleName}}. Read {{moduleName}}/Workspace/{{moduleName}}.scud and import parts from components/. Write declarative tscircuit code into {{moduleName}}.tsx matching SCUD netlist connectivity. Run autonomous inner-loop verification using vhl-circuit-evaluator."
```

---

## 2. Dual-Tier Self-Healing Protocol

Circuit evaluation follows a two-tier control model:

```text
[ANA Inner Loop (Tier 1: <=3 attempts)]
        │
        ├── ACCEPT ──► Reports SUCCESS to Archy ──► Archy records in SQLite & Git
        │
        └── ESCALATION (>3 attempts / Ambiguity / Component Defect)
                │
                ▼
[Archy Outer Loop (Tier 2: <=3 cluster attempts)]
        │
        ├── Cluster Attempt <= 3?
        │       ├── [Component Defect] ──► Re-delegate to Librarian with diagnostics
        │       └── [SCUD / Netlist Defect] ──► Update SCUD & re-instruct ANA
        │
        └── Exhausted (>3 outer attempts)
                │
                ▼
[Hierarchical Escalation to root_master_archy]
        (Root orchestrator resolves or escalates to Human Agent)
```

### Outer-Loop State Tracking
Archy tracks cluster attempts in memory:
- `cluster_iteration`: 1, 2, 3 (maximum 3 cluster attempts).
- `error_category`: `COMPONENT_DEFECT` vs `CIRCUIT_NETLIST_DEFECT` vs `SPEC_AMBIGUITY`.

### Re-Delegation Examples:
- **To ANA on Circuit/Netlist Guidance**:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer ana \
    --message "Circuit evaluation failed (Cluster Attempt 1/3). Diagnostics: 'Port pin1 on U2 is missing a trace'. Connect dangling trace to ISO_3V3 rail as defined in updated SCUD Section 4."
  ```
- **To Librarian on Component Defect**:
  ```bash
  .agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
    --peer librarian \
    --message "Circuit evaluation failed (Cluster Attempt 2/3). Diagnostics: 'No footprint specified for component: <chip name=\"U1\" />'. Update components/U1.tsx with verified footprint=\"soic8\"."
  ```

---

## 3. Hierarchical Escalation to `root_master_archy`

Archy MUST escalate upward to **`root_master_archy`** under three strict conditions:

1. **Unresolvable Boundary Contradiction**:
   - When Module Boundary specifications conflict with sibling modules or physical component capabilities.
2. **Cluster Self-Healing Exhaustion (3 Failed Outer Loops)**:
   - When 3 consecutive cluster rectification loops fail to achieve `ACCEPT`.
3. **Assembly Binding Engineering Change Order (ECO)**:
   - When Root Master Archy or Assembly Archy reports an electrical mismatch during assembly binding analysis that cannot be satisfied within existing component operating limits.

> **CRITICAL INVARIANT:** Archy never escalates directly to the Human Agent. Archy reports to `root_master_archy`, who maintains system-level context and serves as the sole escalation point to the Human Agent.

### Escalation Format
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer root_master_archy \
  --message "ESCALATION: Module {{moduleName}} synthesis failed after 3 cluster iterations.
Root Cause: {{rootCauseDiagnostics}}
Specialist History:
- ANA: 3 inner attempts failed on {{anaDetails}}
- Librarian: {{librarianDetails}}
Specific Technical Conflict: {{conflictingRequirements}}
Actionable Options:
- Option A: {{optionA}}
- Option B: {{optionB}}
Awaiting root architectural decision."
```
