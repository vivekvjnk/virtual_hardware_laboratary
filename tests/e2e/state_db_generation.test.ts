import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { VHLWebUI } from '../../src/workspace/vhlWebUI.js';
import { VHLWorkspaceManager } from '../../src/workspace/workspaceManager.js';
import { formatUrl } from '../../src/config/network.js';
import { setProjectState, projectContext } from '../../src/workspace/projectContext.js';

describe('State DB Generation from Standardized Directories', () => {
    let tempWorkspace: string;
    let projectDir: string;
    let webUI: VHLWebUI;
    let baseUrl: string;

    const PROJECT_NAME = 'test_bare_project';

    const runGit = (args: string[], cwd: string) => {
        const res = spawnSync('git', args, { cwd, encoding: 'utf-8' });
        if (res.status !== 0) {
            throw new Error(`Git error [git ${args.join(' ')}]: ${res.stderr || res.stdout}`);
        }
        return (res.stdout || '').trim();
    };

    beforeAll(async () => {
        tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vhl-state-db-gen-test-'));
        projectDir = path.join(tempWorkspace, PROJECT_NAME);
        await fs.mkdir(projectDir, { recursive: true });

        // Initialize bare git repository in projectDir
        const gitDir = path.join(projectDir, '.git');
        runGit(['init', '--bare', gitDir], projectDir);
        runGit(['config', 'user.name', 'Archy Agent'], projectDir);
        runGit(['config', 'user.email', 'archy@vhl.ai'], projectDir);

        // Create 'root' worktree on master
        const rootWorktree = path.join(projectDir, 'root');
        runGit(['worktree', 'add', '-b', 'master', rootWorktree], projectDir);

        // 1. Initial commit on master with system-boundary and standardized directories
        await fs.writeFile(path.join(rootWorktree, '.gitignore'), '.vhl/\nnode_modules/\n', 'utf-8');
        await fs.writeFile(path.join(rootWorktree, 'system-boundary.md'), '# System Boundary\n', 'utf-8');

        // Standardized assemblies/
        const ctrlAsmDir = path.join(rootWorktree, 'assemblies', 'control-circuit');
        await fs.mkdir(ctrlAsmDir, { recursive: true });
        await fs.writeFile(path.join(ctrlAsmDir, 'control-circuit.scud'), '# Control Circuit SCUD\n', 'utf-8');
        await fs.writeFile(path.join(ctrlAsmDir, 'control-circuit.tsx'), 'export const ControlCircuit = () => <board />;\n', 'utf-8');

        const pwrAsmDir = path.join(rootWorktree, 'assemblies', 'power-circuit');
        await fs.mkdir(pwrAsmDir, { recursive: true });
        await fs.writeFile(path.join(pwrAsmDir, 'power-circuit.scud'), '# Power Circuit SCUD\n', 'utf-8');
        await fs.writeFile(path.join(pwrAsmDir, 'power-circuit.tsx'), 'export const PowerCircuit = () => <board />;\n', 'utf-8');

        // Standardized modules/
        const bmsModDir = path.join(rootWorktree, 'modules', 'bms-monitor-module');
        await fs.mkdir(bmsModDir, { recursive: true });
        await fs.writeFile(path.join(bmsModDir, 'bms-monitor-module.scud'), '# BMS SCUD\n', 'utf-8');
        await fs.writeFile(path.join(bmsModDir, 'bms-monitor-module.tsx'), 'export const BmsMonitorModule = () => <chip />;\n', 'utf-8');

        const swModDir = path.join(rootWorktree, 'modules', 'switching_circuit');
        await fs.mkdir(swModDir, { recursive: true });
        await fs.writeFile(path.join(swModDir, 'switching_circuit.scud'), '# Switch SCUD\n', 'utf-8');
        await fs.writeFile(path.join(swModDir, 'switching_circuit.tsx'), 'export const SwitchingCircuit = () => <mosfet />;\n', 'utf-8');

        runGit(['add', '-A'], rootWorktree);
        runGit(['commit', '-m', 'INITIALIZE: Standardized project layout'], rootWorktree);

        // Verify that .vhl and state.db do NOT exist initially
        const dbPath = path.join(projectDir, '.vhl', 'state.db');
        expect(existsSync(dbPath)).toBe(false);

        // Start WebUI on ephemeral dynamic port
        webUI = new VHLWebUI(tempWorkspace, 0);
        await webUI.isReady;
        baseUrl = formatUrl(webUI.getApiPort());
    });

    afterAll(async () => {
        if (webUI) {
            await webUI.stop();
        }
        try {
            await fs.rm(tempWorkspace, { recursive: true, force: true });
        } catch {}
    }, 30000);

    it('enforces absolute path constraint on generateStateDbForProject', async () => {
        const wm = new VHLWorkspaceManager(projectDir);
        await expect(wm.generateStateDbForProject('relative/path')).rejects.toThrow(/absolute/);
    });

    it('generates state.db from standardized modules/ and assemblies/ directories', async () => {
        const wm = new VHLWorkspaceManager(projectDir);
        const dbPath = path.join(projectDir, '.vhl', 'state.db');
        expect(existsSync(dbPath)).toBe(false);

        await wm.generateStateDbForProject(projectDir);

        // Verify state.db was created
        expect(existsSync(dbPath)).toBe(true);

        const db = await open({ filename: dbPath, driver: sqlite3.Database });

        // Verify project_modules table contains both WORKER modules and ASSEMBLY modules
        const modules = await db.all('SELECT module_name, module_type, status, rel_path FROM project_modules ORDER BY module_name');
        const moduleMap = new Map(modules.map((m: any) => [m.module_name, m]));

        expect(moduleMap.has('bms-monitor-module')).toBe(true);
        expect(moduleMap.get('bms-monitor-module').module_type).toBe('WORKER');
        expect(moduleMap.get('bms-monitor-module').status).toBe('ACTIVE');
        expect(moduleMap.get('bms-monitor-module').rel_path).toBe('modules/bms-monitor-module');

        expect(moduleMap.has('switching_circuit')).toBe(true);
        expect(moduleMap.get('switching_circuit').module_type).toBe('WORKER');
        expect(moduleMap.get('switching_circuit').status).toBe('ACTIVE');
        expect(moduleMap.get('switching_circuit').rel_path).toBe('modules/switching_circuit');

        expect(moduleMap.has('control-circuit')).toBe(true);
        expect(moduleMap.get('control-circuit').module_type).toBe('ASSEMBLY');
        expect(moduleMap.get('control-circuit').status).toBe('ACTIVE');
        expect(moduleMap.get('control-circuit').rel_path).toBe('assemblies/control-circuit');

        expect(moduleMap.has('power-circuit')).toBe(true);
        expect(moduleMap.get('power-circuit').module_type).toBe('ASSEMBLY');
        expect(moduleMap.get('power-circuit').status).toBe('ACTIVE');
        expect(moduleMap.get('power-circuit').rel_path).toBe('assemblies/power-circuit');

        // Verify project_settings
        const circuitNameSetting = await db.get(
            "SELECT setting_value FROM project_settings WHERE setting_key = 'bms-monitor-module.circuit_name'"
        );
        expect(circuitNameSetting?.setting_value).toBe('bms-monitor-module.tsx');

        const synthStatusSetting = await db.get(
            "SELECT setting_value FROM project_settings WHERE setting_key = 'bms-monitor-module.is_synthesis_completed'"
        );
        expect(synthStatusSetting?.setting_value).toBe('true');

        const assemblyCircuitSetting = await db.get(
            "SELECT setting_value FROM project_settings WHERE setting_key = 'control-circuit.circuit_name'"
        );
        expect(assemblyCircuitSetting?.setting_value).toBe('control-circuit.tsx');

        // Verify module_resources were indexed
        const resources = await db.all('SELECT * FROM module_resources');
        expect(resources.length).toBeGreaterThanOrEqual(4);

        await db.close();
    });

    it('auto-generates state.db on-demand when calling POST /api/get-modules on project without state.db', async () => {
        // Remove .vhl/state.db to test on-demand generation
        const dbPath = path.join(projectDir, '.vhl', 'state.db');
        await fs.rm(path.join(projectDir, '.vhl'), { recursive: true, force: true });
        expect(existsSync(dbPath)).toBe(false);

        // Request modules via WebUI API
        const res = await fetch(`${baseUrl}/api/get-modules`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project_id: PROJECT_NAME })
        });

        expect(res.status).toBe(200);
        const data = await res.json();
        expect(Array.isArray(data.modules)).toBe(true);

        // Both worker modules and assembly modules must be present
        expect(data.modules).toContain('bms-monitor-module');
        expect(data.modules).toContain('switching_circuit');
        expect(data.modules).toContain('control-circuit');
        expect(data.modules).toContain('power-circuit');

        // Verify state.db was indeed created on disk
        expect(existsSync(dbPath)).toBe(true);
    });

    it('allows circuit visualization for both modules and assemblies via WebUI circuit endpoint', async () => {
        // Set project state with root worktree
        setProjectState({
            ...projectContext,
            project_id: PROJECT_NAME,
            project_name: PROJECT_NAME,
            project_root_dir: projectDir,
            worktrees: {
                root: path.join(projectDir, 'root')
            }
        });

        // 1. Fetch circuit for worker module
        const modRes = await fetch(`${baseUrl}/api/projects/${PROJECT_NAME}/modules/bms-monitor-module/circuit`);
        expect(modRes.status).toBe(200);
        const modFsMap = await modRes.json();
        expect(modFsMap['bms-monitor-module.tsx']).toBeDefined();
        expect(modFsMap['bms-monitor-module.tsx']).toContain('BmsMonitorModule');

        // 2. Fetch circuit for assembly
        const asmRes = await fetch(`${baseUrl}/api/projects/${PROJECT_NAME}/modules/control-circuit/circuit`);
        expect(asmRes.status).toBe(200);
        const asmFsMap = await asmRes.json();
        expect(asmFsMap['control-circuit.tsx']).toBeDefined();
        expect(asmFsMap['control-circuit.tsx']).toContain('ControlCircuit');
    });
});
