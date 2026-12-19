#!/usr/bin/env python3
"""
extract_critical_devices.py

Inspects any Circuit JSON file, categorizes all electronic components by functional
domain, power rating, footprint area, and physical Z-height profile.

Identifies:
  - High-power switches (MOSFETs, IGBTs) requiring physical isolation and thermal copper.
  - External connectors (High-power terminals vs. Low-voltage harness headers).
  - Galvanic isolation boundaries (transformers, optocouplers, isolated amplifiers).
  - Precision analog/BMS core ICs.
  - Package Z-height classification:
      * Tall profile (Z > 0.8 mm): Top layer only (enables single-side packaging).
      * Low profile (Z <= 0.8 mm): Bottom layer candidate (planar baseplate mounting).

Usage:
  python3 extract_critical_devices.py path/to/circuit.json [--json-out report.json]
"""

import json
import math
import sys
import argparse
from typing import Dict, List, Any, Tuple


# Standard package height database (mm) for packaging envelope analysis
PACKAGE_HEIGHT_LOOKUP = {
    'to-263': 4.5,
    'd2pak': 4.5,
    'to-252': 2.3,
    'dpak': 2.3,
    'to-220': 4.5,
    'htqfp-64': 1.2,
    'tqfp': 1.2,
    'qfp': 1.2,
    'soic-8 wide': 2.6,
    'soic-8': 1.75,
    'soic-7': 1.75,
    'tssop': 1.1,
    'smd module': 6.5,
    'transformer': 6.5,
    'radial cap': 12.5,
    'dip-8': 4.5,
    'pin header': 8.5,
    '2512': 0.8,
    '1206': 0.65,
    '0805': 0.55,
    '0603': 0.45,
    '0402': 0.35,
    'sod-123': 1.35,
    'sod-323': 0.9,
    'sma': 2.3,
    'smb': 2.4
}


def estimate_z_height(designator: str, ftype: str, mpn: str, w: float, h: float, raw_cad: Dict[str, Any]) -> Tuple[float, str]:
    """Estimates package vertical Z-height profile in mm and classification reason."""
    des_u = designator.upper()
    mpn_u = str(mpn).upper()

    # 1. Connectors & Pin Headers
    if ftype == 'simple_pin_header' or des_u.startswith('J_') or 'HEADER' in mpn_u:
        return 8.5, "Through-hole/Pin Header Connector"

    # 2. Power MOSFETs / TO-263 / D2PAK
    if 'CRSS' in mpn_u or 'IRF' in mpn_u or 'MOSFET' in mpn_u or (des_u.startswith('Q') and w > 12 and h > 9):
        return 4.5, "TO-263 / D2PAK Power Transistor"

    # 3. Transformers & Chokes
    if des_u.startswith('T') or 'HMU' in mpn_u or 'TRANS' in mpn_u:
        return 6.5, "Pulse Isolation Transformer"

    # 4. Large Bulk Capacitors
    if (des_u.startswith('C') and (w >= 10.0 or h >= 10.0)) or 'BULK' in des_u:
        return 12.5, "Radial / High-Voltage Bulk Capacitor"

    # 5. Power Inductors
    if des_u.startswith('L') and (w >= 4.0 or h >= 4.0):
        return 5.0, "SMD Power Inductor"

    # 6. Optocouplers / Gate Drivers (DIP-8 / SMD-8)
    if 'TLP' in mpn_u or 'GATE' in des_u or 'U_CHG' in des_u or 'U_DSG' in des_u:
        return 4.5, "DIP-8 / SMD Opto Gate Driver"

    # 7. Isolated Amplifiers (SOIC-8 Wide)
    if 'AMC13' in mpn_u or 'AMC' in mpn_u:
        return 2.6, "SOIC-8 Wide Reinforced Isolation Amp"

    # 8. High-Pin Count BMS ICs
    if 'BQ79616' in mpn_u or 'LTC' in mpn_u or (w > 10.0 and h > 10.0 and ftype == 'simple_chip'):
        return 1.2, "HTQFP-64 Precision BMS Monitor IC"

    # 9. Power Diodes (SMA / SMB)
    if 'STTH' in mpn_u or (des_u.startswith('D') and (w > 6.0 or h > 6.0)):
        return 2.4, "SMA / SMB Power Diode"

    # 10. DPAK / SOT-223 Regulators
    if 'MJD' in mpn_u or (des_u.startswith('Q') and (w > 6.0 or h > 6.0)):
        return 2.3, "DPAK / TO-252 Power BJT"

    # 11. Low-profile passives
    if max(w, h) <= 2.2:
        return 0.45, "0603 SMD Low-Profile Passive"
    if max(w, h) <= 3.4:
        return 0.55, "0805 SMD Low-Profile Passive"
    if max(w, h) <= 4.0:
        return 0.70, "1206 SMD Low-Profile Passive"

    return 1.0, "Generic SMD Package"


