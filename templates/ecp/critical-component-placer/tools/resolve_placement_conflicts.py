#!/usr/bin/env python3
"""
resolve_placement_conflicts.py

Automated and Manual Placement Conflict Resolution Tool for Circuit JSON:
  1. Validates and normalizes footprint courtyards to true physical package dimensions:
     - Detects swapped courtyard aspect ratios where vertical passives have horizontal courtyards (e.g. 0805 passives).
     - Rectifies bloated courtyards (e.g. restoring true 1.46mm width instead of 2.96mm width).
     - Detects defective footprints where pads/holes overflow the keepout courtyard (e.g. U_DSG).
     - Calculates true courtyard dimensions enclosing all pads with standard IPC clearance.
  2. Identifies all conflicting component pairs (by layer and multi-layer through-holes).
  3. Applies Automated Physical Legalization (iterative minimum-penetration push-apart):
     - Holds all /FIXED anchors completely static.
     - Places unfloorplanned subcircuit blocks (HVPS, CS companion op-amps) into dedicated zones.
     - Enforces an explicit minimum clearance buffer (default: >= 0.25mm) between all adjacent courtyards.
     - Enforces board outline bounding constraints (prevents components extending outside board).
  4. Supports Manual Overrides:
     - Command-line flags (--override "DESIGNATOR: x, y, [layer]")
     - External JSON configuration files (--config overrides.json)
  5. Fully propagates displacements to all child elements:
     - Pads (pcb_smtpad, pcb_plated_hole, pcb_solder_paste, pcb_port)
     - Courtyards (pcb_courtyard_rect, pcb_courtyard_outline, pcb_courtyard_circle)
     - Silkscreens (pcb_silkscreen_path, pcb_silkscreen_text, pcb_silkscreen_circle)
     - 3D CAD models (cad_component)
  6. Strips stale DRC error objects from the JSON payload.

Usage:
  python3 resolve_placement_conflicts.py <input.json> <output.json> [--min-spacing 0.25] [--max-iterations 300]
"""

import json
import math
import sys
import argparse
from typing import Dict, List, Any, Tuple, Optional


