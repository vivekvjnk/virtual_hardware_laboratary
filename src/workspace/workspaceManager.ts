import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import { open, Database } from "sqlite";
import { PROJECT_ROOT } from "../config/paths.js";
import { scaffoldModuleCluster, scaffoldRootCluster } from "./clusterScaffolding.js";

export interface WorkspaceInfo {
    project_id: string | null;
    project_root: string | null;
    workspace_root: string;
    stable_worktree: string | null;
    worktrees: Record<string, string>;
    modules: string[];
    artifacts: any[];
    recent_operations: any[];
}

export class VHLWorkspaceManager {
    public project_id: string | null = null;
    public stable_worktree: string | null = null;
    public worktrees: Record<string, string> = {};
    public project_modules: string[] = [];
    public circuit_name: Record<string, string> = {};

    private db: Database | null = null;
    private currentDbPath: string | null = null;

    constructor(public project_root: string | null = null) {
        if (this.project_root) {
            this.project_id = path.basename(this.project_root);
            this.stable_worktree = path.join(this.project_root, "root");
            this.worktrees["root"] = this.stable_worktree;
        }
    }

    /**
     * Executes a git command safely in the specified cwd using spawnSync
     */
    private runGit(args: string[], cwd?: string, ignoreError: boolean = false): string {
        const targetDir = cwd || this.stable_worktree || this.project_root;
        if (!targetDir) {
            if (!ignoreError) throw new Error("Git command failed: no target directory available");
            return "";
        }
        const res = spawnSync("git", args, {
            cwd: targetDir,
            encoding: "utf-8"
        });

        if (res.error) {
            if (!ignoreError) throw res.error;
            return "";
        }

        if (res.status !== 0) {
            if (!ignoreError) {
                const errMsg = (res.stderr || res.stdout || "").trim();
                throw new Error(`Git command failed [git ${args.join(" ")}] in ${targetDir}: ${errMsg}`);
            }
            return "";
        }

        return (res.stdout || "").trim();
    }

    /**
     * Ensures git user identity is configured in repo to allow clean commits
     */
    private ensureGitConfig(cwd: string) {
        try {
            const name = this.runGit(["config", "user.name"], cwd, true);
            if (!name) {
                this.runGit(["config", "user.name", "VHL Workspace Manager"], cwd, true);
                this.runGit(["config", "user.email", "vhl@virtuallabs.ai"], cwd, true);
            }
        } catch {
            // Ignore config errors
        }
    }

    /**
     * Initializes authoritative SQLite schema
     */
    private async initSchema(db: Database): Promise<void> {
        await db.exec(`
            CREATE TABLE IF NOT EXISTS artifact_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                git_commit_hash TEXT NOT NULL,
                parent_commit_hash TEXT,
                module_name TEXT NOT NULL,
                timestamp DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS artifact_changes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                snapshot_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                change_type TEXT NOT NULL,
                FOREIGN KEY (snapshot_id) REFERENCES artifact_snapshots(id)
            );
            CREATE TABLE IF NOT EXISTS semantic_operations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                artifact_ref_id INTEGER NOT NULL,
                op_name TEXT NOT NULL,
                author TEXT NOT NULL,
                status TEXT NOT NULL,
                payload TEXT,
                timestamp DATETIME NOT NULL,
                FOREIGN KEY (artifact_ref_id) REFERENCES artifact_snapshots(id)
            );
            CREATE TABLE IF NOT EXISTS project_settings (
                setting_key TEXT PRIMARY KEY,
                setting_value TEXT,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS project_modules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module_name TEXT UNIQUE NOT NULL,
                module_type TEXT,
                rel_path TEXT NOT NULL,
                description TEXT,
                status TEXT DEFAULT 'ACTIVE',
                created_at DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS module_resources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module_id INTEGER NOT NULL,
                resource_name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                resource_type TEXT NOT NULL,
                description TEXT,
                checksum TEXT,
                FOREIGN KEY (module_id) REFERENCES project_modules(id)
            );
        `);
    }

    /**
     * Retrieves or initializes open SQLite connection
     */
    private async getDatabase(dbPath: string): Promise<Database> {
        if (this.db && this.currentDbPath === dbPath) {
            return this.db;
        }

        if (this.db) {
            try {
                await this.db.close();
            } catch {}
            this.db = null;
        }

        const parentDir = path.dirname(dbPath);
        if (!existsSync(parentDir)) {
            await fs.mkdir(parentDir, { recursive: true });
        }

        this.db = await open({
            filename: dbPath,
            driver: sqlite3.Database
        });
        this.currentDbPath = dbPath;
        await this.initSchema(this.db);
        return this.db;
    }

    private getResolvedDbPath(): string {
        if (this.currentDbPath && existsSync(this.currentDbPath)) {
            return this.currentDbPath;
        }
        if (this.project_root) {
            return path.join(this.project_root, ".vhl", "state.db");
        }
        return ".vhl/state.db";
    }

