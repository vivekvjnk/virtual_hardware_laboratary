#!/usr/bin/env python3
"""
calculate_min_pcb_area.py

A reusable, self-contained tool to calculate the absolute minimum and practical
PCB area required to place all electronic components in any Circuit JSON design
without overlaps, accounting for component keepouts, margins, and board clearances.

Supports both:
  - Single-sided placement (Top layer only)
  - Double-sided placement (Top + Bottom layers with rigorous 2D dual-bin packing)

Calculates:
  1. Theoretical Minimum Area: Pure mathematical sum of component keepout / courtyard areas (100% density lower bound).
  2. Geometric 2D Packing Minimum: Rigorous 2D bin packing (Maximal Rectangles BSSF with 90° rotation)
     yielding minimum enclosing PCB dimensions (W x H) and area without overlapping keepouts.
  3. Practical Routable Area Recommendation: Layer-dependent routing channel and via allocation
     based on IPC-2221/IPC-7351 design guidelines.
  4. Current PCB Comparison: Compares calculated requirements with existing board specification in circuit.json.

Usage:
  python3 calculate_min_pcb_area.py path/to/circuit.json [options]
"""

import json
import math
import sys
import argparse
import csv
from typing import Dict, List, Tuple, Optional, Any


class MaxRectsBinPacker:
    """
    Maximal Rectangles 2D bin packer with Best Short Side Fit (BSSF)
    and optional 90-degree component rotation.
    Guarantees zero overlap between packed rectangular bounding boxes.
    """

    def __init__(self, bin_width: float, bin_height: float, allow_rotation: bool = True):
        self.bin_width = float(bin_width)
        self.bin_height = float(bin_height)
        self.allow_rotation = allow_rotation
        self.used_rects: List[Dict[str, float]] = []
        self.free_rects: List[Dict[str, float]] = [
            {'x': 0.0, 'y': 0.0, 'w': self.bin_width, 'h': self.bin_height}
        ]

    def insert(self, width: float, height: float) -> Optional[Dict[str, Any]]:
        best_short_side = float('inf')
        best_long_side = float('inf')
        best_rect = None
        best_rotated = False

        for r in self.free_rects:
            # Try normal orientation
            if r['w'] >= width and r['h'] >= height:
                rem_w = abs(r['w'] - width)
                rem_h = abs(r['h'] - height)
                short_side = min(rem_w, rem_h)
                long_side = max(rem_w, rem_h)
                if short_side < best_short_side or (short_side == best_short_side and long_side < best_long_side):
                    best_short_side = short_side
                    best_long_side = long_side
                    best_rect = {'x': r['x'], 'y': r['y'], 'w': width, 'h': height}
                    best_rotated = False

            # Try 90-degree rotated orientation
            if self.allow_rotation and r['w'] >= height and r['h'] >= width:
                rem_w = abs(r['w'] - height)
                rem_h = abs(r['h'] - width)
                short_side = min(rem_w, rem_h)
                long_side = max(rem_w, rem_h)
                if short_side < best_short_side or (short_side == best_short_side and long_side < best_long_side):
                    best_short_side = short_side
                    best_long_side = long_side
                    best_rect = {'x': r['x'], 'y': r['y'], 'w': height, 'h': width}
                    best_rotated = True

        if best_rect is None:
            return None

        self._split_free_rects(best_rect)
        best_rect['rotated'] = best_rotated
        self.used_rects.append(best_rect)
        return best_rect

    def _split_free_rects(self, placed: Dict[str, float]) -> None:
        new_free: List[Dict[str, float]] = []
        for r in self.free_rects:
            if not self._intersects(r, placed):
                new_free.append(r)
                continue

            # Overlapping: subdivide into up to 4 non-overlapping rectangles
            # 1. Top slice
            if placed['x'] < r['x'] + r['w'] and placed['x'] + placed['w'] > r['x']:
                if placed['y'] > r['y'] and placed['y'] < r['y'] + r['h']:
                    new_free.append({'x': r['x'], 'y': r['y'], 'w': r['w'], 'h': placed['y'] - r['y']})
                if placed['y'] + placed['h'] < r['y'] + r['h']:
                    new_free.append({'x': r['x'], 'y': placed['y'] + placed['h'], 'w': r['w'], 'h': r['y'] + r['h'] - (placed['y'] + placed['h'])})

            # 2. Left / Right slice
            if placed['y'] < r['y'] + r['h'] and placed['y'] + placed['h'] > r['y']:
                if placed['x'] > r['x'] and placed['x'] < r['x'] + r['w']:
                    new_free.append({'x': r['x'], 'y': r['y'], 'w': placed['x'] - r['x'], 'h': r['h']})
                if placed['x'] + placed['w'] < r['x'] + r['w']:
                    new_free.append({'x': placed['x'] + placed['w'], 'y': r['y'], 'w': r['x'] + r['w'] - (placed['x'] + placed['w']), 'h': r['h']})

        # Prune fully enclosed / redundant free rectangles
        pruned: List[Dict[str, float]] = []
        for i, r1 in enumerate(new_free):
            contained = False
            for j, r2 in enumerate(new_free):
                if i != j and r2['x'] <= r1['x'] and r2['y'] <= r1['y'] and (r2['x'] + r2['w'] >= r1['x'] + r1['w']) and (r2['y'] + r2['h'] >= r1['y'] + r1['h']):
                    contained = True
                    break
            if not contained:
                pruned.append(r1)

        self.free_rects = pruned

    @staticmethod
    def _intersects(r1: Dict[str, float], r2: Dict[str, float]) -> bool:
        return not (r1['x'] >= r2['x'] + r2['w'] or r1['x'] + r1['w'] <= r2['x'] or
                    r1['y'] >= r2['y'] + r2['h'] or r1['y'] + r1['h'] <= r2['y'])


