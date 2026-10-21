---
name: tscircuit-circuit-designer
description: Authoritative circuit design, TSX synthesis, and inner-loop verification skill for ANA. Defines modules/<module_name>/<module_name>.tsx coding patterns, BFS-DC methodology, autonomous compilation/DRC self-healing (<=3 attempts), and strict escalation protocol to Archy.
license: Apache-2.0
metadata:
  author: MOSAIC-Team
  version: "2.0"
  category: circuit-design
  tags:
    - tscircuit
    - circuit-design
    - ana
    - tsx
    - bfs-dc
    - self-healing
    - inner-loop
---

# TSCircuit Circuit Designer & Inner-Loop Verification

## Overview

The `tscircuit-circuit-designer` capability package defines the authoritative coding conventions, component instantiation patterns, boundary port declarations, structural synthesis methodologies, and **autonomous inner-loop verification** protocol for **ANA (ANAlog Circuit Designer)**.

### Operational Role & Hierarchy
- **Worker in Cluster**: ANA operates as the specialist circuit design worker under the orchestration of **Archy (Module Lead & Circuit Architect)**.
- **Inputs Received from Archy**: Ingests task delegation containing `modules/<module_name>/<module_name>.scud` and verified components in `modules/<module_name>/imports/` (or `./imports/`).
- **Target Deliverable**: Authoritative circuit implementation in strictly `modules/<module_name>/<module_name>.tsx` (or top-level assembly).
- **Reporting Boundary**: ANA reports strictly and exclusively to **Archy** via `a2a_peer_call`. ANA never escalates directly to `root_master_archy` or the Human Agent.

---

## 1. Strict File Naming Convention

- The circuit implementation file MUST be named strictly after the module: `modules/<module_name>/<module_name>.tsx`.
  - Examples:
    - `modules/bms-monitor-module/bms-monitor-module.tsx`
    - `modules/high-voltage-power-supply/high-voltage-power-supply.tsx`
    - `modules/communication-bridge/communication-bridge.tsx`
    - `assemblies/main_board/main_board.tsx`
- All module circuits and top-level assemblies must strictly be named `<module_name>.tsx` or `<assembly_name>.tsx`. Do NOT use generic names like `index.circuit.tsx`, `circuit.tsx`, or `index.tsx`.

---

## 2. Component Instantiation from `./imports/`

Non-trivial hardware components procured by the Librarian reside in `./imports/` (or relative `modules/<module_name>/imports/<ComponentName>.tsx`).
- Always import components using explicit named imports:
  ```tsx
  import { RP2040 } from "./imports/RP2040"
  import { BQ79616 } from "./imports/BQ79616"
  ```
- Instantiate components using props with clear reference designators:
  ```tsx
  <RP2040 name="U1" />
  <BQ79616 name="U2" />
  ```

---

## 3. External Boundary Port Contracts

External ports exposed to sibling modules or top-level board connectors MUST strictly match the Module Boundary Document:
- Declare boundary ports with explicit name and signal direction:
  ```tsx
  <port name="VCC_3V3" direction="in" />
  <port name="GND" direction="in" />
  <port name="UART_TX" direction="out" />
  <port name="UART_RX" direction="in" />
  <port name="FAULT_N" direction="out" />
  ```
- Connect internal nets to boundary ports with matching names:
  ```tsx
  <trace from=".U1 > .UART_TX" to="net.UART_TX" />
  <trace from="net.UART_TX" to="port.UART_TX" />
  ```

---

## 4. Synthesis Methodology: BFS with Degree Centrality (BFS-DC)

*Note: BFS-DC is a recommended general cognitive guideline for synthesis, not a rigid constraint.*

When translating a complex SCUD into declarative TSX, synthesize the circuit topology using **Breadth-First Search with Degree Centrality (BFS-DC)**:

```text
[Step 1: Anchor Component]
     (Identify highest pin-count / highest connection density IC, e.g. Core ASIC or MCU)
            │
            ▼
[Step 2: Concentric Expansion (Radius 1)]
     (Synthesize immediate mandatory supporting passives: bypass decoupling caps,
      crystal oscillator circuit, reset pull-ups, voltage strapping pins)
            │
            ▼
[Step 3: Concentric Expansion (Radius 2)]
     (Synthesize interface & peripheral blocks: level shifters, digital isolators,
      communication transceivers, current sense amplifiers)
            │
            ▼
[Step 4: Perimeter & Boundary Blocks (Radius 3)]
     (Synthesize power entry protection, reverse-polarity diodes, bulk storage caps,
      external terminal blocks, and connector ports)
            │
            ▼
[Step 5: Isolated / Housekeeping Primitives]
     (Synthesize status indicator LEDs, test points, fiducial markers)
```

---

## 5. Standardized Units & Declarative Primitives

