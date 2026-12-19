import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  loadClusterEcpConfig,
  renderTemplate,
  renderCardTemplate,
  cleanUnmanagedSkills,
  provisionSkillsAndEcps
} from "./scaffoldingUtils.js";

/**
 * Scaffolds an autonomous MESH Agent Cluster inside a module worktree.
 * Creates the .agents/ directory tree, provisions canonical VHL skills and ECPs,
 * generates module-scoped declarative Agent Cards, and establishes the synthesis workflow contract.
 *
 * @param worktreePath - Absolute path to the module worktree
 * @param moduleName - Name of the hardware module
 * @param projectId - Project identifier
 * @param runtimeRoot - Root directory of vhl-runtime-mesh where canonical skills reside
 */
export async function scaffoldModuleCluster(
  worktreePath: string,
  moduleName: string,
  projectId: string,
  runtimeRoot: string
): Promise<void> {
  const agentsDir = path.join(worktreePath, ".agents");
  const wellKnownDir = path.join(agentsDir, "well_known");
  const skillsDir = path.join(agentsDir, "skills");
  const workflowsDir = path.join(agentsDir, "workflows");
  const sessionsDir = path.join(agentsDir, "sessions");
  const tasksDir = path.join(agentsDir, "tasks");

  // 1. Create standard .agents/ directory structure
  await fs.mkdir(wellKnownDir, { recursive: true });
  await fs.mkdir(skillsDir, { recursive: true });
  await fs.mkdir(workflowsDir, { recursive: true });
  await fs.mkdir(sessionsDir, { recursive: true });
  await fs.mkdir(tasksDir, { recursive: true });

  // 2. Explicitly purge unmanaged auto-injected skills
  await cleanUnmanagedSkills(skillsDir, worktreePath);

  // 3. Load ECP & skill definitions from external JSON data configuration
  const ecpConfig = await loadClusterEcpConfig(runtimeRoot);
  await provisionSkillsAndEcps(skillsDir, ecpConfig.moduleEcps, ecpConfig.canonicalSkills, runtimeRoot);

  // 4. Generate module-scoped declarative Agent Cards from templates
  const templatesDir = path.join(runtimeRoot, "templates", "agent_cards");
  const replacements = { moduleName, projectId, worktreePath };

  const archyCard = await renderCardTemplate(path.join(templatesDir, "archy.json"), replacements);
  const librarianCard = await renderCardTemplate(path.join(templatesDir, "librarian.json"), replacements);
  const anaCard = await renderCardTemplate(path.join(templatesDir, "ana.json"), replacements);

  await fs.writeFile(
    path.join(wellKnownDir, "archy.json"),
    JSON.stringify(archyCard, null, 2),
    "utf-8"
  );
  await fs.writeFile(
    path.join(wellKnownDir, "librarian.json"),
    JSON.stringify(librarianCard, null, 2),
    "utf-8"
  );
  await fs.writeFile(
    path.join(wellKnownDir, "ana.json"),
    JSON.stringify(anaCard, null, 2),
    "utf-8"
  );

  // 5. Generate declarative workflow contract from external template
  const workflowTemplatePath = path.join(runtimeRoot, "templates", "workflows", "module_synthesis.md");
  let workflowContent: string;
  if (existsSync(workflowTemplatePath)) {
    workflowContent = await renderTemplate(workflowTemplatePath, replacements);
  } else {
    // Fallback if template file is missing
    workflowContent = `# Module Synthesis Workflow Contract: ${moduleName}\n\n> **Project:** ${projectId}\n> **Module Worktree:** ${worktreePath}\n`;
  }

  await fs.writeFile(
    path.join(workflowsDir, "module_synthesis.md"),
    workflowContent,
    "utf-8"
  );
}

/**
 * Scaffolds an autonomous MESH Agent Cluster for root assemblies in the root worktree.
 * Creates the .agents/ directory tree, provisions canonical VHL skills and placement ECPs,
 * discovers assembly targets, and generates flat, namespaced Agent Cards for each assembly.
 *
 * @param rootWorktreePath - Absolute path to the project root worktree (<project_id>_root)
 * @param projectId - Project identifier
 * @param runtimeRoot - Root directory of vhl-runtime-mesh where canonical skills reside
 * @param assemblies - Optional list of assembly names (e.g. ['control_circuit', 'power_circuit'])
 */
