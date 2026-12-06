---
name: vhl-hardware-idl
description: Core Hardware Interface Definition Language (IDL) toolchain. Authors, validates, and verifies typed Protobuf hardware boundary contracts and system-level bindings. Runs deterministic physical and electrical rule checks (voltage compatibility, power budgets, galvanic domain boundaries).
license: Apache-2.0
metadata:
  author: VHL-Core-Team
  version: "1.0"
  category: hardware-definition
  tags:
    - idl
    - protobuf
    - electrical-verification
    - boundary-contract
    - system-binding
---

# VHL Hardware Interface Definition Language (IDL)

## Overview

The `vhl-hardware-idl` package elevates module boundary documentation into an executable, typed Protobuf meta-schema. Instead of ambiguous prose tables, hardware contracts are defined in `.contract.pbtxt` and top-level board assemblies in `.binding.pbtxt`.

This package provides Archy and assembly architects with deterministic verification gates that mathematically validate:
1. **Electrical Voltage Compatibility:** Confirms driver output voltage falls within consuming sink limits.
2. **Power Budget Allocation:** Confirms total sink loads do not exceed regulator or power source capacity.
3. **Galvanic Domain Isolation:** Detects nets crossing between isolated ground domains (e.g. HV and LV) and guarantees that an approved isolation barrier (optocoupler, capacitive, magnetic) is present.
4. **Port Completeness:** Prevents dangling unconnected input ports.

---

## Tool Assets & Execution

| Tool | Purpose | Key Parameters |
|---|---|---|
| `tools/vhl_idl_verify` | Executes deterministic gate checks on contract or system binding | `<file.contract.pbtxt>` or `<file.binding.pbtxt>` |
| `tools/vhl_idl_export_doc` | Compiles `.contract.pbtxt` into standard Markdown boundary document | `<file.contract.pbtxt> [-o output.md]` |

---

## Operational Guide

### 1. Verifying a Module Contract
When authoring or modifying a module boundary:
```bash
.agents/skills/vhl-hardware-idl/tools/vhl_idl_verify <module_name>.contract.pbtxt
```

### 2. Verifying a Top-Level Board Assembly Binding
When integrating submodules into an assembly:
```bash
.agents/skills/vhl-hardware-idl/tools/vhl_idl_verify <assembly>.binding.pbtxt
```

### 3. Compiling Machine Contract to Living Documentation
To regenerate the human-readable boundary markdown without manual drafting:
```bash
.agents/skills/vhl-hardware-idl/tools/vhl_idl_export_doc <module_name>.contract.pbtxt -o Workspace/resources/<module_name>-boundary.md
```