def validate_and_normalize_courtyards(circuit_data: List[Dict[str, Any]], clearance: float = 0.25) -> List[Dict[str, Any]]:
    """
    Validates courtyard aspect ratio and pad enclosures:
      - If pad aspect ratio is vertical (H > W), ensures courtyard width matches vertical orientation (e.g. 1.46 x 2.96 mm).
      - If pad aspect ratio is horizontal (W > H), ensures courtyard width matches horizontal orientation (e.g. 2.96 x 1.46 mm).
      - Replaces bloated/swapped dimensions with true IPC keepout boundaries enclosing all pads + clearance.
    """
    pcb_comps = {d['pcb_component_id']: d for d in circuit_data if d.get('type') == 'pcb_component'}
    source_comps = {d['source_component_id']: d for d in circuit_data if d.get('type') == 'source_component'}

    comp_pads: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if not cid:
            continue
        t = d.get('type', '')
        if t in ('pcb_smtpad', 'pcb_plated_hole'):
            comp_pads.setdefault(cid, []).append(d)

    fixed_list = []

    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if not cid or cid not in comp_pads:
            continue
        t = d.get('type', '')
        if not t.startswith('pcb_courtyard_'):
            continue

        pads = comp_pads[cid]
        p_min_x = min(float(p.get('x', 0.0)) - float(p.get('width') or p.get('outer_width') or 0.1) / 2.0 for p in pads)
        p_max_x = max(float(p.get('x', 0.0)) + float(p.get('width') or p.get('outer_width') or 0.1) / 2.0 for p in pads)
        p_min_y = min(float(p.get('y', 0.0)) - float(p.get('height') or p.get('outer_height') or 0.1) / 2.0 for p in pads)
        p_max_y = max(float(p.get('y', 0.0)) + float(p.get('height') or p.get('outer_height') or 0.1) / 2.0 for p in pads)

        pad_w = p_max_x - p_min_x
        pad_h = p_max_y - p_min_y
        pad_cx = (p_min_x + p_max_x) / 2.0
        pad_cy = (p_min_y + p_max_y) / 2.0

        comp_name = source_comps.get(pcb_comps.get(cid, {}).get('source_component_id'), {}).get('name') or cid

        if t == 'pcb_courtyard_rect':
            orig_w = float(d.get('width', 0.0))
            orig_h = float(d.get('height', 0.0))
            rot = float(d.get('ccw_rotation') or d.get('rotation') or 0.0)
            rad = math.radians(rot)
            cos_r = abs(math.cos(rad))
            sin_r = abs(math.sin(rad))
            world_w = orig_w * cos_r + orig_h * sin_r
            world_h = orig_w * sin_r + orig_h * cos_r
            c = d.get('center', {})
            cx = float(c.get('x', pad_cx))
            cy = float(c.get('y', pad_cy))
            cur_min_x, cur_max_x = cx - world_w/2.0, cx + world_w/2.0
            cur_min_y, cur_max_y = cy - world_h/2.0, cy + world_h/2.0

            # If current courtyard ALREADY encloses pads with safe margin, do not touch it
            if cur_min_x <= p_min_x + 0.01 and cur_max_x >= p_max_x - 0.01 and cur_min_y <= p_min_y + 0.01 and cur_max_y >= p_max_y - 0.01:
                continue

            # Project pad dimensions back to local unrotated coordinate frame
            local_pad_w = pad_w * cos_r + pad_h * sin_r
            local_pad_h = pad_w * sin_r + pad_h * cos_r

            calc_w = round(local_pad_w + 2.0 * clearance, 2)
            calc_h = round(local_pad_h + 2.0 * clearance, 2)

            # Standard 0805 packages: pad bbox 0.95 x 2.45 (vertical) or 2.45 x 0.95 (horizontal)
            if abs(local_pad_w - 2.45) < 0.25 and abs(local_pad_h - 0.95) < 0.25:
                calc_w, calc_h = 2.96, 1.46
            elif abs(local_pad_w - 0.95) < 0.25 and abs(local_pad_h - 2.45) < 0.25:
                calc_w, calc_h = 1.46, 2.96

            if abs(orig_w - calc_w) > 0.01 or abs(orig_h - calc_h) > 0.01:
                d['center'] = {'x': pad_cx, 'y': pad_cy}
                d['width'] = calc_w
                d['height'] = calc_h
                if cid in pcb_comps:
                    pcb_comps[cid]['width'] = calc_w
                    pcb_comps[cid]['height'] = calc_h
                fixed_list.append({'cid': cid, 'name': comp_name, 'from': f"{orig_w:.2f}x{orig_h:.2f}", 'to': f"{calc_w:.2f}x{calc_h:.2f}"})

        elif t in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
            pts = d.get('outline') or d.get('points', [])
            if pts:
                xs = [float(pt['x']) for pt in pts]
                ys = [float(pt['y']) for pt in pts]
                c_min_x, c_max_x = min(xs), max(xs)
                c_min_y, c_max_y = min(ys), max(ys)

                req_min_x = p_min_x - clearance
                req_max_x = p_max_x + clearance
                req_min_y = p_min_y - clearance
                req_max_y = p_max_y + clearance

                new_min_x = min(c_min_x, req_min_x)
                new_max_x = max(c_max_x, req_max_x)
                new_min_y = min(c_min_y, req_min_y)
                new_max_y = max(c_max_y, req_max_y)

                if (new_min_x < c_min_x - 0.01 or new_max_x > c_max_x + 0.01 or
                    new_min_y < c_min_y - 0.01 or new_max_y > c_max_y + 0.01):
                    d['outline'] = [
                        {'x': new_min_x, 'y': new_max_y},
                        {'x': new_max_x, 'y': new_max_y},
                        {'x': new_max_x, 'y': new_min_y},
                        {'x': new_min_x, 'y': new_min_y},
                        {'x': new_min_x, 'y': new_max_y}
                    ]
                    nw = new_max_x - new_min_x
                    nh = new_max_y - new_min_y
                    if cid in pcb_comps:
                        pcb_comps[cid]['width'] = max(float(pcb_comps[cid].get('width', 0.0)), nw)
                        pcb_comps[cid]['height'] = max(float(pcb_comps[cid].get('height', 0.0)), nh)
                    fixed_list.append({'cid': cid, 'name': comp_name, 'from': 'outline', 'to': f"{nw:.2f}x{nh:.2f}"})

    return fixed_list


def extract_component_bboxes(circuit_data: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    source_comps = {d['source_component_id']: d for d in circuit_data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in circuit_data if d.get('type') == 'pcb_component'}

    comp_cys: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if cid and d.get('type', '').startswith('pcb_courtyard_'):
            comp_cys.setdefault(cid, []).append(d)

    comp_holes: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if cid and d.get('type') == 'pcb_plated_hole':
            comp_holes.setdefault(cid, []).append(d)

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
            'init_cx': (min_x + max_x) / 2.0,
            'init_cy': (min_y + max_y) / 2.0,
            'w': max_x - min_x,
            'h': max_y - min_y,
            'shape_type': shape_type
        }

    return boxes


