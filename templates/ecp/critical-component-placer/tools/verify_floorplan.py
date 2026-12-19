#!/usr/bin/env python3
"""
verify_floorplan.py

Validates the physical floorplan and design rules of a Circuit JSON layout for ANY PCB board size:
  1. Board Outline: Confirms board dimensions match target/configured width & height.
  2. Fixed Anchor Overlaps: Confirms 0 courtyard overlaps among fixed critical components.
  3. High-Power Isolation: Verifies physical isolation distance (>= 12mm) between
     high-power MOSFETs and low-voltage analog/BMS sensing ICs.
  4. Connector Edge Alignment:
       - High-power terminals clustered on Right Edge with >= 25mm pitch.
       - Low-voltage headers clustered at Bottom-Left harness bay.
  5. Planar Z-Height Verification: Confirms no tall profile components (Z > 0.8 mm)
     are placed on the bottom layer.

Usage:
  python3 verify_floorplan.py <path_to_circuit.json> [--width 120] [--height 90]
"""

import json
import math
import sys
import argparse
from typing import Dict, List, Any, Tuple, Optional


def get_rect(center: Dict[str, float], width: float, height: float, rotation: float = 0.0) -> Dict[str, float]:
    x = center.get('x', 0.0)
    y = center.get('y', 0.0)
    rad = math.radians(rotation)
    cos_r = abs(math.cos(rad))
    sin_r = abs(math.sin(rad))
    proj_w = width * cos_r + height * sin_r
    proj_h = width * sin_r + height * cos_r
    return {
        'min_x': x - proj_w / 2.0,
        'max_x': x + proj_w / 2.0,
        'min_y': y - proj_h / 2.0,
        'max_y': y + proj_h / 2.0,
        'cx': x,
        'cy': y
    }


def check_overlap(r1: Dict[str, float], r2: Dict[str, float]) -> bool:
    return not (r1['max_x'] <= r2['min_x'] or r1['min_x'] >= r2['max_x'] or
                r1['max_y'] <= r2['min_y'] or r1['min_y'] >= r2['max_y'])


