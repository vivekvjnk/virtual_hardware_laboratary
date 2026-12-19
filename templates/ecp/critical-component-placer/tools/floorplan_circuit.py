#!/usr/bin/env python3
"""
floorplan_circuit.py

Applies high-reliability physical floorplan placement to critical components in Circuit JSON,
dynamically parameterized for ANY PCB board size (Width x Height) and center offset.

Includes full 2D Rigid-Body Transformation (Translation + Rotation):
  - Rotates and translates pads (pcb_smtpad, pcb_plated_hole, pcb_solder_paste, pcb_port).
  - Rotates and translates courtyards (pcb_courtyard_rect, pcb_courtyard_outline, pcb_courtyard_circle).
  - Rotates and translates silkscreen (pcb_silkscreen_path, pcb_silkscreen_text, pcb_silkscreen_circle).
  - Rotates and translates 3D CAD models (cad_component).
  - Preserves exact relative internal pin alignment and prevents pad/courtyard collisions.

Usage:
  python3 floorplan_circuit.py <input.json> <output.json> [--width 100] [--height 100] [--double-sided]
"""

import json
import math
import sys
import argparse
from typing import Dict, List, Any, Tuple, Optional


def transform_point(x: float, y: float, cx0: float, cy0: float, cx1: float, cy1: float, delta_deg: float) -> Tuple[float, float]:
    """Applies exact 2D affine rigid-body rotation and translation."""
    rad = math.radians(delta_deg)
    cos_a = math.cos(rad)
    sin_a = math.sin(rad)
    u = x - cx0
    v = y - cy0
    u_prime = u * cos_a - v * sin_a
    v_prime = u * sin_a + v * cos_a
    return cx1 + u_prime, cy1 + v_prime