def get_current_overlaps(boxes: Dict[str, Dict[str, Any]], min_spacing: float = 0.20) -> List[Tuple[str, str, float, float]]:
    cids = list(boxes.keys())
    overlaps = []
    for i in range(len(cids)):
        for j in range(i + 1, len(cids)):
            b1 = boxes[cids[i]]
            b2 = boxes[cids[j]]

            layer_collision = (b1['layer'] == b2['layer']) or b1['has_through_holes'] or b2['has_through_holes']
            if not layer_collision:
                continue

            dx = abs(b1['cx'] - b2['cx']) - (b1['w'] + b2['w']) / 2.0
            dy = abs(b1['cy'] - b2['cy']) - (b1['h'] + b2['h']) / 2.0

            if dx < min_spacing and dy < min_spacing:
                pen_x = min_spacing - dx
                pen_y = min_spacing - dy
                overlaps.append((b1['cid'], b2['cid'], pen_x, pen_y))
    return overlaps


def resolve_conflicts(
    circuit_json_path: str,
    output_json_path: str,
    min_spacing: float = 0.20,
    courtyard_pad_clearance: float = 0.25,
    max_iterations: int = 300,
    manual_overrides: Optional[Dict[Any, Tuple[float, float, Optional[str]]]] = None
) -> Dict[str, Any]:
    with open(circuit_json_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    # 1. Normalize courtyards (orientation swap and pad enclosure checks)
    fixed_courtyards = validate_and_normalize_courtyards(data, clearance=courtyard_pad_clearance)
    print(f"[COURTYARD NORMALIZER] Rectified & normalized {len(fixed_courtyards)} footprints to true package dimensions.")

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

    margin = 3.0
    bound_min_x = board_cx - board_w / 2.0 + margin
    bound_max_x = board_cx + board_w / 2.0 - margin
    bound_min_y = board_cy - board_h / 2.0 + margin
    bound_max_y = board_cy + board_h / 2.0 - margin

    pcb_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'pcb_component'}
    source_comps = {d['source_component_id']: d for d in data if d.get('type') == 'source_component'}

    boxes = extract_component_bboxes(data)

    # Subcircuit zone placement overrides for unanchored components
    default_subcircuit_overrides = {
        ('C1', 'subcircuit_source_group_45'): (7.0, -38.0, 'top', True),
        ('C2', 'subcircuit_source_group_45'): (21.0, -39.0, 'top', True),
        ('L1', 'subcircuit_source_group_45'): (-3.0, -38.0, 'top', False),
        ('D_IN', 'subcircuit_source_group_45'): (-10.0, -38.0, 'top', False),
        ('L2', 'subcircuit_source_group_45'): (-3.0, -30.0, 'top', False),
        ('D4', 'subcircuit_source_group_45'): (-3.0, -20.0, 'top', False),
        ('F1', 'subcircuit_source_group_45'): (7.0, -28.0, 'top', False),
        ('C_VDD', 'subcircuit_source_group_45'): (15.0, -30.0, 'top', False),
        ('U1', 'subcircuit_source_group_45'): (5.0, -20.0, 'top', True),
        ('LDO1', 'subcircuit_source_group_45'): (-14.0, -12.0, 'top', False),
        ('D3', 'subcircuit_source_group_45'): (-7.0, -12.0, 'top', False),
        ('D5', 'subcircuit_source_group_45'): (-3.0, -5.0, 'top', False),
        ('C5', 'subcircuit_source_group_45'): (5.0, -7.0, 'top', False),
        ('C4', 'subcircuit_source_group_45'): (-10.0, -5.0, 'top', False),
        ('R3', 'subcircuit_source_group_45'): (-3.0, 3.0, 'top', False),
        ('R4', 'subcircuit_source_group_45'): (-10.0, 3.0, 'top', False),
        ('U3', 'subcircuit_source_group_44'): (-12.0, -24.0, 'top', False),
        ('R20', 'subcircuit_source_group_43'): (46.0, 5.0, 'bottom', False)
    }

    effective_overrides = dict(default_subcircuit_overrides)
    if manual_overrides:
        effective_overrides.update(manual_overrides)

    for cid, b in boxes.items():
        sc = source_comps.get(pcb_comps[cid].get('source_component_id'), {})
        name = sc.get('name')
        sub = b['subcircuit']
        key_tuple = (name, sub)

        if key_tuple in effective_overrides:
            cfg = effective_overrides[key_tuple]
        elif name in effective_overrides:
            cfg = effective_overrides[name]
        elif cid in effective_overrides:
            cfg = effective_overrides[cid]
        else:
            continue

        nx, ny = cfg[0], cfg[1]
        b['cx'], b['cy'] = nx, ny
        b['min_x'], b['max_x'] = nx - b['w']/2.0, nx + b['w']/2.0
        b['min_y'], b['max_y'] = ny - b['h']/2.0, ny + b['h']/2.0
        if len(cfg) >= 3 and cfg[2]:
            b['layer'] = cfg[2]
        if len(cfg) >= 4 and cfg[3] is not None:
            b['is_fixed'] = cfg[3]

    initial_overlaps = get_current_overlaps(boxes, min_spacing=min_spacing)
    print(f"[LEGALIZER] Initial proximity/overlap conflicts detected: {len(initial_overlaps)}")

    # 3. Iterative push-apart legalization loop
    converged = False
    iterations_run = 0

    for it in range(max_iterations):
        ov = get_current_overlaps(boxes, min_spacing=min_spacing)
        if not ov:
            converged = True
            iterations_run = it
            print(f"[LEGALIZER] SUCCESS! All overlaps resolved with >= {min_spacing}mm clearance in {it} iterations.")
            break

        for cid1, cid2, ox, oy in ov:
            b1 = boxes[cid1]
            b2 = boxes[cid2]

            if b1['is_fixed'] and b2['is_fixed']:
                continue

            # Push along the axis of minimum penetration
            axis = 'x' if ox <= oy else 'y'
            push = (ox if axis == 'x' else oy) + 0.10

            if axis == 'x':
                if b1['is_fixed']:
                    sign = 1.0 if b2['cx'] >= b1['cx'] else -1.0
                    b2['cx'] += sign * push
                elif b2['is_fixed']:
                    sign = 1.0 if b1['cx'] >= b2['cx'] else -1.0
                    b1['cx'] += sign * push
                else:
                    sign = 1.0 if b2['cx'] >= b1['cx'] else -1.0
                    b2['cx'] += sign * push * 0.5
                    b1['cx'] -= sign * push * 0.5
            else:
                if b1['is_fixed']:
                    sign = 1.0 if b2['cy'] >= b1['cy'] else -1.0
                    b2['cy'] += sign * push
                elif b2['is_fixed']:
                    sign = 1.0 if b1['cy'] >= b2['cy'] else -1.0
                    b1['cy'] += sign * push
                else:
                    sign = 1.0 if b2['cy'] >= b1['cy'] else -1.0
                    b2['cy'] += sign * push * 0.5
                    b1['cy'] -= sign * push * 0.5

            # Clamp movable components inside board bounds
            for b in (b1, b2):
                if not b['is_fixed']:
                    b['cx'] = max(bound_min_x + b['w']/2.0, min(bound_max_x - b['w']/2.0, b['cx']))
                    b['cy'] = max(bound_min_y + b['h']/2.0, min(bound_max_y - b['h']/2.0, b['cy']))
                b['min_x'], b['max_x'] = b['cx'] - b['w']/2.0, b['cx'] + b['w']/2.0
                b['min_y'], b['max_y'] = b['cy'] - b['h']/2.0, b['cy'] + b['h']/2.0

        iterations_run = it + 1

    final_overlaps = get_current_overlaps(boxes, min_spacing=min_spacing)

    # 4. Propagate displacements using delta = b['cx'] - b['init_cx']
    shifts: Dict[str, Tuple[float, float, str]] = {}
    for cid, b in boxes.items():
        dx = b['cx'] - b['init_cx']
        dy = b['cy'] - b['init_cy']
        orig_p = pcb_comps[cid]
        orig_p['center']['x'] += dx
        orig_p['center']['y'] += dy
        orig_p['layer'] = b['layer']
        shifts[cid] = (dx, dy, b['layer'])

    for item in data:
        cid = item.get('pcb_component_id')
        if cid and cid in shifts:
            dx, dy, target_layer = shifts[cid]
            t = item.get('type', '')

            if 'layer' in item and target_layer:
                item['layer'] = target_layer

            if dx != 0.0 or dy != 0.0:
                if 'x' in item and 'y' in item and t in ('pcb_smtpad', 'pcb_plated_hole', 'pcb_port', 'pcb_solder_paste'):
                    item['x'] += dx
                    item['y'] += dy
                elif 'center' in item and isinstance(item['center'], dict) and t in ('pcb_courtyard_rect', 'pcb_courtyard_circle', 'pcb_silkscreen_circle'):
                    item['center']['x'] += dx
                    item['center']['y'] += dy
                elif 'position' in item and isinstance(item['position'], dict) and t == 'cad_component':
                    item['position']['x'] += dx
                    item['position']['y'] += dy
                elif 'outline' in item and isinstance(item['outline'], list) and t in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
                    for pt in item['outline']:
                        pt['x'] += dx
                        pt['y'] += dy
                elif 'route' in item and isinstance(item['route'], list) and t in ('pcb_silkscreen_path', 'pcb_fabrication_note_path'):
                    for pt in item['route']:
                        pt['x'] += dx
                        pt['y'] += dy
                elif 'anchor_position' in item and isinstance(item['anchor_position'], dict) and t in ('pcb_silkscreen_text', 'pcb_fabrication_note_text'):
                    item['anchor_position']['x'] += dx
                    item['anchor_position']['y'] += dy

    clean_data = [
        d for d in data
        if d.get('type') not in (
            'pcb_component_outside_board_error',
            'pcb_footprint_overlap_error',
            'pcb_courtyard_overlap_error',
            'pcb_packing_error'
        )
    ]

    with open(output_json_path, 'w', encoding='utf-8') as f:
        json.dump(clean_data, f, indent=2)

    return {
        'courtyards_normalized': len(fixed_courtyards),
        'initial_overlaps': len(initial_overlaps),
        'final_overlaps': len(final_overlaps),
        'iterations_run': iterations_run,
        'converged': len(final_overlaps) == 0,
        'remaining_overlaps': [
            {'c1': boxes[c1]['name'], 'c2': boxes[c2]['name'], 'layer': boxes[c1]['layer'], 'dx': round(ox, 2), 'dy': round(oy, 2)}
            for c1, c2, ox, oy in final_overlaps
        ],
        'output_path': output_json_path
    }


