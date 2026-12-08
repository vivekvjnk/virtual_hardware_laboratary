# Virtual Hardware Laboratory (VHL)
### Agent-Native Embedded System Design Platform & Hardware Compiler

Virtual Hardware Laboratory (VHL) is an agent-native embedded systems platform and hardware compiler that decouples logical and electrical circuit design from physical board realization. Drawing structural rigor from aerospace Interface Requirements Documents (such as NASA Appendix L), VLSI semiconductor design flows, and typed Interface Definition Languages (IDLs), VHL coordinates autonomous multi-agent clusters across deterministic physical and electrical verification gates.

---

## 1. End-to-End VHL Workflow: Tiered Convergence Loop

Hardware design in VHL follows a structured, multi-phase lifecycle governed by three nested self-healing loops. System intent flows top-down, physical component reality emerges bottom-up through module synthesis, and top-level assemblies bind reusable IP cores deterministically.

```mermaid
flowchart TD
    %% Phase 1
    subgraph P1 ["Phase 1: Top-Down System Decomposition"]
        ROOT[root_master_archy]
        INTENT["System Architecture Intent\n(Mermaid Block Diagram & Subgraph Partitions)"]
        PARTS["Assembly Partitions Defined\n(e.g., control-circuit, power-circuit)"]
        ROOT --> INTENT
        ROOT --> PARTS
    end

    %% Phase 2
    subgraph P2 ["Phase 2: Concurrent Module Synthesis (Cluster Level)"]
        direction TB
        M_ARCHY["Module Archy\n(Cluster Orchestrator)"]
        SCUD["Shared Circuit Understanding Document\n(<module>.scud)"]
        CONTRACT["Published Module Contract\n(<module>.contract.pbtxt)"]
        LIB["Librarian\n(Component Procurement)"]
        ANA["ANA\n(Circuit TSX Synthesizer)"]
        GATE_MOD{"vhl_idl_verify\n(Module Gate)"}

        M_ARCHY -->|Authors| SCUD
        SCUD -->|Derives| CONTRACT
        M_ARCHY -->|Delegates BOM| LIB
        LIB -->|Footprints & Models| ANA
        M_ARCHY -->|Delegates Wiring| ANA
        ANA -->|Synthesizes TSX| GATE_MOD
        CONTRACT -->|Validates| GATE_MOD
        GATE_MOD -->|Pass| M_DONE["Module Package Complete\n(.contract.pbtxt + .tsx)"]
    end

    %% Phase 3
    subgraph P3 ["Phase 3: Assembly Late-Binding Synthesis"]
        ASSY_ARCHY["Assembly Archy\n(<assembly>_archy)"]
        BINDING["Assembly Binding Contract\n(<assembly>.binding.pbtxt)"]
        ASSY_ARCHY -->|Ingests Contracts & Intent| BINDING
    end

    %% Phase 4
    subgraph P4 ["Phase 4: Deterministic System Verification Gate"]
        GATE_SYS{"vhl_idl_verify\n(System Gate)\n- Voltage Envelopes\n- Power DAG Budgets\n- Galvanic Barriers\n- Pin Completeness"}
        BINDING --> GATE_SYS
    end

    %% Phase 5
    subgraph P5 ["Phase 5: Tier 3 System Reconciliation Loop"]
        RECON["root_master_archy\n(System Arbitration)"]
        ECO["Engineering Change Order (ECO)\n(Re-delegates to Module Archy)"]
        HIL["Human-in-the-Loop (HIL)\n(Escalate if >3 loops)"]
        RECON -->|Issue ECO| ECO
        RECON -->|Exhausted| HIL
    end

    %% Phase 6
    subgraph P6 ["Phase 6: Top-Level Physical Routing & Layout"]
        ASSY_ANA["Assembly ANA\n(Top-Level TSX Wiring)"]
        ASSY_LAYOUT["Assembly Layout\n(Macro Floorplanning & Cypress Autorouting)"]
        BOARD["Final Manufactured Board\n(Gerbers, BOM, Circuit JSON)"]
        ASSY_ANA --> ASSY_LAYOUT --> BOARD
    end

    %% Transitions
    P1 -->|Commissions Clusters| P2
    M_DONE -->|Submits Deliverables| P3
    P3 --> P4
    GATE_SYS -->|FAIL: Mismatch / Deficit| RECON
    ECO -->|Targeted Rework| M_ARCHY
    GATE_SYS -->|PASS: Cleared All 4 Gates| P6
```

---

## 2. The VHL Hierarchy of Truth

In autonomous hardware synthesis, dogmatically enforcing boundary text before components are selected causes architectural deadlock. VHL enforces an evolved **Hierarchy of Truth**:

