import { spawnSync, execSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync, statSync, readdirSync } from "node:fs";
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

export interface SemanticOperationRecord {
    id?: number;
    artifact_ref_id: number;
    op_name: string;
    author: string;
    status: string;
    payload?: any;
    timestamp: string;
}

export interface ArtifactSnapshotRecord {
    id?: number;
    git_commit_hash: string;
    parent_commit_hash?: string | null;
    module_name: string;
    timestamp: string;
}

export class VHLWorkspaceManager {
    public project_id: string | null = null;
    public project_root: string | null = null;
    public stable_worktree: string | null = null;
    public worktrees: Record<string, string> = {};
    public project_modules: string[] = [];
    public circuit_name: Record<string, string> = {};

    private actualProjectId: string | null = null;
    private db: Database | null = null;
    private currentDbPath: string | null = null;

    constructor(public readonly workspaceRoot: string) {}

    /**
     * Executes a git command safely in the specified cwd using spawnSync
     */
    private runGit(args: string[], cwd?: string, ignoreError: boolean = false): string {
        const targetDir = cwd || this.stable_worktree || this.project_root || this.workspaceRoot;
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
        if (this.project_root && existsSync(path.join(this.project_root, ".vhl", "state.db"))) {
            return path.join(this.project_root, ".vhl", "state.db");
        }
        return path.join(this.project_root || this.workspaceRoot, ".vhl", "state.db");
    }