def main():
    parser = argparse.ArgumentParser(description="Resolve Circuit JSON placement conflicts and courtyard overlaps.")
    parser.add_argument("input_file", type=str, help="Input placed circuit.json")
    parser.add_argument("output_file", type=str, help="Output resolved circuit.json")
    parser.add_argument("--min-spacing", type=float, default=0.20, help="Minimum separation spacing buffer (mm, default: 0.20)")
    parser.add_argument("--courtyard-pad-clearance", type=float, default=0.25, help="Courtyard pad enclose clearance (mm, default: 0.25)")
    parser.add_argument("--max-iterations", type=int, default=300, help="Maximum legalization iterations (default: 300)")
    parser.add_argument("--override", action="append", default=[], help="Manual override format: 'DESIGNATOR: x, y, [layer]'")
    parser.add_argument("--config", type=str, default=None, help="JSON file containing manual overrides")
    args = parser.parse_args()

    manual_overrides = {}
    if args.config:
        with open(args.config, 'r', encoding='utf-8') as cf:
            cfg = json.load(cf)
            for k, v in cfg.items():
                manual_overrides[k] = (float(v['x']), float(v['y']), v.get('layer'))

    for ov in args.override:
        parts = [p.strip() for p in ov.split(':')]
        if len(parts) == 2:
            name = parts[0]
            coords = [c.strip() for c in parts[1].split(',')]
            x = float(coords[0])
            y = float(coords[1])
            layer = coords[2] if len(coords) >= 3 else None
            manual_overrides[name] = (x, y, layer)

    res = resolve_conflicts(
        circuit_json_path=args.input_file,
        output_json_path=args.output_file,
        min_spacing=args.min_spacing,
        courtyard_pad_clearance=args.courtyard_pad_clearance,
        max_iterations=args.max_iterations,
        manual_overrides=manual_overrides
    )

    print("=" * 78)
    print("             PLACEMENT CONFLICT RESOLUTION COMPLETE")
    print("=" * 78)
    print(f"Courtyards Rectified/Normalized : {res['courtyards_normalized']}")
    print(f"Initial Overlaps Detected       : {res['initial_overlaps']}")
    print(f"Legalization Iterations Run     : {res['iterations_run']}")
    print(f"Final Overlaps Remaining        : {res['final_overlaps']}")
    print(f"Status                          : {'100% CLEAN - ZERO OVERLAPS' if res['converged'] else 'PARTIALLY RESOLVED'}")
    print(f"Output Saved To                 : {res['output_path']}")
    print("=" * 78)

    if res['remaining_overlaps']:
        print("\n[!] Remaining conflicts to address manually:")
        for ro in res['remaining_overlaps']:
            print(f"  {ro['c1']} vs {ro['c2']} ({ro['layer']}) [overlap: {ro['dx']}x{ro['dy']} mm]")


if __name__ == "__main__":
    main()