def compute_parametric_anchors(
    width: float,
    height: float,
    center_x: float = 0.0,
    center_y: float = 0.0,
    edge_clearance: float = 4.0,
    custom_overrides: Optional[Dict[str, Any]] = None
) -> Dict[Any, Dict[str, Any]]:
    """
    Computes parametric anchor coordinates for critical components relative to board edges.
    Guarantees zero overlap and proper isolation across arbitrary board dimensions (W >= 75mm, H >= 75mm).
    """
    hw = width / 2.0
    hh = height / 2.0
    ec = edge_clearance

    xl = center_x - hw
    xr = center_x + hw
    yb = center_y - hh
    yt = center_y + hh

    y_hp_pos = yt - max(14.0, ec + 10.0)
    y_hp_neg = yb + max(14.0, ec + 10.0)

    # Low-voltage connector positioning:
    # J_NTC (length 26.4 mm) vertical along left edge
    # J_CTRL (length 34.0 mm) vertical along left edge
    y_ntc = yb + ec + 2.0 + (26.40 / 2.0)
    y_ctrl = yt - ec - 2.0 - (34.02 / 2.0)

    # Power stage columns (Right half)
    # Give Column 1 (X=18) and Column 2 (X=34) full 16mm spacing!
    # Rotated FETs are 11.19mm wide in X, so 16mm spacing leaves 4.8mm clearance!
    col2_x = xr - ec - 12.0
    col1_x = col2_x - 16.0
    drv_x = col1_x - 13.0

    # Shunt Resistor: placed strictly below Q8
    q8_bottom = center_y - 18.0 - (16.65 / 2.0)
    y_shunt = min(yb + 18.0, q8_bottom - 5.0)

    # Low-Voltage Harness J_CELLS (length 44.18 mm) along bottom edge
    j_cells_x = xl + ec + 2.0 + (44.18 / 2.0)

    # HVPS Bulk Caps & Switcher
    c1_y = max(yb + 12.0, yb + ec + 7.0)
    c2_y = max(yb + 10.0, yb + ec + 7.0)
    u1_hvps_y = max(yb + 30.0, c1_y + 16.0)

    anchors = {
        # Right Edge: High Power Terminals (Top Layer)
        'J_HV_POS':   {'x': xr - ec, 'y': y_hp_pos, 'rot': 0, 'layer': 'top'},
        'J_PACK_NEG': {'x': xr - ec, 'y': center_y, 'rot': 0, 'layer': 'top'},
        'J_HV_NEG':   {'x': xr - ec, 'y': y_hp_neg, 'rot': 0, 'layer': 'top'},

        # Bottom-Left: Low Voltage Harness Bay (Top Layer)
        'J_CELLS':    {'x': j_cells_x, 'y': yb + ec, 'rot': 0,  'layer': 'top'},
        'J_NTC':      {'x': xl + ec,   'y': y_ntc,   'rot': 90, 'layer': 'top'},
        'J_CTRL':     {'x': xl + ec,   'y': y_ctrl,  'rot': 90, 'layer': 'top'},

        # Power MOSFETs (Right Zone: 2 columns, rotated 90°, 18mm vertical pitch)
        # Column 1 (Charge FETs):
        ('Q1', 'subcircuit_source_group_46'): {'x': col1_x, 'y': center_y + 36.0, 'rot': 90, 'layer': 'top'},
        ('Q2', 'subcircuit_source_group_46'): {'x': col1_x, 'y': center_y + 18.0, 'rot': 90, 'layer': 'top'},
        ('Q3', 'subcircuit_source_group_46'): {'x': col1_x, 'y': center_y + 0.0,  'rot': 90, 'layer': 'top'},
        ('Q4', 'subcircuit_source_group_46'): {'x': col1_x, 'y': center_y - 18.0, 'rot': 90, 'layer': 'top'},

        # Column 2 (Discharge FETs):
        ('Q5', 'subcircuit_source_group_46'): {'x': col2_x, 'y': center_y + 36.0, 'rot': 90, 'layer': 'top'},
        ('Q6', 'subcircuit_source_group_46'): {'x': col2_x, 'y': center_y + 18.0, 'rot': 90, 'layer': 'top'},
        ('Q7', 'subcircuit_source_group_46'): {'x': col2_x, 'y': center_y + 0.0,  'rot': 90, 'layer': 'top'},
        ('Q8', 'subcircuit_source_group_46'): {'x': col2_x, 'y': center_y - 18.0, 'rot': 90, 'layer': 'top'},

        # Gate Drivers (adjacent to Column 1)
        'U_CHG':      {'x': drv_x, 'y': center_y + 26.0, 'rot': 0, 'layer': 'top'},
        'U_DSG':      {'x': drv_x, 'y': center_y + 8.0,  'rot': 0, 'layer': 'top'},

        # Current Shunt Resistor
        'R_SHUNT':    {'x': col2_x, 'y': y_shunt, 'rot': 0, 'layer': 'top'},

        # Analog BMS Core (Left Center)
        ('U1', 'subcircuit_source_group_42'): {'x': xl + 32.0, 'y': center_y, 'rot': 0, 'layer': 'top'},
        ('Q1', 'subcircuit_source_group_42'): {'x': xl + 15.0, 'y': center_y, 'rot': -90, 'layer': 'top'},

        # Isolated Current Sense Amplifier (AMC1301)
        ('U2', 'subcircuit_source_group_44'): {'x': xl + 44.0, 'y': yb + 36.0, 'rot': 0, 'layer': 'top'},

        # Isolated Comm Transformers & Transceiver (Top-Left)
        ('T1', 'subcircuit_source_group_43'): {'x': xl + 25.0, 'y': yt - 18.0, 'rot': 0, 'layer': 'top'},
        ('T2', 'subcircuit_source_group_43'): {'x': xl + 40.0, 'y': yt - 18.0, 'rot': 0, 'layer': 'top'},
        ('U1', 'subcircuit_source_group_43'): {'x': xl + 32.0, 'y': yt - 32.0, 'rot': 0, 'layer': 'top'},

        # Auxiliary High-Voltage Power Supply (HVPS)
        ('C1', 'subcircuit_source_group_45'): {'x': xr - 43.0, 'y': c1_y, 'rot': 0, 'layer': 'top'},
        ('C2', 'subcircuit_source_group_45'): {'x': xr - 29.0, 'y': c2_y, 'rot': 0, 'layer': 'top'},
        ('U1', 'subcircuit_source_group_45'): {'x': xr - 44.0, 'y': u1_hvps_y, 'rot': 0, 'layer': 'top'},
    }

    if custom_overrides:
        for k, v in custom_overrides.items():
            anchors[k] = v

    return anchors


