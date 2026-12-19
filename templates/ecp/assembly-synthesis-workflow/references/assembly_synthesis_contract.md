# Assembly Synthesis Workflow Contract Reference

This document serves as the normative reference for the 4-stage assembly synthesis lifecycle orchestrated by `<assembly>_archy`.

## Architectural Invariants

1. **Hierarchy of Truth**:
   - Level 1: System Boundary Contract (`system-boundary.md`)
   - Level 2: Module Interface Contracts (`<module>.contract.pbtxt`)
   - Level 3: Baseline Reference Designs (informative only)

2. **Subcircuit Placement Invariant**:
   - In `tscircuit`, all subcircuits must specify `pcbX="0mm" pcbY="0mm"` at instantiation. Without explicit coordinates, `tscircuit` auto-centers the subcircuit bounding box around local origin, causing global coordinate drift when components are placed inside.

3. **Subcircuit Port Trace Invariant**:
   - Internal subcircuit ports require dot prefixes (e.g. `connectsTo={["SUBMODULE.PORT"]}` or `<trace from=".PORT" to="..." />`) to ensure the compiler binds to the exposed port rather than an undefined net.

4. **Pad Enclosure Invariant**:
   - Footprints with pin pads or through-holes overflowing their nominal courtyard bounding box must be expanded prior to discrete push-apart legalization to guarantee zero copper clearance violations.

5. **Declarative TSX Single Source of Truth**:
   - All physical layout coordinates (`pcbX`, `pcbY`, `pcbRotation`, `layer`) must be back-annotated directly into the source TSX files so that future `tsci build` regenerations produce identical, reproducible hardware outputs.
