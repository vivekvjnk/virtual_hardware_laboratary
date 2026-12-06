import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { formatUrl } from "../config/network.js";
import type {
  ClusterInstance,
  ClusterInfo,
  ClusterRoster,
  ClusterStatus,
  ClusterType
} from "./clusterInterfaces.js";

export type {
  ClusterInstance,
  ClusterInfo,
  ClusterRoster,
  ClusterStatus,
  ClusterType
};

/**
 * ============================================================================
 * CLUSTER SUPERVISOR: ARCHITECTURE & LIFECYCLE MANAGEMENT
 * ============================================================================
 * 
 * ## 1. Design Pattern: Supervisor / Process Manager
 * The `ClusterSupervisor` acts as an in-process supervisor and process manager
 * orchestrating the operational lifecycles of autonomous MESH agent cluster hosts
 * across the VHL project's Git worktrees.
 * 
 * Key architectural patterns implemented:
 * 
 * - **Supervisor / Daemon Manager Pattern**:
 *   Coordinates child OS processes (`mesh host`) running asynchronously in dedicated
 *   worktrees without blocking the parent event loop. Monitors process health,
 *   captures stderr/stdout diagnostics, and handles graceful teardown.
 * 
 * - **Registry Pattern (`this.clusters` Map)**:
 *   The private `clusters: Map<string, ClusterInstance>` serves as the authoritative
 *   in-memory registry (Single Source of Truth) for all cluster instances under the
 *   active project. WebUI REST queries (e.g. `GET /api/clusters`) and orchestrator
 *   actions query or mutate this registry without direct coupling to raw OS processes.
 * 
 * - **Finite State Machine Pattern**:
 *   Every `ClusterInstance` undergoes deterministic state transitions:
 *     [STOPPED] --(startCluster)--> [STARTING] --(health check passes)--> [RUNNING]
 *        ^                             |                                     |
 *        |                             +----(timeout / spawn crash)--------> [ERROR]
 *        |                                                                   |
 *        +-------------------------(stopCluster)-----------------------------+
 * 
 * - **Dynamic & Deterministic Port Allocation**:
 *   Root assembly is bound to port 8000 (or dynamically discovered base port),
 *   while module worktrees occupy sequential ports 8001..8050. Probes ensure no
 *   port collisions occur before spawning child processes.
 * 
 * ## 2. Cluster Instance Lifecycle Stages
 * 
 * 1. **Allocation / Registration (`generateClusterRoster`)**:
 *    - Invoked when a project is loaded or worktrees change.
 *    - Inspects worktrees, allocates deterministic ports, and creates `ClusterInstance`
 *      records initialized to `status: 'stopped'`.
 *    - Writes authoritative `cluster_roster.json` into each worktree so peer agents
 *      can resolve peer cluster URLs for cross-worktree A2A dialing.
 * 
 * 2. **Spawning / Launch (`startCluster` / `startAllClusters`)**:
 *    - Transitions state from `'stopped'` (or `'error'`) to `'starting'`.
 *    - Resolves the MESH CLI binary and validates port availability.
 *    - Spawns `mesh host --workspace <worktreePath> --port <port> --strict-port --no-reload`.
 *    - Binds stdio pipes for realtime log tracking.
 * 
 * 3. **Readiness Probe & Active Running (`waitForClusterReady`)**:
 *    - Actively polls the cluster's HTTP endpoint (`GET /api/health` or socket connect)
 *      with bounded retry backoff (up to 30 attempts / 15 seconds).
 *    - On readiness confirmation:
 *      - `status` transitions to `'running'`.
 *      - `pid` is set to the child process PID.
 *      - `startedAt` is stamped with the ISO timestamp.
 *      - `error` field is cleared.
 * 
 * 4. **Graceful Teardown (`stopCluster` / `stopAllClusters`)**:
 *    - Sends `SIGTERM` to the child process PID.
 *    - Awaits process exit event within a 5000ms grace window.
 *    - If process fails to exit gracefully within 5s, issues forceful `SIGKILL`.
 *    - Transitions `status` back to `'stopped'`, clears `pid` and `process` reference.
 * 
 * 5. **Error & Crash Recovery (`onProcessExit` / `onProcessError`)**:
 *    - If child process emits an error event (e.g. `ENOENT` binary missing) or exits
 *      with a non-zero exit code, status transitions to `'error'`.
 *    - Detailed diagnostic message is captured in `cluster.error`.
 *    - Releases child process handle and allows idempotent subsequent restarts.
 * ============================================================================
 */