```
┌────────────────────────────────────────────────────────────────────────┐
│                      THE VHL HIERARCHY OF TRUTH                        │
├────────────────────────────────────────────────────────────────────────┤
│ 1. Physics & Datasheet are Immutable Law                               │
│    Silicon electrical thresholds, breakdown voltages, and thermal      │
│    limits cannot be compromised or overridden by text assumptions.    │
│                                                                        │
│ 2. System Functional Intent is Governance                              │
│    The high-level role assigned to the module by Root Master Archy     │
│    (e.g., "Measure current up to 50A, isolate to 1000V") must be met.  │
│                                                                        │
│ 3. Published Module Contract (.contract.pbtxt) is Executable Truth     │
│    Once derived from SCUD analysis and component datasheets, the typed │
│    Protobuf contract governs all downstream assembly gates.            │
│                                                                        │
│ 4. Reference Schematic is Baseline                                     │
│    A starting point to adapt, prune, or augment.                       │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. The Six Primary Engineering Artifacts

Across the entire VHL synthesis lifecycle, engineering state is captured in six authoritative, structured artifacts:

| # | Artifact | Format / Extension | Primary Owner | Description & Role |
|:-:|:---|:---|:---|:---|
| **1** | **System Architecture Intent** | Markdown with Mermaid (`system-intent.md`) | `root_master_archy` | Defines the top-level functional block diagram, abstract inter-module relationships, and board assembly groupings. Contains **zero premature physical pin constraints**. |
| **2** | **SCUD Documents** | Structured Markdown (`<name>.scud`) | Module & Assembly Archies | The **Shared Circuit Understanding Document** (5 sections). Captures design reasoning, architectural deviations, BOM inventory, internal netlist, and explicit engineering uncertainties. |
| **3** | **Module Boundary Contract** | Protobuf Text (`<module>.contract.pbtxt`) | Module `archy` | The authoritative, typed hardware specification of a reusable module IP core. Encodes exact integer units (`mV`, `mA`, `µm`), operating envelopes, internal ground domains, and lifecycle contracts. |
| **4** | **Assembly Binding Contract** | Protobuf Text (`<assembly>.binding.pbtxt`) | Assembly `archy` | The late-binding place-and-route specification. Resolves module ports into physical nets (`VIRTUAL_PCB_NET`, `BOARD_TO_BOARD_CONN`), allocates power DAG budgets, and enforces galvanic isolation barrier rules. |
| **5** | **Circuit Implementation Code** | TypeScript / React (`<name>.tsx`) | `ana` / Assembly `ana` | Declarative `tscircuit` code defining the physical schematic, components, pin connections, passive filtering, and PCB board properties. |
| **6** | **Evaluation Logs, Libraries & Outputs** | JSON, SQLite, DB (`circuit.json`, `state.db`) | Platform / `librarian` | Deterministic verification logs, PCB placement candidates, component footprints (`components/*.tsx`), and atomic Git ledger records. |

---

## 4. Deep Dive into the Core Artifacts

### 4.1 System Architecture Intent (Mermaid Subgraphs)
Rather than writing fragile prose tables before component selection, `root_master_archy` captures system decomposition using conceptual Mermaid diagrams with embedded assembly partitions:

```mermaid
graph TD
  subgraph Assembly_Control ["Assembly: control-circuit"]
    MCU[microcontroller-module\nRole: Safety & Algorithms]
    LVPS[low-voltage-power-supply\nRole: Logic Power Generation]
  end

  subgraph Assembly_Power ["Assembly: power-circuit"]
    SWC[switching-circuit\nRole: Power Switching & Shunt]
    CS[current-sensing\nRole: Isolated Current Sense]
    HVPS[high-voltage-power-supply\nRole: Hot-side DC/DC]
    BMM[bms-monitor-module\nRole: Cell Monitoring & Balancing]
    CB[communication-bridge\nRole: Isolated Daisy Chain Gateway]
  end

  %% Conceptual Flows (Zero Premature Pin Constraints)
  EXT_BAT[(Traction Battery)] -->|High Voltage| HVPS
  EXT_BAT -->|Power Path| SWC
  HVPS -->|Isolated Hot Power| CS
  HVPS -->|Isolated Gate Power| SWC
  SWC -->|Kelvin Sense Drop| CS
  CS -->|Isolated Telemetry| MCU
  MCU -->|Switch Control| SWC
  MCU <-->|Host Serial Comm| CB
  CB <-->|Isolated Daisy Chain| BMM
  LVPS -->|3.3V Logic Rail| MCU
```

### 4.2 Module Interface Boundary Contracts (`.contract.pbtxt`)
The module contract is the published specification of an IP block, conforming to `vhl/core/v1/module_contract.proto`:

```protobuf
module_name: "switching-circuit"
version: "1.0.0"
primary_ic: "8x CRSS042N10N, 1.0mOhm Precision Shunt, TLP250"
description: "Low-side power switching (CHG/DSG disconnect) and integrated precision Kelvin shunt sensing."

internal_domains: {
  domain_id: "HV_BAT_MINUS"
  description: "Traction pack negative reference before switches"
  reference_ground_port: "P2.4"
}
internal_domains: {
  domain_id: "LV_CHASSIS"
  description: "Opto-isolated low-voltage digital control domain"
  reference_ground_port: "P3.3"
}

ports: {
  port_id: "P2.1"
  name: "SRP"
  direction: PORT_DIR_OUTPUT
  nature: SIGNAL_NATURE_KELVIN_SENSE
  domain_id: "HV_BAT_MINUS"
  voltage: { min: { value: -250 }, nom: { value: 0 }, max: { value: 250 } }
  description: "Precision current sense positive Kelvin tap."
}
ports: {
  port_id: "P3.1"
  name: "CTRL_DSG"
  direction: PORT_DIR_INPUT
  nature: SIGNAL_NATURE_DIGITAL_DISCRETE
  domain_id: "LV_CHASSIS"
  voltage: { min: { value: 0 }, nom: { value: 3300 }, max: { value: 3600 } }
  current: { continuous_max: { value: 10 } }
  description: "MCU command driving optocoupler LED to enable discharge bank."
}
```

### 4.3 Assembly Binding Contracts (`.binding.pbtxt`)
Assembly binding realizes interconnects without modifying the underlying IP cores, conforming to `vhl/core/v1/system_binding.proto`:

```protobuf
system_id: "power-circuit"
version: "1.0.0"
target_assembly: "power-circuit"

isolation_barriers: {
  barrier_id: "BARRIER_HV_TO_LV"
  domain_a: "HV_BAT_MINUS"
  domain_b: "LV_CHASSIS"
  technology: ISOLATION_CAPACITIVE
  withstand_voltage: { value: 1000000 } # 1000V DC rated
  min_creepage: { value: 9100 }         # 9.1 mm PCB spacing
}

instances: {
  instance_id: "swc"
  module_name: "switching-circuit"
  contract_file: "switching_circuit/switching-circuit.contract.pbtxt"
}
instances: {
  instance_id: "cs"
  module_name: "current-sensing"
  contract_file: "current-sensing/current-sensing.contract.pbtxt"
}

# Precision Kelvin Sense Pair
nets: {
  net_name: "NET_CURRENT_SRP"
  topology: INTERCONNECT_KELVIN_PAIR
  driver: { instance_id: "swc", port_name: "SRP" }
  sinks: { instance_id: "cs", port_name: "SRP_IN" }
  max_trace_length: { value: 25000 } # 25mm trace budget
}
```

---

## 5. The Compiler Invariant: ECAD as a Pluggable Target Architecture

To the casual observer, VHL might appear to be a framework for generating TypeScript circuit code. 

Those familiar with compiler design will recognize a deeper architecture:

```text
┌────────────────────────────────────────────────────────────────────────┐
│               HARDWARE INTERMEDIATE REPRESENTATION (HIR)               │
│                                                                        │
│   System Intent ──► SCUD Reasoning ──► Typed Contracts & Bindings     │
│   (Mermaid AST)     (Design Intent)    (.pbtxt Physics Invariants)     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Emits into Pluggable Backends
        ┌───────────────────────────┼───────────────────────────┐
        ▼                           ▼                           ▼
[Backend: tscircuit]       [Backend: KiCad]            [Backend: SPICE]
- ANA writes TSX           - ANA writes S-expressions  - ANA writes subcircuits
- Cypress autoroutes       - KiCad CLI runs DRC        - ngspice simulates AC/DC
- Emits Circuit JSON       - Emits Gerbers / ODB++     - Emits Transient waveforms
```

**Artifacts 1 through 4 represent the immutable Frontend and Intermediate Representation (IR) of the hardware.** They encode the laws of physics, electrical envelopes, power DAG budgets, and domain isolation boundaries. They are completely decoupled from, and agnostic to, any drawing tool.

Artifact 5 is simply target codegen:
* The schematic tool is not where hardware intellect resides. It is merely the backend code generator laying down geometry.
* To target KiCad, Altium, Cadence, or SPICE instead of `tscircuit`, **not a single upstream artifact changes**. System Intent, SCUDs, `.contract.pbtxt`, and `.binding.pbtxt` remain 100% frozen.
* Only the leaf worker (`ana`) retargets its emission syntax, and the linter (`circuit_evaluator`) swaps its DRC binary.

*The drawing tool has been decoupled from the engineering intellect.*

---

## 6. The Three-Tier Convergence & Self-Healing Control Loops

To guarantee rapid convergence and prevent infinite autonomous agent loops, VHL bounds error recovery across three explicit tiers:

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│             TIER 3: SYSTEM ASSEMBLY LOOP (Root Master Archy)                 │
│                                                                              │
│  Runs vhl_idl_verify on Assembly Binding ──► Clears 4 Gates?                 │
│         ▲                                    │                               │
│         │                                    ├── [YES] ──► Proceed to Layout │
│         │                                    │                               │
│         │                                    └── [NO: Mismatch / Deficit]    │
│         │                                                                    │
│  System Attempt <= 3?                                                        │
│    ├── YES: Issue Engineering Change Order (ECO) to Module Archies          │
│    └── NO:  Escalate to Human Agent (HIL) with concise technical trade-off   │
└─────────┼────────────────────────────────────────────────────────────────────┘
          │
┌─────────▼────────────────────────────────────────────────────────────────────┐
│             TIER 2: MODULE CLUSTER LOOP (Module Archy Orchestrator)          │
│                                                                              │
│  Ingests Task / ECO ──► Delegates to Librarian / ANA                         │
│         ▲                    │                                               │
│         │                    ├── [ACCEPT] ──► Publishes Contract & TSX       │
│         │                    │                                               │
│         │                    └── [ESCALATION: >3 Inner Fails / Ambiguity]    │
│         │                                                                    │
│  Cluster Attempt <= 3?                                                       │
│    ├── YES: Re-delegate to Librarian (Part Defect) or ANA (SCUD Clarification)│
│    └── NO:  Escalate upward to Root Master Archy                             │
└─────────┼────────────────────────────────────────────────────────────────────┘
          │
┌─────────▼────────────────────────────────────────────────────────────────────┐
│             TIER 1: INNER COMPILER LOOP (ANA Circuit Designer)               │
│                                                                              │
│  Synthesizes <module>.tsx ──► Runs circuit_evaluator                         │
│         ▲                            │                                       │
│         ├── [REJECT: Attempt <= 3] ──┤                                       │
│         │   (Local TSX/DRC Fixes)    └── [ACCEPT] ──► Reports SUCCESS        │
│         │                                                                    │
│         └──────────────────────────── [Attempt > 3] ──► Escalates to Archy   │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 7. The Deterministic Verification Gates (`vhl-hardware-idl`)

VHL provides a standalone, deterministic physical verification engine:
```bash
.agents/skills/vhl-hardware-idl/tools/vhl_idl_verify <target.binding.pbtxt | target.contract.pbtxt>
```

The verifier executes four mandatory physical checks:
1. **Net Wiring & Port Resolution Gate:** Confirms that all referenced instance ports exist, match signal nature, and obey driver/sink directionality.
2. **Electrical Envelope & Power Compatibility Gate:** Mathematically verifies that driver voltages fall within sink operational bounds ($V_{drv\_nom} \in [V_{snk\_min}, V_{snk\_max}]$) and sums all sink current loads to verify source capacity ($\sum I_{snk} \le I_{src\_cont}$), reporting exact milliampere headroom margins.
3. **Galvanic Domain Isolation Gate:** Inspects all endpoints across each net. If a net crosses differing ground domain references (e.g., `HV_BAT_MINUS` to `LV_CHASSIS`), it halts compilation unless an approved `IsolationBarrierRule` (capacitive, optical, or magnetic) is declared with certified breakdown voltage and creepage distance.
4. **Port Completeness Gate:** Prohibits floating inputs by verifying that every declared input port is tied to a valid driver or mapped to an external system boundary pin.

### Zero-Drift Living Documentation Generator
```bash
.agents/skills/vhl-hardware-idl/tools/vhl_idl_export_doc <module.contract.pbtxt> -o <resources/module-boundary.md>
```
Compiles `.contract.pbtxt` machine contracts directly into formatted NASA/IEEE-standard Markdown boundary documents, ensuring human documentation never drifts from verified code.

---

## 8. Collaborative Multi-Agent Network (MESH Protocol)

VHL operates on the **MESH Agent2Agent (A2A)** protocol, where specialized agents communicate via typed JSON-RPC turns over local HTTP daemons:

* **`root_master_archy`**: Top-level system orchestrator; owns system architecture intent and interfaces with human engineers.
* **`<assembly>_archy`**: Lead Assembly Architect; owns top-level board SCUDs and assembly binding contracts (`.binding.pbtxt`).
* **`<module>_archy`**: Module Lead & Cluster Orchestrator; owns module SCUDs and published boundary contracts (`.contract.pbtxt`).
* **`librarian`**: Component procurement specialist; resolves parts to verified physical footprints (`components/*.tsx`).
* **`ana`**: Analog and digital circuit designer; implements declarative `tscircuit` React components and executes the Tier 1 inner loop.
* **`<assembly>_layout`**: PCB layout specialist; governs board outline dimensioning, critical macro placement, and Cypress autorouting.