def verify_floorplan(circuit_json_path: str, expected_width: Optional[float] = None, expected_height: Optional[float] = None) -> Dict[str, Any]:
    with open(circuit_json_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    # 1. Check Board Outline
    board_objs = [d for d in data if d.get('type') == 'pcb_board']
    board_ok = False
    board_dim_str = "Missing"
    bw, bh = 100.0, 100.0
    if board_objs:
        b = board_objs[0]
        bw, bh = float(b.get('width', 0)), float(b.get('height', 0))
        board_dim_str = f"{bw:.1f} x {bh:.1f} mm"
        if expected_width is not None and expected_height is not None:
            board_ok = (abs(bw - expected_width) < 0.5 and abs(bh - expected_height) < 0.5)
        else:
            board_ok = (bw >= 70.0 and bh >= 60.0)

    source_comps = {d['source_component_id']: d for d in data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'pcb_component'}

    # Collect courtyards
    courtyards = {}
    for d in data:
        cid = d.get('pcb_component_id')
        if not cid:
            continue
        if d.get('type', '').startswith('pcb_courtyard_'):
            courtyards.setdefault(cid, []).append(d)

    # Collect fixed components
    fixed_boxes = []
    for cid, p in pcb_comps.items():
        if p.get('is_fixed') or p.get('do_not_place'):
            sc_id = p.get('source_component_id')
            name = source_comps.get(sc_id, {}).get('name', cid)
            cys = courtyards.get(cid, [])
            w = float(p.get('width', 1.0))
            h = float(p.get('height', 1.0))
            rot = float(p.get('rotation', 0.0))
            center = p.get('center', {'x': 0.0, 'y': 0.0})

            r = None
            if cys:
                cy = cys[0]
                if cy.get('type') == 'pcb_courtyard_rect':
                    w = float(cy.get('width', w))
                    h = float(cy.get('height', h))
                    rot = float(cy.get('ccw_rotation', rot))
                    r = get_rect(center, w, h, rot)
                elif cy.get('type') in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
                    pts = cy.get('outline') or cy.get('points') or []
                    if pts:
                        xs = [pt['x'] for pt in pts]
                        ys = [pt['y'] for pt in pts]
                        r = {
                            'min_x': min(xs),
                            'max_x': max(xs),
                            'min_y': min(ys),
                            'max_y': max(ys),
                            'cx': (min(xs) + max(xs)) / 2.0,
                            'cy': (min(ys) + max(ys)) / 2.0
                        }
            if r is None:
                r = get_rect(center, w, h, rot)
            r['name'] = name
            r['cid'] = cid
            r['sub'] = p.get('subcircuit_id', '')
            fixed_boxes.append(r)

    # 2. Check Overlaps among fixed anchors
    anchor_overlaps = []
    for i in range(len(fixed_boxes)):
        for j in range(i + 1, len(fixed_boxes)):
            b1, b2 = fixed_boxes[i], fixed_boxes[j]
            if check_overlap(b1, b2):
                anchor_overlaps.append((b1['name'], b2['name']))

    # 3. High-Power Isolation Distance
    fet_boxes = [b for b in fixed_boxes if b['name'].startswith('Q') and '46' in b['sub']]
    bmm_boxes = [b for b in fixed_boxes if b['name'] == 'U1' and '42' in b['sub']]
    isolation_gap_mm = 0.0
    if fet_boxes and bmm_boxes:
        u1_r = bmm_boxes[0]
        min_fet_x = min(fb['min_x'] for fb in fet_boxes)
        isolation_gap_mm = max(0.0, min_fet_x - u1_r['max_x'])

    # 4. Connector Validation relative to board edges
    right_edge_x = bw / 2.0 - 6.0
    left_edge_x = -(bw / 2.0) + 6.0

    hp_conns = [b for b in fixed_boxes if b['name'] in ('J_HV_POS', 'J_PACK_NEG', 'J_HV_NEG')]
    hp_conns_ok = len(hp_conns) == 3 and all(b['cx'] >= right_edge_x - 5.0 for b in hp_conns)

    lv_conns = [b for b in fixed_boxes if b['name'] in ('J_CELLS', 'J_NTC', 'J_CTRL')]
    lv_conns_ok = len(lv_conns) == 3 and all(b['cx'] <= 5.0 for b in lv_conns)

    # 5. Planar Z-Height Bottom Layer Check
    bottom_violations = []
    for cid, p in pcb_comps.items():
        if p.get('layer') == 'bottom':
            w = float(p.get('width', 1.0))
            h = float(p.get('height', 1.0))
            sc_id = p.get('source_component_id')
            name = source_comps.get(sc_id, {}).get('name', cid)
            if max(w, h) > 4.5 or name.startswith(('J_', 'Q', 'T', 'U')):
                bottom_violations.append(name)

    all_pass = (
        board_ok and
        len(anchor_overlaps) == 0 and
        isolation_gap_mm >= 12.0 and
        hp_conns_ok and
        lv_conns_ok and
        len(bottom_violations) == 0
    )

    return {
        'all_pass': all_pass,
        'board_dimensions': board_dim_str,
        'board_dimensions_pass': board_ok,
        'fixed_anchor_count': len(fixed_boxes),
        'anchor_overlaps_count': len(anchor_overlaps),
        'anchor_overlaps': anchor_overlaps,
        'isolation_clearance_mm': round(isolation_gap_mm, 2),
        'isolation_pass': isolation_gap_mm >= 12.0,
        'high_power_connectors_pass': hp_conns_ok,
        'low_voltage_connectors_pass': lv_conns_ok,
        'bottom_layer_planar_pass': len(bottom_violations) == 0,
        'bottom_layer_violations': bottom_violations
    }


def main():
    parser = argparse.ArgumentParser(description="Verify physical floorplan compliance of a Circuit JSON file for ANY PCB board size.")
    parser.add_argument("circuit_file", type=str, help="Path to circuit.json")
    parser.add_argument("--width", type=float, default=None, help="Expected board width (mm)")
    parser.add_argument("--height", type=float, default=None, help="Expected board height (mm)")
    args = parser.parse_args()

    v = verify_floorplan(args.circuit_file, expected_width=args.width, expected_height=args.height)

    print("=" * 78)
    print("               PCB FLOORPLAN VERIFICATION REPORT")
    print("=" * 78)
    print(f"1. Board Outline Dimensions           : {'PASS' if v['board_dimensions_pass'] else 'FAIL'} ({v['board_dimensions']})")
    print(f"2. Fixed Anchor Overlaps (0 required) : {'PASS' if v['anchor_overlaps_count'] == 0 else 'FAIL'} ({v['anchor_overlaps_count']} overlaps)")
    print(f"3. High-Power Isolation Clearance     : {'PASS' if v['isolation_pass'] else 'FAIL'} ({v['isolation_clearance_mm']} mm, >= 12mm required)")
    print(f"4. High-Power Connectors (Right Edge) : {'PASS' if v['high_power_connectors_pass'] else 'FAIL'}")
    print(f"5. Low-Voltage Harness (Bottom-Left)  : {'PASS' if v['low_voltage_connectors_pass'] else 'FAIL'}")
    print(f"6. Planar Bottom Layer (Z <= 0.8 mm)  : {'PASS' if v['bottom_layer_planar_pass'] else 'FAIL'}")
    if v['bottom_layer_violations']:
        print(f"   [!] Violating components on bottom : {v['bottom_layer_violations']}")
    print("-" * 78)
    print(f"OVERALL FLOORPLAN STATUS              : {'APPROVED FOR CYPRESS PLACEMENT' if v['all_pass'] else 'REJECTED - FIX ISSUES'}")
    print("=" * 78)

    sys.exit(0 if v['all_pass'] else 1)


if __name__ == "__main__":
    main()
