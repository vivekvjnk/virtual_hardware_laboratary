# Periodically repeating tasks

1. AGENTS.md update
2. Documentation update
3. Test case update

# Completed oneshot tasks

1. Merge "src/workspace/vhlWorkspaceManager.ts" and "src/workspace/workspaceManager.ts"  **DONE**
2. vhl_backend/src/workspace/vhlWebUI.ts:  **DONE**

- getProjectModules : so many fallback paths. No need for them. Simply implement one right approach.
- setupGatewayServer: No need for websocket gateway anymore. We should remove this
- captureSnapshots: Do we use this API anywhere? if not remove this. We will implement screenshot feature later, when required.
- generateManifest:
  - Earlier, when we had `vhl-runtime` and `vhl-agent-backend`, we had manifest files to synchronize between these two modules. Do we still need to maintain this? I don't think, this interface is required any longer. We should remove it if there are no dependencies.
- getfilehash: This function is used inside generateManifest. If there are no other dependencies, when we remove generateManifest, we should also remove getFileHash.
- getCircuitJson: Revisit implementation of this function. Make sure it aligns well with new user workspace assumptions
- getProjectModules: Remove all redundant sqlite db path checks. There should be only one authoritative location for state.db
- isValidVhlProject: Entire logic is flawed; This function should validate if the Project directory aligns with the VHL user project assumptions; For which we should first design the ground rules for the VHL user project;

1. vhl_backend/src/workspace/projectContext.ts: **DONE**

- ProjectState
  - Remove circuit_name, backend_status, runtime_status
  - Create an object incorporating synthesis status
    - is_synthesizable
    - is_synthesis_completed

1. vhl_backend/src/workspace/fileOperations.ts: Outdated file; Remove it   **DONE**
2. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/types.ts: Outdated file; Remove it  **DONE**
3. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterSupervisor.ts: Add detailed documentation on the lifecycle of a cluster instance; Current implementation uses `clusters` private variable to manage lifecycle of all mesh clusters under one VHL project; Add clean and clear documentation on the design pattern in the code as comments; Move interfaces to dedicated interfaces code file.   **DONE**
4. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterScaffolding.ts: Separation of concerns - Split this file by separating concerns. We should not attach system prompts directly inside the code. Instead lets keep dedicated files. Similarly, for the list of ECPs, lets keep a json file. This way, we separate data from code.
**DONE**

5. Interface contracts

- Current system boundary document and boundary alignment document contain high level picture of the boundaries. Exact port/pin mapping for each boundary layer is not visible in the system boundary document
- Completed: Instead of markdown interface contract, we prepared protobuf based interface and system binding contracts. .pbtxt files are human readable and compilable at the same time. Protobuf is the best candidate for cross system boundary interfaces. We adapted it to hardware domain. We've a deterministic physical verification engine(`vhl-hardware-idl`) built on top of protobuf. We could do this because, we could construct an ontology for hardware interfaces.

# Next tasks

- Immediate continuation: Use existing user project directory, pull latest changes. Try to deploy the .agents contents using `mesh deploy`. Continue the project from where we left off : **Successfully completed**
- Due to missing state.db file, VHL webui doesn't load the project properly. `mesh deploy` and `mesh archive` are working as expected. But, due to missing state.db, we can't load module view or assembly view : **Completed**
  - First, add functionality to generate state.db from git repo of user project. Check if there are any commits or code modifications focusing on this aspect. I suspect, we've explored this dimension before. : **Successfully completed** (Implemented `generateStateDb` / `generateStateDbForProject` in `VHLWorkspaceManager` and integrated into `VHLWebUI`. Reconstructs `project_modules` with both `WORKER` modules and `ASSEMBLY` modules, auto-populates `project_settings`, indexes `module_resources`, parses Git commits into `artifact_snapshots`, `artifact_changes`, and `semantic_operations`. On-demand generation triggered when `state.db` is missing).

- Then setup Assembly view in VHL webui. Think of the minimum setup required to close the `layout agent` loop. Don't put too much effort on setting up the webui view for Assembly circuits. Simply reuse the approach we followed for modules. Focus more on providing detailed view of the PCB layout with dimensions for the `layout agent`.
  - We don't really have to provide image view of PCB layout to `layout agent`
  - Think of alternatives. We can resolve component placement overlaps, ambiguities and conflicts through exact coordinates of each components in a PCB board. For that, we don't need visual understanding. Models are very good at spacial resolution through co-ordinate system, because of which they are capable of web design.
  - Layout agent already have access to cypress, through which they would do generic component placement
  - Execute priority 1 items. Ignore the item under **NOTE**.
- Responsibility of `layout agent`
  - Unlike `archy` and `ana` of assemblies, layout agent operate at a lower abstraction.
  - He should go through individual submodules of the assembly to specify the exact grid location of critical components

## Priority 1

1. Assembly creation

- **Assembly view**: Add functionality to observe assemblies from vhl front end : **Completed**
- Agents: No need to expose agent chat boxes for layout and ana agents for assemblies. Simply expose archy agent of all available assemblies. User should be allowed to communicate with only archy agents of assemblies. Later, we will introduce system architect, who will supervise all the assembly archies. For now, user act as system architect.
**NOTE**: Current assembly discovery code under `scaffoldRootCluster` method is outdated. It simply checks if there are any .scud files or .tsx files directly under the root worktree, if any found, simply assume they are assemblies. Under feat/user_project_refactor branch of VHL, we have already initiated standardization for user project directory hierarchy. There will be dedicated directories for modules and assemblies in the repo root with this new approach. We should adopt this hierarchy.  

1. Assembly board specification

- (HIGH priority) Decision on the board size for `power circuit` and `control circuit`
- (LOW priority) Approach to update positions of components without invoking respective module agents; Layout agent has complete freedom to modify PCB x,y positions of any module components. Module owners may provide constraints, instructions and guidances on placement, but authority is given to layout agent.

## Priority 2

1. User project workspace creation

- Process of user workspace creation for a project should be streamlined
- Involves following steps:
  - Bare git repo setup
  - root worktree setup
  - module worktree setup
- Given a VHL compatible user project repo url, VHL should prepare user project workspace in the specified location, including all the above mentioned steps.
- Tightly coupled with "Project Load" feature. Implement this after we standardize the user project directory hierarchy(feat/user_project_refactor branch).

1. Mechanism to recover/recreate state.db from loaded project

- Since we don't track state.db under git, we should be able to generate it from the user project repo contents

## Priority 3

1. Enable agent streaming in VHL webui

- Multi-agent status
- All these information can be observed through mesh; Hence lowest priority item

1. tests/e2e/multi-cluster.test.ts: Depends on installation path of MESH. This should not happen

- We've done this circus to use `load_and_validate_agent_card_file` method from mesh. This method should be part of mesh cli. Lets assume it is available in mesh cli as `mesh validate-agent-card` with `--path` option for selecting path of the agent card file or `--raw-json` option for validating raw json content.

## Visualization

Assume we've the assembly representation under vhl-webui.
There will be a chat interface with assembly circuit archy.
Based on the system boundary, assembly archy should prepare scud document for the assembly. For now, the process is initiated through human prompt.
Unlike module scud, assembly scud should contain few spatial information about the physical board. Board size, constraints on the placement of critical components(descriptive), Guidance on overall board design etc  
Then archy should delegate assembly circuit design to ANA agent.
