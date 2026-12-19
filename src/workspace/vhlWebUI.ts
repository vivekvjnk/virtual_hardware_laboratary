import { spawn, ChildProcess } from "child_process";
import * as path from "path";
import * as http from "http";
import * as fs from "fs/promises";
import { existsSync } from "fs";
import * as crypto from "crypto";
import { randomUUID } from "crypto";
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { LocalFileSystemProvider } from '../editor/localFilesystem.js';
import { getProjectRootDir, getProjectDir, projectContext, getProjectState, setProjectState } from './projectContext.js';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { VHLWorkspaceManager } from './workspaceManager.js';
import { ClusterSupervisor } from './clusterSupervisor.js';
import { formatUrl } from '../config/network.js';

export async function isValidVhlProject(
  projectPath: string,
  projectId: string
): Promise<{ valid: boolean; reason?: string }> {
  try {
    const stats = await fs.stat(projectPath);
    if (!stats.isDirectory()) {
      return { valid: false, reason: "Path is not a directory" };
    }
  } catch {
    return { valid: false, reason: "Directory does not exist" };
  }

  // 1. Authoritative VHL project: contains '.vhl/state.db'
  const stateDbPath = path.join(projectPath, ".vhl", "state.db");
  if (existsSync(stateDbPath)) {
    return { valid: true };
  }

  // 2. Standard Bare-Repo Multi-Worktree VHL project: contains 'root' worktree
  const rootWorktree = path.join(projectPath, "root");
  if (existsSync(rootWorktree)) {
    try {
      const rootStat = await fs.stat(rootWorktree);
      if (rootStat.isDirectory()) {
        const hasSystemBoundary = existsSync(path.join(rootWorktree, "system-boundary.md"));
        const hasCircuitConfig = existsSync(path.join(rootWorktree, "index.circuit.tsx")) ||
                                 existsSync(path.join(rootWorktree, "tscircuit.config.json"));
        const rootEntries = await fs.readdir(rootWorktree).catch(() => []);
        const hasAssemblyArtifacts = rootEntries.some(f => f.endsWith(".scud") || f.endsWith(".circuit.tsx") || f.endsWith(".tsx"));
        const hasModulesOrAssemblies = existsSync(path.join(rootWorktree, "modules")) ||
                                       existsSync(path.join(rootWorktree, "assemblies"));
        if (hasSystemBoundary || hasCircuitConfig || hasAssemblyArtifacts || hasModulesOrAssemblies) {
          return { valid: true };
        }
      }
    } catch {}
  }

  try {
    const entries = await fs.readdir(projectPath, { withFileTypes: true });

    // 3. Universal standardized layout at project root: system-boundary.md, or modules/ or assemblies/
    if (existsSync(path.join(projectPath, "system-boundary.md"))) {
      return { valid: true };
    }

    const hasModulesDir = entries.some(e => e.isDirectory() && e.name === "modules");
    if (hasModulesDir) {
      const modEntries = await fs.readdir(path.join(projectPath, "modules")).catch(() => []);
      if (modEntries.length > 0) return { valid: true };
    }

    const hasAssembliesDir = entries.some(e => e.isDirectory() && e.name === "assemblies");
    if (hasAssembliesDir) {
      const asmEntries = await fs.readdir(path.join(projectPath, "assemblies")).catch(() => []);
      if (asmEntries.length > 0) return { valid: true };
    }

    // 4. Standalone / direct VHL project: contains .git AND circuit markers at project root
    const gitDir = path.join(projectPath, ".git");
    if (existsSync(gitDir)) {
      if (
        existsSync(path.join(projectPath, "index.circuit.tsx")) ||
        existsSync(path.join(projectPath, "tscircuit.config.json"))
      ) {
        return { valid: true };
      }

      const hasDirectVhlFiles = entries.some(
        e => e.isFile() && (e.name.endsWith(".circuit.tsx") || e.name.endsWith(".scud") || e.name.endsWith(".scud.json"))
      );
      if (hasDirectVhlFiles) {
        return { valid: true };
      }
    }
  } catch {}

  return {
    valid: false,
    reason: "Directory lacks required VHL structure (.vhl/state.db, root worktree with circuit definitions, or .git repository with circuit files)"
  };
}

export class VHLWebUI {
  private devServerProcess: ChildProcess | null = null;
  private currentDevServerPath: string | null = null;
  private currentEntryFile: string | null = null;
  private devServerLock: Promise<void> = Promise.resolve();
  private apiServer: http.Server | null = null;
  private fileSystemProvider: LocalFileSystemProvider;
  private workspaceManager: VHLWorkspaceManager;
  private clusterSupervisor: ClusterSupervisor;

  private readonly TSC_DEV_PORT = 3021;
  private readonly API_PORT: number;
  private actualApiPort: number = 0;
  private isStopped: boolean = false;
  public readonly isReady: Promise<void>;
  private readyResolver!: () => void;

  constructor(
    private workspaceDir: string,
    customApiPort?: number
  ) {
    this.isReady = new Promise<void>((resolve) => {
      this.readyResolver = resolve;
    });
    this.API_PORT = customApiPort !== undefined ? customApiPort : parseInt(process.env.VHL_API_PORT || "3022");
    this.workspaceManager = new VHLWorkspaceManager(this.workspaceDir);
    this.clusterSupervisor = new ClusterSupervisor();
    this.fileSystemProvider = new LocalFileSystemProvider(this.workspaceDir);
    this.setupAPIServer();
  }

  public getApiPort(): number {
    return this.actualApiPort || this.API_PORT;
  }

  public async isValidVhlProject(projectPath: string, projectId: string): Promise<{ valid: boolean; reason?: string }> {
    return isValidVhlProject(projectPath, projectId);
  }