def classify_functional_role(designator: str, ftype: str, mpn: str, subcircuit: str, w: float, h: float) -> str:
    """Classifies component into a physical floorplan functional domain."""
    des_u = designator.upper()
    mpn_u = str(mpn).upper()
    sub_u = str(subcircuit).upper()

    if ftype == 'simple_pin_header' or des_u.startswith('J_'):
        if any(tok in des_u for tok in ['HV', 'PACK', 'BATT', 'PWR', 'GND_LUG']):
            return "HIGH_POWER_TERMINAL"
        return "LOW_VOLTAGE_HARNESS_CONNECTOR"

    if 'CRSS' in mpn_u or 'IRF' in mpn_u or (des_u.startswith('Q') and max(w, h) > 12.0) or 'SWC' in sub_u and des_u.startswith('Q'):
        return "HIGH_POWER_SWITCH"

    if 'TLP' in mpn_u or 'GATE' in des_u or des_u in ('U_CHG', 'U_DSG'):
        return "GATE_DRIVER_INTERFACE"

    if des_u.startswith('T') or 'HMU' in mpn_u or 'AMC13' in mpn_u:
        return "GALVANIC_ISOLATION_BARRIER"

    if 'BQ79616' in mpn_u or (des_u == 'U1' and 'BMM' in sub_u) or (w > 10.0 and h > 10.0 and ftype == 'simple_chip'):
        return "ANALOG_BMS_CORE"

    if 'SHUNT' in des_u or 'R_SHUNT' in des_u:
        return "CURRENT_SENSE_SHUNT"

    if (des_u.startswith('C') and max(w, h) >= 9.0) or (des_u.startswith('L') and max(w, h) >= 4.5):
        return "AUX_HVPS_STORAGE"

    if any(tok in des_u for tok in ['U1', 'LDO', 'UCC']) and 'HVPS' in sub_u:
        return "AUX_HVPS_REGULATOR"

    if max(w, h) <= 4.0:
        return "LOW_PROFILE_PASSIVE"

    return "ANCILLARY_COMPONENT"


