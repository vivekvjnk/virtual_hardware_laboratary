# Fixed Anchor Specification & Bookshelf Integration

This reference defines how floorplanned components are anchored as fixed coordinates in Circuit JSON and translated into `/FIXED` Bookshelf anchors for the Cypress placement engine.

---

## 1. Circuit JSON Fixed Anchor Schema

When a critical component is floorplanned, it must be locked to prevent downstream automated placement algorithms from altering its position:

```json
{
  "type": "pcb_component",
  "pcb_component_id": "pcb_component_0",
  "center": {
    "x": -18.0,
    "y": 0.0
  },
  "rotation": 0,
  "layer": "top",
  "do_not_place": true,
  "is_fixed": true,
  "position_mode": "fixed"
}
```

### Key Locking Attributes:
- **`do_not_place: true`**: Signals to layout engines that this component is exempt from automated placement.
- **`is_fixed: true`**: Explicit boolean flag parsed by `matrix_converter.py` to classify the component as a terminal in Bookshelf.
- **`position_mode: "fixed"`**: Enforces absolute Cartesian coordinates.

---

## 2. Child Element Displacement Propagation

When a `pcb_component` is moved to a new floorplan coordinate $(x_{\text{new}}, y_{\text{new}})$ from its initial position $(x_{\text{old}}, y_{\text{old}})$, the offset displacement:

$$\Delta x = x_{\text{new}} - x_{\text{old}}, \quad \Delta y = y_{\text{new}} - y_{\text{old}}$$

MUST be recursively applied to all dependent children linked by `pcb_component_id`:
1. **`pcb_smtpad` & `pcb_plated_hole`**: $x \leftarrow x + \Delta x, \; y \leftarrow y + \Delta y$
2. **`pcb_port`**: $x \leftarrow x + \Delta x, \; y \leftarrow y + \Delta y$
3. **`pcb_courtyard_rect` & `pcb_courtyard_circle`**: $\text{center}.x \leftarrow \text{center}.x + \Delta x, \; \text{center}.y \leftarrow \text{center}.y + \Delta y$
4. **`pcb_courtyard_outline`**: For every polygon point $(p_x, p_y) \leftarrow (p_x + \Delta x, p_y + \Delta y)$
5. **`cad_component`**: $\text{position}.x \leftarrow \text{position}.x + \Delta x, \; \text{position}.y \leftarrow \text{position}.y + \Delta y$

Failure to propagate displacements causes pads to detach from component footprints, resulting in solder paste overlap errors at $(0, 0)$ or unrouted port errors.

---

## 3. Bookshelf Translation for Cypress DREAMPlace

When `matrix_converter.py to_bookshelf_pcb` converts Circuit JSON to Bookshelf:

### 1. In `<design>.nodes`:
Fixed anchors are declared as terminal nodes:
```text
NumNodes : 178
NumTerminals : 26

U1_BMM           13230   13760   terminal
Q1_SWC           11190   16650   terminal
J_CELLS          44180    3540   terminal
...
```

### 2. In `<design>.pl`:
Fixed anchors include the `: /FIXED` syntax:
```text
U1_BMM           32000   50000 : N /FIXED
Q1_SWC           69000   86000 : N /FIXED
J_CELLS          28000    4000 : N /FIXED
...
C_VC1            45000   48000 : N
R_CB1            42000   52000 : N
```

DREAMPlace holds all `/FIXED` nodes completely static during non-linear electrostatic iterations, optimizing only the movable passive nodes around the fixed anchors.