  private async getProjectModules(project_id: string): Promise<string[]> {
    if (!project_id) {
      return [];
    }

    const projectDir = path.isAbsolute(project_id)
      ? project_id
      : (this.workspaceManager.project_root && path.basename(this.workspaceManager.project_root) === project_id)
        ? this.workspaceManager.project_root
        : (getProjectState().project_root_dir && path.basename(getProjectState().project_root_dir!) === project_id)
          ? getProjectState().project_root_dir!
          : path.join(this.workspaceDir, project_id);
    const dbPath = path.join(projectDir, '.vhl', 'state.db');

    if (!existsSync(dbPath)) {
      const hasGit = existsSync(path.join(projectDir, ".git")) || existsSync(path.join(projectDir, "root", ".git"));
      if (hasGit) {
        console.log(`[VHLWebUI] state.db not found for project ${project_id} at ${dbPath}, generating from git repository...`);
        try {
          await this.workspaceManager.generateStateDbForProject(projectDir);
        } catch (err: any) {
          console.warn(`[VHLWebUI] Failed to generate state.db for ${project_id}:`, err.message);
        }
      } else {
        console.warn(`[VHLWebUI] state.db not found for project ${project_id} at ${dbPath}`);
        return [];
      }
    }

    if (!existsSync(dbPath)) {
      return [];
    }

    console.log(`[VHLWebUI] Reading modules from authoritative database at: ${dbPath}`);
    try {
      const db = await open({
        filename: dbPath,
        driver: sqlite3.Database
      });
      const tableInfo = await db.all("PRAGMA table_info(project_modules)");
      const hasStatus = tableInfo.some((c: any) => c.name === "status");
      const query = hasStatus
        ? "SELECT module_name FROM project_modules WHERE status IS NULL OR status = 'ACTIVE'"
        : "SELECT module_name FROM project_modules";
      const modules: { module_name: string }[] = await db.all(query);
      await db.close();
      return modules.map((m: { module_name: string }) => m.module_name);
    } catch (err: any) {
      console.error(`[VHLWebUI] Error reading modules from ${dbPath}:`, err);
      return [];
    }
  }

  private async getCircuitJson(project_id: string, module_name: string): Promise<any> {
    const worktreePath = this.workspaceManager.worktrees[module_name] ||
      path.join(this.workspaceDir, project_id, module_name);
    const projectRoot = this.workspaceManager.project_root ||
      (path.isAbsolute(project_id) ? project_id : path.join(this.workspaceDir, project_id));

    const candidatePaths = [
      path.join(worktreePath, `${module_name}.circuit.json`),
      path.join(worktreePath, 'circuit.json'),
      path.join(worktreePath, 'dist', `${module_name}.circuit.json`),
      path.join(worktreePath, 'dist', 'circuit.json'),
      path.join(worktreePath, 'dist', module_name, 'circuit.json'),
      path.join(worktreePath, 'modules', module_name, 'circuit.json'),
      path.join(worktreePath, 'assemblies', module_name, 'circuit.json'),
      path.join(worktreePath, module_name, 'Workspace', 'circuit.json'),
      path.join(projectRoot, 'modules', module_name, 'circuit.json'),
      path.join(projectRoot, 'assemblies', module_name, 'circuit.json'),
      path.join(projectRoot, `${module_name}.circuit.json`),
      path.join(projectRoot, 'dist', module_name, 'circuit.json')
    ];

    for (const candidate of candidatePaths) {
      if (existsSync(candidate)) {
        console.log(`[VHLWebUI] Loading circuit.json from: ${candidate}`);
        const content = await fs.readFile(candidate, 'utf-8');
        return JSON.parse(content);
      }
    }

    throw new Error(`circuit.json not found for module '${module_name}' in project '${project_id}'`);
  }