    /**
     * Clones a remote repository as a bare repo user project workspace and materializes worktrees
     */
    async cloneProject(gitUrl: string, targetProjectDir?: string): Promise<string> {
        let projectRoot = targetProjectDir;
        if (!projectRoot) {
            const cleanUrl = gitUrl.replace(/\/+$/, "");
            const baseName = path.basename(cleanUrl);
            const name = baseName.endsWith(".git") ? baseName.slice(0, -4) : baseName;
            projectRoot = path.resolve(this.project_root || ".", name);
        } else if (!path.isAbsolute(projectRoot)) {
            projectRoot = path.resolve(this.project_root || ".", projectRoot);
        }

        if (existsSync(projectRoot)) {
            if (existsSync(path.join(projectRoot, ".git"))) {
                console.log(`[VHLWorkspaceManager] Project directory already exists at ${projectRoot}, loading existing project.`);
                await this.loadProject(projectRoot);
                return projectRoot;
            }
            throw new Error(`Directory already exists at ${projectRoot} and is not a git repository.`);
        }

        await fs.mkdir(projectRoot, { recursive: true });
        const gitDir = path.join(projectRoot, ".git");

        console.log(`[VHLWorkspaceManager] Cloning bare repository from ${gitUrl} into ${gitDir}...`);
        const cloneRes = spawnSync("git", ["clone", "--bare", gitUrl, gitDir], {
            encoding: "utf-8"
        });
        if (cloneRes.status !== 0) {
            await fs.rm(projectRoot, { recursive: true, force: true }).catch(() => {});
            throw new Error(`Git clone failed: ${cloneRes.stderr || cloneRes.stdout}`);
        }

        // Configure remote tracking refspec so all remote branches are tracked
        spawnSync("git", ["-C", projectRoot, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], { encoding: "utf-8" });
        spawnSync("git", ["-C", projectRoot, "fetch", "origin"], { encoding: "utf-8" });
        this.ensureGitConfig(projectRoot);

        // Determine default branch for root worktree
        let defaultBranch = "master";
        try {
            const symRef = spawnSync("git", ["-C", projectRoot, "symbolic-ref", "refs/remotes/origin/HEAD"], { encoding: "utf-8" });
            if (symRef.status === 0 && symRef.stdout) {
                defaultBranch = symRef.stdout.trim().replace(/^refs\/remotes\/origin\//, "");
            } else {
                const branchOut = spawnSync("git", ["-C", projectRoot, "branch", "-r"], { encoding: "utf-8" });
                if (branchOut.stdout && branchOut.stdout.includes("origin/main") && !branchOut.stdout.includes("origin/master")) {
                    defaultBranch = "main";
                }
            }
        } catch {}

        // Add 'root' worktree
        const rootWorktree = path.join(projectRoot, "root");
        console.log(`[VHLWorkspaceManager] Materializing root worktree from branch '${defaultBranch}'...`);
        const wtAddRes = spawnSync("git", ["-C", projectRoot, "worktree", "add", rootWorktree, `origin/${defaultBranch}`], { encoding: "utf-8" });
        if (wtAddRes.status !== 0) {
            console.warn(`[VHLWorkspaceManager] Warning adding root worktree: ${wtAddRes.stderr}`);
        } else {
            spawnSync("git", ["-C", rootWorktree, "checkout", "-B", defaultBranch, `origin/${defaultBranch}`], { encoding: "utf-8" });
        }

        await this.loadProject(projectRoot);
        await this.setupWorktrees(projectRoot);
        return projectRoot;
    }

    /**
     * Loads an existing project from the workspace.
     * Resolves project root and stable 'root' worktree, discovers modules via standardized directories,
     * and auto-hydrates the SQLite state ledger.
     */
    async loadProject(projectId: string): Promise<string> {
        if (!projectId) {
            throw new Error("loadProject requires a project directory path");
        }
        let projectRoot = path.isAbsolute(projectId)
            ? projectId
            : this.project_root && existsSync(path.resolve(path.dirname(this.project_root), projectId))
                ? path.resolve(path.dirname(this.project_root), projectId)
                : path.resolve(projectId);
        if (!existsSync(projectRoot)) {
            throw new Error(`Project directory not found: ${projectRoot}`);
        }

        projectRoot = await fs.realpath(projectRoot).catch(() => projectRoot);

        this.project_root = projectRoot;
        this.project_id = path.basename(projectRoot);

        // In standard VHL bare-repo project, root assembly worktree is strictly "root"
        this.stable_worktree = path.join(this.project_root, "root");
        this.worktrees = { root: this.stable_worktree };
        this.project_modules = [];
        this.circuit_name = {};

        // Auto-hydrate or synchronize .vhl/state.db strictly from standardized directories
        const dbPath = path.join(this.project_root, ".vhl", "state.db");
        await this.generateStateDb(dbPath);

        return this.project_root;
    }

    /**
     * Reconstructs or synchronizes the authoritative SQLite state ledger for an arbitrary project directory
     */
    public async generateStateDbForProject(projectDir: string): Promise<void> {
        if (!projectDir || !path.isAbsolute(projectDir)) {
            throw new Error(`generateStateDbForProject requires an absolute projectDir path, received: ${projectDir}`);
        }
        if (!existsSync(projectDir)) {
            throw new Error(`Project directory not found: ${projectDir}`);
        }

        this.project_root = projectDir;
        this.project_id = path.basename(projectDir);
        this.stable_worktree = path.join(projectDir, "root");
        this.worktrees = { root: this.stable_worktree };

        const dbPath = path.join(projectDir, ".vhl", "state.db");
        await this.generateStateDb(dbPath);
    }

    /**
     * Generates or synchronizes the authoritative SQLite state ledger (.vhl/state.db)
     * strictly from standardized modules/ and assemblies/ directories.
     */
    public async generateStateDb(customDbPath?: string): Promise<void> {
        const projectRoot = this.project_root;
        if (!projectRoot) {
            throw new Error("Cannot generate state.db without an active project_root");
        }
        const dbPath = customDbPath || path.join(projectRoot, ".vhl", "state.db");
        const dbDir = path.dirname(dbPath);
        if (!existsSync(dbDir)) {
            await fs.mkdir(dbDir, { recursive: true });
        }

        const db = await this.getDatabase(dbPath);
        await this.initSchema(db);

        const discoveredModules = new Set<string>();
        const discoveredAssemblies = new Set<string>();
        const moduleRelPaths = new Map<string, string>();
        const assemblyRelPaths = new Map<string, string>();

        const ignoredNames = new Set([
            ".git", ".vhl", ".agents", ".claude", ".tscircuit", ".conversation",
            "node_modules", "dist", "root", "layout", "imports", "resources",
            "eval_results", "__snapshots__", "lib", ".tmp", ".sync_scratch", ".zip_temp"
        ]);

        // Discover strictly from standardized modules/ and assemblies/ directories
        const candidateSearchRoots = [projectRoot];
        const rootWorktree = path.join(projectRoot, "root");
        if (existsSync(rootWorktree) && rootWorktree !== projectRoot) {
            candidateSearchRoots.push(rootWorktree);
        }

        for (const base of candidateSearchRoots) {
            const modulesDir = path.join(base, "modules");
            if (existsSync(modulesDir)) {
                try {
                    const entries = readdirSync(modulesDir, { withFileTypes: true });
                    for (const entry of entries) {
                        if (entry.isDirectory() && !ignoredNames.has(entry.name) && !entry.name.startsWith(".")) {
                            discoveredModules.add(entry.name);
                            moduleRelPaths.set(entry.name, path.join("modules", entry.name));
                        }
                    }
                } catch {}
            }

            const assembliesDir = path.join(base, "assemblies");
            if (existsSync(assembliesDir)) {
                try {
                    const entries = readdirSync(assembliesDir, { withFileTypes: true });
                    for (const entry of entries) {
                        if (entry.isDirectory() && !ignoredNames.has(entry.name) && !entry.name.startsWith(".")) {
                            discoveredAssemblies.add(entry.name);
                            assemblyRelPaths.set(entry.name, path.join("assemblies", entry.name));
                        }
                    }
                } catch {}
            }
        }

        const now = new Date().toISOString();
        const tableInfo = await db.all("PRAGMA table_info(project_modules)");
        const hasRelPath = tableInfo.some(c => c.name === "rel_path");
        const hasModuleType = tableInfo.some(c => c.name === "module_type");
        const hasStatus = tableInfo.some(c => c.name === "status");
        const hasCreatedAt = tableInfo.some(c => c.name === "created_at");

        const settingsTableInfo = await db.all("PRAGMA table_info(project_settings)").catch(() => []);
        const hasUpdatedAt = settingsTableInfo.some(c => c.name === "updated_at");

        const upsertSetting = async (key: string, value: string) => {
            if (hasUpdatedAt) {
                await db.run(
                    `INSERT OR REPLACE INTO project_settings (setting_key, setting_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
                    [key, value]
                );
            } else {
                await db.run(
                    `INSERT OR REPLACE INTO project_settings (setting_key, setting_value) VALUES (?, ?)`,
                    [key, value]
                );
            }
        };

        // Reconcile project_modules and project_settings
        await db.run("BEGIN TRANSACTION");
        try {
            // Reconcile modules
            for (const mod of discoveredModules) {
                const relPath = moduleRelPaths.get(mod) || path.join("modules", mod);
                if (hasRelPath && hasModuleType && hasCreatedAt) {
                    await db.run(
                        `INSERT INTO project_modules (module_name, module_type, rel_path, description, status, created_at)
                         VALUES (?, 'WORKER', ?, ?, 'ACTIVE', ?)
                         ON CONFLICT(module_name) DO UPDATE SET
                            module_type = 'WORKER',
                            rel_path = excluded.rel_path,
                            status = 'ACTIVE'`,
                        [mod, relPath, `Module ${mod}`, now]
                    );
                } else if (hasModuleType) {
                    await db.run(
                        `INSERT INTO project_modules (module_name, module_type) VALUES (?, 'WORKER')
                         ON CONFLICT(module_name) DO UPDATE SET module_type = 'WORKER'`,
                        [mod]
                    );
                } else {
                    await db.run(
                        `INSERT OR IGNORE INTO project_modules (module_name) VALUES (?)`,
                        [mod]
                    );
                }

                await upsertSetting(`${mod}.circuit_name`, `${mod}.tsx`);
                this.circuit_name[mod] = `${mod}.tsx`;

                const circuitCandidates = [
                    path.join(projectRoot, "modules", mod, `${mod}.tsx`),
                    path.join(rootWorktree, "modules", mod, `${mod}.tsx`)
                ];
                if (circuitCandidates.some(c => existsSync(c))) {
                    await upsertSetting(`${mod}.is_synthesis_completed`, 'true');
                }
            }

            // Reconcile assemblies
            for (const asm of discoveredAssemblies) {
                const relPath = assemblyRelPaths.get(asm) || path.join("assemblies", asm);
                if (hasRelPath && hasModuleType && hasCreatedAt) {
                    await db.run(
                        `INSERT INTO project_modules (module_name, module_type, rel_path, description, status, created_at)
                         VALUES (?, 'ASSEMBLY', ?, ?, 'ACTIVE', ?)
                         ON CONFLICT(module_name) DO UPDATE SET
                            module_type = 'ASSEMBLY',
                            rel_path = excluded.rel_path,
                            status = 'ACTIVE'`,
                        [asm, relPath, `Assembly ${asm}`, now]
                    );
                } else if (hasModuleType) {
                    await db.run(
                        `INSERT INTO project_modules (module_name, module_type) VALUES (?, 'ASSEMBLY')
                         ON CONFLICT(module_name) DO UPDATE SET module_type = 'ASSEMBLY'`,
                        [asm]
                    );
                } else {
                    await db.run(
                        `INSERT OR IGNORE INTO project_modules (module_name) VALUES (?)`,
                        [asm]
                    );
                }

                await upsertSetting(`${asm}.circuit_name`, `${asm}.tsx`);
                this.circuit_name[asm] = `${asm}.tsx`;

                const asmCircuitCandidates = [
                    path.join(projectRoot, "assemblies", asm, `${asm}.tsx`),
                    path.join(rootWorktree, "assemblies", asm, `${asm}.tsx`)
                ];
                if (asmCircuitCandidates.some(c => existsSync(c))) {
                    await upsertSetting(`${asm}.is_synthesis_completed`, 'true');
                }
            }

            // Set project_root setting
            if (this.project_id) {
                await upsertSetting(this.project_id, projectRoot);
            }

            // Index resources for all modules and assemblies
            for (const item of [...discoveredModules, ...discoveredAssemblies]) {
                const itemDirs = [
                    path.join(projectRoot, "modules", item),
                    path.join(projectRoot, "assemblies", item),
                    path.join(rootWorktree, "modules", item),
                    path.join(rootWorktree, "assemblies", item)
                ];
                for (const d of itemDirs) {
                    if (existsSync(d)) {
                        await this.indexModuleResources(db, item, d);
                    }
                }
            }

            await db.run("COMMIT");
        } catch (err: any) {
            await db.run("ROLLBACK").catch(() => {});
            throw err;
        }

        // Sync in-memory structures from DB
        try {
            const query = hasStatus
                ? "SELECT * FROM project_modules WHERE status IS NULL OR status = 'ACTIVE'"
                : "SELECT * FROM project_modules";
            const rows = await db.all(query);
            this.project_modules = [];
            for (const r of rows) {
                if (!this.project_modules.includes(r.module_name)) {
                    this.project_modules.push(r.module_name);
                }
                if (r.module_type === "ASSEMBLY") {
                    this.worktrees[r.module_name] = this.stable_worktree || rootWorktree;
                } else if (!this.worktrees[r.module_name]) {
                    this.worktrees[r.module_name] = path.join(projectRoot, r.module_name);
                }
            }
        } catch (e: any) {
            console.warn("[VHLWorkspaceManager] Error refreshing in-memory module list:", e.message);
        }
    }

    /**
     * Recursively indexes module resources into module_resources table
     */
    private async indexModuleResources(db: Database, mod: string, worktreePath: string): Promise<void> {
        try {
            const modRow = await db.get("SELECT id FROM project_modules WHERE module_name = ?", [mod]);
            if (!modRow) return;
            const moduleId = modRow.id;

            const candidateDirs = [
                path.join(worktreePath, "Workspace", "resources"),
                path.join(worktreePath, "resources"),
                path.join(worktreePath, "schematic_images"),
                path.join(worktreePath, "modules", mod, "resources"),
                path.join(worktreePath, "assemblies", mod, "resources"),
                path.join(worktreePath, "imports")
            ];

            const scanDir = async (dir: string) => {
                if (!existsSync(dir)) return;
                try {
                    const entries = await fs.readdir(dir, { withFileTypes: true });
                    for (const entry of entries) {
                        const fullPath = path.join(dir, entry.name);
                        if (entry.isDirectory()) {
                            await scanDir(fullPath);
                        } else if (entry.isFile()) {
                            const relPath = path.relative(worktreePath, fullPath);
                            await db.run(
                                `INSERT OR IGNORE INTO module_resources (module_id, resource_name, file_path, resource_type, description, checksum)
                                 VALUES (?, ?, ?, 'file', ?, '')`,
                                [moduleId, entry.name, relPath, `Resource for ${mod}`]
                            );
                        }
                    }
                } catch {}
            };

            for (const dir of candidateDirs) {
                await scanDir(dir);
            }

            // Also index key circuit and spec definition files
            const definitionFiles = [
                `${mod}.scud`,
                `${mod}.contract.pbtxt`,
                `${mod}.binding.pbtxt`,
                `${mod}.tsx`
            ];
            for (const f of definitionFiles) {
                const fp = path.join(worktreePath, f);
                if (existsSync(fp)) {
                    await db.run(
                        `INSERT OR IGNORE INTO module_resources (module_id, resource_name, file_path, resource_type, description, checksum)
                         VALUES (?, ?, ?, 'file', ?, '')`,
                        [moduleId, f, f, `Definition artifact for ${mod}`]
                    );
                }
            }
        } catch (e: any) {
            console.debug(`[VHLWorkspaceManager] Resource indexing notice for ${mod}:`, e.message);
        }
    }

    /**
     * Sets up worktrees for modules: runs git worktree repair, inspects list, attaches/creates missing
     */
    async setupWorktrees(projectId: string): Promise<Record<string, string>> {
        if (!this.project_root || this.project_id !== path.basename(projectId)) {
            await this.loadProject(projectId);
        }
        if (!this.project_root) {
            return this.worktrees;
        }

        const gitCwd = this.project_root;

        // Run 'git worktree repair' on project_root subdirectories
        try {
            if (existsSync(this.project_root)) {
                const subdirs = readdirSync(this.project_root, { withFileTypes: true })
                    .filter(d => d.isDirectory() && d.name !== ".git" && d.name !== ".vhl")
                    .map(d => path.join(this.project_root!, d.name));
                if (subdirs.length > 0) {
                    this.runGit(["worktree", "repair", ...subdirs], gitCwd, true);
                }
            }
        } catch (e: any) {
            console.debug("[VHLWorkspaceManager] git worktree repair notice:", e.message);
        }

        // Inspect 'git worktree list --porcelain'
        const existingWorktreePaths = new Set<string>();
        try {
            const wtOutput = this.runGit(["worktree", "list", "--porcelain"], gitCwd, true);
            const lines = wtOutput.split("\n");
            for (const line of lines) {
                if (line.startsWith("worktree ")) {
                    const wtPath = line.substring(9).trim();
                    existingWorktreePaths.add(path.resolve(wtPath));
                }
            }
        } catch {}

        // Ensure root worktree exists - convention is strictly 'root'
        const expectedRoot = path.resolve(this.project_root, "root");
        if (existingWorktreePaths.has(expectedRoot) || existsSync(expectedRoot)) {
            this.stable_worktree = expectedRoot;
            this.worktrees["root"] = expectedRoot;
        } else {
            try {
                let defaultBranch = "master";
                const branches = this.runGit(["branch", "--list", "master", "main"], gitCwd, true);
                if (branches.includes("main") && !branches.includes("master")) {
                    defaultBranch = "main";
                }
                this.runGit(["worktree", "add", expectedRoot, defaultBranch], gitCwd);
                this.stable_worktree = expectedRoot;
                this.worktrees["root"] = expectedRoot;
            } catch (e: any) {
                console.warn("[VHLWorkspaceManager] Root worktree creation note:", e.message);
            }
        }

        // Identify assemblies to prevent checkout attempts for assembly modules
        const assemblyRows = await (await this.getDatabase(this.getResolvedDbPath())).all(
            "SELECT module_name FROM project_modules WHERE module_type = 'ASSEMBLY'"
        ).catch(() => []);
        const assemblyNames = new Set(assemblyRows.map((r: any) => r.module_name));

        for (const mod of this.project_modules) {
            if (assemblyNames.has(mod)) {
                this.worktrees[mod] = this.stable_worktree || path.resolve(this.project_root, "root");
                continue;
            }

            const expectedWorktree = path.resolve(this.project_root, mod);

            if (existingWorktreePaths.has(expectedWorktree) || (existsSync(expectedWorktree) && existsSync(path.join(expectedWorktree, ".git")))) {
                this.worktrees[mod] = expectedWorktree;
            } else {
                const branchName = `${mod}_branch`;
                const altBranch = mod;

                let targetBranch = branchName;
                const branches = this.runGit(["branch", "--list", branchName, altBranch], gitCwd, true);
                const branchList = branches.split("\n").map(b => b.replace(/^\*?\s+/, "").trim()).filter(Boolean);
                let branchExists = false;
                if (branchList.includes(branchName)) {
                    targetBranch = branchName;
                    branchExists = true;
                } else if (branchList.includes(altBranch)) {
                    targetBranch = altBranch;
                    branchExists = true;
                }

                try {
                    if (branchExists) {
                        this.runGit(["worktree", "add", expectedWorktree, targetBranch], gitCwd);
                    } else {
                        this.runGit(["worktree", "add", "-b", targetBranch, expectedWorktree], gitCwd);
                    }
                    this.worktrees[mod] = expectedWorktree;
                } catch (e: any) {
                    console.warn(`[VHLWorkspaceManager] Worktree creation note for ${mod}:`, e.message);
                    if (existsSync(expectedWorktree)) {
                        this.worktrees[mod] = expectedWorktree;
                    }
                }
            }

            // Provision .agents/ cluster in module worktree
            const targetWt = this.worktrees[mod];
            if (targetWt && existsSync(targetWt)) {
                try {
                    await scaffoldModuleCluster(
                        targetWt,
                        mod,
                        this.project_id || projectId,
                        PROJECT_ROOT
                    );
                } catch (err: any) {
                    console.warn(`[VHLWorkspaceManager] Cluster scaffolding note for ${mod}:`, err.message);
                }
            }
        }

        // Provision root worktree assembly cluster
        if (this.stable_worktree && existsSync(this.stable_worktree)) {
            try {
                await scaffoldRootCluster(
                    this.stable_worktree,
                    this.project_id || projectId,
                    PROJECT_ROOT
                );
            } catch (err: any) {
                console.warn("[VHLWorkspaceManager] Root cluster scaffolding note:", err.message);
            }
        }

        return this.worktrees;
    }

    /**
     * Initializes a new bare repo project, root worktree, SQLite ledger, and records INITIALIZE operation
     */
    async createProject(projectId: string, zipPath?: string): Promise<string> {
        this.project_root = path.isAbsolute(projectId) ? path.resolve(projectId) : path.resolve(this.project_root || ".", projectId);
        this.project_id = path.basename(this.project_root);
        this.stable_worktree = path.join(this.project_root, "root");

        await fs.mkdir(this.project_root, { recursive: true });
        const gitDir = path.join(this.project_root, ".git");

        // Git bare repo initialization
        this.runGit(["init", "--bare", gitDir], this.project_root);
        this.ensureGitConfig(this.project_root);
        try {
            this.runGit(["symbolic-ref", "HEAD", "refs/heads/master"], this.project_root);
        } catch {
            // Ignore if symbolic-ref fails
        }

        // Create root assembly worktree
        this.runGit(["worktree", "add", "-b", "master", this.stable_worktree], this.project_root);
        this.ensureGitConfig(this.stable_worktree);

        await fs.mkdir(path.join(this.stable_worktree, "modules"), { recursive: true });
        await fs.mkdir(path.join(this.stable_worktree, "assemblies"), { recursive: true });
        await fs.mkdir(path.join(this.stable_worktree, "imports"), { recursive: true });
        await fs.writeFile(path.join(this.stable_worktree, "imports", ".gitkeep"), "");

        // Setup .gitignore in root worktree
        const gitignoreContent = ".vhl/\n.claude/\nnode_modules/\n.tscircuit/\n.conversation/\n.tmp/\n";
        await fs.writeFile(path.join(this.stable_worktree, ".gitignore"), gitignoreContent, "utf-8");

        // Decompress zip if provided
        if (zipPath) {
            const resolvedZip = path.isAbsolute(zipPath) ? zipPath : path.resolve(this.project_root || ".", zipPath);
            if (existsSync(resolvedZip)) {
                spawnSync("unzip", ["-q", "-o", resolvedZip, "-d", this.stable_worktree]);
            }
        }

        this.worktrees = { root: this.stable_worktree };
        this.project_modules = [];
        this.circuit_name = {};

        // Initialize SQLite .vhl/state.db
        const dbPath = path.join(this.project_root, ".vhl", "state.db");
        const dbDir = path.dirname(dbPath);
        await fs.mkdir(dbDir, { recursive: true });
        const db = await this.getDatabase(dbPath);
        await this.initSchema(db);

        // Commit initial baseline and record INITIALIZE operation
        await this.recordOperation(
            projectId,
            "root",
            "INITIALIZE",
            "WORKSPACE_MANAGER",
            "SUCCESS",
            { source: zipPath ? "zip_bootstrap" : "empty_bootstrap" },
            "INITIALIZE: Project Bootstrap"
        );

        // Provision root worktree assembly cluster
        try {
            await scaffoldRootCluster(
                this.stable_worktree,
                this.project_id || projectId,
                PROJECT_ROOT
            );
        } catch (err: any) {
            console.warn("[VHLWorkspaceManager] Root cluster scaffolding note on create:", err.message);
        }

        return this.project_root;
    }

    /**
     * Adds a new module to an active project, sets up Workspace, resources, AGENTS.md, SQLite, and worktree
     */
    async addModule(
        projectId: string,
        moduleName: string,
        description: string,
        tempDir: string
    ): Promise<string> {
        if (!this.project_root || !this.stable_worktree) {
            await this.loadProject(projectId);
        }

        if (this.project_modules.includes(moduleName)) {
            throw new Error(`Module '${moduleName}' already exists in project '${this.project_id}'.`);
        }

        const stableRoot = this.stable_worktree!;
        const modulesBase = path.join(stableRoot, "modules");
        const moduleDir = path.join(modulesBase, moduleName);
        const resourcesDir = path.join(moduleDir, "resources");
        const agentsDir = path.join(moduleDir, ".agents");

        await fs.mkdir(resourcesDir, { recursive: true });
        await fs.mkdir(agentsDir, { recursive: true });

        // Symlinks: preserve central imports repository access across all modules
        const centralImportsDir = path.join(stableRoot, "imports");
        if (!existsSync(centralImportsDir)) {
            await fs.mkdir(centralImportsDir, { recursive: true });
        }
        const importsLink = path.join(moduleDir, "imports");
        if (!existsSync(importsLink)) {
            try {
                const rel = path.relative(path.dirname(importsLink), centralImportsDir);
                await fs.symlink(rel, importsLink);
            } catch {}
        }

        const sbFile = path.join(stableRoot, "system-boundary.md");
        const sbLink = path.join(moduleDir, "system-boundary.md");
        if (existsSync(sbFile) && !existsSync(sbLink)) {
            try {
                const rel = path.relative(path.dirname(sbLink), sbFile);
                await fs.symlink(rel, sbLink);
            } catch {}
        }

        // Read resources.json if it exists in tempDir
        let resourcesManifest: Array<{ name: string; description: string; path?: string }> = [];
        const manifestPath = path.join(tempDir, "resources.json");
        if (existsSync(manifestPath)) {
            try {
                const content = await fs.readFile(manifestPath, "utf-8");
                const parsed = JSON.parse(content);
                resourcesManifest = parsed.resources || [];
            } catch {}
        }

        // Move files from tempDir/resources
        const tempResDir = path.join(tempDir, "resources");
        if (existsSync(tempResDir)) {
            const files = await fs.readdir(tempResDir);
            for (const file of files) {
                const srcPath = path.join(tempResDir, file);
                const destPath = path.join(resourcesDir, file);
                await fs.copyFile(srcPath, destPath);
            }
        }

        // Create AGENTS.md
        const agentsMdPath = path.join(moduleDir, "AGENTS.md");
        let agentsMdContent = `# ${moduleName} Agent Workspace\n\n${description}\n\n## Resources\n\n`;
        for (const res of resourcesManifest) {
            agentsMdContent += `- **${res.name}**: ${res.description}\n`;
        }
        await fs.writeFile(agentsMdPath, agentsMdContent, "utf-8");

        // Insert into SQLite
        const dbPath = this.getResolvedDbPath();
        const db = await this.getDatabase(dbPath);
        const now = new Date().toISOString();

        const tableInfo = await db.all("PRAGMA table_info(project_modules)");
        const hasRelPath = tableInfo.some(c => c.name === "rel_path");
        let moduleId = 1;

        if (hasRelPath) {
            const res = await db.run(
                `INSERT INTO project_modules (module_name, module_type, rel_path, description, status, created_at)
                 VALUES (?, 'WORKER', ?, ?, 'ACTIVE', ?)`,
                [moduleName, path.join("modules", moduleName), description, now]
            );
            moduleId = res.lastID ?? 1;
        } else {
            const res = await db.run(
                `INSERT INTO project_modules (module_name) VALUES (?)`,
                [moduleName]
            );
            moduleId = res.lastID ?? 1;
        }

        // Resources into module_resources
        const resTableInfo = await db.all("PRAGMA table_info(module_resources)");
        if (resTableInfo.length > 0) {
            for (const res of resourcesManifest) {
                const resFilePath = path.join(resourcesDir, res.name);
                if (existsSync(resFilePath)) {
                    await db.run(
                        `INSERT INTO module_resources (module_id, resource_name, file_path, resource_type, description, checksum)
                         VALUES (?, ?, ?, 'file', ?, '')`,
                        [moduleId, res.name, path.relative(stableRoot, resFilePath), res.description || ""]
                    );
                }
            }
        }

        // Record operation in stable worktree
        await this.recordOperation(
            projectId,
            "root",
            "ADD_MODULE",
            "WORKSPACE_MANAGER",
            "SUCCESS",
            { module_name: moduleName },
            `INITIALIZE_MODULE: ${moduleName}`
        );

        // Create module worktree
        const moduleWorktreePath = path.join(this.project_root!, moduleName);
        const branchName = `${moduleName}_branch`;

        this.ensureGitConfig(this.project_root!);
        const existingBranches = this.runGit(["branch", "--list", branchName, moduleName], this.project_root!, true);
        const targetBranch = existingBranches.includes(branchName) ? branchName : existingBranches.includes(moduleName) ? moduleName : branchName;
        const branchExists = existingBranches.includes(branchName) || existingBranches.includes(moduleName);

        if (!existsSync(moduleWorktreePath)) {
            try {
                if (branchExists) {
                    this.runGit(["worktree", "add", moduleWorktreePath, targetBranch], this.project_root!);
                } else {
                    this.runGit(["worktree", "add", "-b", branchName, moduleWorktreePath], this.project_root!);
                }
            } catch (err: any) {
                console.warn(`[VHLWorkspaceManager] Worktree creation note: ${err.message}`);
                await fs.mkdir(moduleWorktreePath, { recursive: true });
            }
        }

        this.worktrees[moduleName] = moduleWorktreePath;
        this.project_modules.push(moduleName);

        // Provision .agents/ cluster in newly added module worktree
        if (existsSync(moduleWorktreePath)) {
            try {
                await scaffoldModuleCluster(
                    moduleWorktreePath,
                    moduleName,
                    this.project_id || projectId,
                    PROJECT_ROOT
                );
            } catch (err: any) {
                console.warn(`[VHLWorkspaceManager] Cluster scaffolding note for ${moduleName}:`, err.message);
            }
        }

        return moduleWorktreePath;
    }

    /**
     * Alias for addModule conforming to project structure migration guideline
     */
    async addModuleToProject(
        projectId: string,
        moduleName: string,
        description: string,
        tempDir: string
    ): Promise<string> {
        return this.addModule(projectId, moduleName, description, tempDir);
    }

    /**
     * Commits workspace changes and records operation in SQLite
     */
    async recordOperation(
        projectId: string,
        moduleName: string,
        opName: string,
        author: string,
        status: string,
        payload: any,
        commitMsg: string
    ): Promise<number> {
        if (!this.project_root || !this.stable_worktree) {
            await this.loadProject(projectId);
        }

        const cwd = (moduleName !== "root" && this.worktrees[moduleName] && existsSync(this.worktrees[moduleName]))
            ? this.worktrees[moduleName]
            : this.stable_worktree!;

        this.ensureGitConfig(cwd);

        // Stage changes and commit
        this.runGit(["add", "."], cwd, true);
        this.runGit(["commit", "--allow-empty", "-m", commitMsg], cwd, true);
        const commitHash = this.runGit(["rev-parse", "HEAD"], cwd, true) || "initial";

        let snapshotId = 1;
        try {
            const db = await this.getDatabase(this.getResolvedDbPath());
            const now = new Date().toISOString();
            const snapRes = await db.run(
                `INSERT INTO artifact_snapshots (git_commit_hash, parent_commit_hash, module_name, timestamp) VALUES (?, NULL, ?, ?)`,
                [commitHash, moduleName, now]
            );
            snapshotId = snapRes.lastID ?? 1;

            const payloadStr = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
            await db.run(
                `INSERT INTO semantic_operations (artifact_ref_id, op_name, author, status, payload, timestamp) VALUES (?, ?, ?, ?, ?, ?)`,
                [snapshotId, opName, author, status, payloadStr, now]
            );
        } catch {}

        return snapshotId;
    }

    /**
     * Returns project_id, project_root, workspace_root, worktrees, modules list, and recent operations
     */
    async getWorkspaceInfo(projectId?: string): Promise<WorkspaceInfo> {
        if (projectId && (!this.project_root || this.project_id !== path.basename(projectId))) {
            await this.loadProject(projectId);
        }

        return {
            project_id: this.project_id,
            project_root: this.project_root,
            workspace_root: this.project_root || "",
            stable_worktree: this.stable_worktree,
            worktrees: { ...this.worktrees },
            modules: [...this.project_modules],
            artifacts: [],
            recent_operations: []
        };
    }

    public getModules(): string[] {
        return [...this.project_modules];
    }

    public getWorktrees(): Record<string, string> {
        return { ...this.worktrees };
    }

    /**
     * Closes project and releases database connection
     */
    async closeProject(): Promise<void> {
        if (this.db) {
            try {
                await this.db.close();
            } catch {}
            this.db = null;
            this.currentDbPath = null;
        }
        this.project_id = null;
        this.project_root = null;
        this.stable_worktree = null;
        this.worktrees = {};
        this.project_modules = [];
        this.circuit_name = {};
    }
}

export { VHLWorkspaceManager as WorkspaceManager };

