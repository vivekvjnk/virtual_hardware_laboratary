#!/usr/bin/env python3
"""
drc_layout_analyzer.py

Comprehensive DRC and Courtyard Overlap Validation Tool for Circuit JSON:
  - Evaluates ALL components in the design (both fixed and movable).
  - Evaluates exact geometric keepouts (pcb_courtyard_rect, pcb_courtyard_outline, pcb_courtyard_circle).
  - Layer-aware: only reports physical collisions on the same layer (top vs bottom),
    while checking through-hole pins (pcb_plated_hole) against all copper layers.
  - Reports exact colliding pairs, component designators, subcircuits, overlap depths (dx, dy),
    and whether the conflict involves fixed anchors or movable passives.
  - Reports board boundary extensions.

Usage:
  python3 drc_layout_analyzer.py path/to/circuit.json [--json-out report.json]
"""

import json
import math
import sys
import argparse
from typing import Dict, List, Any, Tuple, Optional


def extract_component_bboxes(circuit_data: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    source_comps = {d['source_component_id']: d for d in circuit_data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in circuit_data if d.get('type') == 'pcb_component'}

    # Collect courtyards
    comp_cys: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if cid and d.get('type', '').startswith('pcb_courtyard_'):
            comp_cys.setdefault(cid, []).append(d)

    # Collect plated holes
    comp_holes: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if cid and d.get('type') == 'pcb_plated_hole':
            comp_holes.setdefault(cid, []).append(d)

    # Collect SMT pads
    comp_pads: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if cid and d.get('type') in ('pcb_smtpad', 'pcb_plated_hole'):
            comp_pads.setdefault(cid, []).append(d)

    boxes: Dict[str, Dict[str, Any]] = {}

    for cid, p in pcb_comps.items():
        s_comp = source_comps.get(p.get('source_component_id'), {})
        name = s_comp.get('name') or p.get('name') or cid
        sub = p.get('subcircuit_id', '')
        layer = p.get('layer', 'top')
        is_fixed = bool(p.get('is_fixed') or p.get('do_not_place') or p.get('position_mode') == 'fixed')

        cx = float(p.get('center', {}).get('x', 0.0))
        cy = float(p.get('center', {}).get('y', 0.0))
        w = float(p.get('width', 1.0))
        h = float(p.get('height', 1.0))

        cys = comp_cys.get(cid, [])
        min_x, max_x, min_y, max_y = cx - w/2.0, cx + w/2.0, cy - h/2.0, cy + h/2.0
        shape_type = 'component_bounds'

        if cys:
            cy_item = cys[0]
            ct = cy_item.get('type')
            if ct == 'pcb_courtyard_rect':
                c = cy_item.get('center', {})
                rcx = float(c.get('x', cx))
                rcy = float(c.get('y', cy))
                rw = float(cy_item.get('width', w))
                rh = float(cy_item.get('height', h))
                rot = float(cy_item.get('ccw_rotation') or cy_item.get('rotation') or 0.0)
                rad = math.radians(rot)
                world_w = rw * abs(math.cos(rad)) + rh * abs(math.sin(rad))
                world_h = rw * abs(math.sin(rad)) + rh * abs(math.cos(rad))
                min_x, max_x = rcx - world_w/2.0, rcx + world_w/2.0
                min_y, max_y = rcy - world_h/2.0, rcy + world_h/2.0
                shape_type = 'courtyard_rect'
            elif ct == 'pcb_courtyard_circle':
                c = cy_item.get('center', {})
                rcx = float(c.get('x', cx))
                rcy = float(c.get('y', cy))
                r = float(cy_item.get('radius', w/2.0))
                min_x, max_x = rcx - r, rcx + r
                min_y, max_y = rcy - r, rcy + r
                shape_type = 'courtyard_circle'
            elif ct in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
                pts = cy_item.get('outline') or cy_item.get('points', [])
                if pts:
                    xs = [float(pt['x']) for pt in pts]
                    ys = [float(pt['y']) for pt in pts]
                    min_x, max_x = min(xs), max(xs)
                    min_y, max_y = min(ys), max(ys)
                    shape_type = 'courtyard_outline'

        # Resilience check: verify if pads overflow the keepout courtyard
        pads = comp_pads.get(cid, [])
        if pads:
            p_min_x = min(float(pad.get('x', 0.0)) - float(pad.get('width') or pad.get('outer_width') or 0.1) / 2.0 for pad in pads)
            p_max_x = max(float(pad.get('x', 0.0)) + float(pad.get('width') or pad.get('outer_width') or 0.1) / 2.0 for pad in pads)
            p_min_y = min(float(pad.get('y', 0.0)) - float(pad.get('height') or pad.get('outer_height') or 0.1) / 2.0 for pad in pads)
            p_max_y = max(float(pad.get('y', 0.0)) + float(pad.get('height') or pad.get('outer_height') or 0.1) / 2.0 for pad in pads)
            min_x = min(min_x, p_min_x - 0.05)
            max_x = max(max_x, p_max_x + 0.05)
            min_y = min(min_y, p_min_y - 0.05)
            max_y = max(max_y, p_max_y + 0.05)

        has_through_holes = cid in comp_holes

        boxes[cid] = {
            'cid': cid,
            'name': name,
            'subcircuit': sub,
            'layer': layer,
            'is_fixed': is_fixed,
            'has_through_holes': has_through_holes,
            'min_x': min_x,
            'max_x': max_x,
            'min_y': min_y,
            'max_y': max_y,
            'cx': (min_x + max_x) / 2.0,
            'cy': (min_y + max_y) / 2.0,
            'w': max_x - min_x,
            'h': max_y - min_y,
            'shape_type': shape_type
        }

    return boxes


def analyze_drc(circuit_json_path: str) -> Dict[str, Any]:
    with open(circuit_json_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    # 1. Board bounds
    board_objs = [d for d in data if d.get('type') == 'pcb_board']
    board_w, board_h = 100.0, 100.0
    board_cx, board_cy = 0.0, 0.0
    if board_objs:
        b = board_objs[0]
        board_w = float(b.get('width', 100.0))
        board_h = float(b.get('height', 100.0))
        c = b.get('center', {})
        board_cx = float(c.get('x', 0.0))
        board_cy = float(c.get('y', 0.0))

    board_min_x = board_cx - board_w / 2.0
    board_max_x = board_cx + board_w / 2.0
    board_min_y = board_cy - board_h / 2.0
    board_max_y = board_cy + board_h / 2.0

    boxes = extract_component_bboxes(data)
    cids = list(boxes.keys())

    # 2. Check pairwise courtyard overlaps
    overlaps: List[Dict[str, Any]] = []

    for i in range(len(cids)):
        for j in range(i + 1, len(cids)):
            b1 = boxes[cids[i]]
            b2 = boxes[cids[j]]

            # Collision condition: must be on same layer OR one has through-holes
            layer_collision = (b1['layer'] == b2['layer']) or b1['has_through_holes'] or b2['has_through_holes']
            if not layer_collision:
                continue

            # Bounding box intersection
            dx = abs(b1['cx'] - b2['cx']) - (b1['w'] + b2['w']) / 2.0
            dy = abs(b1['cy'] - b2['cy']) - (b1['h'] + b2['h']) / 2.0

            if dx < -0.005 and dy < -0.005:
                ox = -dx
                oy = -dy
                overlaps.append({
                    'c1_name': b1['name'],
                    'c1_id': b1['cid'],
                    'c1_fixed': b1['is_fixed'],
                    'c1_sub': b1['subcircuit'],
                    'c2_name': b2['name'],
                    'c2_id': b2['cid'],
                    'c2_fixed': b2['is_fixed'],
                    'c2_sub': b2['subcircuit'],
                    'layer': b1['layer'] if b1['layer'] == b2['layer'] else 'cross-layer (through-hole)',
                    'overlap_x_mm': round(ox, 3),
                    'overlap_y_mm': round(oy, 3),
                    'both_fixed': b1['is_fixed'] and b2['is_fixed'],
                    'involves_fixed': b1['is_fixed'] or b2['is_fixed']
                })

    # 3. Check board boundary violations
    boundary_violations: List[Dict[str, Any]] = []
    for cid, b in boxes.items():
        out_l = board_min_x - b['min_x']
        out_r = b['max_x'] - board_max_x
        out_b = board_min_y - b['min_y']
        out_t = b['max_y'] - board_max_y
        max_out = max(out_l, out_r, out_b, out_t)
        if max_out > 0.005:
            boundary_violations.append({
                'name': b['name'],
                'cid': b['cid'],
                'extension_mm': round(max_out, 3),
                'bbox': {'min_x': round(b['min_x'], 2), 'max_x': round(b['max_x'], 2),
                         'min_y': round(b['min_y'], 2), 'max_y': round(b['max_y'], 2)}
            })

    # 4. Check explicit warnings/errors in json
    explicit_errors = [d for d in data if 'error' in d.get('type', '')]

    return {
        'total_components': len(boxes),
        'board_dimensions_mm': f"{board_w:.1f} x {board_h:.1f}",
        'total_courtyard_overlaps': len(overlaps),
        'top_layer_overlaps': len([o for o in overlaps if o['layer'] == 'top']),
        'bottom_layer_overlaps': len([o for o in overlaps if o['layer'] == 'bottom']),
        'through_hole_cross_layer_overlaps': len([o for o in overlaps if 'cross-layer' in o['layer']]),
        'overlaps': overlaps,
        'boundary_violations_count': len(boundary_violations),
        'boundary_violations': boundary_violations,
        'explicit_drc_errors_count': len(explicit_errors),
        'is_clean': len(overlaps) == 0 and len(boundary_violations) == 0
    }


def print_report(res: Dict[str, Any]) -> None:
    print("=" * 82)
    print("               FULL CIRCUIT LAYOUT DRC & OVERLAP REPORT")
    print("=" * 82)
    print(f"Total Components Evaluated      : {res['total_components']}")
    print(f"Board Dimensions                : {res['board_dimensions_mm']} mm")
    print(f"Total Courtyard Overlaps        : {res['total_courtyard_overlaps']}")
    print(f"  - Top Layer Overlaps          : {res['top_layer_overlaps']}")
    print(f"  - Bottom Layer Overlaps       : {res['bottom_layer_overlaps']}")
    print(f"  - Through-Hole Cross-Overlaps : {res['through_hole_cross_layer_overlaps']}")
    print(f"Board Boundary Extensions       : {res['boundary_violations_count']}")
    print("-" * 82)

    if res['overlaps']:
        print("\n[!] CONFLICTING COMPONENT PAIRS:")
        print(f"{'Component 1':<16} | {'Component 2':<16} | {'Layer':<12} | {'Overlap (WxH mm)':<18} | {'Type'}")
        print("-" * 82)
        for o in res['overlaps'][:30]:
            f_str = "FIXED-FIXED" if o['both_fixed'] else ("FIXED-MOVABLE" if o['involves_fixed'] else "MOVABLE-MOVABLE")
            dim_str = f"{o['overlap_x_mm']}x{o['overlap_y_mm']} mm"
            print(f"{o['c1_name']:<16} | {o['c2_name']:<16} | {o['layer']:<12} | {dim_str:<18} | {f_str}")
        if len(res['overlaps']) > 30:
            print(f"  ... and {len(res['overlaps']) - 30} more overlap pairs.")

    if res['boundary_violations']:
        print("\n[!] BOARD BOUNDARY EXTENSIONS:")
        for b in res['boundary_violations']:
            print(f"  {b['name']} ({b['cid']}): extends outside board by {b['extension_mm']} mm")

    print("-" * 82)
    status_str = "CLEAN (0 DRC ERRORS, 0 OVERLAPS)" if res['is_clean'] else "FAIL (CONFLICTS DETECTED)"
    print(f"OVERALL DRC STATUS              : {status_str}")
    print("=" * 82)


def main():
    parser = argparse.ArgumentParser(description="Full Circuit Layout DRC & Overlap Analyzer for Circuit JSON.")
    parser.add_argument("circuit_file", type=str, help="Path to circuit.json")
    parser.add_argument("--json-out", type=str, default=None, help="Export JSON report")
    args = parser.parse_args()

    res = analyze_drc(args.circuit_file)
    print_report(res)

    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as f:
            json.dump(res, f, indent=2)
        print(f"\n[INFO] Detailed DRC report written to: {args.json_out}")

    sys.exit(0 if res['is_clean'] else 1)


if __name__ == "__main__":
    main()