    /**
     * Clones a remote repository as a bare repo user project workspace and materializes worktrees
     */
    async cloneProject(gitUrl: string, projectName?: string): Promise<string> {
        let name = projectName;
        if (!name) {
            const cleanUrl = gitUrl.replace(/\/+$/, "");
            const baseName = path.basename(cleanUrl);
            name = baseName.endsWith(".git") ? baseName.slice(0, -4) : baseName;
        }

        const projectRoot = path.resolve(this.workspaceRoot, name);
        if (existsSync(projectRoot)) {
            if (existsSync(path.join(projectRoot, ".git"))) {
                console.log(`[VHLWorkspaceManager] Project directory already exists at ${projectRoot}, loading existing project.`);
                await this.loadProject(name);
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

        // Discover and materialize module branches
        const branchRes = spawnSync("git", ["-C", projectRoot, "branch", "-r"], { encoding: "utf-8" });
        if (branchRes.status === 0 && branchRes.stdout) {
            const remoteBranches = branchRes.stdout
                .split("\n")
                .map(b => b.trim())
                .filter(b => b.startsWith("origin/") && !b.includes("->"))
                .map(b => b.substring(7));

            for (const branch of remoteBranches) {
                if (branch === defaultBranch || branch === "main" || branch === "master" || branch === "HEAD") {
                    continue;
                }

                const moduleName = branch.endsWith("_branch") ? branch.slice(0, -7) : branch;
                const modWorktree = path.join(projectRoot, moduleName);

                if (!existsSync(modWorktree)) {
                    console.log(`[VHLWorkspaceManager] Materializing module worktree '${moduleName}' from branch '${branch}'...`);
                    const res = spawnSync("git", ["-C", projectRoot, "worktree", "add", modWorktree, `origin/${branch}`], { encoding: "utf-8" });
                    if (res.status === 0) {
                        spawnSync("git", ["-C", modWorktree, "checkout", "-B", branch, `origin/${branch}`], { encoding: "utf-8" });
                    } else {
                        console.warn(`[VHLWorkspaceManager] Warning adding worktree for ${moduleName}: ${res.stderr}`);
                    }
                }
            }
        }

        await this.loadProject(projectRoot);
        return projectRoot;
    }

    /**
     * Loads an existing project from the workspace.
     * Resolves project root and stable worktree, discovers modules via Git and worktrees,
     * and auto-hydrates the SQLite state ledger.
     */
    async loadProject(projectId: string): Promise<string> {
        let projectRoot = path.isAbsolute(projectId) ? path.resolve(projectId) : path.resolve(this.workspaceRoot, projectId);
        if (!existsSync(projectRoot)) {
            throw new Error(`Project directory not found: ${projectRoot}`);
        }

        projectRoot = await fs.realpath(projectRoot).catch(() => projectRoot);

        this.project_root = projectRoot;
        this.actualProjectId = path.basename(projectRoot);
        this.project_id = this.actualProjectId;

        // In standard VHL bare-repo project, root assembly worktree is "root"
        this.stable_worktree = path.join(this.project_root, "root");
        this.worktrees = {};
        if (existsSync(this.stable_worktree)) {
            this.worktrees["root"] = this.stable_worktree;
        } else if (existsSync(path.join(this.project_root, `${this.actualProjectId}_root`))) {
            this.stable_worktree = path.join(this.project_root, `${this.actualProjectId}_root`);
            this.worktrees["root"] = this.stable_worktree;
        } else {
            // Check for standalone project (index.circuit.tsx or circuit markers directly in project_root)
            const isStandalone = existsSync(path.join(this.project_root, "index.circuit.tsx")) ||
                                 existsSync(path.join(this.project_root, "system-boundary.md"));
            if (isStandalone) {
                this.stable_worktree = this.project_root;
                this.worktrees["root"] = this.project_root;
            }
        }

        this.project_modules = [];
        this.circuit_name = {};

        // 1. Discover worktrees from Git worktree list
        const gitCwd = this.project_root;
        try {
            const wtOutput = this.runGit(["worktree", "list", "--porcelain"], gitCwd, true);
            const lines = wtOutput.split("\n");
            let currentPath: string | null = null;
            let isBare = false;

            for (const line of lines) {
                if (line.startsWith("worktree ")) {
                    currentPath = path.resolve(line.substring(9).trim());
                    isBare = false;
                } else if (line.trim() === "bare") {
                    isBare = true;
                } else if (line.startsWith("branch ") || line === "") {
                    if (currentPath && !isBare && currentPath !== projectRoot) {
                        const folderName = path.basename(currentPath);
                        if (folderName === "root") {
                            this.stable_worktree = currentPath;
                            this.worktrees["root"] = currentPath;
                        } else {
                            this.worktrees[folderName] = currentPath;
                            if (!this.project_modules.includes(folderName)) {
                                this.project_modules.push(folderName);
                            }
                        }
                    }
                }
            }
        } catch (e: any) {
            console.debug("[VHLWorkspaceManager] Error querying git worktrees:", e.message);
        }

        // 2. Discover module directories in project root
        if (existsSync(this.project_root)) {
            const entries = readdirSync(this.project_root, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory() && entry.name !== ".git" && entry.name !== ".vhl" && entry.name !== "root" && !entry.name.startsWith(".")) {
                    const modName = entry.name;
                    const modDir = path.join(this.project_root, modName);
                    if (existsSync(path.join(modDir, ".git")) || existsSync(path.join(modDir, `${modName}.tsx`)) || existsSync(path.join(modDir, `${modName}.scud`))) {
                        this.worktrees[modName] = modDir;
                        if (!this.project_modules.includes(modName)) {
                            this.project_modules.push(modName);
                        }
                    }
                }
            }
        }

        // 3. Auto-hydrate or synchronize .vhl/state.db
        const dbPath = path.join(this.project_root, ".vhl", "state.db");
        await this.hydrateStateDatabase(dbPath);

        return this.project_root;
    }

    /**
     * Initializes or synchronizes the SQLite state ledger from the workspace
     */
    private async hydrateStateDatabase(dbPath: string): Promise<void> {
        const dbDir = path.dirname(dbPath);
        if (!existsSync(dbDir)) {
            await fs.mkdir(dbDir, { recursive: true });
        }

        const db = await this.getDatabase(dbPath);
        await this.initSchema(db);

        const now = new Date().toISOString();

        // Seed project_modules and project_settings
        const tableInfo = await db.all("PRAGMA table_info(project_modules)");
        const hasRelPath = tableInfo.some(c => c.name === "rel_path");

        for (const mod of this.project_modules) {
            if (hasRelPath) {
                await db.run(
                    `INSERT OR IGNORE INTO project_modules (module_name, module_type, rel_path, description, status, created_at)
                     VALUES (?, 'WORKER', ?, ?, 'ACTIVE', ?)`,
                    [mod, mod, `Module ${mod}`, now]
                );
            } else {
                await db.run(
                    `INSERT OR IGNORE INTO project_modules (module_name) VALUES (?)`,
                    [mod]
                );
            }

            const settingsTable = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='project_settings'");
            if (settingsTable) {
                await db.run(
                    `INSERT OR IGNORE INTO project_settings (setting_key, setting_value) VALUES (?, ?)`,
                    [`${mod}.circuit_name`, `${mod}.tsx`]
                );
            }
            this.circuit_name[mod] = `${mod}.tsx`;

            const wt = this.worktrees[mod];
            if (wt && existsSync(wt)) {
                await this.indexModuleResources(db, mod, wt);
            }
        }

        // Record initial operation if none exists
        const opCount = await db.get("SELECT COUNT(*) as cnt FROM semantic_operations");
        if (!opCount || opCount.cnt === 0) {
            const snapRes = await db.run(
                `INSERT INTO artifact_snapshots (git_commit_hash, parent_commit_hash, module_name, timestamp) VALUES ('initial', NULL, 'root', ?)`,
                [now]
            );
            const snapId = snapRes.lastID ?? 1;
            await db.run(
                `INSERT INTO semantic_operations (artifact_ref_id, op_name, author, status, payload, timestamp)
                 VALUES (?, 'PROJECT_INITIALIZED', 'WORKSPACE_MANAGER', 'SUCCESS', ?, ?)`,
                [snapId, JSON.stringify({ project: this.actualProjectId, modules: this.project_modules }), now]
            );
        }

        // Sync back active modules and settings from DB
        try {
            const hasStatus = tableInfo.some(c => c.name === "status");
            const query = hasStatus
                ? "SELECT * FROM project_modules WHERE status IS NULL OR status = 'ACTIVE'"
                : "SELECT * FROM project_modules";
            const rows = await db.all(query);
            for (const r of rows) {
                if (!this.project_modules.includes(r.module_name)) {
                    this.project_modules.push(r.module_name);
                    let modDir = path.join(this.project_root!, r.module_name);
                    if (!existsSync(modDir) && existsSync(path.join(this.project_root!, `${this.actualProjectId}_${r.module_name}`))) {
                        modDir = path.join(this.project_root!, `${this.actualProjectId}_${r.module_name}`);
                    }
                    this.worktrees[r.module_name] = modDir;
                }
            }

            const settingsTable = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='project_settings'");
            if (settingsTable) {
                const settings = await db.all("SELECT setting_key, setting_value FROM project_settings WHERE setting_key LIKE '%.circuit_name'");
                for (const s of settings) {
                    const mod = s.setting_key.replace(/\.circuit_name$/, "");
                    this.circuit_name[mod] = s.setting_value;
                }
            }
        } catch (e: any) {
            console.warn("[VHLWorkspaceManager] Error reading project settings:", e.message);
        }
    }

    /**
     * Recursively indexes module resources into module_resources table
     */
    private async indexModuleResources(db: Database, mod: string, worktreePath: string): Promise<void> {
        const resourcesDir = path.join(worktreePath, "Workspace", "resources");
        if (!existsSync(resourcesDir)) return;

        try {
            const modRow = await db.get("SELECT id FROM project_modules WHERE module_name = ?", [mod]);
            if (!modRow) return;
            const moduleId = modRow.id;

            const scanDir = async (dir: string) => {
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
            };
            await scanDir(resourcesDir);
        } catch (e: any) {
            console.debug(`[VHLWorkspaceManager] Resource indexing notice for ${mod}:`, e.message);
        }
    }

    /**
     * Sets up worktrees for modules: runs git worktree repair, inspects list, attaches/creates missing
     */
    async setupWorktrees(projectId: string): Promise<Record<string, string>> {
        if (!this.project_root || this.actualProjectId !== path.basename(projectId)) {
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

        // Ensure root worktree exists
        if (!this.stable_worktree || !existsSync(this.stable_worktree)) {
            let expectedRoot = path.resolve(this.project_root, "root");
            if (!existsSync(expectedRoot) && existsSync(path.resolve(this.project_root, `${this.actualProjectId}_root`))) {
                expectedRoot = path.resolve(this.project_root, `${this.actualProjectId}_root`);
            }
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
        }

        for (const mod of this.project_modules) {
            let expectedWorktree = path.resolve(this.project_root, mod);
            if (!existsSync(expectedWorktree) && existsSync(path.resolve(this.project_root, `${this.actualProjectId}_${mod}`))) {
                expectedWorktree = path.resolve(this.project_root, `${this.actualProjectId}_${mod}`);
            }

            if (existingWorktreePaths.has(expectedWorktree) || (existsSync(expectedWorktree) && existsSync(path.join(expectedWorktree, ".git")))) {
                this.worktrees[mod] = expectedWorktree;
            } else {
                const branchName = `${mod}_branch`;
                const altBranch = mod;

                let targetBranch = branchName;
                const branches = this.runGit(["branch", "--list", branchName, altBranch], gitCwd, true);
                if (branches.includes(altBranch)) {
                    targetBranch = altBranch;
                } else if (branches.includes(branchName)) {
                    targetBranch = branchName;
                }

                try {
                    const branchExists = branches.includes(altBranch) || branches.includes(branchName);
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
                        this.actualProjectId || projectId,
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
                    this.actualProjectId || projectId,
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
        this.actualProjectId = path.basename(projectId);
        this.project_id = this.actualProjectId;
        this.project_root = path.isAbsolute(projectId) ? path.resolve(projectId) : path.resolve(this.workspaceRoot, projectId);
        this.stable_worktree = path.join(this.project_root, "root");

        await fs.mkdir(this.project_root, { recursive: true });
        const gitDir = path.join(this.project_root, ".git");

        // Git bare repo initialization
        this.runGit(["init", "--bare", gitDir], this.project_root);
        this.ensureGitConfig(this.project_root);

        // Create root assembly worktree
        this.runGit(["worktree", "add", "-b", "master", this.stable_worktree], this.project_root);
        this.ensureGitConfig(this.stable_worktree);

        await fs.mkdir(path.join(this.stable_worktree, "imports"), { recursive: true });
        await fs.writeFile(path.join(this.stable_worktree, "imports", ".gitkeep"), "");

        // Setup .gitignore in root worktree
        const gitignoreContent = ".vhl/\n.claude/\nnode_modules/\n.tscircuit/\n.conversation/\n.tmp/\n";
        await fs.writeFile(path.join(this.stable_worktree, ".gitignore"), gitignoreContent, "utf-8");

        // Decompress zip if provided
        if (zipPath) {
            const resolvedZip = path.isAbsolute(zipPath) ? zipPath : path.resolve(this.workspaceRoot, zipPath);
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
                this.actualProjectId || projectId,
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
        const moduleDir = path.join(stableRoot, moduleName);
        const workspaceDir = path.join(moduleDir, "Workspace");
        const resourcesDir = path.join(workspaceDir, "resources");
        const agentsDir = path.join(workspaceDir, ".agents");

        await fs.mkdir(resourcesDir, { recursive: true });
        await fs.mkdir(agentsDir, { recursive: true });

        // Symlinks
        const importsDir = path.join(stableRoot, "imports");
        const importsLink = path.join(workspaceDir, "imports");
        if (existsSync(importsDir) && !existsSync(importsLink)) {
            try {
                const rel = path.relative(path.dirname(importsLink), importsDir);
                await fs.symlink(rel, importsLink);
            } catch {}
        }

        const sbFile = path.join(stableRoot, "system-boundary.md");
        const sbLink = path.join(workspaceDir, "system-boundary.md");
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
        const agentsMdPath = path.join(workspaceDir, "AGENTS.md");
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
                [moduleName, moduleName, description, now]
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
                    this.actualProjectId || projectId,
                    PROJECT_ROOT
                );
            } catch (err: any) {
                console.warn(`[VHLWorkspaceManager] Cluster scaffolding note for ${moduleName}:`, err.message);
            }
        }

        return moduleWorktreePath;
    }

    /**
     * Atomically creates git commit and inserts semantic operation ledger entry in SQLite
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

        // Stage changes
        this.runGit(["add", "."], cwd, true);

        // Commit with --allow-empty
        this.runGit(["commit", "--allow-empty", "-m", commitMsg], cwd);
        const commitHash = this.runGit(["rev-parse", "HEAD"], cwd);

        let parentHash: string | null = null;
        try {
            parentHash = this.runGit(["rev-parse", "HEAD~1"], cwd, true) || null;
        } catch {
            parentHash = null;
        }

        // Changed files via git diff
        const changedFiles: Array<{ file_path: string; change_type: string }> = [];
        try {
            const diffOutput = parentHash
                ? this.runGit(["diff", "--name-status", parentHash, commitHash], cwd, true)
                : this.runGit(["diff", "--name-status", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", commitHash], cwd, true);

            for (const line of diffOutput.split("\n")) {
                if (!line.trim()) continue;
                const [code, ...filePathParts] = line.trim().split(/\s+/);
                const filePath = filePathParts.join(" ");
                let changeType = "MODIFIED";
                if (code.startsWith("A")) changeType = "ADDED";
                else if (code.startsWith("D")) changeType = "DELETED";
                else if (code.startsWith("R")) changeType = "RENAMED";
                changedFiles.push({ file_path: filePath, change_type: changeType });
            }
        } catch (e: any) {
            console.debug("[VHLWorkspaceManager] Diff extraction notice:", e.message);
        }

        // Record in SQLite
        const dbPath = this.getResolvedDbPath();
        const db = await this.getDatabase(dbPath);
        const now = new Date().toISOString();
        let snapshotId = 1;

        await db.run("BEGIN TRANSACTION");
        try {
            const snapRes = await db.run(
                `INSERT INTO artifact_snapshots (git_commit_hash, parent_commit_hash, module_name, timestamp) VALUES (?, ?, ?, ?)`,
                [commitHash, parentHash, moduleName, now]
            );
            snapshotId = snapRes.lastID ?? 1;

            for (const file of changedFiles) {
                await db.run(
                    `INSERT INTO artifact_changes (snapshot_id, file_path, change_type) VALUES (?, ?, ?)`,
                    [snapshotId, file.file_path, file.change_type]
                );
            }

            const payloadStr = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
            await db.run(
                `INSERT INTO semantic_operations (artifact_ref_id, op_name, author, status, payload, timestamp) VALUES (?, ?, ?, ?, ?, ?)`,
                [snapshotId, opName, author, status, payloadStr, now]
            );

            await db.run("COMMIT");
        } catch (err) {
            await db.run("ROLLBACK");
            throw err;
        }

        return snapshotId;
    }

    /**
     * Returns project_id, project_root, workspace_root, worktrees, modules list, and recent operations
     */
    async getWorkspaceInfo(projectId?: string): Promise<WorkspaceInfo> {
        if (projectId && (!this.project_root || this.actualProjectId !== path.basename(projectId))) {
            await this.loadProject(projectId);
        }

        let artifacts: any[] = [];
        let recent_operations: any[] = [];

        const dbPath = this.getResolvedDbPath();
        if (existsSync(dbPath)) {
            try {
                const db = await this.getDatabase(dbPath);
                artifacts = await db.all(`
                    SELECT 
                        sn.id as snapshot_id,
                        sn.git_commit_hash,
                        sn.parent_commit_hash,
                        sn.module_name,
                        sn.timestamp as snapshot_timestamp,
                        so.op_name,
                        so.author,
                        so.status,
                        so.payload,
                        so.timestamp as operation_timestamp
                    FROM artifact_snapshots sn
                    LEFT JOIN semantic_operations so ON sn.id = so.artifact_ref_id
                    ORDER BY sn.timestamp DESC
                    LIMIT 20
                `);

                const opsTable = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='semantic_operations'");
                if (opsTable) {
                    recent_operations = await db.all(`
                        SELECT * FROM semantic_operations ORDER BY timestamp DESC LIMIT 20
                    `);
                }
            } catch (err: any) {
                console.warn("[VHLWorkspaceManager] Error querying operations for workspace info:", err.message);
            }
        }

        return {
            project_id: this.project_id,
            project_root: this.project_root,
            workspace_root: this.workspaceRoot,
            stable_worktree: this.stable_worktree,
            worktrees: { ...this.worktrees },
            modules: [...this.project_modules],
            artifacts,
            recent_operations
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
        this.actualProjectId = null;
        this.project_root = null;
        this.stable_worktree = null;
        this.worktrees = {};
        this.project_modules = [];
        this.circuit_name = {};
    }
}

export { VHLWorkspaceManager as WorkspaceManager };

