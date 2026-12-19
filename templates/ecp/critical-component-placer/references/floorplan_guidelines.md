# PCB Floorplan & Physical Architecture Guidelines

This reference provides technical design principles for partitioning, floorplanning, and isolating mixed-voltage electronic circuits in Circuit JSON layouts before running automated placement optimization.

---

## 1. Voltage Domain & Creepage Segregation

Mixed-voltage power designs (such as Battery Management Systems, inverters, and motor controllers) feature both high-power/high-voltage rails and sensitive low-noise analog measurement circuits.

### Physical Isolation Barrier (Moat)
- **Minimum Creepage Gap**: Maintain a dedicated keepout moat of **$\ge 12\text{ mm}$** between the high-power switching stage and low-voltage analog cores.
- **No Copper Traces in Barrier**: No low-voltage traces or ground planes may traverse the isolation moat on any layer, except at designated galvanically isolated bridging devices.
- **Bridging Components**: Only optocouplers (`TLP250`), isolated amplifiers (`AMC1301`), and pulse isolation transformers (`HMU1228`) may span across the barrier.

---

## 2. High-Power MOSFET Placement & Thermal Management

### Avoiding Footprint Pitch Collisions
- Power transistors in TO-263, D2PAK, or TO-220 packages have physical package widths of $16\text{ to }18\text{ mm}$.
- **Pitch Rule**: When lining up MOSFETs in parallel (e.g., Charge and Discharge FET banks), set the center-to-center pitch to **$\ge 18\text{ to }22\text{ mm}$**. Setting spacing less than the component body width causes severe courtyard overlap errors and thermal choke points.
- **Column / Grid Architecture**: Use dual-column arrangements (e.g., Charge FETs in Column 1, Discharge FETs in Column 2) adjacent to edge power terminals.

---

## 3. Connector Placement & Cable Harness Clustering

Placing connectors haphazardly around a board drastically inflates wiring harness complexity and introduces noise coupling into low-voltage signals.

### Rules of Connector Placement
1. **Low-Voltage Harness Clustering**:
   - All external low-voltage connectors (`J_CELLS`, `J_NTC`, `J_CTRL`) MUST be clustered together in a unified wiring harness bay (e.g., Bottom-Left corner).
   - In battery pack assemblies, cell voltage taps and temperature thermistor lines travel within the same wiring loom. Placing `J_CELLS` and `J_NTC` on adjacent perpendicular edges allows a single cable bundle to plug in cleanly without crossing the PCB.
2. **High-Power Power Terminals**:
   - High-power terminals (`J_HV_POS`, `J_PACK_NEG`, `J_HV_NEG`) MUST be aligned along the opposite outer edge (e.g., Right Edge) on the Top layer.
   - Maintain a minimum terminal-to-terminal pitch of **$\ge 25\text{ to }36\text{ mm}$** to allow heavy copper busbars, ring terminals, or high-gauge cable lugs to be bolted securely without arcing or short-circuit hazard.

---

## 4. Vertical Z-Height Profile & Planar Packaging Envelope

To simplify mechanical enclosure packaging, heat-sink mounting, and secondary reflow assembly:

1. **Top Layer (Tall Profile Enclosure Zone)**:
   - All components with vertical height $Z > 0.8\text{ mm}$ MUST be placed on the **Top layer**:
     * Through-hole connectors and pin headers ($Z \approx 8.5\text{ mm}$)
     * Radial / bulk electrolytic capacitors ($Z \approx 10\text{--}12.5\text{ mm}$)
     * Pulse isolation transformers ($Z \approx 6.5\text{ mm}$)
     * Power inductors ($Z \approx 5.0\text{ mm}$)
     * Power MOSFETs and gate drivers ($Z \approx 4.5\text{ mm}$)
     * Main IC packages (HTQFP, DPAK, SOIC-Wide, $Z \approx 1.2\text{--}2.6\text{ mm}$)
2. **Bottom Layer (Planar Chassis Baseplate Zone)**:
   - ONLY ultra-low-profile SMD passives ($Z \le 0.8\text{ mm}$) may reside on the **Bottom layer**:
     * 0603 and 0805 SMD resistors ($Z \approx 0.45\text{--}0.55\text{ mm}$)
     * 0603 and 0805 SMD capacitors ($Z \approx 0.55\text{ mm}$)
     * 0603 chip fuses ($Z \approx 0.40\text{ mm}$)
   - **Advantage**: The bottom surface remains completely flat (< 0.6 mm component protrusion), permitting direct flush mounting against an aluminum enclosure baseplate or cold plate using a uniform thermal gap pad.