export class ClusterSupervisor {
  /**
   * Authoritative in-memory registry of all cluster instances under the active project.
   * Maps cluster ID (e.g. 'root', 'power_stage') -> ClusterInstance.
   */
  private clusters: Map<string, ClusterInstance> = new Map();
  private portAllocations: Map<string, number> = new Map();

  private readonly ROOT_PORT = 8000;
  private readonly MODULE_PORT_START = 8001;
  private readonly MODULE_PORT_END = 8050;

  constructor() { }

  /**
   * Resolves the path to the MESH CLI binary
   */
  private findMeshBinary(): string {
    if (process.env.MESH_BIN && existsSync(process.env.MESH_BIN)) {
      return process.env.MESH_BIN;
    }

    const candidatePaths = [
      path.join(os.homedir(), ".local/bin/mesh"),
      "/opt/homebrew/bin/mesh",
      "/usr/local/bin/mesh"
    ];

    for (const candidate of candidatePaths) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }

    return "mesh";
  }

  /**
   * Inspects a workspace worktree for an actively running MESH cluster host.
   * If .agents/.mesh.lock exists, verifies process viability and socket responsiveness.
   * Cleans up stale lockfiles if the process is dead and port is inactive.
   */
  public async getActiveMeshClusterInfo(
    worktreePath: string
  ): Promise<{ pid: number; port: number; serverUrl: string; startedAt?: string } | null> {
    if (!worktreePath || !existsSync(worktreePath)) {
      return null;
    }

    const lockPath = path.join(worktreePath, ".agents", ".mesh.lock");
    if (!existsSync(lockPath)) {
      return null;
    }

    try {
      const raw = await fs.readFile(lockPath, "utf-8");
      const data = JSON.parse(raw);
      const pid = typeof data.pid === "number" ? data.pid : parseInt(data.pid, 10);
      const port = typeof data.port === "number" ? data.port : parseInt(data.port, 10);
      const serverUrl = data.server_url || (port ? formatUrl(port) : "");

      if (!port || isNaN(port)) {
        return null;
      }

      // Check if process PID is alive
      let isPidAlive = false;
      if (pid && !isNaN(pid)) {
        try {
          process.kill(pid, 0);
          isPidAlive = true;
        } catch (err: any) {
          isPidAlive = err.code === "EPERM";
        }
      }

      // Check if port is actively accepting connections
      const isPortListening = await this.probePort(port, 200);

      if (isPidAlive || isPortListening) {
        return {
          pid: isPidAlive ? pid : (pid || 0),
          port,
          serverUrl: formatUrl(port),
          startedAt: data.started_at
        };
      }

      // If both PID is dead and port is not listening, the lock is stale
      try {
        await fs.unlink(lockPath);
        console.log(`[ClusterSupervisor] Removed stale MESH lock file at ${lockPath}`);
      } catch {}

      return null;
    } catch (err: any) {
      console.warn(`[ClusterSupervisor] Could not read lock file at ${lockPath}:`, err.message);
      return null;
    }
  }

  /**
   * Probes if a port is actively accepting connections
   */
  private probePort(port: number, timeoutMs = 250): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let hasResponded = false;

      socket.setTimeout(timeoutMs);
      socket.on("connect", () => {
        hasResponded = true;
        socket.destroy();
        resolve(true);
      });

      socket.on("timeout", () => {
        if (!hasResponded) {
          hasResponded = true;
          socket.destroy();
          resolve(false);
        }
      });

      socket.on("error", () => {
        if (!hasResponded) {
          hasResponded = true;
          socket.destroy();
          resolve(false);
        }
      });

      socket.connect(port, "127.0.0.1");
    });
  }

  /**
   * Checks if a port is available to be bound
   */
  public async isPortAvailable(port: number): Promise<boolean> {
    // 1. Probe if any server responds on TCP
    const inUse = await this.probePort(port, 150);
    if (inUse) return false;

    // 2. Check if we can bind a server to the port
    return new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => {
        resolve(false);
      });
      server.once("listening", () => {
        server.close(() => resolve(true));
      });
      server.listen(port, "127.0.0.1");
    });
  }

  /**
   * Searches for a base port such that `requiredCount` consecutive ports
   * [base, base + requiredCount - 1] are available.
   * If base port is not available, checks the next 100 set (8000, 8100, 8200, ...).
   */
  public async findAvailableBasePort(
    requiredCount: number = 1,
    startBase: number = this.ROOT_PORT
  ): Promise<number> {
    const maxPort = 65000;
    for (let candidateBase = startBase; candidateBase <= maxPort - requiredCount; candidateBase += 100) {
      let blockAvailable = true;
      for (let i = 0; i < requiredCount; i++) {
        const port = candidateBase + i;
        if (!(await this.isPortAvailable(port))) {
          blockAvailable = false;
          break;
        }
      }
      if (blockAvailable) {
        return candidateBase;
      }
    }

    throw new Error(
      `Exceeded maximum cluster port allocation range searching for ${requiredCount} consecutive ports starting from ${startBase}`
    );
  }

  /**
   * Dynamically allocates an available port for a cluster, avoiding host port conflicts.
   * Guarantees that there are enough consecutive ports available from base port for all
   * MESH instances (number of MESH instances = Number of modules + 1(main worktree)).
   */
  public async allocatePort(
    clusterId: string,
    totalInstances?: number,
    worktreePath?: string
  ): Promise<number> {
    const count = totalInstances ?? Math.max(this.clusters.size, 1);

    // 0. Check if active cluster is already running in this worktree
    const effectiveWt = worktreePath || this.clusters.get(clusterId)?.worktreePath;
    if (effectiveWt) {
      const active = await this.getActiveMeshClusterInfo(effectiveWt);
      if (active) {
        this.portAllocations.set(clusterId, active.port);
        return active.port;
      }
    }

    // 1. Root / Assembly cluster (base port holder)
    if (clusterId === "root") {
      const existingRootPort = this.portAllocations.get("root");
      if (existingRootPort !== undefined) {
        let canKeep = true;
        for (let i = 0; i < count; i++) {
          const port = existingRootPort + i;
          const isRunning = Array.from(this.clusters.values()).some(
            (c) => c.port === port && c.status === "running"
          );
          if (!isRunning && !(await this.isPortAvailable(port))) {
            canKeep = false;
            break;
          }
        }
        if (canKeep) {
          return existingRootPort;
        }

        // Existing base block is invalid/broken, clear stale non-running allocations
        for (const [id] of this.portAllocations.entries()) {
          const inst = this.clusters.get(id);
          if (!inst || inst.status !== "running") {
            this.portAllocations.delete(id);
          }
        }
      }

      const basePort = await this.findAvailableBasePort(count, this.ROOT_PORT);
      this.portAllocations.set("root", basePort);
      return basePort;
    }

    // 2. Module clusters
    let basePort = this.portAllocations.get("root");
    if (basePort === undefined) {
      basePort = await this.findAvailableBasePort(count, this.ROOT_PORT);
      this.portAllocations.set("root", basePort);
    }

    // Check if this module already has a valid allocation in the current base block
    if (this.portAllocations.has(clusterId)) {
      const existingPort = this.portAllocations.get(clusterId)!;
      const instance = this.clusters.get(clusterId);
      if (existingPort > basePort && existingPort < basePort + 100) {
        if (instance && instance.status === "running") {
          return existingPort;
        }
        if (await this.isPortAvailable(existingPort)) {
          return existingPort;
        }
      }
    }

    const currentlyAllocated = new Set(this.portAllocations.values());

    // Allocate the lowest available consecutive port in the base block (basePort + 1 .. basePort + 99)
    for (let port = basePort + 1; port < basePort + 100; port++) {
      if (!currentlyAllocated.has(port) && (await this.isPortAvailable(port))) {
        this.portAllocations.set(clusterId, port);
        return port;
      }
    }

    // Fallback search if 100-block range is exhausted
    for (let port = basePort + 100; port <= 65000; port++) {
      if (!currentlyAllocated.has(port) && (await this.isPortAvailable(port))) {
        this.portAllocations.set(clusterId, port);
        return port;
      }
    }

    throw new Error(`Exceeded maximum cluster port allocation range for cluster '${clusterId}'`);
  }

  /**
   * Generates and writes cluster_roster.json across all active worktrees
   */
  public async generateClusterRoster(
    projectId: string,
    projectRoot: string,
    worktrees: Record<string, string>
  ): Promise<ClusterRoster> {
    const roster: ClusterRoster = {
      project_id: projectId,
      project_root: projectRoot,
      clusters: {}
    };

    // Ensure 'root' is processed first so it gets the base root port
    const entries = Object.entries(worktrees);
    entries.sort(([a], [b]) => (a === "root" ? -1 : b === "root" ? 1 : a.localeCompare(b)));
    const totalInstances = entries.length;

    // 1. Build roster map with dynamically allocated non-conflicting ports
    const seenPaths = new Map<string, string>(); // canonicalPath -> primaryClusterId

    for (const [clusterId, wtPath] of entries) {
      const isRoot = clusterId === "root";
      const canonicalPath = await fs.realpath(wtPath).catch(() => path.resolve(wtPath));

      if (seenPaths.has(canonicalPath)) {
        const primaryId = seenPaths.get(canonicalPath)!;
        const primaryCluster = this.clusters.get(primaryId);
        if (primaryCluster) {
          roster.clusters[clusterId] = {
            name: isRoot ? "Assembly Root" : clusterId,
            url: primaryCluster.url,
            worktree: wtPath,
            type: primaryCluster.type,
            lead: primaryCluster.lead,
            port: primaryCluster.port
          };
          continue;
        }
      }
      seenPaths.set(canonicalPath, clusterId);

      const activeInfo = await this.getActiveMeshClusterInfo(wtPath);
      const port = activeInfo ? activeInfo.port : await this.allocatePort(clusterId, totalInstances, wtPath);
      this.portAllocations.set(clusterId, port);
      const url = activeInfo?.serverUrl || formatUrl(port);

      roster.clusters[clusterId] = {
        name: isRoot ? "Assembly Root" : clusterId,
        url,
        worktree: wtPath,
        type: isRoot ? "assembly" : "module",
        lead: "archy",
        port
      };

      // Register or update cluster instance state
      if (!this.clusters.has(clusterId)) {
        this.clusters.set(clusterId, {
          clusterId,
          port,
          url,
          worktreePath: wtPath,
          type: isRoot ? "assembly" : "module",
          lead: "archy",
          status: activeInfo ? "running" : "stopped",
          pid: activeInfo?.pid ?? null,
          startedAt: activeInfo?.startedAt,
          attached: !!activeInfo
        });
      } else {
        const existing = this.clusters.get(clusterId)!;
        existing.port = port;
        existing.url = url;
        existing.worktreePath = wtPath;
        if (activeInfo) {
          existing.status = "running";
          existing.pid = activeInfo.pid;
          existing.startedAt = activeInfo.startedAt || existing.startedAt;
          existing.attached = true;
          existing.error = undefined;
        }
      }

      if (activeInfo) {
        console.log(`[ClusterSupervisor] Discovered actively running MESH cluster '${clusterId}' (PID ${activeInfo.pid}) on port ${port}`);
      }
    }

    // 2. Write cluster_roster.json into each worktree's .agents/ directory
    const rosterJson = JSON.stringify(roster, null, 2);

    for (const wtPath of Object.values(worktrees)) {
      if (existsSync(wtPath)) {
        try {
          const agentsDir = path.join(wtPath, ".agents");
          await fs.mkdir(agentsDir, { recursive: true });
          await fs.writeFile(path.join(agentsDir, "cluster_roster.json"), rosterJson, "utf-8");
        } catch (err: any) {
          console.warn(`[ClusterSupervisor] Warning writing roster to ${wtPath}:`, err.message);
        }
      }
    }

    return roster;
  }

  /**
   * Starts a MESH instance for a specific cluster worktree
   */
  public async startCluster(
    clusterId: string,
    worktreePath: string,
    port?: number
  ): Promise<ClusterInstance> {
    const isRoot = clusterId === "root";

    // 1. Check if an active cluster already exists in this workspace
    const active = await this.getActiveMeshClusterInfo(worktreePath);
    const allocatedPort = active ? active.port : (port || (await this.allocatePort(clusterId, undefined, worktreePath)));
    const url = active?.serverUrl || formatUrl(allocatedPort);

    let instance = this.clusters.get(clusterId);
    if (!instance) {
      instance = {
        clusterId,
        port: allocatedPort,
        url,
        worktreePath,
        type: isRoot ? "assembly" : "module",
        lead: "archy",
        status: active ? "running" : "stopped",
        pid: active?.pid ?? null,
        startedAt: active?.startedAt,
        attached: !!active
      };
      this.clusters.set(clusterId, instance);
    }

    if (active) {
      console.log(`[ClusterSupervisor] Attaching to active MESH cluster '${clusterId}' (PID ${active.pid}) on ${url}`);
      instance.status = "running";
      instance.port = active.port;
      instance.url = active.serverUrl;
      instance.pid = active.pid;
      instance.startedAt = active.startedAt || instance.startedAt || new Date().toISOString();
      instance.attached = true;
      instance.error = undefined;
      this.portAllocations.set(clusterId, active.port);
      return instance;
    }

    // Check if already running and responsive
    if (instance.status === "running" && instance.pid) {
      const isListening = await this.probePort(allocatedPort);
      if (isListening) {
        return instance;
      }
    }

    if (!existsSync(worktreePath)) {
      instance.status = "error";
      instance.error = `Worktree path not found: ${worktreePath}`;
      return instance;
    }

    const canonicalWorktreePath = await fs.realpath(worktreePath).catch(() => worktreePath);

    instance.status = "starting";
    instance.error = undefined;

    const ecpRepoUrl = process.env.MESH_ECP_REPO_URL || process.env.MOSAIC_ECP_REPO_URL || "git@github.com:vivekvjnk/ECP_VHL.git";
    const ecpRef = process.env.MESH_ECP_REF || process.env.MOSAIC_ECP_REF || "main";
    const ecpProvider = process.env.MESH_ECP_PROVIDER || process.env.MOSAIC_ECP_PROVIDER || "git";

    const meshBin = this.findMeshBinary();
    const args = [
      "host",
      "--workspace", canonicalWorktreePath,
      "--port", String(allocatedPort),
      "--strict-port",
      "--no-reload",
      "--ecp-repo-url", ecpRepoUrl,
      "--ecp-provider", ecpProvider,
      "--ecp-ref", ecpRef
    ];

    console.log(`[ClusterSupervisor] Spawning cluster '${clusterId}' on port ${allocatedPort} via: ${meshBin} ${args.join(" ")}`);

    try {
      const proc = spawn(meshBin, args, {
        cwd: canonicalWorktreePath,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: "1",
          MESH_ECP_REPO_URL: ecpRepoUrl,
          MESH_ECP_REF: ecpRef,
          MESH_ECP_PROVIDER: ecpProvider
        }
      });

      instance.process = proc;
      instance.pid = proc.pid ?? null;

      let stderrBuffer = "";
      proc.stderr?.on("data", (chunk) => {
        stderrBuffer += chunk.toString();
      });

      proc.on("error", (err) => {
        if (instance) {
          instance.status = "error";
          instance.error = err.message;
          instance.process = null;
          instance.pid = null;
        }
        console.warn(`[ClusterSupervisor] Cluster '${clusterId}' process error: ${err.message}`);
      });

      proc.on("exit", (code) => {
        if (instance?.status === "running" || instance?.status === "starting") {
          console.warn(`[ClusterSupervisor] Cluster '${clusterId}' process exited with code ${code}`);
          instance.status = "stopped";
          instance.process = null;
          instance.pid = null;
          if (code !== 0 && code !== null) {
            instance.error = `Exited with code ${code}: ${stderrBuffer.slice(-200)}`;
          }
        }
      });

      // Readiness probe loop (15s timeout, poll every 250ms)
      const startTime = Date.now();
      const timeoutMs = 15000;
      let isReady = false;

      while (Date.now() - startTime < timeoutMs) {
        if (proc.exitCode !== null) {
          // If collision detected or process already active, attach instead of failing
          if (
            stderrBuffer.includes("Active PID") ||
            stderrBuffer.includes("only one MESH server is permitted per workspace")
          ) {
            const activeFallback = await this.getActiveMeshClusterInfo(worktreePath);
            if (activeFallback) {
              console.log(
                `[ClusterSupervisor] MESH server already active for '${clusterId}' (PID ${activeFallback.pid}), attaching to ${activeFallback.serverUrl}`
              );
              instance.status = "running";
              instance.port = activeFallback.port;
              instance.url = activeFallback.serverUrl;
              instance.pid = activeFallback.pid;
              instance.startedAt = activeFallback.startedAt || new Date().toISOString();
              instance.attached = true;
              instance.error = undefined;
              this.portAllocations.set(clusterId, activeFallback.port);
              return instance;
            }
          }
          throw new Error(`Process terminated prematurely: ${stderrBuffer.slice(-200)}`);
        }

        const listening = await this.probePort(allocatedPort, 150);
        if (listening) {
          isReady = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      if (isReady) {
        instance.status = "running";
        instance.startedAt = new Date().toISOString();
        console.log(`[ClusterSupervisor] Cluster '${clusterId}' is READY on ${url} (PID ${proc.pid})`);
      } else {
        instance.status = "error";
        instance.error = `Cluster did not become ready within 15s. ${stderrBuffer.slice(-200)}`;
        this.stopCluster(clusterId).catch(() => { });
      }

    } catch (err: any) {
      const activeFallback = await this.getActiveMeshClusterInfo(worktreePath);
      if (activeFallback) {
        console.log(
          `[ClusterSupervisor] Attaching to active MESH cluster '${clusterId}' (PID ${activeFallback.pid}) on ${activeFallback.serverUrl}`
        );
        instance.status = "running";
        instance.port = activeFallback.port;
        instance.url = activeFallback.serverUrl;
        instance.pid = activeFallback.pid;
        instance.startedAt = activeFallback.startedAt || new Date().toISOString();
        instance.attached = true;
        instance.error = undefined;
        this.portAllocations.set(clusterId, activeFallback.port);
        return instance;
      }
      instance.status = "error";
      instance.error = err.message;
      console.error(`[ClusterSupervisor] Failed to spawn cluster '${clusterId}':`, err.message);
    }

    return instance;
  }

  /**
   * Starts all registered clusters concurrently
   */
  public async startAllClusters(): Promise<ClusterInstance[]> {
    console.log(`[ClusterSupervisor] Starting all ${this.clusters.size} clusters...`);
    const clusterIds = Array.from(this.clusters.keys());

    const promises = clusterIds.map(async (id) => {
      const instance = this.clusters.get(id)!;
      try {
        return await this.startCluster(id, instance.worktreePath, instance.port);
      } catch (err: any) {
        console.error(`[ClusterSupervisor] Error starting cluster '${id}':`, err.message);
        instance.status = "error";
        instance.error = err.message;
        return instance;
      }
    });

    const results = await Promise.all(promises);
    return results;
  }

  /**
   * Gracefully stops a running cluster (SIGTERM with 1.5s grace period, then SIGKILL)
   */
  public async stopCluster(clusterId: string): Promise<void> {
    const instance = this.clusters.get(clusterId);
    if (!instance) {
      return;
    }

    if (!instance.process && !instance.pid) {
      instance.status = "stopped";
      return;
    }

    const pid = instance.process?.pid || instance.pid;
    console.log(`[ClusterSupervisor] Stopping cluster '${clusterId}' (PID ${pid})...`);

    try {
      if (pid) {
        try {
          if (instance.process) {
            try {
              process.kill(-pid, "SIGTERM");
            } catch {
              process.kill(pid, "SIGTERM");
            }
          } else {
            process.kill(pid, "SIGTERM");
          }
        } catch (err: any) {
          if (err.code !== "ESRCH") {
            console.warn(`[ClusterSupervisor] Error sending SIGTERM to PID ${pid}:`, err.message);
          }
        }

        // Wait up to 1.5s grace period
        const start = Date.now();
        while (Date.now() - start < 1500) {
          const listening = await this.probePort(instance.port, 100);
          if (!listening) break;
          await new Promise((r) => setTimeout(r, 100));
        }

        // If still alive, SIGKILL
        const stillListening = await this.probePort(instance.port, 100);
        if (stillListening) {
          try {
            if (instance.process) {
              try {
                process.kill(-pid, "SIGKILL");
              } catch {
                process.kill(pid, "SIGKILL");
              }
            } else {
              process.kill(pid, "SIGKILL");
            }
          } catch {}
        }
      }
    } catch (err: any) {
      console.warn(`[ClusterSupervisor] Error stopping cluster '${clusterId}':`, err.message);
    } finally {
      if (instance.worktreePath) {
        const lockPath = path.join(instance.worktreePath, ".agents", ".mesh.lock");
        if (existsSync(lockPath)) {
          try {
            await fs.unlink(lockPath);
          } catch {}
        }
      }
      instance.process = null;
      instance.pid = null;
      instance.status = "stopped";
      instance.attached = false;
    }
  }

  /**
   * Concurrently stops all active cluster processes
   */
  public async stopAllClusters(): Promise<void> {
    console.log(`[ClusterSupervisor] Stopping all ${this.clusters.size} clusters...`);
    const stopPromises = Array.from(this.clusters.keys()).map((id) => this.stopCluster(id));
    await Promise.all(stopPromises);
  }

  /**
   * Refreshes cluster statuses by checking active lockfiles and socket responsiveness.
   * Automatically attaches to active MESH hosts that were started externally or survived restarts.
   */
  public async refreshClusters(): Promise<ClusterInfo[]> {
    for (const [id, instance] of this.clusters.entries()) {
      if (instance.status !== "running" && instance.worktreePath) {
        const active = await this.getActiveMeshClusterInfo(instance.worktreePath);
        if (active) {
          instance.status = "running";
          instance.port = active.port;
          instance.url = active.serverUrl;
          instance.pid = active.pid;
          instance.startedAt = active.startedAt || instance.startedAt || new Date().toISOString();
          instance.attached = true;
          instance.error = undefined;
          this.portAllocations.set(id, active.port);
        }
      } else if (instance.status === "running") {
        const listening = await this.probePort(instance.port, 100);
        if (!listening) {
          instance.status = "stopped";
          instance.pid = null;
        }
      }
    }
    return this.getClusters();
  }

  /**
   * Returns a specific tracked cluster by clusterId
   */
  public getCluster(clusterId: string): ClusterInfo | undefined {
    const c = this.clusters.get(clusterId);
    if (!c) return undefined;
    return {
      clusterId: c.clusterId,
      port: c.port,
      url: c.url,
      worktreePath: c.worktreePath,
      type: c.type,
      lead: c.lead,
      status: c.status,
      pid: c.pid,
      startedAt: c.startedAt,
      error: c.error,
      attached: c.attached
    };
  }

  /**
   * Returns a snapshot of all tracked clusters
   */
  public getClusters(): ClusterInfo[] {
    return Array.from(this.clusters.values()).map((c) => ({
      clusterId: c.clusterId,
      port: c.port,
      url: c.url,
      worktreePath: c.worktreePath,
      type: c.type,
      lead: c.lead,
      status: c.status,
      pid: c.pid,
      startedAt: c.startedAt,
      error: c.error,
      attached: c.attached
    }));
  }
}