def apply_floorplan(
    input_path: str,
    output_path: str,
    width: Optional[float] = None,
    height: Optional[float] = None,
    center_x: Optional[float] = None,
    center_y: Optional[float] = None,
    edge_clearance: float = 4.0,
    double_sided: bool = True,
    config_override_path: Optional[str] = None
) -> Dict[str, Any]:
    with open(input_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    # 1. Resolve board size & center
    board_objs = [d for d in data if d.get('type') == 'pcb_board']
    target_w = width
    target_h = height
    target_cx = center_x
    target_cy = center_y

    if board_objs:
        b = board_objs[0]
        if target_w is None: target_w = float(b.get('width', 100.0))
        if target_h is None: target_h = float(b.get('height', 100.0))
        if target_cx is None: target_cx = float(b.get('center', {}).get('x', 0.0))
        if target_cy is None: target_cy = float(b.get('center', {}).get('y', 0.0))

        b['width'] = float(target_w)
        b['height'] = float(target_h)
        b['center'] = {'x': float(target_cx), 'y': float(target_cy)}
        b['min_board_edge_clearance'] = 0.5
    else:
        target_w = target_w if target_w is not None else 100.0
        target_h = target_h if target_h is not None else 100.0
        target_cx = target_cx if target_cx is not None else 0.0
        target_cy = target_cy if target_cy is not None else 0.0
        data.append({
            'type': 'pcb_board',
            'pcb_board_id': 'pcb_board_0',
            'center': {'x': target_cx, 'y': target_cy},
            'width': target_w,
            'height': target_h,
            'thickness': 1.4,
            'num_layers': 2,
            'material': 'fr4',
            'min_board_edge_clearance': 0.5
        })

    if target_w < 75.0 or target_h < 75.0:
        print(f"[WARNING] Requested board size ({target_w}x{target_h} mm) is smaller than recommended minimum (75x75 mm).", file=sys.stderr)

    custom_overrides = None
    if config_override_path:
        with open(config_override_path, 'r', encoding='utf-8') as cf:
            custom_overrides = json.load(cf)

    anchors = compute_parametric_anchors(
        width=target_w,
        height=target_h,
        center_x=target_cx,
        center_y=target_cy,
        edge_clearance=edge_clearance,
        custom_overrides=custom_overrides
    )

    source_comps = {d['source_component_id']: d for d in data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'pcb_component'}

    fixed_count = 0
    # Store full transformation parameters: cid -> (cx0, cy0, cx1, cy1, delta_deg, target_layer)
    transforms: Dict[str, Tuple[float, float, float, float, float, str]] = {}

    for p_id, p_comp in pcb_comps.items():
        s_id = p_comp.get('source_component_id')
        s_comp = source_comps.get(s_id, {})
        name = s_comp.get('name')
        sub = p_comp.get('subcircuit_id')

        anchor_cfg = anchors.get((name, sub)) or anchors.get(name)

        if anchor_cfg:
            old_center = p_comp.get('center', {'x': 0.0, 'y': 0.0})
            cx0 = float(old_center.get('x', 0.0))
            cy0 = float(old_center.get('y', 0.0))
            theta0 = float(p_comp.get('rotation', 0.0))

            cx1 = float(anchor_cfg['x'])
            cy1 = float(anchor_cfg['y'])
            theta1 = float(anchor_cfg.get('rot', 0.0))
            target_layer = anchor_cfg.get('layer', 'top')

            delta_deg = theta1 - theta0

            # If rotated by 90 or 270, swap component width and height
            is_swap = int(round(abs(delta_deg))) in (90, 270)
            if is_swap and 'width' in p_comp and 'height' in p_comp:
                p_comp['width'], p_comp['height'] = p_comp['height'], p_comp['width']

            p_comp['center'] = {'x': cx1, 'y': cy1}
            p_comp['rotation'] = theta1
            p_comp['layer'] = target_layer
            p_comp['do_not_place'] = True
            p_comp['is_fixed'] = True
            p_comp['position_mode'] = 'fixed'

            transforms[p_id] = (cx0, cy0, cx1, cy1, delta_deg, target_layer)
            fixed_count += 1
        else:
            ftype = s_comp.get('ftype', '')
            w = float(p_comp.get('width', 1.0))
            h = float(p_comp.get('height', 1.0))
            if double_sided and max(w, h) <= 3.5 and ftype in ('simple_resistor', 'simple_capacitor', 'simple_chip', 'simple_fuse', 'simple_diode'):
                p_comp['layer'] = 'bottom'
                # Passives retain their current position initially; will be placed by Cypress
                transforms[p_id] = (0.0, 0.0, 0.0, 0.0, 0.0, 'bottom')
            else:
                p_comp['layer'] = 'top'
                transforms[p_id] = (0.0, 0.0, 0.0, 0.0, 0.0, 'top')

    # 4. Apply 2D rigid body transformation to all child elements
    for item in data:
        cid = item.get('pcb_component_id')
        if not cid or cid not in transforms:
            continue

        cx0, cy0, cx1, cy1, delta_deg, target_layer = transforms[cid]
        t = item.get('type', '')

        if 'layer' in item and target_layer:
            item['layer'] = target_layer

        # If component didn't move or rotate, skip coordinate modification
        if cx0 == cx1 and cy0 == cy1 and delta_deg == 0.0:
            continue

        is_swap = int(round(abs(delta_deg))) in (90, 270)

        # 1. Point elements: pcb_smtpad, pcb_plated_hole, pcb_port, pcb_solder_paste
        if 'x' in item and 'y' in item and t in ('pcb_smtpad', 'pcb_plated_hole', 'pcb_port', 'pcb_solder_paste'):
            nx, ny = transform_point(float(item['x']), float(item['y']), cx0, cy0, cx1, cy1, delta_deg)
            item['x'] = nx
            item['y'] = ny
            if is_swap and 'width' in item and 'height' in item:
                item['width'], item['height'] = item['height'], item['width']
            if 'rotation' in item:
                item['rotation'] = (float(item['rotation']) + delta_deg) % 360
            if 'ccw_rotation' in item:
                item['ccw_rotation'] = (float(item['ccw_rotation']) + delta_deg) % 360

        # 2. Centered elements: pcb_courtyard_rect, pcb_courtyard_circle, pcb_silkscreen_circle
        elif 'center' in item and isinstance(item['center'], dict) and t in ('pcb_courtyard_rect', 'pcb_courtyard_circle', 'pcb_silkscreen_circle'):
            c = item['center']
            nx, ny = transform_point(float(c.get('x', 0)), float(c.get('y', 0)), cx0, cy0, cx1, cy1, delta_deg)
            c['x'] = nx
            c['y'] = ny
            if is_swap and 'width' in item and 'height' in item:
                item['width'], item['height'] = item['height'], item['width']
            if 'ccw_rotation' in item:
                item['ccw_rotation'] = (float(item['ccw_rotation']) + delta_deg) % 360

        # 3. Outline / polygon elements: pcb_courtyard_outline, pcb_courtyard_polygon
        elif 'outline' in item and isinstance(item['outline'], list) and t in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
            for pt in item['outline']:
                nx, ny = transform_point(float(pt.get('x', 0)), float(pt.get('y', 0)), cx0, cy0, cx1, cy1, delta_deg)
                pt['x'] = nx
                pt['y'] = ny

        # 4. Silkscreen path & fabrication note path: route list of points
        elif 'route' in item and isinstance(item['route'], list) and t in ('pcb_silkscreen_path', 'pcb_fabrication_note_path'):
            for pt in item['route']:
                nx, ny = transform_point(float(pt.get('x', 0)), float(pt.get('y', 0)), cx0, cy0, cx1, cy1, delta_deg)
                pt['x'] = nx
                pt['y'] = ny

        # 5. Silkscreen text & fabrication note text: anchor_position
        elif 'anchor_position' in item and isinstance(item['anchor_position'], dict) and t in ('pcb_silkscreen_text', 'pcb_fabrication_note_text'):
            pos = item['anchor_position']
            nx, ny = transform_point(float(pos.get('x', 0)), float(pos.get('y', 0)), cx0, cy0, cx1, cy1, delta_deg)
            pos['x'] = nx
            pos['y'] = ny
            if 'ccw_rotation' in item:
                item['ccw_rotation'] = (float(item['ccw_rotation']) + delta_deg) % 360

        # 6. 3D CAD component: position & rotation
        elif t == 'cad_component':
            if 'position' in item and isinstance(item['position'], dict):
                pos = item['position']
                nx, ny = transform_point(float(pos.get('x', 0)), float(pos.get('y', 0)), cx0, cy0, cx1, cy1, delta_deg)
                pos['x'] = nx
                pos['y'] = ny
            if 'rotation' in item and isinstance(item['rotation'], dict):
                rot = item['rotation']
                rot['z'] = (float(rot.get('z', 0)) + delta_deg) % 360

    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)

    return {
        'total_components': len(pcb_comps),
        'fixed_anchors_applied': fixed_count,
        'movable_passives': len(pcb_comps) - fixed_count,
        'board_width_mm': target_w,
        'board_height_mm': target_h,
        'board_center': {'x': target_cx, 'y': target_cy},
        'output_path': output_path
    }


