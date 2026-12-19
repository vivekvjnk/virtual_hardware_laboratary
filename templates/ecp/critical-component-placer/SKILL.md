---
name: critical-component-placer
description: Analyzes, partitions, and applies high-reliability manual physical floorplanning to critical electronic components in Circuit JSON designs before delegating non-critical passives to the Cypress GPU placement optimizer. Enforces high-power MOSFET isolation (creepage moats >= 12mm), connector grouping (low-voltage harness clustering vs high-current terminal strips), and planar Z-height packaging segregation. Trigger this skill when performing manual component floorplanning, setting fixed placement anchors, or preparing a circuit.json for Cypress optimization.
license: Apache-2.0
metadata:
  author: MESH-Team
  version: "1.0"
  category: pcb-placement
  tags:
    - pcb-floorplanning
    - critical-components
    - fixed-anchors
    - isolation-moat
    - connector-clustering
    - z-packaging
    - cypress-prep
---

# Critical Component Placer Skill

This capability package provides automated diagnostic inspection tools, physical floorplanning logic, and verification suites to identify and lock **critical, high-power, and connector components** into optimal physical coordinates on a PCB layout, while preparing non-critical passives for delegate placement via the Cypress framework.

---

## 1. Operational Knowledge

The core floorplanning tools are bundled in the `tools/` directory:

### 1. Extract & Categorize Critical Devices

Analyzes any `circuit.json` to identify critical components, power ratings, footprint sizes, and package vertical $Z$-height profiles:

```bash
python3 tools/extract_critical_devices.py path/to/circuit.json [--json-out report.json]
```

Outputs:

- Functional domain classification (`HIGH_POWER_SWITCH`, `HIGH_POWER_TERMINAL`, `LOW_VOLTAGE_HARNESS_CONNECTOR`, `GALVANIC_ISOLATION_BARRIER`, `ANALOG_BMS_CORE`, `AUX_HVPS_STORAGE`).
- Package $Z$-height classification:
  - **Tall profile ($Z > 0.8\text{ mm}$)**: Assigned to Top layer for single-sided enclosure packaging.
  - **Low profile ($Z \le 0.8\text{ mm}$)**: Bottom layer candidate for planar chassis mounting.

### 2. Apply Physical Floorplan Anchors

Applies the verified manual floorplan coordinates, dynamically parameterizing for **ANY PCB dimensions and center offset**:

```bash
# Default / auto-detect dimensions from circuit.json
python3 tools/floorplan_circuit.py input.json output.json

# Explicitly configure board dimensions (e.g. 100x100mm, 120x90mm, 150x100mm)
python3 tools/floorplan_circuit.py input.json output.json --width 100.0 --height 100.0

# Non-origin centered boards or custom edge clearances
python3 tools/floorplan_circuit.py input.json output.json --width 120.0 --height 100.0 --center-x 0.0 --center-y 0.0 --edge-clearance 4.0

# Custom anchor position overrides via external JSON configuration
python3 tools/floorplan_circuit.py input.json output.json --config custom_anchors.json --double-sided
```

### 3. Verify Floorplan Design Rules

Validates that the floorplanned layout satisfies all electrical and geometric design constraints for the target board dimensions:

```bash
python3 tools/verify_floorplan.py path/to/circuit_floorplanned.json [--width 100.0] [--height 100.0]
```

### 4. Full-Circuit Layout DRC & Overlap Analysis

Performs comprehensive pairwise courtyard collision and clearance checks across **ALL 178 components** in the circuit, separating Top and Bottom layers and tracking cross-layer plated holes:

```bash
python3 tools/drc_layout_analyzer.py path/to/circuit_placed.json [--json-out drc_report.json]
```

### 5. Automated & Manual Placement Conflict Resolution

Resolves any remaining overlap conflicts post-placement via an iterative minimum-penetration push-apart legalization engine, while holding all /FIXED anchors static and supporting manual overrides:

```bash
# Automated legalization push-apart to 0 overlaps
python3 tools/resolve_placement_conflicts.py input_placed.json output_clean.json --clearance 0.5

# Manual overrides for specific components
python3 tools/resolve_placement_conflicts.py input_placed.json output_clean.json \
  --override "LDO1: 5.0, -12.0, top" \
  --override "U3: -12.0, -24.0, top"
```

---

## 2. Reasoning Guidance & Architecture Rules

### 1. Physical Isolation Moat ($\ge 12\text{ mm}$)

- High-voltage / high-power switching stages (e.g., Charge/Discharge MOSFETs) must be physically isolated from sensitive low-voltage analog measurement cores (e.g., BMS monitor ICs) by a **$\ge 12\text{ mm}$ keepout barrier**.
- Only galvanically isolated devices (`AMC1301` isolated amplifier, `TLP250` optocouplers, `HMU1228` transformers) may cross this barrier.
- Refer to `references/floorplan_guidelines.md` for creepage standards.

### 2. Power MOSFET Pitch & Anti-Collision

- Power transistors in TO-263 / D2PAK packages have physical widths of $16.65\text{ mm}$.
- Center-to-center pitch must be **$\ge 18\text{ to }22\text{ mm}$** (oriented in dual columns) to avoid courtyard collisions and provide abundant copper pour area for heat dissipation.

### 3. Connector Placement Strategy

