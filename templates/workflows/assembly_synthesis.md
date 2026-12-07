# Root Assembly Synthesis Workflow Contract

> **Project:** {{projectId}}  
> **Root Worktree:** {{rootWorktreePath}}  
> **Architecture:** MESH Multi-Cluster Assembly Flat Cluster (Port 8000)  
> **Configured Assemblies:** {{configuredAssemblies}}  

---

## 1. Assembly Cluster Roles & Namespacing

For each top-level assembly (`<assembly>`), the root cluster operates a flat triad:
- **Lead Assembly Architect (`<assembly>_archy`)**: Ingests `system-boundary.md`, communicates across clusters with module Archies via A2A, and authors `<assembly>.scud`.
- **Assembly Synthesizer (`<assembly>_ana`)**: Assembles and wires submodules into top-level TSX board code (`<assembly>.tsx`), invoking circuit evaluation.
- **Physical Layout Specialist (`<assembly>_layout`)**: Sets PCB board dimensions, component keepouts, layer stackup, and tunes Cypress autorouter constraints.

---

## 2. Stage Gates & Definitions of Done (DoD)

### Stage 1: System Intent Ingestion, Binding Synthesis & Inter-Cluster Coordination
- **Assigned Peer**: `<assembly>_archy`
- **Definition of Done**:
  1. Top-level `<assembly>.scud` reflects complete system architecture intent and inter-module pinouts.
  2. Published module contracts (`<module>.contract.pbtxt`) ingested from constituent module clusters.
  3. Top-level assembly binding `<assembly>.binding.pbtxt` authored and clears all deterministic verification gates via `vhl_idl_verify` (zero electrical mismatches, zero power budget overruns, all galvanic domain crossings verified).
  4. Inter-module discrepancies reconciled with module Archies via A2A or escalated to `root_master_archy`.
  5. No ambiguous or silent inferences remain in Section 5.

### Stage 2: Top-Level Assembly Wiring & Bus Routing
- **Assigned Peer**: `<assembly>_ana`
- **Definition of Done**:
  1. `<assembly>.tsx` instantiates all required module components.
  2. Inter-module signal and power nets routed without dangling nets.
  3. Synchronous circuit evaluation returns decision `ACCEPT`.

### Stage 3: Board Dimensioning, Critical Placement & Cypress Autorouting
- **Assigned Peer**: `<assembly>_layout`
- **Definition of Done**:
  1. Board outline and dimensions calculated with appropriate clearance.
  2. Critical isolation barriers maintained (e.g. HV vs LV).
  3. Autorouter parameters tuned with 100% completion.

### Stage 4: Promotion & Assembly Verification
- **Assigned Peer**: `<assembly>_archy`
- **Definition of Done**:
  1. Final board passes full design rule check.
  2. Git commit created on master trunk branch and recorded in SQLite state ledger.