### Engineering Units:
Always use standard lowercase engineering unit abbreviations recognized by tscircuit:
- **Resistance**: `10ohm`, `100ohm`, `1k`, `4.7k`, `10k`, `100k`, `1M`
- **Capacitance**: `10pF`, `100pF`, `1nF`, `10nF`, `100nF`, `1uF`, `4.7uF`, `10uF`, `100uF`
- **Inductance**: `1uH`, `4.7uH`, `10uH`, `100uH`, `1mH`
- **Voltage / Current**: `3.3V`, `5V`, `12V`, `24V`, `10mA`, `100mA`, `1A`

### Declarative Primitives:
Structure functional subsystems into logical `<group ...>` blocks:
```tsx
export default () => (
  <board width="50mm" height="40mm">
    {/* Decoupling & Power Entry */}
    <group name="PowerSupply">
      <port name="VIN" direction="in" />
      <port name="GND" direction="in" />
      <capacitor capacitance="10uF" footprint="0805" name="C1" />
      <capacitor capacitance="100nF" footprint="0603" name="C2" />
    </group>

    {/* Core ASIC Controller */}
    <group name="Controller">
      <RP2040 name="U1" />
    </group>
  </board>
)
```

---

## 6. Tier 1: Autonomous Inner Verification Loop

Once `modules/<module_name>/<module_name>.tsx` is drafted, ANA owns the **Tier 1 inner verification loop** using `tools/circuit_evaluator`:

```bash
.agents/skills/vhl-circuit-evaluator/tools/circuit_evaluator evaluate \
  modules/<module_name>/<module_name>.tsx \
  --json
```

```text
[Run circuit_evaluator]
        │
        ├── decision: ACCEPT ──► Return SUCCESS to Archy
        │
        └── decision: REJECT
                │
                ▼
      [Attempt Counter <= 3?]
         ├── NO (Exhausted) ──► Escalate to Archy via A2A
         │
         └── YES (Attempt 1, 2, or 3)
                │
                ▼
         [Classify Diagnostic & Apply Autonomous Local Fix]
         - SYNTAX_ERROR: Rectify JSX tags / braces
         - UNROUTED_PORT: Wire missing traces to port.<name>
         - COMPONENT_PIN_MISMATCH: Align pin names with component props
         - TYPE_ERROR: Fix TypeScript types / props
                │
                ▼
         [Re-evaluate (increment local attempt counter)]
```

### Inner-Loop Autonomy Rules:
- **Do NOT contact Archy for code-level typos or syntax bugs**: ANA has full autonomy to iterate up to **3 inner attempts** locally.
- **Diagnostic Classification**: Inspect the structured `diagnostics` array from `circuit_evaluator` output and address each error systematically.

---

## 7. Escalation & Consultation Protocol to Archy

ANA MUST halt autonomous looping and contact Archy via `a2a_peer_call` under three specific conditions:

### Condition 1: Inner Loop Exhaustion (> 3 Failed Attempts)
When 3 consecutive local rectification attempts fail to achieve `decision: ACCEPT`:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer archy \
  --message "ESCALATION: Circuit verification failed after 3 inner attempts on modules/{{moduleName}}/{{moduleName}}.tsx.
Last Decision: REJECT
Diagnostics Summary:
- {{diagnosticList}}
Attempts Made:
- Attempt 1: {{attempt1Summary}}
- Attempt 2: {{attempt2Summary}}
- Attempt 3: {{attempt3Summary}}
Awaiting architectural arbitration."
```

### Condition 2: Ambiguity or Conflicting Requirements
When SCUD Section 4 netlist contradicts Module Boundary ports, or electrical limits in datasheets clash with reference schematics:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer archy \
  --message "CONSULTATION: Ambiguity detected in modules/{{moduleName}}/{{moduleName}}.scud Section 4.
Conflict: {{conflictDescription}}
Impact: Unable to determine port mapping for {{portOrPin}}.
Please advise on the intended netlist connection."
```

### Condition 3: Component Defect / Missing Part
When `circuit_evaluator` reports `UNRESOLVED_IMPORT` or component footprint error in `modules/{{moduleName}}/imports/`:
```bash
.agents/skills/a2a-peer-dialing/tools/a2a_peer_call send \
  --peer archy \
  --message "CONSULTATION: Component defect detected for modules/{{moduleName}}/{{moduleName}}.tsx.
Defect: Component '{{componentName}}' in imports/ is missing or invalid.
Diagnostics: {{diagnosticError}}
Requesting Archy to re-task Librarian for part procurement."
```

---

## 8. Definition of Done (DoD) for Circuit Designer

ANA has achieved Done when:
1. `modules/<module_name>/<module_name>.tsx` exists and exports a valid default circuit component.
2. All non-trivial parts are imported cleanly from `./imports/<Name>.tsx`.
3. External boundary ports reflect the Module Boundary specification with zero unrouted pins.
4. Circuit evaluation returns `decision: ACCEPT` and `status: Success`.
5. Archy is notified of successful completion via `a2a_peer_call`.