- **Low-Voltage Harness Bay**: All low-voltage external headers should be clustered together. This allows the upstream harness to connect through a single localized enclosure port.
- **High-Power Terminal Strip**: High-current power connectors should be organized together on the Top layer with $\ge 30\text{ mm}$ pitch for heavy copper busbar or high-gauge cable lug bolting.

### 4. Single-Sided Packaging Envelope ($Z$-Height Segregation)

- All components with vertical height $Z > 0.8\text{ mm}$ (connectors, bulk capacitors, transformers, inductors, FETs, ICs) are placed on the **Top layer**.
- Only low-profile 0603/0805 SMD passives ($Z \le 0.6\text{ mm}$) are placed on the **Bottom layer**.
- This leaves the bottom surface completely flat, enabling the board to sit flush against an aluminum chassis baseplate or thermal gap pad.

---

## 3. Workflow Instructions

Follow this standard procedure when preparing a layout for automated placement:

1. **Step 1: Extract & Classify Components**  
   Run `tools/extract_critical_devices.py` to identify all critical devices, power stages, and $Z$-height profiles.
2. **Step 2: Apply Manual Floorplan**  
   Run `tools/floorplan_circuit.py` to configure the 100mm × 100mm board outline, lock critical anchors, and assign layers.
3. **Step 3: Verify Floorplan Compliance**  
   Run `tools/verify_floorplan.py` to confirm zero anchor overlaps, $\ge 12\text{ mm}$ isolation gap, connector alignment, and planar bottom layer compliance.
4. **Step 4: Convert to Bookshelf**  
   Run `matrix_converter.py to_bookshelf_pcb` (from `circuitjson-bookshelf-converter`) to generate `.nodes`, `.nets`, `.pl`, `.scl`, `.aux`. Fixed anchors are translated into `: /FIXED` terminals.
5. **Step 5: Delegate to Cypress Optimizer**  
   Dispatch the Bookshelf bundle to `cypress-pcb-placer/tools/run_placer.sh`. The DREAMPlace GPU solver optimizes the remaining 140+ movable passives around the fixed anchors.
6. **Step 6: Back-Annotate & Validate**  
   Back-annotate `.gp.pl` into the final `circuit.json` and run `circuit-json-analysis/tools/analyze_circuit.py` to confirm 0 DRC errors.

---

## 4. Verification Checklist

Before approving a floorplan for automated placement, confirm:

1. **Board Size**: Confirm board outline is exactly $100.0\text{ mm} \times 100.0\text{ mm}$.
2. **Zero Fixed Overlaps**: Confirm 0 courtyard collisions exist among locked anchors.
3. **Isolation Clearance**: Confirm the isolation gap between high-power FETs and analog core is $\ge 12.0\text{ mm}$.
4. **Connector Geometry**: Confirm low-voltage headers are at the Bottom-Left and high-power terminals are along the Right Edge.
5. **Planar Bottom Layer**: Confirm no tall components ($Z > 0.8\text{ mm}$) reside on the bottom layer.
6. **Child Synchronization**: Verify pad and CAD coordinates shifted in lockstep with their parent components.

---

## 5. Complete End-to-End Placement Optimization Workflow

This capability forms the front-end foundation of the hybrid manual-automated PCB layout pipeline:

```text
 ┌────────────────────────────────────────────────────────┐
 │ 1. Board Sizing & Keepout Analysis                     │
 │    calculate_min_pcb_area.py                           │
 │    • Computes theoretical & 2D bin packing bounds      │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 2. Critical Device & Z-Profile Extraction              │
 │    extract_critical_devices.py                         │
 │    • Categorizes high-power, isolated, and tall parts  │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 3. Parametric Floorplan & Fixed Anchor Locking         │
 │    floorplan_circuit.py --width W --height H           │
 │    • Enforces >=12mm isolation moat & connector bay    │
 │    • Segregates Z>0.8mm to Top, passives to Bottom     │
 │    • Locks critical components as /FIXED               │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 4. Floorplan Design Rule Verification                  │
 │    verify_floorplan.py                                 │
 │    • Validates 0 anchor overlaps & creepage distances  │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 5. Bookshelf Format Translation                        │
 │    matrix_converter.py to_bookshelf_pcb                │
 │    • Emits .nodes, .nets, .scl, and .pl with : /FIXED  │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 6. Cypress GPU Non-Linear Placement Optimization       │
 │    run_placer.sh (Google Colab T4 / Local container)   │
 │    • DREAMPlace holds /FIXED anchors static            │
 │    • Optimizes 140+ movable passives to minimize HPWL  │
 └───────────────────────────┬────────────────────────────┘
                             │
 ┌───────────────────────────▼────────────────────────────┐
 │ 7. Back-Annotation & DRC Closure                       │
 │    matrix_converter.py from_bookshelf_pcb              │
 │    • Merges .gp.pl coordinates back into Circuit JSON  │
 │    • Preserves exact manual floorplan anchor positions │
 └────────────────────────────────────────────────────────┘
```

---

## 6. References

- [references/floorplan_guidelines.md](references/floorplan_guidelines.md) — Comprehensive isolation, thermal, and connector placement principles.
- [references/fixed_anchor_spec.md](references/fixed_anchor_spec.md) — Fixed anchor schema and Bookshelf conversion protocol.