def extract_component_keepouts(circuit_data: List[Dict[str, Any]], extra_keepout_margin: float = 0.0) -> List[Dict[str, Any]]:
    """
    Extracts geometric keepout boundaries for all components in any Circuit JSON.
    Uses multi-tiered fallback:
      1. Explicit courtyards (rect, circle, outline/polygon, pill)
      2. Component footprint bounds (pcb_component width/height)
      3. Pad/hole bounding extents
    Adds optional extra keepout margin around each boundary.
    """
    source_comps = {d['source_component_id']: d for d in circuit_data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in circuit_data if d.get('type') == 'pcb_component'}

    # Collect pads & plated holes by pcb_component_id for fallback
    pads_by_comp: Dict[str, List[Dict[str, float]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if not cid:
            continue
        t = d.get('type')
        if t == 'pcb_smtpad':
            x = d.get('x', 0)
            y = d.get('y', 0)
            w = d.get('width', 0)
            h = d.get('height', 0)
            pads_by_comp.setdefault(cid, []).append({'min_x': x - w/2, 'max_x': x + w/2, 'min_y': y - h/2, 'max_y': y + h/2})
        elif t == 'pcb_plated_hole':
            x = d.get('x', 0)
            y = d.get('y', 0)
            od = d.get('outer_diameter', 0)
            pads_by_comp.setdefault(cid, []).append({'min_x': x - od/2, 'max_x': x + od/2, 'min_y': y - od/2, 'max_y': y + od/2})

    # Collect explicit courtyards by pcb_component_id
    courtyards_by_comp: Dict[str, List[Dict[str, Any]]] = {}
    for d in circuit_data:
        cid = d.get('pcb_component_id')
        if not cid:
            continue
        t = d.get('type', '')
        if t.startswith('pcb_courtyard_'):
            courtyards_by_comp.setdefault(cid, []).append(d)

    components_keepouts: List[Dict[str, Any]] = []

    for cid, p_comp in pcb_comps.items():
        sc_id = p_comp.get('source_component_id')
        s_comp = source_comps.get(sc_id, {})
        name = s_comp.get('name') or p_comp.get('name') or cid
        ftype = s_comp.get('ftype', 'unknown')
        mpn = s_comp.get('manufacturer_part_number') or ''
        subcircuit = p_comp.get('subcircuit_id', '')

        # Resolve keepout
        cys = courtyards_by_comp.get(cid, [])
        w, h, area, shape_desc = None, None, None, 'unknown'

        if cys:
            cy = cys[0]
            cy_type = cy.get('type')
            if cy_type == 'pcb_courtyard_rect':
                w = float(cy.get('width', 0))
                h = float(cy.get('height', 0))
                area = w * h
                shape_desc = 'courtyard_rect'
            elif cy_type == 'pcb_courtyard_circle':
                r = float(cy.get('radius', 0))
                w = 2.0 * r
                h = 2.0 * r
                area = math.pi * r * r
                shape_desc = 'courtyard_circle'
            elif cy_type in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
                pts = cy.get('outline') or cy.get('points') or []
                if pts:
                    xs = [p['x'] for p in pts]
                    ys = [p['y'] for p in pts]
                    w = max(xs) - min(xs)
                    h = max(ys) - min(ys)
                    poly_area = 0.5 * abs(sum(xs[i]*ys[i+1] - xs[i+1]*ys[i] for i in range(len(xs)-1)))
                    area = poly_area if poly_area > 0 else (w * h)
                shape_desc = 'courtyard_outline'
            elif cy_type == 'pcb_courtyard_pill':
                w = float(cy.get('width', 0))
                h = float(cy.get('height', 0))
                r = float(cy.get('radius', min(w, h)/2))
                area = (w * h) - (4 - math.pi) * (r**2)
                shape_desc = 'courtyard_pill'

        # Tier 2: pcb_component dimensions
        if w is None or w <= 0 or h is None or h <= 0:
            pw = float(p_comp.get('width', 0))
            ph = float(p_comp.get('height', 0))
            if pw > 0 and ph > 0:
                w, h = pw, ph
                area = w * h
                shape_desc = 'component_bounds'

        # Tier 3: Pad/hole bounding box
        if (w is None or w <= 0 or h is None or h <= 0) and cid in pads_by_comp:
            pads = pads_by_comp[cid]
            min_x = min(p['min_x'] for p in pads)
            max_x = max(p['max_x'] for p in pads)
            min_y = min(p['min_y'] for p in pads)
            max_y = max(p['max_y'] for p in pads)
            w = (max_x - min_x) + 0.5
            h = (max_y - min_y) + 0.5
            area = w * h
            shape_desc = 'pads_extents_plus_ipc'

        # Tier 4: Fallback
        if w is None or w <= 0 or h is None or h <= 0:
            w, h = 1.0, 1.0
            area = 1.0
            shape_desc = 'default_fallback'

        # Expand by extra keepout margin if specified
        base_w, base_h, base_area = w, h, area
        if extra_keepout_margin > 0:
            w += 2 * extra_keepout_margin
            h += 2 * extra_keepout_margin
            area = w * h

        components_keepouts.append({
            'pcb_component_id': cid,
            'source_component_id': sc_id,
            'designator': name,
            'ftype': ftype,
            'mpn': mpn,
            'subcircuit': subcircuit,
            'base_width_mm': base_w,
            'base_height_mm': base_h,
            'base_area_mm2': base_area,
            'keepout_width_mm': w,
            'keepout_height_mm': h,
            'keepout_area_mm2': area,
            'shape_type': shape_desc
        })

    return components_keepouts


def _pack_item_list(items: List[Dict[str, Any]], w: float, h: float, allow_rotation: bool) -> Tuple[bool, List[Dict[str, Any]]]:
    """Helper to pack a list of items into a given box (w, h)."""
    sorted_items = sorted(
        items,
        key=lambda c: (max(c['keepout_width_mm'], c['keepout_height_mm']), c['keepout_width_mm'] * c['keepout_height_mm']),
        reverse=True
    )
    packer = MaxRectsBinPacker(w, h, allow_rotation=allow_rotation)
    placements = []
    for it in sorted_items:
        node = packer.insert(it['keepout_width_mm'], it['keepout_height_mm'])
        if node is None:
            return False, []
        placements.append({
            'designator': it['designator'],
            'pcb_component_id': it['pcb_component_id'],
            'x': node['x'],
            'y': node['y'],
            'w': node['w'],
            'h': node['h'],
            'rotated': node['rotated']
        })
    return True, placements


def pack_single_sided(
    components: List[Dict[str, Any]],
    aspect_ratio: float = 1.0,
    allow_rotation: bool = True,
    iterations: int = 28
) -> Tuple[float, float, float, List[Dict[str, Any]]]:
    """Binary search for minimal single-sided enclosing rectangle."""
    max_dim = max(max(c['keepout_width_mm'], c['keepout_height_mm']) for c in components)
    sum_area = sum(c['keepout_area_mm2'] for c in components)

    sqrt_ar = math.sqrt(aspect_ratio)
    low_scale = max(max_dim, math.sqrt(sum_area))
    high_scale = max(max_dim * 2, math.sqrt(sum_area) * 3.5)

    # Ensure high_scale is large enough
    for _ in range(5):
        ok, _ = _pack_item_list(components, high_scale * sqrt_ar, high_scale / sqrt_ar, allow_rotation)
        if ok:
            break
        high_scale *= 1.5

    best_w, best_h = None, None
    best_placements = []

    for _ in range(iterations):
        mid_scale = (low_scale + high_scale) / 2.0
        w_test = mid_scale * sqrt_ar
        h_test = mid_scale / sqrt_ar

        ok, placements = _pack_item_list(components, w_test, h_test, allow_rotation)
        if ok:
            best_w, best_h = w_test, h_test
            best_placements = placements
            high_scale = mid_scale
        else:
            low_scale = mid_scale

    packed_area = best_w * best_h if best_w and best_h else 0.0
    return best_w, best_h, packed_area, best_placements


def pack_double_sided(
    components: List[Dict[str, Any]],
    partition_mode: str = 'balanced',
    aspect_ratio: float = 1.0,
    allow_rotation: bool = True,
    iterations: int = 28
) -> Tuple[float, float, float, Dict[str, Any]]:
    """
    Simulates rigorous double-sided 2D bin packing.
    Partitions components across Top and Bottom layers, ensuring both layers
    fit within the same shared board dimensions [W x H] without overlapping keepouts.
    """
    top_comps: List[Dict[str, Any]] = []
    bottom_comps: List[Dict[str, Any]] = []

    if partition_mode == 'standard':
        # Standard engineering rule:
        # Connectors, ICs, Power FETs, and Transformers stay on Top.
        # Passives (resistors, capacitors, fuses, diodes) go to Bottom.
        for c in components:
            des = c['designator']
            ftype = c['ftype']
            if ftype == 'simple_pin_header' or 'J_' in des or des.startswith(('Q', 'U', 'T')):
                top_comps.append(c)
            else:
                bottom_comps.append(c)
    else:
        # 'balanced' mode: optimizes for the absolute minimum total board area.
        # Connectors/headers MUST remain on Top.
        # All remaining components are greedily assigned to balance the area load.
        sorted_by_area = sorted(components, key=lambda c: c['keepout_area_mm2'], reverse=True)
        top_area, bot_area = 0.0, 0.0
        for c in sorted_by_area:
            des = c['designator']
            ftype = c['ftype']
            if ftype == 'simple_pin_header' or 'J_' in des:
                top_comps.append(c)
                top_area += c['keepout_area_mm2']
            else:
                if top_area <= bot_area:
                    top_comps.append(c)
                    top_area += c['keepout_area_mm2']
                else:
                    bottom_comps.append(c)
                    bot_area += c['keepout_area_mm2']

    all_comps = top_comps + bottom_comps
    max_dim = max(max(c['keepout_width_mm'], c['keepout_height_mm']) for c in all_comps)
    max_sub_area = max(sum(c['keepout_area_mm2'] for c in top_comps), sum(c['keepout_area_mm2'] for c in bottom_comps))

    sqrt_ar = math.sqrt(aspect_ratio)
    low_scale = max(max_dim, math.sqrt(max_sub_area))
    high_scale = max(max_dim * 2, math.sqrt(max_sub_area) * 3.5)

    for _ in range(5):
        ok_top, _ = _pack_item_list(top_comps, high_scale * sqrt_ar, high_scale / sqrt_ar, allow_rotation)
        ok_bot, _ = _pack_item_list(bottom_comps, high_scale * sqrt_ar, high_scale / sqrt_ar, allow_rotation)
        if ok_top and ok_bot:
            break
        high_scale *= 1.5

    best_w, best_h = None, None
    best_top_placements, best_bot_placements = [], []

    for _ in range(iterations):
        mid_scale = (low_scale + high_scale) / 2.0
        w_test = mid_scale * sqrt_ar
        h_test = mid_scale / sqrt_ar

        ok_top, p_top = _pack_item_list(top_comps, w_test, h_test, allow_rotation)
        ok_bot, p_bot = _pack_item_list(bottom_comps, w_test, h_test, allow_rotation)

        if ok_top and ok_bot:
            best_w, best_h = w_test, h_test
            best_top_placements = p_top
            best_bot_placements = p_bot
            high_scale = mid_scale
        else:
            low_scale = mid_scale

    packed_area = best_w * best_h if best_w and best_h else 0.0

    double_sided_info = {
        'partition_mode': partition_mode,
        'top_layer': {
            'count': len(top_comps),
            'net_keepout_area_mm2': round(sum(c['keepout_area_mm2'] for c in top_comps), 2),
            'placements': best_top_placements
        },
        'bottom_layer': {
            'count': len(bottom_comps),
            'net_keepout_area_mm2': round(sum(c['keepout_area_mm2'] for c in bottom_comps), 2),
            'placements': best_bot_placements
        }
    }

    return best_w, best_h, packed_area, double_sided_info


def analyze_pcb_area(
    circuit_json_path: str,
    extra_keepout_margin: float = 0.0,
    edge_clearance: Optional[float] = None,
    aspect_ratio: float = 1.0,
    allow_rotation: bool = True,
    override_layers: Optional[int] = None,
    double_sided: bool = False,
    partition_mode: str = 'balanced'
) -> Dict[str, Any]:
    """
    Analyzes circuit.json and calculates theoretical minimum, geometric packed,
    and practical routable PCB areas for single-sided or double-sided designs.
    """
    with open(circuit_json_path, 'r', encoding='utf-8') as f:
        circuit_data = json.load(f)

    # 1. Existing board data
    board_objs = [d for d in circuit_data if d.get('type') == 'pcb_board']
    existing_board = None
    board_w, board_h, board_area = None, None, None
    board_layers = 2
    board_edge_clearance = 0.5

    if board_objs:
        b = board_objs[0]
        board_w = float(b.get('width', 0))
        board_h = float(b.get('height', 0))
        board_area = board_w * board_h if (board_w and board_h) else None
        board_layers = int(b.get('num_layers', 2))
        board_edge_clearance = float(b.get('min_board_edge_clearance', 0.5))
        existing_board = {
            'width_mm': board_w,
            'height_mm': board_h,
            'area_mm2': board_area,
            'num_layers': board_layers,
            'min_board_edge_clearance_mm': board_edge_clearance,
            'thickness_mm': b.get('thickness', 1.6),
            'material': b.get('material', 'fr4')
        }

    # Override options
    effective_edge_clearance = float(edge_clearance) if edge_clearance is not None else board_edge_clearance
    effective_layers = override_layers if override_layers is not None else board_layers

    # 2. Extract components keepouts
    components = extract_component_keepouts(circuit_data, extra_keepout_margin=extra_keepout_margin)
    if not components:
        raise ValueError("No PCB components found in the provided circuit.json.")

    total_net_area = sum(c['base_area_mm2'] for c in components)
    total_keepout_area = sum(c['keepout_area_mm2'] for c in components)
    total_bbox_area = sum(c['keepout_width_mm'] * c['keepout_height_mm'] for c in components)

    # 3. Geometric 2D Bin Packing
    double_sided_details = None
    if double_sided:
        min_w, min_h, packed_area, double_sided_details = pack_double_sided(
            components,
            partition_mode=partition_mode,
            aspect_ratio=aspect_ratio,
            allow_rotation=allow_rotation
        )
        placements = {
            'top': double_sided_details['top_layer']['placements'],
            'bottom': double_sided_details['bottom_layer']['placements']
        }
    else:
        min_w, min_h, packed_area, placements = pack_single_sided(
            components,
            aspect_ratio=aspect_ratio,
            allow_rotation=allow_rotation
        )

    # Board dimensions with edge clearance
    board_min_w_with_edge = min_w + (2.0 * effective_edge_clearance)
    board_min_h_with_edge = min_h + (2.0 * effective_edge_clearance)
    board_min_area_with_edge = board_min_w_with_edge * board_min_h_with_edge

    # 4. Practical Routable Area Calculation
    if effective_layers == 1:
        routing_factor = 3.0
    elif effective_layers == 2:
        routing_factor = 2.2
    elif effective_layers == 4:
        routing_factor = 1.5
    else:
        routing_factor = 1.25

    if double_sided:
        routing_factor *= 0.65

    practical_routable_area = total_net_area * routing_factor
    practical_w = math.sqrt(practical_routable_area * aspect_ratio) + (2 * effective_edge_clearance)
    practical_h = math.sqrt(practical_routable_area / aspect_ratio) + (2 * effective_edge_clearance)
    practical_board_area = practical_w * practical_h

    # Density & comparison
    theoretical_eq_square = math.sqrt(total_net_area / (2.0 if double_sided else 1.0))
    geometric_density = (total_net_area / (packed_area * (2.0 if double_sided else 1.0))) * 100.0 if packed_area > 0 else 0.0

    existing_board_comparison = None
    if existing_board and board_area:
        existing_board_comparison = {
            'existing_area_mm2': board_area,
            'theoretical_area_utilization_pct': round((total_net_area / board_area) * 100.0, 2),
            'geometric_packing_utilization_pct': round((board_min_area_with_edge / board_area) * 100.0, 2),
            'practical_routable_utilization_pct': round((practical_board_area / board_area) * 100.0, 2),
            'is_existing_board_sufficient_for_geometric_packing': board_area >= board_min_area_with_edge,
            'is_existing_board_sufficient_for_practical_routing': board_area >= practical_board_area
        }

    largest_components = sorted(components, key=lambda c: c['keepout_area_mm2'], reverse=True)[:10]

    return {
        'summary': {
            'total_components': len(components),
            'extra_keepout_margin_mm': extra_keepout_margin,
            'board_edge_clearance_mm': effective_edge_clearance,
            'aspect_ratio': aspect_ratio,
            'allow_rotation': allow_rotation,
            'double_sided': double_sided,
            'partition_mode': partition_mode if double_sided else 'n/a',
            'board_layers': effective_layers
        },
        'theoretical_minimum': {
            'net_keepout_area_mm2': round(total_net_area, 2),
            'bounding_box_keepout_area_mm2': round(total_bbox_area, 2),
            'equivalent_square_dimensions_mm': f"{round(theoretical_eq_square, 2)} x {round(theoretical_eq_square, 2)}",
            'notes': "Absolute mathematical lower bound (100% density with zero gaps/routing)"
        },
        'geometric_packing_minimum': {
            'core_packed_width_mm': round(min_w, 2),
            'core_packed_height_mm': round(min_h, 2),
            'core_packed_area_mm2': round(packed_area, 2),
            'packing_density_pct': round(geometric_density, 2),
            'board_width_with_edge_clearance_mm': round(board_min_w_with_edge, 2),
            'board_height_with_edge_clearance_mm': round(board_min_h_with_edge, 2),
            'total_minimum_pcb_area_mm2': round(board_min_area_with_edge, 2),
            'notes': f"Calculated using 2D MaxRects bin packing with edge clearance {effective_edge_clearance} mm",
            'double_sided_details': double_sided_details
        },
        'practical_routable_recommendation': {
            'routing_factor': round(routing_factor, 2),
            'recommended_board_width_mm': round(practical_w, 2),
            'recommended_board_height_mm': round(practical_h, 2),
            'recommended_pcb_area_mm2': round(practical_board_area, 2),
            'notes': f"Includes routing channels, traces, and vias for a {effective_layers}-layer PCB"
        },
        'existing_board_comparison': existing_board_comparison,
        'largest_components': largest_components,
        'all_components': components,
        'packed_placements': placements
    }


def print_report(results: Dict[str, Any]) -> None:
    """Prints a structured ASCII report."""
    s = results['summary']
    t = results['theoretical_minimum']
    g = results['geometric_packing_minimum']
    p = results['practical_routable_recommendation']
    comp = results.get('existing_board_comparison')
    ds = g.get('double_sided_details')

    print("=" * 78)
    print("           MINIMUM PCB AREA & PLACEMENT ANALYSIS REPORT")
    print("=" * 78)
    print(f"Total Electronic Components  : {s['total_components']}")
    print(f"Layer Count                  : {s['board_layers']} layers")
    print(f"Placement Sides              : {'Double-sided (Top + Bottom)' if s['double_sided'] else 'Single-sided (Top only)'}")
    if s['double_sided']:
        print(f"Partition Mode               : {s['partition_mode'].upper()}")
    print(f"Aspect Ratio (W:H)           : {s['aspect_ratio']}:1")
    print(f"Extra Keepout Margin         : {s['extra_keepout_margin_mm']:.2f} mm")
    print(f"Board Edge Clearance         : {s['board_edge_clearance_mm']:.2f} mm")
    print(f"Component 90° Rotation       : {'Allowed' if s['allow_rotation'] else 'Fixed'}")
    print("-" * 78)

    print("\n1. THEORETICAL ABSOLUTE LOWER BOUND (Zero-Gap Fluid Minimum)")
    print(f"   - Total Net Component Area : {t['net_keepout_area_mm2']:,.2f} mm²")
    print(f"   - Bounding-Box Area        : {t['bounding_box_keepout_area_mm2']:,.2f} mm²")
    print(f"   - Equivalent Per-Side Box  : {t['equivalent_square_dimensions_mm']} mm")
    print(f"   - Note                     : {t['notes']}")

    print("\n2. GEOMETRIC PACKING MINIMUM (2D Bin Packing, Zero Routing Overhead)")
    if ds:
        print(f"   - Top Layer Partition      : {ds['top_layer']['count']} components ({ds['top_layer']['net_keepout_area_mm2']:,.2f} mm²)")
        print(f"   - Bottom Layer Partition   : {ds['bottom_layer']['count']} components ({ds['bottom_layer']['net_keepout_area_mm2']:,.2f} mm²)")
    print(f"   - Component Core Footprint : {g['core_packed_width_mm']:.2f} mm × {g['core_packed_height_mm']:.2f} mm ({g['core_packed_area_mm2']:,.2f} mm²)")
    print(f"   - Packing Density Achieved : {g['packing_density_pct']:.1f}%")
    print(f"   - Board Dimensions (+Edge) : {g['board_width_with_edge_clearance_mm']:.2f} mm × {g['board_height_with_edge_clearance_mm']:.2f} mm")
    print(f"   - ABSOLUTE MINIMUM PCB AREA: {g['total_minimum_pcb_area_mm2']:,.2f} mm²")
    print(f"   - Note                     : {g['notes']}")

    print("\n3. PRACTICAL ROUTABLE PCB AREA (Accounting for Traces, Vias & Channels)")
    print(f"   - Routing Overhead Factor  : {p['routing_factor']:.2f}x (for {s['board_layers']}-layer board)")
    print(f"   - Recommended Board Size   : {p['recommended_board_width_mm']:.2f} mm × {p['recommended_board_height_mm']:.2f} mm")
    print(f"   - RECOMMENDED PCB AREA     : {p['recommended_pcb_area_mm2']:,.2f} mm²")
    print(f"   - Note                     : {p['notes']}")

    if comp:
        print("\n4. COMPARISON WITH EXISTING PCB BOARD IN CIRCUIT JSON")
        print(f"   - Existing Board Area      : {comp['existing_area_mm2']:,.2f} mm²")
        print(f"   - Geometric Area Utilized  : {comp['geometric_packing_utilization_pct']:.1f}% of current board")
        print(f"   - Routable Area Utilized   : {comp['practical_routable_utilization_pct']:.1f}% of current board")
        print(f"   - Sufficient for Packing?  : {'YES (Components physically fit)' if comp['is_existing_board_sufficient_for_geometric_packing'] else 'NO (Too small)'}")
        print(f"   - Sufficient for Routing?  : {'YES (Comfortable routing budget)' if comp['is_existing_board_sufficient_for_practical_routing'] else 'MARGINAL/TIGHT'}")

    print("\n5. TOP 8 LARGEST FOOTPRINT COMPONENTS")
    print(f"   {'Designator':<12} | {'Footprint Shape':<18} | {'Size (W x H mm)':<18} | {'Keepout Area (mm²)':<18}")
    print("   " + "-" * 72)
    for c in results['largest_components'][:8]:
        w, h = c['keepout_width_mm'], c['keepout_height_mm']
        print(f"   {c['designator']:<12} | {c['shape_type']:<18} | {w:>6.2f} x {h:<6.2f} mm    | {c['keepout_area_mm2']:>10.2f} mm²")
    print("=" * 78)


def main():
    parser = argparse.ArgumentParser(
        description="Calculate absolute minimum PCB area and dimensions required for any Circuit JSON design."
    )
    parser.add_argument("circuit_file", type=str, help="Path to circuit.json")
    parser.add_argument(
        "--keepout-margin",
        type=float,
        default=0.0,
        help="Extra clearance margin (mm) added around every component courtyard (default: 0.0)"
    )
    parser.add_argument(
        "--edge-clearance",
        type=float,
        default=None,
        help="PCB board edge clearance (mm). Defaults to board min_board_edge_clearance or 0.5mm."
    )
    parser.add_argument(
        "--aspect-ratio",
        type=float,
        default=1.0,
        help="Desired board aspect ratio (Width / Height). Default: 1.0 (Square)"
    )
    parser.add_argument(
        "--layers",
        type=int,
        default=None,
        help="Override number of PCB copper layers (used for routing channel estimation)"
    )
    parser.add_argument(
        "--no-rotation",
        action="store_true",
        help="Disallow 90° rotation during component packing optimization"
    )
    parser.add_argument(
        "--double-sided",
        action="store_true",
        help="Simulate double-sided placement (Top + Bottom layers)"
    )
    parser.add_argument(
        "--partition",
        type=str,
        default="balanced",
        choices=["balanced", "standard"],
        help="Double-sided partitioning strategy: 'balanced' (optimizes absolute min area) or 'standard' (ICs/FETs/Connectors on Top, passives on Bottom)"
    )
    parser.add_argument(
        "--json-out",
        type=str,
        default=None,
        help="Path to export detailed JSON report"
    )
    parser.add_argument(
        "--csv-out",
        type=str,
        default=None,
        help="Path to export per-component keepout dimensions table (CSV)"
    )

    args = parser.parse_args()

    results = analyze_pcb_area(
        circuit_json_path=args.circuit_file,
        extra_keepout_margin=args.keepout_margin,
        edge_clearance=args.edge_clearance,
        aspect_ratio=args.aspect_ratio,
        allow_rotation=not args.no_rotation,
        override_layers=args.layers,
        double_sided=args.double_sided,
        partition_mode=args.partition
    )

    print_report(results)

    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as f:
            json.dump(results, f, indent=2)
        print(f"\n[INFO] Detailed JSON report written to: {args.json_out}")

    if args.csv_out:
        with open(args.csv_out, 'w', newline='', encoding='utf-8') as f:
            writer = csv.DictWriter(f, fieldnames=[
                'designator', 'ftype', 'mpn', 'subcircuit', 'shape_type',
                'keepout_width_mm', 'keepout_height_mm', 'keepout_area_mm2'
            ])
            writer.writeheader()
            for c in results['all_components']:
                writer.writerow({
                    'designator': c['designator'],
                    'ftype': c['ftype'],
                    'mpn': c['mpn'],
                    'subcircuit': c['subcircuit'],
                    'shape_type': c['shape_type'],
                    'keepout_width_mm': round(c['keepout_width_mm'], 3),
                    'keepout_height_mm': round(c['keepout_height_mm'], 3),
                    'keepout_area_mm2': round(c['keepout_area_mm2'], 3)
                })
        print(f"[INFO] Component keepouts CSV written to: {args.csv_out}")


if __name__ == "__main__":
    main()
