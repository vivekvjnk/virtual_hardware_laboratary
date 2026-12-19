---
name: circuit-json-analysis
description: Analyzes Circuit JSON files for structural component relationships, domain mappings (source, schematic, pcb, cad), geometric layout DRC violations (courtyard overlaps, solder paste misalignments, pad clearances), and calculates the absolute minimum and practical PCB area required for single- or double-sided placement without overlaps. Trigger this skill whenever analyzing a circuit.json file, inspecting PCB placement, sizing boards, or performing design rule checks on Circuit JSON data.
license: Apache-2.0
metadata:
  author: MESH-Team
  version: "1.1"
  category: pcb-layout
  tags:
    - circuit-json
    - drc
    - layout-analysis
    - pcb
    - floorplanning
    - area-calculation
---

# Circuit JSON Analysis Skill

This skill provides step-by-step guidance and deterministic tooling for inspecting, validating, and performing Design Rule Checks (DRC) on `circuit.json` files.

---

## 1. Operational Knowledge

The core diagnostic and sizing executables for this capability are bundled in the `tools/` directory.

### 1. Running Layout Analysis & DRC
Execute the automated analysis tool against a target `circuit.json` file:

```bash
python3 tools/analyze_circuit.py path/to/circuit.json
```

The tool produces a diagnostic report containing:
- **Summary**: Element counts by domain prefix (`source_`, `schematic_`, `pcb_`, `cad_`).
- **Component Mapping**: Inter-domain structural links between `source_component` and `pcb_component`.
- **Overlap Issues**: Precise bounding-box overlaps in courtyards (`pcb_courtyard_rect`) and solder paste stencil layers (`pcb_solder_paste`).
- **DRC Warnings & Errors**: Built-in warning/error objects contained within the Circuit JSON.

### 2. Calculating Minimum PCB Area & Placement Sizing
Execute `calculate_min_pcb_area.py` to determine the theoretical minimum, geometric packed (zero overlap), and practical routable PCB areas:

```bash
# Basic single-sided minimum area calculation
python3 tools/calculate_min_pcb_area.py path/to/circuit.json

# Double-sided placement simulation (balanced optimal area)
python3 tools/calculate_min_pcb_area.py path/to/circuit.json --double-sided --partition balanced

# Double-sided placement simulation (standard: ICs/FETs/Connectors Top, Passives Bottom)
python3 tools/calculate_min_pcb_area.py path/to/circuit.json --double-sided --partition standard

# Custom keepout margins, edge clearance, and aspect ratio
python3 tools/calculate_min_pcb_area.py path/to/circuit.json --keepout-margin 0.25 --edge-clearance 1.0 --aspect-ratio 1.5

# Export detailed telemetry to JSON and CSV
python3 tools/calculate_min_pcb_area.py path/to/circuit.json --json-out report.json --csv-out keepouts.csv
```

The tool computes:
- **Theoretical Minimum Area**: Exact mathematical sum of component keepout / courtyard areas ($\sum \text{Area}_i$).
- **Geometric 2D Packing Minimum**: Maximal Rectangles Best-Short-Side-Fit (MaxRects-BSSF) 2D bin packing yielding the tightest non-overlapping enclosing PCB bounding box $[W \times H]$ + edge clearance.
- **Dual-Layer Bin Packing**: Simultaneous 2D packing on Top and Bottom layers ensuring neither side overlaps while constraining external connectors to the Top layer.
- **Practical Routable PCB Area**: Layer-aware routing budget (IPC-2221) for traces, escape channels, and vias.
- **Existing Board Assessment**: Compares required area against `pcb_board` in the JSON to verify sufficiency.

---

## 2. Reasoning Guidance

When inspecting or diagnosing Circuit JSON layout artifacts:

### Deep Domain Knowledge Reference
Refer to `references/circuit_json_schema.md` for in-depth structural models, domain prefix definitions (`source_`, `schematic_`, `pcb_`, `cad_`), and foreign key hierarchies.

### Structural Integrity Rules
1. **Source Domain**: Every logical component MUST have a unique `source_component_id`. Associated `source_port` items reference `source_component_id`.
2. **PCB Domain**: Every physical footprint (`pcb_component`) MUST link to `source_component_id`. Sub-geometries (`pcb_smtpad`, `pcb_solder_paste`, `pcb_silkscreen_*`, `pcb_courtyard_*`) MUST link to their parent `pcb_component_id`.
3. **CAD Domain**: 3D models (`cad_component`) MUST reference both `pcb_component_id` and `source_component_id`.

### Diagnostic Decision Flow
- **Courtyard Overlaps**: Indicates physical collisions between components on the board layout.
- **Solder Paste Overlaps at Origin `(0,0)`**: Indicates unapplied coordinate transformation matrices (child elements remain at local origin instead of world coordinates).
- **Unconnected Pins**: Search for `source_pin_missing_trace_warning` objects in the JSON payload.
- **Board Area Sufficiency**: If components overlap despite board dimensions being larger than `geometric_packing_minimum`, the issue is coordinate partitioning / packing, not board size. If `board_area < geometric_packing_minimum`, the PCB is physically undersized and must be expanded.

---

## 3. Workflow Instructions

Follow this standard procedure when working with Circuit JSON:

1. **Step 1: Automated DRC Run**  
   Run `python3 tools/analyze_circuit.py <path_to_circuit.json>` to capture immediate layout issues and overlaps.
2. **Step 2: Minimum PCB Area & Placement Sizing**  
   Run `python3 tools/calculate_min_pcb_area.py <path_to_circuit.json>` (optionally with `--double-sided`) to determine whether the board outline is physically sufficient to place all components without overlap.
3. **Step 3: Relational Hierarchy Validation**  
   If errors are reported, consult `references/circuit_json_schema.md` to verify missing foreign key references or unlinked components.
4. **Step 4: Geometry & Clearance Inspection**  
   Check generated DRC warnings for courtyard overlaps, pad clearance errors, or unmapped `pcb_component` instances.

---

## 4. Verification

An agent must verify the following criteria to confirm successful execution and validity of a `circuit.json` file:

1. **Zero Courtyard Overlaps**: Confirm `overlap_issues` section in the output of `tools/analyze_circuit.py` contains 0 `courtyard_overlap` errors.
2. **Zero Solder Paste Misalignments**: Confirm no `solder_paste_overlap` errors exist at `(0, 0)`.
3. **Valid Domain Mappings**: Ensure all `source_component` objects have corresponding `pcb_component` objects assigned.
4. **Board Area Sufficiency**: Ensure `existing_board_area >= total_minimum_pcb_area_mm2` computed by `tools/calculate_min_pcb_area.py`.
5. **Clean DRC Log**: Verify `drc_warnings_errors` list contains no unresolved critical errors.