def extract_critical_devices(circuit_json_path: str) -> Dict[str, Any]:
    with open(circuit_json_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    source_comps = {d['source_component_id']: d for d in data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'pcb_component'}
    cad_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'cad_component'}

    # Collect courtyards
    courtyards = {}
    for d in data:
        cid = d.get('pcb_component_id')
        if not cid:
            continue
        t = d.get('type', '')
        if t.startswith('pcb_courtyard_'):
            courtyards.setdefault(cid, []).append(d)

    classified_items: List[Dict[str, Any]] = []

    for cid, p_comp in pcb_comps.items():
        sc_id = p_comp.get('source_component_id')
        s_comp = source_comps.get(sc_id, {})
        name = s_comp.get('name') or p_comp.get('name') or cid
        ftype = s_comp.get('ftype', 'unknown')
        mpn = s_comp.get('manufacturer_part_number') or ''
        sub = p_comp.get('subcircuit_id', '')

        # Resolve footprint bounds
        cys = courtyards.get(cid, [])
        w, h, area = 1.0, 1.0, 1.0
        if cys:
            cy = cys[0]
            ct = cy.get('type')
            if ct == 'pcb_courtyard_rect':
                w = float(cy.get('width', 0))
                h = float(cy.get('height', 0))
                area = w * h
            elif ct == 'pcb_courtyard_circle':
                r = float(cy.get('radius', 0))
                w = 2.0 * r
                h = 2.0 * r
                area = math.pi * r * r
            elif ct in ('pcb_courtyard_outline', 'pcb_courtyard_polygon'):
                pts = cy.get('outline') or cy.get('points') or []
                xs = [p['x'] for p in pts]
                ys = [p['y'] for p in pts]
                w = max(xs) - min(xs)
                h = max(ys) - min(ys)
                poly_area = 0.5 * abs(sum(xs[i]*ys[i+1] - xs[i+1]*ys[i] for i in range(len(xs)-1)))
                area = poly_area if poly_area > 0 else (w * h)

        if w <= 0 or h <= 0 or area <= 0:
            w = float(p_comp.get('width', 1.0))
            h = float(p_comp.get('height', 1.0))
            area = w * h

        cad = cad_comps.get(cid, {})
        z_height, z_desc = estimate_z_height(name, ftype, mpn, w, h, cad)
        role = classify_functional_role(name, ftype, mpn, sub, w, h)

        # Criticality assessment: Needs manual floorplanning anchor
        is_critical = role in (
            "HIGH_POWER_SWITCH",
            "HIGH_POWER_TERMINAL",
            "LOW_VOLTAGE_HARNESS_CONNECTOR",
            "GALVANIC_ISOLATION_BARRIER",
            "ANALOG_BMS_CORE",
            "GATE_DRIVER_INTERFACE",
            "CURRENT_SENSE_SHUNT",
            "AUX_HVPS_STORAGE",
            "AUX_HVPS_REGULATOR"
        ) or area > 35.0

        # Packaging side recommendation:
        # Tall profile (Z > 0.8 mm) -> TOP layer
        # Low profile (Z <= 0.8 mm) -> BOTTOM layer candidate (for planar bottom)
        recommended_layer = "top" if z_height > 0.8 else "bottom"

        classified_items.append({
            'pcb_component_id': cid,
            'source_component_id': sc_id,
            'designator': name,
            'ftype': ftype,
            'mpn': mpn,
            'subcircuit': sub,
            'width_mm': round(w, 2),
            'height_mm': round(h, 2),
            'keepout_area_mm2': round(area, 2),
            'z_height_mm': z_height,
            'z_classification': z_desc,
            'functional_role': role,
            'is_critical_anchor': is_critical,
            'recommended_layer': recommended_layer
        })

    # Group counts
    critical_anchors = [c for c in classified_items if c['is_critical_anchor']]
    movable_passives = [c for c in classified_items if not c['is_critical_anchor']]
    top_candidates = [c for c in classified_items if c['recommended_layer'] == 'top']
    bottom_candidates = [c for c in classified_items if c['recommended_layer'] == 'bottom']

    return {
        'total_components': len(classified_items),
        'critical_anchor_count': len(critical_anchors),
        'movable_passive_count': len(movable_passives),
        'top_layer_candidates_count': len(top_candidates),
        'bottom_layer_candidates_count': len(bottom_candidates),
        'critical_anchors': critical_anchors,
        'all_components': classified_items
    }


def main():
    parser = argparse.ArgumentParser(description="Extract and classify critical electronic devices from Circuit JSON.")
    parser.add_argument("circuit_file", type=str, help="Path to circuit.json")
    parser.add_argument("--json-out", type=str, default=None, help="Export JSON report")
    args = parser.parse_args()

    results = extract_critical_devices(args.circuit_file)

    print("=" * 86)
    print("              CRITICAL DEVICE & PACKAGING PROFILE REPORT")
    print("=" * 86)
    print(f"Total Components Identified     : {results['total_components']}")
    print(f"Critical Floorplan Anchors      : {results['critical_anchor_count']} (to be manually placed as /FIXED)")
    print(f"Movable Passives for Optimizer  : {results['movable_passive_count']} (delegated to Cypress)")
    print(f"Recommended TOP Layer (Tall Z)  : {results['top_layer_candidates_count']} components (Z > 0.8 mm)")
    print(f"Recommended BOTTOM Layer (SMD)  : {results['bottom_layer_candidates_count']} components (Z <= 0.8 mm, planar baseplate)")
    print("-" * 86)
    print(f"{'Designator':<12} | {'Role':<28} | {'Footprint (WxH)':<16} | {'Height Z':<9} | {'Layer':<6}")
    print("-" * 86)
    for c in sorted(results['critical_anchors'], key=lambda x: -x['keepout_area_mm2']):
        dim = f"{c['width_mm']:.1f}x{c['height_mm']:.1f} mm"
        z_str = f"~{c['z_height_mm']:.1f} mm"
        print(f"{c['designator']:<12} | {c['functional_role']:<28} | {dim:<16} | {z_str:<9} | {c['recommended_layer']:<6}")
    print("=" * 86)

    if args.json_out:
        with open(args.json_out, 'w', encoding='utf-8') as f:
            json.dump(results, f, indent=2)
        print(f"\n[INFO] Full report exported to: {args.json_out}")


if __name__ == "__main__":
    main()
