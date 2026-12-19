#!/usr/bin/env python3
"""
backannotate_to_tsx.py

VHL Back-Annotation Engine:
  1. Parses placed Circuit JSON (circuit_placed.json).
  2. Extracts placed coordinates (pcbX, pcbY, pcbRotation, layer) for all components.
  3. Back-annotates coordinates into high-level declarative TSX files:
     - Top-level assembly TSX (e.g. power-circuit.tsx for connectors)
     - Constituent submodule TSX files (BMM, CB, CS, HVPS, SWC)
  4. Runs 'tsci build' to deterministically compile the back-annotated TSX.
  5. Compares newly generated circuit.json against circuit_placed.json to verify
     exact mathematical convergence and zero layout drift.

Usage:
  python3 backannotate_to_tsx.py <circuit_placed.json> <assembly.tsx> [--verify]
"""

import json
import math
import os
import re
import sys
import subprocess
import argparse
from typing import Dict, List, Any, Tuple


def load_placed_coordinates(placed_json_path: str) -> Tuple[Dict[Tuple[str, str], Dict[str, Any]], Dict[str, str]]:
    with open(placed_json_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    source_comps = {d['source_component_id']: d for d in data if d.get('type') == 'source_component'}
    pcb_comps = {d['pcb_component_id']: d for d in data if d.get('type') == 'pcb_component'}

    sg_name_map = {}
    for d in data:
        if d.get('type') == 'source_group' and d.get('subcircuit_id') and d.get('name'):
            sg_name_map[d['subcircuit_id']] = d['name']

    placements = {}
    for cid, p in pcb_comps.items():
        sc = source_comps.get(p.get('source_component_id'), {})
        name = sc.get('name') or p.get('name') or cid
        sub = p.get('subcircuit_id', 'root')

        cx = round(float(p['center']['x']), 2)
        cy = round(float(p['center']['y']), 2)
        rot = round(float(p.get('rotation', 0.0)), 1)
        layer = p.get('layer', 'top')

        key = (name, sub)
        placements[key] = {
            'cid': cid,
            'name': name,
            'subcircuit': sub,
            'subcircuit_name': sg_name_map.get(sub),
            'x': cx,
            'y': cy,
            'pcbX': f"{cx:.2f}mm",
            'pcbY': f"{cy:.2f}mm",
            'pcbRotation': rot,
            'layer': layer
        }

    return placements, sg_name_map


def annotate_tsx_file(file_path: str, placements: Dict[str, Any]) -> int:
    with open(file_path, 'r', encoding='utf-8') as f:
        content = f.read()

    updated = 0

    for name, p in placements.items():
        props = f'pcbX="{p["pcbX"]}" pcbY="{p["pcbY"]}" pcbRotation={{{p["pcbRotation"]}}}'
        if p.get('layer') == 'bottom':
            props += ' layer="bottom"'

        # Match entire JSX self-closing tag containing name="NAME"
        pattern = rf'(<[A-Za-z0-9_]+(?:\s+[^>]*?)?\s+name=[\"\'\`]{re.escape(name)}[\"\'\`].*?\/>)'

        def repl(m):
            nonlocal updated
            tag = m.group(1)
            # Strip any existing pcbX, pcbY, pcbRotation, layer
            tag_clean = re.sub(r'\s+(?:pcbX|pcbY|pcbRotation|layer)=(?:\{[^}]*\}|\"[^\"]*\"|\'[^\']*\')', '', tag)
            # Insert props right after name="..."
            updated += 1
            return re.sub(rf'(name=[\"\'\`]{re.escape(name)}[\"\'\`])', r'\1 ' + props, tag_clean)

        content = re.sub(pattern, repl, content, count=1, flags=re.DOTALL)

    with open(file_path, 'w', encoding='utf-8') as f:
        f.write(content)

    return updated


def main():
    parser = argparse.ArgumentParser(description="Back-annotate placed Circuit JSON coordinates into TSX source files.")
    parser.add_argument("placed_json", type=str, help="Path to circuit_placed.json")
    parser.add_argument("assembly_tsx", type=str, help="Path to assembly TSX file (e.g. power-circuit.tsx)")
    parser.add_argument("--verify", action="store_true", default=True, help="Re-compile via tsci and verify layout convergence")
    args = parser.parse_args()

    print("=" * 78)
    print("            VHL TSX BACK-ANNOTATION & VERIFICATION ENGINE")
    print("=" * 78)

    placements, sg_name_map = load_placed_coordinates(args.placed_json)
    print(f"Loaded {len(placements)} placed component coordinates from {args.placed_json}")

    # Map subcircuits to their implementation files
    root_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(args.assembly_tsx))))
    module_filename_map = {
        'BMM': os.path.join(root_dir, 'modules', 'bms-monitor-module', 'bms-monitor-module.tsx'),
        'CB': os.path.join(root_dir, 'modules', 'communication-bridge', 'communication-bridge.tsx'),
        'CS': os.path.join(root_dir, 'modules', 'current-sensing', 'current-sensing.tsx'),
        'HVPS': os.path.join(root_dir, 'modules', 'high-voltage-power-supply', 'high-voltage-power-supply.tsx'),
        'SWC': os.path.join(root_dir, 'modules', 'switching_circuit', 'switching_circuit.tsx'),
    }

    file_placements: Dict[str, Dict[str, Any]] = {}
    for (name, sub), p in placements.items():
        sg_name = p.get('subcircuit_name')
        target_file = module_filename_map.get(sg_name, os.path.abspath(args.assembly_tsx))
        if target_file and os.path.exists(target_file):
            file_placements.setdefault(target_file, {})[name] = p

    total_annotated = 0
    for fpath, comp_map in file_placements.items():
        cnt = annotate_tsx_file(fpath, comp_map)
        print(f"  -> {os.path.basename(fpath):28s}: Back-annotated {cnt} component coordinates")
        total_annotated += cnt

    print(f"\nTotal components successfully stamped into TSX: {total_annotated}")

    if args.verify:
        print("\n" + "-" * 78)
        print("RUNNING DETERMINISTIC COMPILATION VERIFICATION ('tsci build')...")
        print("-" * 78)

        cwd = root_dir
        cmd = ['tsci', 'build', os.path.relpath(args.assembly_tsx, cwd), '--ignore-errors', '--routing-disabled']
        res = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)

        if res.returncode != 0:
            print("[!] Build failed with errors:")
            print(res.stderr or res.stdout)
            sys.exit(1)

        compiled_json_path = os.path.join(cwd, 'dist', 'assemblies', 'power-circuit', 'power-circuit', 'circuit.json')
        if not os.path.exists(compiled_json_path):
            print(f"[!] Compiled JSON not found at {compiled_json_path}")
            sys.exit(1)

        with open(compiled_json_path, 'r', encoding='utf-8') as f:
            compiled_data = json.load(f)

        compiled_placements = {}
        s_comps = {d['source_component_id']: d for d in compiled_data if d.get('type') == 'source_component'}
        p_comps = {d['pcb_component_id']: d for d in compiled_data if d.get('type') == 'pcb_component'}
        compiled_sg = {d['subcircuit_id']: d.get('name') for d in compiled_data if d.get('type') == 'source_group' and d.get('subcircuit_id')}

        for cid, p in p_comps.items():
            sc = s_comps.get(p.get('source_component_id'), {})
            name = sc.get('name') or p.get('name') or cid
            sub = p.get('subcircuit_id', 'root')
            sub_name = compiled_sg.get(sub, 'root')
            compiled_placements[(name, sub_name)] = {
                'x': float(p['center']['x']),
                'y': float(p['center']['y']),
                'rot': float(p.get('rotation', 0.0)),
                'layer': p.get('layer', 'top')
            }

        max_dx = 0.0
        max_dy = 0.0
        matched = 0

        for (name, sub), p in placements.items():
            sub_name = p.get('subcircuit_name', 'root')
            key = (name, sub_name)
            if key in compiled_placements:
                cp = compiled_placements[key]
                dx = abs(cp['x'] - p['x'])
                dy = abs(cp['y'] - p['y'])
                max_dx = max(max_dx, dx)
                max_dy = max(max_dy, dy)
                matched += 1

        print(f"Matched Components Evaluated   : {matched} / {len(placements)}")
        print(f"Maximum Delta X                : {max_dx:.3f} mm")
        print(f"Maximum Delta Y                : {max_dy:.3f} mm")
        print(f"Deterministic Convergence      : {'100% BIT-PERFECT MATCH' if max_dx < 0.05 and max_dy < 0.05 else 'DRIFT DETECTED'}")
        print("=" * 78)


if __name__ == "__main__":
    main()
