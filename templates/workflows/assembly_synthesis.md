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
- **Physical Layout Specialist (`<assembly>_layout`)**: Governs PCB board sizing, macro floorplanning, automated Cypress GPU global placement, discrete physical legalization, and TSX back-annotation.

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
  2. All subcircuit instances explicitly declare `pcbX="0mm" pcbY="0mm"` to lock local origin to global board origin (preventing auto-centering drift).
  3. Subcircuit port selectors use dot prefixes (e.g. `.PORT_NAME`) to bind internal subcircuit ports cleanly.
  4. Inter-module signal and power nets routed without dangling nets.
  5. Synchronous circuit evaluation returns decision `ACCEPT`.

### Stage 3: Autonomous 5-Stage Physical Placement Pipeline & TSX Back-Annotation
- **Assigned Peer**: `<assembly>_layout`
- **Protocol**:
  1. **Stage 3.1: Board Sizing & Area Analysis (`calculate_min_pcb_area.py`)**:
     - Compute theoretical minimum keepout area and 2D bin-packing footprint (single- and double-sided).
     - Verify sufficiency against target board outline `<board width=... height=... />`.
  2. **Stage 3.2: Critical Macro Floorplanning (`critical-component-placer`)**:
     - Identify critical anchors (perimeter connectors, central MCUs/ICs, power switches, isolation barriers).
     - Apply parametric coordinates with full 2D rigid-body affine transformation across all child elements (pads, plated holes, courtyards, silkscreens, 3D CAD models).
     - Lock fixed anchors (`is_fixed: true`) in `circuit_floorplanned.json`.
  3. **Stage 3.3: Global Wirelength Placement (`cypress-pcb-placer`)**:
     - Convert design to Bookshelf format (`.nodes`, `.nets`, `.pl`, `.scl`) preserving fixed anchors.
     - Execute Nesterov electrostatic global placement via Cypress DREAMPlace GPU worker.
     - Back-annotate movable components into `circuit_placed.json`.
  4. **Stage 3.4: Discrete Physical Legalization & Full-Board DRC (`resolve_placement_conflicts.py` & `drc_layout_analyzer.py`)**:
     - Validate and expand courtyard boundaries to fully enclose copper pads and plated through-holes.
     - Execute iterative minimum-penetration push-apart legalization enforcing minimum spacing buffer ($\ge 0.20\text{ mm}$).
     - Verify 0 courtyard overlaps, 0 through-hole cross-layer collisions, and 0 board boundary violations.
  5. **Stage 3.5: TSX Back-Annotation & Deterministic Re-compilation (`backannotate_to_tsx.py`)**:
     - Stamp final legalized physical coordinates (`pcbX`, `pcbY`, `pcbRotation`, `layer`) into `<assembly>.tsx` and constituent module source files.
     - Recompile via `tsci build` and mathematically verify 100% convergence (maximum coordinate delta $\le 0.01\text{ mm}$).
- **Definition of Done**:
  1. Exact zero courtyard overlaps (top, bottom, and through-hole cross-layer).
  2. Exact zero board boundary extensions.
  3. Critical domain isolation clearances (e.g. galvanic / HV barrier) strictly maintained.
  4. 100% of placed coordinates stamped into declarative TSX source files.
  5. Bit-perfect re-compilation via `tsci build` with zero broken trace errors.
  6. Sign-off report transmitted to `<assembly>_archy` via `a2a_peer_call`.

### Stage 4: Promotion & Assembly Verification
- **Assigned Peer**: `<assembly>_archy`
- **Definition of Done**:
  1. Final board passes full design rule check.
  2. Git commit created on master trunk branch and recorded in SQLite state ledger.
