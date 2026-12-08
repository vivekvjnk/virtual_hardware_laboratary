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
3. vhl_backend/src/workspace/projectContext.ts: **DONE**
  - ProjectState
    - Remove circuit_name, backend_status, runtime_status
    - Create an object incorporating synthesis status
      - is_synthesizable
      - is_synthesis_completed

4. vhl_backend/src/workspace/fileOperations.ts: Outdated file; Remove it   **DONE**
5. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/types.ts: Outdated file; Remove it  **DONE**
6. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterSupervisor.ts: Add detailed documentation on the lifecycle of a cluster instance; Current implementation uses `clusters` private variable to manage lifecycle of all mesh clusters under one VHL project; Add clean and clear documentation on the design pattern in the code as comments; Move interfaces to dedicated interfaces code file.   **DONE** 
7. /home/vivekv/Documents/Virtual-Hardware-Laboratory/vhl_backend/src/workspace/clusterScaffolding.ts: Separation of concerns - Split this file by separating concerns. We should not attach system prompts directly inside the code. Instead lets keep dedicated files. Similarly, for the list of ECPs, lets keep a json file. This way, we separate data from code.
**DONE**



8. Interface contracts
  - Current system boundary document and boundary alignment document contain high level picture of the boundaries. Exact port/pin mapping for each boundary layer is not visible in the system boundary document
  - Completed: Instead of markdown interface contract, we prepared protobuf based interface and system binding contracts. .pbtxt files are human readable and compilable at the same time. Protobuf is the best candidate for cross system boundary interfaces. We adapted it to hardware domain. We've a deterministic physical verification engine(`vhl-hardware-idl`) built on top of protobuf. We could do this because, we could construct an ontology for hardware interfaces.

# Next tasks 
## Priority 1:   
1. Assembly creation
  - **Assembly view**: Add functionality to observe assemblies from vhl front end. 
  - Agents: No need to expose agent chat boxes for layout and ana agents for assemblies. Simply expose archy agent of all available assemblies. User should be allowed to communicate with only archy agents of assemblies. Later, we will introduce system architect, who will supervise all the assembly archies. For now, user act as system architect. 
  
2. Assembly board specification 
  - Decision on the board size for `power circuit` and `control circuit`
  - Approach to update positions of components without invoking respective module agents; Layout agent has complete freedom to modify PCB x,y positions of any module components. Module owners may provide constraints, instructions and guidances on placement, but authority is given to layout agent.

## Priority 2:
 
## Priority 3:
1. Enable agent streaming in VHL webui 
  - Multi-agent status
  - All these information can be observed through mesh; Hence lowest priority item 

2. tests/e2e/multi-cluster.test.ts: Depends on installation path of MESH. This should not happen
  - We've done this circus to use `load_and_validate_agent_card_file` method from mesh. This method should be part of mesh cli. Lets assume it is available in mesh cli as `mesh validate-agent-card` with `--path` option for selecting path of the agent card file or `--raw-json` option for validating raw json content.
