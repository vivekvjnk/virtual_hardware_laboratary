import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export interface ClusterEcpConfig {
  moduleEcps: string[];
  placementEcps: string[];
  canonicalSkills: string[];
}

const DEFAULT_ECP_CONFIG: ClusterEcpConfig = {
  moduleEcps: [
    "module-synthesis-workflow",
    "module-cluster-orchestrator",
    "schematic-asset-analyst",
    "component-procurement-workflow",
    "tsci-component-resolver",
    "tscircuit-circuit-designer",
    "vhl-circuit-evaluator",
    "vhl-workspace-ops"
  ],
  placementEcps: [
    "assembly-synthesis-workflow",
    "circuit-json-analysis",
    "critical-component-placer",
    "circuitjson-bookshelf-converter",
    "cypress-pcb-placer",
    "vhl-circuit-evaluator",
    "vhl-workspace-ops",
    "a2a-peer-dialing"
  ],
  canonicalSkills: [
    "a2a-peer-dialing",
    "vhl-circuit-evaluator",
    "vhl-component-resolver",
    "vhl-workspace-ops"
  ]
};

/**
 * Loads the external JSON configuration for ECPs and canonical skills.
 * Falls back to default configuration if the file cannot be read.
 */
export async function loadClusterEcpConfig(runtimeRoot: string): Promise<ClusterEcpConfig> {
  const configPath = path.join(runtimeRoot, "templates", "cluster_ecps.json");
  try {
    if (existsSync(configPath)) {
      const raw = await fs.readFile(configPath, "utf-8");
      return JSON.parse(raw);
    }
  } catch (err: any) {
    console.warn(`[scaffoldingUtils] Warning loading cluster_ecps.json from ${configPath}: ${err.message}. Using defaults.`);
  }
  return DEFAULT_ECP_CONFIG;
}

/**
 * Renders a text template by replacing {{variable}} placeholders with provided values.
 */
export async function renderTemplate(
  templatePath: string,
  replacements: Record<string, string>
): Promise<string> {
  let content = await fs.readFile(templatePath, "utf-8");
  for (const [key, val] of Object.entries(replacements)) {
    content = content.replaceAll(`{{${key}}}`, val);
  }
  return content;
}

/**
 * Renders an Agent Card JSON template by replacing {{variable}} placeholders.
 */
export async function renderCardTemplate(
  templatePath: string,
  replacements: Record<string, string>
): Promise<any> {
  const content = await renderTemplate(templatePath, replacements);
  return JSON.parse(content);
}

/**
 * Removes unmanaged or auto-injected skills from .agents/ and .claude/
 * to maintain strict, deterministic control over VHL ECP skills.
 */
export async function cleanUnmanagedSkills(skillsDir: string, worktreePath: string): Promise<void> {
  const unmanagedTsciSkill = path.join(skillsDir, "tscircuit");
  if (existsSync(unmanagedTsciSkill)) {
    await fs.rm(unmanagedTsciSkill, { recursive: true, force: true }).catch(() => null);
  }
  const unmanagedClaudeDir = path.join(worktreePath, ".claude");
  if (existsSync(unmanagedClaudeDir)) {
    await fs.rm(unmanagedClaudeDir, { recursive: true, force: true }).catch(() => null);
  }
}

/**
 * Provisions ECP directories and canonical skills into the target .agents/skills/ directory.
 */
export async function provisionSkillsAndEcps(
  skillsDir: string,
  ecpList: string[],
  canonicalSkillsList: string[],
  runtimeRoot: string
): Promise<void> {
  // 1. Provision ECPs from templates/ecp
  const ecpTemplatesDir = path.join(runtimeRoot, "templates", "ecp");
  for (const ecp of ecpList) {
    const sourceEcpPath = path.join(ecpTemplatesDir, ecp);
    const targetEcpPath = path.join(skillsDir, ecp);

    if (existsSync(sourceEcpPath)) {
      try {
        const stat = await fs.lstat(targetEcpPath).catch(() => null);
        if (stat && stat.isSymbolicLink()) {
          await fs.unlink(targetEcpPath);
        }
        if (!existsSync(targetEcpPath)) {
          await fs.cp(sourceEcpPath, targetEcpPath, { recursive: true });
        }
      } catch (err: any) {
        console.warn(`[scaffoldingUtils] Warning provisioning ECP '${ecp}' to ${targetEcpPath}: ${err.message}`);
      }
    }
  }

  // 2. Provision canonical skills from runtimeRoot into worktree as standalone directories
  for (const skill of canonicalSkillsList) {
    const sourceSkillPath = path.join(runtimeRoot, ".agents", "skills", skill);
    const targetSkillPath = path.join(skillsDir, skill);

    if (existsSync(sourceSkillPath)) {
      try {
        const stat = await fs.lstat(targetSkillPath).catch(() => null);
        if (stat && stat.isSymbolicLink()) {
          await fs.unlink(targetSkillPath);
        }
        if (!existsSync(targetSkillPath)) {
          await fs.cp(sourceSkillPath, targetSkillPath, { recursive: true });
        }
      } catch (err: any) {
        console.warn(`[scaffoldingUtils] Warning provisioning skill '${skill}' to ${targetSkillPath}: ${err.message}`);
      }
    }
  }
}
