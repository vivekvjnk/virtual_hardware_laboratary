import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { execSync } from 'child_process';
import { VHLWebUI } from '../../src/workspace/vhlWebUI.js';
import { VHLWorkspaceManager, discoverModulesOnDisk, discoverAssembliesOnDisk } from '../../src/workspace/vhlWorkspaceManager.js';
import { scaffoldRootCluster, scaffoldModuleCluster } from '../../src/workspace/clusterScaffolding.js';
import { PROJECT_ROOT } from '../../src/config/paths.js';
import { formatUrl } from '../../src/config/network.js';

describe('Stage B: BMS Project Transition and Resumption Invariant Verification', () => {
    const BMS_PROJECT_PATH = '/Users/vivek/Virtual_Labs/bms-project_e0505ca9';
    const PROJECT_ID = 'bms-project_e0505ca9';

    let webUI: VHLWebUI;
    let baseUrl: string;

    const EXPECTED_MODULES = [
        'bms-monitor-module',
        'communication-bridge',
        'current-sensing',
        'high-voltage-power-supply',
        'low-voltage-power-supply',
        'microcontroller-module',
        'switching_circuit'
    ];

    const EXPECTED_ASSEMBLIES = [
        'control_circuit',
        'power_circuit'
    ];

    beforeAll(async () => {
        if (!existsSync(BMS_PROJECT_PATH)) {
            throw new Error(`BMS project not found at ${BMS_PROJECT_PATH}`);
        }

        // Spin up WebUI with workspace parent dir
        webUI = new VHLWebUI('/Users/vivek/Virtual_Labs', 0);
        await webUI.isReady;
        baseUrl = formatUrl(webUI.getApiPort());
    });

    afterAll(async () => {
        if (webUI) {
            await webUI.stop();
        }
    });

    it('1. Verifies clean working tree and correct branch lineage across all 8 worktrees', async () => {
        const rootDir = path.join(BMS_PROJECT_PATH, `${PROJECT_ID}_root`);
        const rootBranch = execSync('git branch --show-current', { cwd: rootDir }).toString().trim();
        expect(rootBranch).toBe('master');

        const rootStatus = execSync('git status -s', { cwd: rootDir }).toString().trim();
        // Tracked files must have no unstaged or uncommitted changes
        const trackedChanges = rootStatus.split('\n').filter(line => line && !line.startsWith('??'));
        expect(trackedChanges.length).toBe(0);

        for (const mod of EXPECTED_MODULES) {
            const modDir = path.join(BMS_PROJECT_PATH, `${PROJECT_ID}_${mod}`);
            expect(existsSync(modDir)).toBe(true);

            const branch = execSync('git branch --show-current', { cwd: modDir }).toString().trim();
            expect(branch.length).toBeGreaterThan(0);

            const status = execSync('git status -s', { cwd: modDir }).toString().trim();
            const modTracked = status.split('\n').filter(line => line && !line.startsWith('??'));
            expect(modTracked.length).toBe(0);

            // Verify active files in module worktree exist directly under modules/<module>/
            expect(existsSync(path.join(modDir, 'modules', mod, `${mod}.scud`))).toBe(true);
            expect(existsSync(path.join(modDir, 'modules', mod, `${mod}.tsx`))).toBe(true);
            expect(existsSync(path.join(modDir, 'modules', mod, 'imports'))).toBe(true);

            // Invariant: Zero Workspace subfolders in active module paths
            expect(existsSync(path.join(modDir, 'modules', mod, 'Workspace'))).toBe(false);
        }
    });

    it('2. Discovers all 7 modules and 2 assemblies via filesystem-first discovery', async () => {
        const rootDir = path.join(BMS_PROJECT_PATH, `${PROJECT_ID}_root`);

        const discoveredModules = discoverModulesOnDisk(rootDir, BMS_PROJECT_PATH);
        for (const mod of EXPECTED_MODULES) {
            expect(discoveredModules).toContain(mod);
        }
        expect(discoveredModules.length).toBe(7);

        const discoveredAssemblies = discoverAssembliesOnDisk(rootDir, BMS_PROJECT_PATH);
        for (const asm of EXPECTED_ASSEMBLIES) {
            expect(discoveredAssemblies).toContain(asm);
        }
        expect(discoveredAssemblies.length).toBe(2);
    });

    it('3. Reconciles state.db project_modules table with all active entries', async () => {
        const mgr = new VHLWorkspaceManager('/Users/vivek/Virtual_Labs');
        await mgr.loadProject(PROJECT_ID);

        // Verify manager loaded 7 worker modules
        expect(mgr.project_modules.length).toBe(7);
        for (const mod of EXPECTED_MODULES) {
            expect(mgr.project_modules).toContain(mod);
        }

        // Verify .vhl/state.db
        const dbPath = path.join(BMS_PROJECT_PATH, '.vhl', 'state.db');
        const db = await open({
            filename: dbPath,
            driver: sqlite3.Database
        });

        const rows = await db.all("SELECT * FROM project_modules WHERE status = 'ACTIVE' OR status IS NULL");
        const moduleNames = rows.map(r => r.module_name);

        for (const mod of EXPECTED_MODULES) {
            expect(moduleNames).toContain(mod);
        }
        for (const asm of EXPECTED_ASSEMBLIES) {
            expect(moduleNames).toContain(asm);
        }

        await db.close();
        await mgr.closeProject();
    });

    it('4. Provisions Master Archy and scoped assembly triads under root worktree', async () => {
        const rootDir = path.join(BMS_PROJECT_PATH, `${PROJECT_ID}_root`);
        await scaffoldRootCluster(rootDir, PROJECT_ID, PROJECT_ROOT);

        const wellKnownDir = path.join(rootDir, '.agents', 'well_known');

        // Verify Master Archy
        const masterArchyFile = path.join(wellKnownDir, 'archy.json');
        expect(existsSync(masterArchyFile)).toBe(true);
        const card = JSON.parse(await fs.readFile(masterArchyFile, 'utf-8'));
        expect(card.name).toBe('archy');
        expect(card.capabilities).toContain('PR_REVIEW');
        expect(card.capabilities).toContain('BOUNDARY_ENFORCEMENT');
        expect(card.capabilities).toContain('HIL_ESCALATION');

        // Verify assembly cards
        const expectedAssemblyCards = [
            'control_circuit_archy.json',
            'control_circuit_ana.json',
            'control_circuit_layout.json',
            'power_circuit_archy.json',
            'power_circuit_ana.json',
            'power_circuit_layout.json'
        ];

        for (const cardFile of expectedAssemblyCards) {
            expect(existsSync(path.join(wellKnownDir, cardFile))).toBe(true);
        }

        // Verify root governance workflow
        const govFile = path.join(rootDir, '.agents', 'workflows', 'root_governance.md');
        expect(existsSync(govFile)).toBe(true);
        const govContent = await fs.readFile(govFile, 'utf-8');
        expect(govContent).toContain('Master Archy');
        expect(govContent).toContain('Pull Request & Branch Integration Workflow');
    });

    it('5. Serves circuit definitions for all modules via WebUI endpoint', async () => {
        // Load project in WebUI
        const loadRes = await fetch(`${baseUrl}/api/load-project`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project_id: PROJECT_ID })
        });
        expect(loadRes.status).toBe(200);

        // Check circuit endpoint for each module
        for (const mod of EXPECTED_MODULES) {
            const circuitRes = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/modules/${mod}/circuit`);
            expect(circuitRes.status).toBe(200);

            const fsMap = await circuitRes.json();
            expect(fsMap[`${mod}.tsx`]).toBeDefined();
            expect(fsMap[`${mod}.tsx`].length).toBeGreaterThan(50);
        }
    });
});
