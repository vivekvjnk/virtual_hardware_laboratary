import { ChildProcess } from "node:child_process";

/**
 * Status of an individual agent cluster instance.
 * - 'stopped': Cluster process is not running.
 * - 'starting': Process has been spawned and is waiting for port/health check readiness.
 * - 'running': Cluster host is active and accepting A2A / HTTP traffic.
 * - 'error': Cluster process exited prematurely or failed to start.
 */
export type ClusterStatus = "stopped" | "starting" | "running" | "error";

/**
 * Cluster specialization type:
 * - 'assembly': Flat top-level cluster running in root worktree (<project>_root).
 * - 'module': Autonomous triad cluster running in dedicated module worktree (<project>_<module>).
 */
export type ClusterType = "assembly" | "module";

/**
 * In-memory representation of an active or stopped cluster instance managed by ClusterSupervisor.
 */
export interface ClusterInstance {
  clusterId: string;
  port: number;
  url: string;
  worktreePath: string;
  type: ClusterType;
  lead: string;
  process?: ChildProcess | null;
  pid?: number | null;
  status: ClusterStatus;
  startedAt?: string;
  error?: string;
  attached?: boolean;
}

/**
 * Public, sanitized summary of cluster status suitable for REST API responses.
 */
export interface ClusterInfo {
  clusterId: string;
  port: number;
  url: string;
  worktreePath: string;
  type: ClusterType;
  lead: string;
  status: ClusterStatus;
  pid?: number | null;
  startedAt?: string;
  error?: string;
  attached?: boolean;
}

/**
 * Cluster roster schema written to cluster_roster.json for cross-cluster peer discovery.
 */
export interface ClusterRoster {
  project_id: string;
  project_root: string;
  clusters: Record<string, {
    name: string;
    url: string;
    worktree: string;
    type: ClusterType;
    lead: string;
    port: number;
  }>;
}