  private setupAPIServer() {
    const app = express();
    app.use(cors());
    app.use(express.json());

    const uploadDir = path.join(this.workspaceDir, '.zip_temp');

    const storage = multer.diskStorage({
      destination: async (req, file, cb) => {
        await fs.mkdir(uploadDir, { recursive: true });
        cb(null, uploadDir);
      },
      filename: (req, file, cb) => {
        cb(null, `${Date.now()}-${file.originalname}`);
      }
    });
    const upload = multer({ storage });
    app.post('/api/identify', (req, res) => {
      res.status(200).send({ status: 'Identifying' });
    });

    app.post('/api/upload-file', upload.single('file'), async (req, res) => {
      if (!req.file) {
        return res.status(400).send({ error: 'No file uploaded' });
      }
      res.status(200).send({ path: req.file.path });
    });

    app.post('/api/heartbeat', (req, res) => {
      res.status(200).send({ status: 'Heartbeat sent' });
    });

    app.post('/api/get-modules', async (req, res) => {
      const { project_id } = req.body;
      try {
        const modules = await this.getProjectModules(project_id);
        res.status(200).send({ modules });
      } catch (err: any) {
        console.error(`[VHLWebUI] Error in get-modules for ${project_id}:`, err);
        res.status(500).send({ error: err.message, project_id, workspaceDir: this.workspaceDir });
      }
    });

    app.post('/api/projects/:projectId/modules', upload.array('files'), async (req, res) => {
      const projectId = (Array.isArray(req.params.projectId) ? req.params.projectId[0] : req.params.projectId) as string;
      const { name, description, resource_descriptions } = req.body;
      const uploadedFiles = req.files as Express.Multer.File[];

      if (!name || !description) {
        return res.status(400).send({ error: 'Name and description are required' });
      }

      try {
        // Create a unique temporary directory for this module creation session
        const sessionId = `${Date.now()}-${name}`;
        const tempDir = path.join(this.workspaceDir, '.module_creation_temp', sessionId);
        await fs.mkdir(tempDir, { recursive: true });

        const resources: Array<{ name: string; description: string; path: string }> = [];
        const descriptions = JSON.parse(resource_descriptions || '[]');

        if (uploadedFiles && uploadedFiles.length > 0) {
          const resourceDir = path.join(tempDir, 'resources');
          await fs.mkdir(resourceDir, { recursive: true });

          for (let i = 0; i < uploadedFiles.length; i++) {
            const file = uploadedFiles[i];
            const targetPath = path.join(resourceDir, file.originalname);

            // Move file from uploadDir to session resourceDir
            await fs.rename(file.path, targetPath);

            resources.push({
              name: file.originalname,
              description: descriptions[i] || '',
              path: path.relative(tempDir, targetPath)
            });
          }
        }

        // Prepare resources.json
        const manifest = {
          projectId,
          moduleName: name,
          moduleDescription: description,
          resources
        };

        await fs.writeFile(
          path.join(tempDir, 'resources.json'),
          JSON.stringify(manifest, null, 2)
        );

        console.log(`[VHLWebUI] Module creation artefacts saved to ${tempDir}`);

        // Native Substrate module creation
        const targetProjId = Array.isArray(projectId) ? projectId[0] : String(projectId);
        const moduleWorktree = await this.workspaceManager.addModule(targetProjId, String(name), String(description), tempDir);

        // Update projectContext worktrees if project matches
        const currentCtx = getProjectState();
        if (currentCtx.project_id === targetProjId) {
          const info = await this.workspaceManager.getWorkspaceInfo(targetProjId);
          setProjectState({
            ...currentCtx,
            worktrees: info.worktrees
          });
        }

        res.status(200).send({
          success: true,
          moduleId: name,
          worktreePath: moduleWorktree,
          message: 'Module creation initiated'
        });

      } catch (err: any) {
        console.error(`[VHLWebUI] Error in module creation:`, err);
        res.status(500).send({ error: err.message });
      }
    });

    const handleCircuitJsonRequest = async (rawProjectId: string, rawModuleName: string, res: express.Response) => {
      const projectId = path.basename(decodeURIComponent(rawProjectId));
      const moduleName = decodeURIComponent(rawModuleName);
      try {
        const circuitJson = await this.getCircuitJson(projectId, moduleName);
        res.status(200).send(circuitJson);
      } catch (err: any) {
        res.status(404).send({ error: err.message });
      }
    };

    app.get('/api/projects/:projectId/modules/:moduleName/circuit-json', async (req, res) => {
      await handleCircuitJsonRequest(req.params.projectId, req.params.moduleName, res);
    });

    app.get(/^\/api\/projects\/(.+)\/modules\/([^\/]+)\/circuit-json$/, async (req, res) => {
      await handleCircuitJsonRequest(req.params[0], req.params[1], res);
    });

    const handleCircuitRequest = async (rawProjectId: string, rawModuleName: string, res: express.Response) => {
      const projectId = path.basename(decodeURIComponent(rawProjectId));
      const moduleName = decodeURIComponent(rawModuleName);
      console.log(`[VHLWebUI] Fetching circuit fsMap for project: ${projectId}, module: ${moduleName}`);
      try {
        const wt = this.workspaceManager.worktrees[moduleName] ||
                   path.join(this.workspaceDir, projectId, moduleName) ||
                   path.join(this.workspaceManager.project_root || '', moduleName);
        const candidateMainFiles = [
          path.join(wt, `${moduleName}.tsx`),
          path.join(wt, `${moduleName.replace(/_/g, '-')}.tsx`),
          path.join(wt, `${moduleName.replace(/-/g, '_')}.tsx`),
          path.join(wt, moduleName, `${moduleName}.tsx`),
          path.join(wt, moduleName, 'Workspace', `${moduleName}.tsx`),
          path.join(wt, 'modules', moduleName, `${moduleName}.tsx`),
          path.join(wt, 'assemblies', moduleName, `${moduleName}.tsx`),
          path.join(wt, 'assemblies', moduleName, `${moduleName.replace(/_/g, '-')}.tsx`),
          path.join(wt, 'assemblies', moduleName, `${moduleName.replace(/-/g, '_')}.tsx`),
          path.join(wt, 'Workspace', `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, moduleName, moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, moduleName, moduleName, 'Workspace', `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, 'root', `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, 'root', `${moduleName.replace(/_/g, '-')}.tsx`),
          path.join(this.workspaceDir, projectId, 'root', `${moduleName.replace(/-/g, '_')}.tsx`),
          path.join(this.workspaceDir, projectId, 'root', 'modules', moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, 'root', 'assemblies', moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, 'modules', moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, 'assemblies', moduleName, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, `${moduleName}.tsx`),
          path.join(this.workspaceDir, projectId, `${moduleName.replace(/_/g, '-')}.tsx`),
          path.join(this.workspaceDir, projectId, `${moduleName.replace(/-/g, '_')}.tsx`)
        ];

        let mainFilePath: string | null = null;
        for (const candidate of candidateMainFiles) {
          if (existsSync(candidate)) {
            mainFilePath = candidate;
            break;
          }
        }

        if (!mainFilePath) {
          return res.status(404).send({ error: `Main circuit file not found for module ${moduleName}` });
        }

        const fsMap: Record<string, string> = {};

        // Read main circuit file
        try {
          let mainContent = await fs.readFile(mainFilePath, 'utf-8');

          // Extract the exported component name (e.g., export const BmsMonitorModule)
          const exportMatch = mainContent.match(/export\s+const\s+(\w+)\s*=/);
          if (exportMatch && !mainContent.includes('circuit.add')) {
            const componentName = exportMatch[1];
            console.log(`[VHLWebUI] Appending circuit.add(<${componentName} />) to ${moduleName}.tsx`);
            mainContent += `\n\ncircuit.add(<${componentName} />)\n`;
          }

          fsMap[`${moduleName}.tsx`] = mainContent;
        } catch (err: any) {
          console.error(`[VHLWebUI] Failed to read main circuit file at ${mainFilePath}:`, err);
          return res.status(404).send({ error: `Main circuit file not found: ${err.message}` });
        }

        // Standardized imports directory: check module/assembly imports first, fallback to root central imports
        const projectRoot = this.workspaceManager.project_root ||
          (path.isAbsolute(projectId) ? projectId : path.join(this.workspaceDir, projectId));
        const moduleImportsDir = path.join(path.dirname(mainFilePath), 'imports');
        const centralImportsDir = path.join(projectRoot, 'root', 'imports');
        const importsDir = existsSync(moduleImportsDir)
          ? moduleImportsDir
          : existsSync(centralImportsDir)
            ? centralImportsDir
            : null;

        if (importsDir) {
          try {
            const files = await fs.readdir(importsDir);
            for (const file of files) {
              const filePath = path.join(importsDir, file);
              const stat = await fs.stat(filePath);
              if (stat.isFile() && (file.endsWith('.tsx') || file.endsWith('.ts'))) {
                const content = await fs.readFile(filePath, 'utf-8');
                fsMap[`./imports/${file}`] = content;
                fsMap[`imports/${file}`] = content;
              }
            }
          } catch (err: any) {
            console.warn(`[VHLWebUI] Imports directory error in ${importsDir}: ${err.message}`);
          }
        }

        // Load all project submodules and their local imports into fsMap
        // for top-level assemblies and inter-module composition
        const candidateModulesDirs = [
          path.join(projectRoot, 'root', 'modules'),
          path.join(projectRoot, 'modules'),
          path.join(wt, 'modules')
        ];

        for (const modsDir of candidateModulesDirs) {
          if (!existsSync(modsDir)) continue;
          try {
            const modEntries = await fs.readdir(modsDir, { withFileTypes: true });
            for (const entry of modEntries) {
              if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
              const subModName = entry.name;
              const subModFile = path.join(modsDir, subModName, `${subModName}.tsx`);
              if (existsSync(subModFile)) {
                const subModContent = await fs.readFile(subModFile, 'utf-8');

                // Map across all standardized and legacy import specifier patterns.
                // NOTE: Every fsMap key MUST end in a valid extension (.tsx / .ts).
                // Extensionless imports are resolved by @tscircuit/eval by probing available extensions.
                // Adding an extensionless key to fsMap causes runframe to fail with "Unsupported file extension".
                const aliasKeys = [
                  `modules/${subModName}/${subModName}.tsx`,
                  `./modules/${subModName}/${subModName}.tsx`,
                  `../../modules/${subModName}/${subModName}.tsx`,
                  `${subModName}/Workspace/${subModName}.tsx`,
                  `./${subModName}/Workspace/${subModName}.tsx`,
                  `../../${subModName}/Workspace/${subModName}.tsx`,
                  `${subModName}/${subModName}.tsx`,
                  `./${subModName}/${subModName}.tsx`,
                  `${subModName}.tsx`,
                  `./${subModName}.tsx`
                ];

                for (const k of aliasKeys) {
                  if (!fsMap[k]) {
                    fsMap[k] = subModContent;
                  }
                }

                // Also map submodule-level imports into subfolder imports namespaces
                const subModImportsDir = path.join(modsDir, subModName, 'imports');
                if (existsSync(subModImportsDir)) {
                  try {
                    const importFiles = await fs.readdir(subModImportsDir);
                    for (const f of importFiles) {
                      if (f.endsWith('.tsx') || f.endsWith('.ts')) {
                        const impContent = await fs.readFile(path.join(subModImportsDir, f), 'utf-8');
                        fsMap[`./imports/${f}`] = impContent;
                        fsMap[`imports/${f}`] = impContent;
                        fsMap[`modules/${subModName}/imports/${f}`] = impContent;
                        fsMap[`./modules/${subModName}/imports/${f}`] = impContent;
                        fsMap[`${subModName}/Workspace/imports/${f}`] = impContent;
                        fsMap[`./${subModName}/Workspace/imports/${f}`] = impContent;
                        fsMap[`${subModName}/imports/${f}`] = impContent;
                        fsMap[`./${subModName}/imports/${f}`] = impContent;
                      }
                    }
                  } catch {}
                }
              }
            }
          } catch {}
        }
        res.status(200).send(fsMap);
      } catch (err: any) {
        console.error(`[VHLWebUI] Error preparing fsMap:`, err);
        res.status(500).send({ error: err.message });
      }
    };

    app.get('/api/projects/:projectId/modules/:moduleName/circuit', async (req, res) => {
      await handleCircuitRequest(req.params.projectId, req.params.moduleName, res);
    });

    app.get(/^\/api\/projects\/(.+)\/modules\/([^\/]+)\/circuit$/, async (req, res) => {
      await handleCircuitRequest(req.params[0], req.params[1], res);
    });

    app.get('/api/dashboard', async (req, res) => {
      try {
        const support_dirs = [".sync_scratch", ".zip_temp", "lib", "node_modules", ".tmp", "circuits", "eval_results", "logs"];
        const entries = await fs.readdir(this.workspaceDir, { withFileTypes: true });
        const projects = entries
          .filter(d => (d.isDirectory() || d.isSymbolicLink()) && !support_dirs.includes(d.name) && !d.name.startsWith('.'))
          .map(d => ({
            id: d.name,
            name: d.name,
            modules: 0, // Could be updated by reading their state.db
            lastOpened: 'Recently',
            progress: 0,
            status: 'Available',
            isValid: true
          }));

        // For each project, validate and try to get more info from its state.db
        for (const project of projects) {
          let projectPath = path.join(this.workspaceDir, project.id);
          projectPath = await fs.realpath(projectPath).catch(() => projectPath);
          const validation = await isValidVhlProject(projectPath, project.id);
          project.isValid = validation.valid;
          if (!validation.valid) {
            project.status = 'Invalid';
            continue;
          }

          project.status = 'Available';
          let dbPath = path.join(projectPath, '.vhl', 'state.db');
          if (!existsSync(dbPath)) {
            const hasGit = existsSync(path.join(projectPath, ".git")) || existsSync(path.join(projectPath, "root", ".git"));
            if (hasGit && project.isValid) {
              try {
                await this.workspaceManager.generateStateDbForProject(projectPath);
              } catch (e: any) {}
            }
          }

          try {
            const db = await open({
              filename: dbPath,
              driver: sqlite3.Database
            });
            const modules = await db.all('SELECT module_name FROM project_modules');
            project.modules = modules.length;

            const lastOp = await db.get('SELECT timestamp FROM semantic_operations ORDER BY timestamp DESC LIMIT 1');
            if (lastOp) {
              project.lastOpened = new Date(lastOp.timestamp).toLocaleDateString();
            }

            const synthesisStatus = await db.get("SELECT setting_value FROM project_settings WHERE setting_key LIKE '%.is_synthesis_completed'");
            if (synthesisStatus && synthesisStatus.setting_value === 'true') {
              project.progress = 100;
              project.status = 'Complete';
            } else if (modules.length > 0) {
              project.status = 'In Progress';
            }
            await db.close();
          } catch (e) {
            // Ignore if db doesn't exist yet
          }
        }

        res.status(200).send({
          recentProjects: projects,
          heroActions: [
            { id: 'create-project', title: 'Create New Project', description: 'Start a new mission from scratch', cta: 'Create Project', variant: 'primary' },
            { id: 'load-project', title: 'Load Existing Project', description: 'Open a saved workspace or restore from archive', cta: 'Load Project', variant: 'secondary' },
          ],
          templates: [
            { id: 'template-bms', name: 'Battery Management System', description: 'Complete BMS reference design with protection and monitoring', modules: 5 },
            { id: 'template-power', name: 'Power Supply', description: 'AC-DC / DC-DC power supply designs', modules: 3 },
          ],
          navItems: [
            { id: 'home', label: 'Home', icon: '🏠', active: true },
            { id: 'presentation', label: 'Presentation', icon: '📽️' },
            { id: 'mission-dashboard', label: 'Missions', icon: '📊' },
            { id: 'workspace', label: 'Workspace', icon: '🗂️', badge: projectContext.project_id ? 'Active' : undefined },
          ],
          missionFeed: []
        });
      } catch (err: any) {
        res.status(500).send({ error: err.message });
      }
    });

    app.get('/api/agents/:agentId/messages', async (req, res) => {
      try {
        const rawAgentId = (Array.isArray(req.params.agentId) ? req.params.agentId[0] : req.params.agentId) as string;
        const lastDot = rawAgentId.lastIndexOf('.');
        const clusterId = lastDot !== -1 ? rawAgentId.substring(0, lastDot) : 'root';
        const agentName = lastDot !== -1 ? rawAgentId.substring(lastDot + 1) : rawAgentId;

        let cluster = this.clusterSupervisor.getCluster(clusterId);
        if (!cluster) {
          const allClusters = this.clusterSupervisor.getClusters();
          cluster = allClusters.find(c =>
            c.clusterId.toLowerCase() === clusterId.toLowerCase() ||
            c.clusterId.endsWith(`_${clusterId}`)
          );
        }

        // If not registered or not running, try resolving from worktrees and auto-attach
        const currentWorktrees = getProjectState().worktrees || this.workspaceManager.worktrees || {};
        const wtPath = cluster?.worktreePath || currentWorktrees[clusterId] || (clusterId === 'root' ? currentWorktrees['root'] : null);
        if (wtPath && (!cluster || cluster.status !== 'running')) {
          const active = await this.clusterSupervisor.getActiveMeshClusterInfo(wtPath);
          if (active) {
            await this.clusterSupervisor.startCluster(cluster?.clusterId || clusterId, wtPath, active.port);
            cluster = this.clusterSupervisor.getCluster(clusterId) || cluster;
          }
        }

        if (!cluster || cluster.status !== 'running') {
          return res.status(200).send({ messages: [] });
        }

        const clusterUrl = cluster.url || `http://127.0.0.1:${cluster.port}`;
        const wsParam = cluster.worktreePath ? `&workspace_path=${encodeURIComponent(cluster.worktreePath)}` : '';
        const historyUrl = `${clusterUrl}/agent/conversations/history?agent_name=${encodeURIComponent(agentName)}${wsParam}`;

        try {
          const response = await fetch(historyUrl, { signal: AbortSignal.timeout(2000) });
          if (!response.ok) {
            return res.status(200).send({ messages: [] });
          }

          const history = await response.json();
          if (!Array.isArray(history)) {
            return res.status(200).send({ messages: [] });
          }

          const messages = history.map((item: any, idx: number) => {
            const textContent = item.text || (Array.isArray(item.thinking) && item.thinking.length > 0 ? item.thinking.join('\n\n') : '') || '';
            return {
              id: `msg-${idx}`,
              sender: item.role === 'user' ? 'HIL' : agentName,
              payload: { text: textContent },
              timestamp: item.timestamp || new Date().toISOString()
            };
          });

          return res.status(200).send({ messages });
        } catch {
          // Cluster offline or connection refused; cleanly return empty messages
          return res.status(200).send({ messages: [] });
        }
      } catch (err: any) {
        res.status(200).send({ messages: [] });
      }
    });

    app.post('/api/agents/:agentId/send', async (req, res) => {
      try {
        const rawAgentId = (Array.isArray(req.params.agentId) ? req.params.agentId[0] : req.params.agentId) as string;
        const lastDot = rawAgentId.lastIndexOf('.');
        const clusterId = lastDot !== -1 ? rawAgentId.substring(0, lastDot) : 'root';
        const agentName = lastDot !== -1 ? rawAgentId.substring(lastDot + 1) : rawAgentId;

        let cluster = this.clusterSupervisor.getCluster(clusterId);
        if (!cluster) {
          const allClusters = this.clusterSupervisor.getClusters();
          cluster = allClusters.find(c =>
            c.clusterId.toLowerCase() === clusterId.toLowerCase() ||
            c.clusterId.endsWith(`_${clusterId}`)
          );
        }

        // Auto-start or auto-attach if stopped or uninitialized
        const currentWorktrees = getProjectState().worktrees || this.workspaceManager.worktrees || {};
        const wtPath = cluster?.worktreePath || currentWorktrees[clusterId] || (clusterId === 'root' ? currentWorktrees['root'] : null);
        if (wtPath && (!cluster || cluster.status !== 'running')) {
          const instance = await this.clusterSupervisor.startCluster(cluster?.clusterId || clusterId, wtPath, cluster?.port);
          cluster = this.clusterSupervisor.getCluster(clusterId) || instance;
        }

        if (!cluster) {
          return res.status(404).send({ error: `Cluster not found for '${clusterId}'` });
        }

        if (cluster.status !== 'running') {
          return res.status(503).send({ error: `MESH cluster '${clusterId}' is not running (status: ${cluster.status})` });
        }

        const messageText = req.body.text || req.body.message || '';
        const filePath = req.body.file_path || null;

        const payloadObj: Record<string, any> = { text: messageText };
        if (filePath) {
          payloadObj.file_path = filePath;
        }

        const clusterUrl = cluster.url || `http://127.0.0.1:${cluster.port}`;
        console.log(`[VHLWebUI] Forwarding message to MESH ${clusterUrl}/agent/message for agent '${agentName}' in cluster '${clusterId}'`);
        const forwardResp = await fetch(`${clusterUrl}/agent/message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agent_name: agentName,
            message_type: 'MESSAGE',
            payload: payloadObj
          })
        });

        if (!forwardResp.ok) {
          const errorText = await forwardResp.text();
          return res.status(forwardResp.status).send({ error: `MESH cluster returned ${forwardResp.status}: ${errorText}` });
        }

        const forwardData = await forwardResp.json();
        if (forwardData.error) {
          console.error(`[VHLWebUI] MESH agent error for ${agentName}:`, forwardData.error);
          return res.status(400).send({ error: `MESH agent error: ${forwardData.error}` });
        }

        res.status(200).send({
          status: 'Message sent',
          message_id: forwardData.message_id || forwardData.id || `msg-${Date.now()}`
        });
      } catch (err: any) {
        console.error(`[VHLWebUI] Error sending message to ${req.params.agentId}:`, err);
        res.status(500).send({ error: err.message });
      }
    });


    app.get('/api/project-state', async (req, res) => {
      const state: any = { ...getProjectState() };

      // Supply frontend-expected compatibility fields for ProjectStateView.tsx
      state.backend_status = state.backend_status || (state.project_id ? 'initialized' : 'Offline');
      state.runtime_status = state.runtime_status || (state.project_id ? 'initialized' : 'Offline');
      state.workspace_root = state.workspace_root || state.project_root_dir || state.project_root || this.workspaceDir;
      state.is_synthesizable = state.synthesis_status?.is_synthesizable ?? true;
      state.is_synthesis_completed = state.synthesis_status?.is_synthesis_completed ?? false;

      // If project is loaded, try to fetch recent artifacts from DB
      if (state.project_id && state.project_root_dir) {
        let dbPath = path.join(state.project_root_dir, '.vhl', 'state.db');
        if (!existsSync(dbPath)) {
          const hasGit = existsSync(path.join(state.project_root_dir, ".git")) || existsSync(path.join(state.project_root_dir, "root", ".git"));
          if (hasGit) {
            try {
              await this.workspaceManager.generateStateDbForProject(state.project_root_dir);
            } catch (e: any) {}
          }
        }
        try {
          await fs.access(dbPath);
          const db = await open({
            filename: dbPath,
            driver: sqlite3.Database
          });
          const artifacts = await db.all(`
                        SELECT 
                            sn.id as snapshot_id,
                            sn.git_commit_hash,
                            sn.module_name,
                            sn.timestamp as snapshot_timestamp,
                            so.op_name,
                            so.author,
                            so.status,
                            so.payload
                        FROM artifact_snapshots sn
                        LEFT JOIN semantic_operations so ON sn.id = so.artifact_ref_id
                        ORDER BY sn.timestamp DESC
                        LIMIT 10
                    `);
          state.artifacts = artifacts;

          const completedSetting = await db.get(
            "SELECT setting_value FROM project_settings WHERE setting_key LIKE '%.is_synthesis_completed' AND setting_value = 'true'"
          );
          if (completedSetting) {
            state.is_synthesis_completed = true;
            if (state.synthesis_status) {
              state.synthesis_status.is_synthesis_completed = true;
            }
          }

          await db.close();
        } catch (err) {
          console.warn(`[VHLWebUI] Could not fetch artifacts from DB: ${err}`);
        }
      }
      res.status(200).send(state);
    });


    app.post('/api/trigger-workflow', (req, res) => {
      res.status(200).send({ status: 'Workflow 1 triggered' });
    });

    app.post('/api/create-project', upload.single('file'), async (req, res) => {
      const { project_name, git_url } = req.body;
      const filePath = req.file ? req.file.path : null;

      if (!project_name && !git_url) {
        return res.status(400).send({ error: 'Missing project_name or git_url in request body' });
      }

      const targetProjectName = project_name || (git_url ? path.basename(git_url.replace(/\/+$/, ''), '.git') : 'vhl_project');

      console.log(`[VHLWebUI] Creating/Cloning project ${targetProjectName} (git_url: ${git_url || 'none'}, zip: ${filePath || 'none'})`);
      try {
        let projectRoot: string;
        if (git_url) {
          projectRoot = await this.workspaceManager.cloneProject(git_url, targetProjectName);
        } else {
          projectRoot = await this.workspaceManager.createProject(targetProjectName, filePath || undefined);
        }

        const worktrees = await this.workspaceManager.setupWorktrees(targetProjectName);
        const info = await this.workspaceManager.getWorkspaceInfo(targetProjectName);

        setProjectState({
          ...projectContext,
          project_id: targetProjectName,
          project_name: targetProjectName,
          project_root: projectRoot,
          project_root_dir: projectRoot,
          worktrees: info.worktrees,
          synthesis_status: {
            is_synthesizable: true,
            is_synthesis_completed: false
          }
        });

        res.status(200).send({
          status: 'Project created successfully',
          project_id: targetProjectName,
          project_root: projectRoot,
          zip_path: filePath
        });
      } catch (err: any) {
        console.error(`[VHLWebUI] Error creating project ${targetProjectName}:`, err);
        res.status(500).send({ error: `Failed to create project: ${err.message}` });
      }
    });

    app.post('/api/clone-project', async (req, res) => {
      const { git_url, project_name } = req.body;
      if (!git_url) {
        return res.status(400).send({ error: 'Missing git_url in request body' });
      }

      console.log(`[VHLWebUI] Cloning project from ${git_url} (name: ${project_name || 'auto'})`);
      try {
        const projectRoot = await this.workspaceManager.cloneProject(git_url, project_name);
        const resolvedProjId = path.basename(projectRoot);
        const worktrees = await this.workspaceManager.setupWorktrees(resolvedProjId);
        const info = await this.workspaceManager.getWorkspaceInfo(resolvedProjId);

        await this.clusterSupervisor.generateClusterRoster(resolvedProjId, projectRoot, worktrees);
        const startedClusters = await this.clusterSupervisor.startAllClusters();

        setProjectState({
          ...projectContext,
          project_id: resolvedProjId,
          project_name: resolvedProjId,
          project_root: projectRoot,
          project_root_dir: projectRoot,
          worktrees,
          synthesis_status: {
            is_synthesizable: true,
            is_synthesis_completed: false
          }
        });

        res.status(200).send({
          status: 'Project cloned successfully',
          project_id: resolvedProjId,
          project_root: projectRoot,
          workspace_info: info,
          startedClusters
        });
      } catch (err: any) {
        console.error(`[VHLWebUI] Error cloning project from ${git_url}:`, err);
        res.status(500).send({ error: `Failed to clone project: ${err.message}` });
      }
    });

    app.post('/api/load-project', async (req, res) => {
      const { project_id } = req.body;
      if (!project_id) {
        return res.status(400).send({ error: "Missing project_id in request body" });
      }
      console.log(`[VHLWebUI] Loading project ${project_id}`);

      let projectPath = path.isAbsolute(project_id)
        ? project_id
        : (this.workspaceManager.project_root && path.basename(this.workspaceManager.project_root) === project_id)
          ? this.workspaceManager.project_root
          : path.join(this.workspaceDir, project_id);

      if (!existsSync(projectPath)) {
        return res.status(404).send({ error: `Project directory not found: ${project_id}` });
      }

      projectPath = await fs.realpath(projectPath).catch(() => projectPath);

      const validation = await isValidVhlProject(projectPath, path.basename(projectPath));
      if (!validation.valid) {
        return res.status(400).send({
          error: "Directory is not a valid VHL User Project",
          reason: validation.reason
        });
      }

      try {
        const projectRoot = await this.workspaceManager.loadProject(projectPath);
        const worktrees = await this.workspaceManager.setupWorktrees(projectPath);
        const info = await this.workspaceManager.getWorkspaceInfo(projectPath);

        await this.clusterSupervisor.generateClusterRoster(project_id, projectRoot, worktrees);
        const startedClusters = await this.clusterSupervisor.startAllClusters();

        const resolvedProjId = path.basename(projectPath);
        setProjectState({
          ...projectContext,
          project_id: resolvedProjId,
          project_name: resolvedProjId,
          project_root: projectRoot,
          project_root_dir: projectRoot,
          worktrees,
          synthesis_status: {
            is_synthesizable: true,
            is_synthesis_completed: false
          }
        });

        res.status(200).send({
          status: 'Project loaded successfully',
          project_id: resolvedProjId,
          project_root: projectRoot,
          workspace_info: info,
          startedClusters
        });
      } catch (err: any) {
        console.error(`[VHLWebUI] Error loading project ${project_id}:`, err);
        res.status(500).send({ error: `Failed to load project: ${err.message}` });
      }
    });

    app.get('/api/clusters', async (req, res) => {
      const clusters = await this.clusterSupervisor.refreshClusters();
      res.status(200).send({ clusters });
    });

    app.post('/api/clusters/start-all', async (req, res) => {
      try {
        const clusters = await this.clusterSupervisor.startAllClusters();
        res.status(200).send({ status: 'All clusters started', clusters });
      } catch (err: any) {
        res.status(500).send({ error: `Failed to start all clusters: ${err.message}` });
      }
    });

    app.post('/api/clusters/:id/start', async (req, res) => {
      const clusterId = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
      const currentWorktrees = getProjectState().worktrees || {};
      const worktreePath = currentWorktrees[clusterId] || (clusterId === 'root' ? (currentWorktrees['root'] || (getProjectState().project_root_dir ? path.join(getProjectState().project_root_dir!, 'root') : null)) : null);

      if (!worktreePath) {
        return res.status(404).send({ error: `Cluster worktree not found for '${clusterId}'` });
      }

      try {
        const instance = await this.clusterSupervisor.startCluster(clusterId, worktreePath);
        res.status(200).send({ status: 'Cluster started', cluster: instance });
      } catch (err: any) {
        res.status(500).send({ error: `Failed to start cluster: ${err.message}` });
      }
    });

    app.post('/api/clusters/:id/stop', async (req, res) => {
      const clusterId = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id) as string;
      try {
        await this.clusterSupervisor.stopCluster(clusterId);
        res.status(200).send({ status: 'Cluster stopped', clusterId });
      } catch (err: any) {
        res.status(500).send({ error: `Failed to stop cluster: ${err.message}` });
      }
    });

    app.post('/api/vhl-editor/rpc', async (req, res) => {
      const { action, params } = req.body;
      try {
        let result;
        switch (action) {
          case 'fs.readDirectory':
            result = await this.fileSystemProvider.readDirectory(params.targetPath);
            break;
          case 'fs.readFile':
            const content = await this.fileSystemProvider.readFile(params.targetPath);
            result = { content };
            break;
          case 'fs.writeFile':
            await this.fileSystemProvider.writeFile(params.targetPath, params.content);
            result = null;
            break;
          default:
            throw new Error('Unknown action');
        }
        res.status(200).send({ success: true, data: result });
      } catch (err: any) {
        res.status(500).send({ success: false, error: err.message });
      }
    });

    this.apiServer = app.listen(this.API_PORT, () => {
      const addr = this.apiServer?.address();
      if (addr && typeof addr !== 'string') {
        this.actualApiPort = addr.port;
      } else {
        this.actualApiPort = this.API_PORT;
      }
      console.log(`[VHLWebUI] API server listening on ${this.actualApiPort}`);
      this.readyResolver();
    });
  }

  public async startDevServer(projectPath: string, entryFile: string = ".", circuitName: string | null = null): Promise<void> {
    const previousLock = this.devServerLock;
    let resolveLock: () => void;
    this.devServerLock = new Promise((resolve) => { resolveLock = resolve; });

    await previousLock;

    try {
      if (this.devServerProcess && this.currentDevServerPath === projectPath && this.currentEntryFile === entryFile) {
        console.log(`[VHLWebUI] Dev server already running for ${projectPath} with ${entryFile}`);
        return;
      }
      // --- NEW: Check explicit entryFile existence and fallback to "." if missing ---
      if (entryFile !== ".") {
        const fullProjectPath = path.isAbsolute(projectPath) ? projectPath : path.join(this.workspaceDir, projectPath);
        const fullEntryPath = path.resolve(fullProjectPath, entryFile);

        try {
          await fs.stat(fullEntryPath);
        } catch (err) {
          console.warn(`[VHLWebUI] Specified entryFile "${entryFile}" not found at ${fullEntryPath}. Defaulting to "."`);
          entryFile = ".";
        }
      }
      // -----------------------------------------------------------------------------
      if (this.devServerProcess) {
        console.log("[VHLWebUI] Stopping existing dev server...");
        const processToKill = this.devServerProcess;
        this.devServerProcess = null;

        const exitPromise = new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            console.warn("[VHLWebUI] Dev server kill timeout, forcing SIGKILL");
            processToKill.kill("SIGKILL");
            resolve();
          }, 5000);

          processToKill.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        });

        processToKill.kill();
        await exitPromise;
        this.currentDevServerPath = null;
        this.currentEntryFile = null;
      }

      console.log(`[VHLWebUI] Starting tsci dev in ${projectPath} with entry ${entryFile}`);
      this.currentDevServerPath = projectPath;
      this.currentEntryFile = entryFile;

      const env: NodeJS.ProcessEnv = {
        ...process.env
      };
      if (process.env.RUNFRAME_STANDALONE_FILE_PATH) {
        env.RUNFRAME_STANDALONE_FILE_PATH = process.env.RUNFRAME_STANDALONE_FILE_PATH;
      } else if (existsSync("/app/runframe/standalone.min.js")) {
        env.RUNFRAME_STANDALONE_FILE_PATH = "/app/runframe/standalone.min.js";
      } else {
        delete env.RUNFRAME_STANDALONE_FILE_PATH;
      }

      this.devServerProcess = spawn("tsci", ["dev", entryFile, "--port", this.TSC_DEV_PORT.toString()], {
        cwd: projectPath,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      await new Promise<void>((resolve, reject) => {
        let outputBuffer = "";
        let isReady = false;

        const checkReady = async (chunk: string) => {
          if (isReady) return;
          outputBuffer += chunk;
          process.stdout.write(`[tsci dev] ${chunk}`);

          const readyPattern = /@tscircuit\/cli@.*ready in.*Local:.*http:\/\/localhost:(\d+)/s;
          const match = outputBuffer.match(readyPattern);
          const isWatching = outputBuffer.includes("Watching") && outputBuffer.includes("for changes");

          if (match && match[1] === this.TSC_DEV_PORT.toString() && isWatching) {
            isReady = true;
            console.log("\n[VHLWebUI] Dev server ready event detected: ", projectPath);

            const fullPath = path.isAbsolute(projectPath) ? projectPath : path.join(this.workspaceDir, projectPath);
            const relativePath = path.relative(this.workspaceDir, fullPath);
            const finalEntryFile = circuitName ? `${circuitName}.tsx` : (entryFile !== "." ? entryFile : "index.circuit.tsx");
            const targetFile = relativePath === "" ? "" : path.join(relativePath, finalEntryFile);
            const reloadUrl = `/${targetFile ? `#file=${encodeURIComponent(targetFile)}` : ""}`;

            resolve();
          }
        };

        this.devServerProcess!.stdout?.on('data', (data) => checkReady(data.toString()));

        this.devServerProcess!.stderr?.on('data', (data) => {
          process.stderr.write(`[tsci dev error] ${data.toString()}`);
        });

        this.devServerProcess!.on('exit', (code) => {
          if (this.currentDevServerPath === projectPath) {
            this.devServerProcess = null;
          }
          if (!isReady) {
            reject(new Error(`Dev server exited with code ${code} before becoming ready`));
          }
        });

        this.devServerProcess!.on('error', (err) => {
          if (this.currentDevServerPath === projectPath) {
            this.devServerProcess = null;
          }
          if (!isReady) {
            reject(err);
          }
        });

        setTimeout(() => {
          if (!isReady) {
            reject(new Error("Dev server timed out waiting for readiness (60s)"));
          }
        }, 60000);
      });

    } catch (error: any) {
      console.error(`[VHLWebUI] Error starting tsci dev: ${error.message}`);
      throw error;
    } finally {
      resolveLock!();
    }
  }

  public async stop() {
    this.isStopped = true;
    if (this.clusterSupervisor) {
      await this.clusterSupervisor.stopAllClusters().catch(() => { });
    }
    if (this.devServerProcess) {
      this.devServerProcess.kill();
      this.devServerProcess = null;
    }
    if (this.apiServer) {
      await new Promise<void>((resolve) => {
        this.apiServer!.close(() => resolve());
      });
      this.apiServer = null;
    }
  }
}