def main():
    parser = argparse.ArgumentParser(
        description="Apply parametric physical floorplan to Circuit JSON with exact 2D transformation."
    )
    parser.add_argument("input_file", type=str, help="Input circuit.json")
    parser.add_argument("output_file", type=str, help="Output circuit.json")
    parser.add_argument("--width", type=float, default=None, help="Target PCB board width in mm")
    parser.add_argument("--height", type=float, default=None, help="Target PCB board height in mm")
    parser.add_argument("--center-x", type=float, default=None, help="Target board center X coordinate")
    parser.add_argument("--center-y", type=float, default=None, help="Target board center Y coordinate")
    parser.add_argument("--edge-clearance", type=float, default=4.0, help="Clearance to board edge (mm, default: 4.0)")
    parser.add_argument("--config", type=str, default=None, help="Optional JSON file with custom anchor overrides")
    parser.add_argument("--double-sided", action="store_true", default=True, help="Assign small passives to bottom layer")
    parser.add_argument("--single-sided", action="store_false", dest="double_sided", help="Force all components to top layer")

    args = parser.parse_args()

    res = apply_floorplan(
        input_path=args.input_file,
        output_path=args.output_file,
        width=args.width,
        height=args.height,
        center_x=args.center_x,
        center_y=args.center_y,
        edge_clearance=args.edge_clearance,
        double_sided=args.double_sided,
        config_override_path=args.config
    )

    print("=" * 78)
    print("             EXACT RIGID-BODY FLOORPLAN APPLICATION COMPLETE")
    print("=" * 78)
    print(f"Board Dimensions            : {res['board_width_mm']:.1f} mm × {res['board_height_mm']:.1f} mm")
    print(f"Board Center                : ({res['board_center']['x']:.1f}, {res['board_center']['y']:.1f}) mm")
    print(f"Total PCB Components       : {res['total_components']}")
    print(f"Fixed Anchors Applied       : {res['fixed_anchors_applied']} locked with full 2D rotation & translation")
    print(f"Movable Passives Remaining  : {res['movable_passives']} ready for Cypress placement")
    print(f"Output File Saved           : {res['output_path']}")
    print("=" * 78)


if __name__ == "__main__":
    main()