export async function scaffoldRootCluster(
  rootWorktreePath: string,
  projectId: string,
  runtimeRoot: string,
  assemblies?: string[]
): Promise<void> {
  const agentsDir = path.join(rootWorktreePath, ".agents");
  const wellKnownDir = path.join(agentsDir, "well_known");
  const skillsDir = path.join(agentsDir, "skills");
  const workflowsDir = path.join(agentsDir, "workflows");
  const sessionsDir = path.join(agentsDir, "sessions");
  const tasksDir = path.join(agentsDir, "tasks");

  // 1. Create standard .agents/ directory structure
  await fs.mkdir(wellKnownDir, { recursive: true });
  await fs.mkdir(skillsDir, { recursive: true });
  await fs.mkdir(workflowsDir, { recursive: true });
  await fs.mkdir(sessionsDir, { recursive: true });
  await fs.mkdir(tasksDir, { recursive: true });

  // 2. Explicitly purge unmanaged auto-injected skills
  await cleanUnmanagedSkills(skillsDir, rootWorktreePath);

  // 3. Load ECP & skill definitions from external JSON data configuration
  const ecpConfig = await loadClusterEcpConfig(runtimeRoot);
  await provisionSkillsAndEcps(skillsDir, ecpConfig.placementEcps, ecpConfig.canonicalSkills, runtimeRoot);

  // 4. Discover assemblies
  let resolvedAssemblies: string[] = [];
  if (assemblies && assemblies.length > 0) {
    resolvedAssemblies = assemblies;
  } else {
    const discovered = new Set<string>();
    // Check standardized assemblies/ directory first
    const assembliesDir = path.join(rootWorktreePath, "assemblies");
    if (existsSync(assembliesDir)) {
      try {
        const entries = await fs.readdir(assembliesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && !entry.name.startsWith(".")) {
            discovered.add(entry.name);
          }
        }
      } catch {}
    }

    if (existsSync(rootWorktreePath)) {
      try {
        const entries = await fs.readdir(rootWorktreePath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile()) {
            const name = entry.name;
            if (name.endsWith(".scud")) {
              discovered.add(name.slice(0, -5));
            } else if (name.endsWith(".binding.pbtxt")) {
              const base = name.slice(0, -14);
              if (base && base !== "index" && base !== "system-boundary") discovered.add(base);
            } else if (name.endsWith(".circuit.tsx")) {
              const base = name.slice(0, -12);
              if (base && base !== "index") discovered.add(base);
            } else if (name.endsWith(".tsx") && !name.startsWith("index.") && !name.includes(".test.")) {
              discovered.add(name.slice(0, -4));
            }
          }
        }
      } catch {}
    }
    if (discovered.size === 0) {
      resolvedAssemblies = ["main"];
    } else {
      resolvedAssemblies = Array.from(discovered);
    }
  }

  // 5. Generate namespaced agent cards for each assembly from templates
  const templatesDir = path.join(runtimeRoot, "templates", "agent_cards");

  for (const rawAssembly of resolvedAssemblies) {
    const cleanPrefix = rawAssembly
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "_")
      .replace(/^_+|_+$/g, "") || "main";

    const replacements = {
      cleanPrefix,
      assemblyName: rawAssembly,
      projectId,
      rootWorktreePath
    };

    const archyCard = await renderCardTemplate(path.join(templatesDir, "assembly_archy.json"), replacements);
    const anaCard = await renderCardTemplate(path.join(templatesDir, "assembly_ana.json"), replacements);
    const layoutCard = await renderCardTemplate(path.join(templatesDir, "assembly_layout.json"), replacements);

    await fs.writeFile(
      path.join(wellKnownDir, `${cleanPrefix}_archy.json`),
      JSON.stringify(archyCard, null, 2),
      "utf-8"
    );
    await fs.writeFile(
      path.join(wellKnownDir, `${cleanPrefix}_ana.json`),
      JSON.stringify(anaCard, null, 2),
      "utf-8"
    );
    await fs.writeFile(
      path.join(wellKnownDir, `${cleanPrefix}_layout.json`),
      JSON.stringify(layoutCard, null, 2),
      "utf-8"
    );
  }

  // 6. Generate declarative workflow contract for assemblies from external template
  const workflowTemplatePath = path.join(runtimeRoot, "templates", "workflows", "assembly_synthesis.md");
  const workflowReplacements = {
    projectId,
    rootWorktreePath,
    configuredAssemblies: resolvedAssemblies.join(", ")
  };

  let workflowContent: string;
  if (existsSync(workflowTemplatePath)) {
    workflowContent = await renderTemplate(workflowTemplatePath, workflowReplacements);
  } else {
    workflowContent = `# Root Assembly Synthesis Workflow Contract\n\n> **Project:** ${projectId}\n> **Root Worktree:** ${rootWorktreePath}\n`;
  }

  await fs.writeFile(
    path.join(workflowsDir, "assembly_synthesis.md"),
    workflowContent,
    "utf-8"
  );
}
