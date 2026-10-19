import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { VHLWebUI, isValidVhlProject } from '../../src/workspace/vhlWebUI.js';
import { VHLWorkspaceManager, discoverModulesOnDisk, discoverAssembliesOnDisk } from '../../src/workspace/vhlWorkspaceManager.js';
import { scaffoldModuleCluster, scaffoldRootCluster } from '../../src/workspace/clusterScaffolding.js';
import { PROJECT_ROOT } from '../../src/config/paths.js';
import { formatUrl } from '../../src/config/network.js';

describe('Standardized Project Structure and Universal Worktree Refactor', () => {
    let tempWorkspace: string;
    let webUI: VHLWebUI;
    let baseUrl: string;

    const PROJECT_NAME = 'refactor_proj';
    let projDir: string;
    let rootWt: string;
    let sensorWt: string;

    beforeAll(async () => {
        tempWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vhl-refactor-test-'));
        projDir = path.join(tempWorkspace, PROJECT_NAME);
        rootWt = path.join(projDir, `${PROJECT_NAME}_root`);
        sensorWt = path.join(projDir, `${PROJECT_NAME}_sensor_block`);

        await fs.mkdir(rootWt, { recursive: true });
        await fs.mkdir(sensorWt, { recursive: true });

        // Initialize git in rootWt so it behaves as trunk
        execSync('git init', { cwd: rootWt });
        execSync('git config user.name "VHL Refactor Test"', { cwd: rootWt });
        execSync('git config user.email "test@vhl.ai"', { cwd: rootWt });
        await fs.writeFile(path.join(rootWt, 'system-boundary.md'), '# System Boundary Spec');
        execSync('git add . && git commit -m "initial commit"', { cwd: rootWt });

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
    });

    describe('1. Filesystem-First Discovery (discoverModulesOnDisk & discoverAssembliesOnDisk)', () => {
        it('discovers standardized modules and assemblies on disk', async () => {
            // Setup standardized directories in root worktree
            const sensorModDir = path.join(rootWt, 'modules', 'sensor_block');
            const powerModDir = path.join(rootWt, 'modules', 'power_block');
            const mainAsmDir = path.join(rootWt, 'assemblies', 'main_board');
            const auxAsmDir = path.join(rootWt, 'assemblies', 'aux_board');

            await fs.mkdir(sensorModDir, { recursive: true });
            await fs.mkdir(powerModDir, { recursive: true });
            await fs.mkdir(mainAsmDir, { recursive: true });
            await fs.mkdir(auxAsmDir, { recursive: true });

            await fs.writeFile(path.join(sensorModDir, 'sensor_block.tsx'), 'export const SensorBlock = () => <chip name="S1" />;');
            await fs.writeFile(path.join(powerModDir, 'power_block.scud'), '# Power Block SCUD');
            await fs.writeFile(path.join(mainAsmDir, 'main_board.tsx'), 'export default () => <board />;');
            await fs.writeFile(path.join(auxAsmDir, 'aux_board.scud'), '# Aux Board SCUD');

            const discoveredModules = discoverModulesOnDisk(rootWt, projDir);
            expect(discoveredModules).toContain('sensor_block');
            expect(discoveredModules).toContain('power_block');

            const discoveredAssemblies = discoverAssembliesOnDisk(rootWt, projDir);
            expect(discoveredAssemblies).toContain('main_board');
            expect(discoveredAssemblies).toContain('aux_board');
        });

        it('discovers legacy fallback assemblies when loose root .scud/.tsx exist without assemblies/', async () => {
            const legacyDir = path.join(tempWorkspace, 'legacy_fixture');
            await fs.mkdir(legacyDir, { recursive: true });
            await fs.writeFile(path.join(legacyDir, 'telemetry_board.scud'), '# Telemetry');

            const asms = discoverAssembliesOnDisk(legacyDir);
            expect(asms).toContain('telemetry_board');
        });
    });

    describe('2. SQLite Ledger Synchronization (syncStateDbWithFilesystem)', () => {
        it('synchronizes discovered modules and assemblies into project_modules table idempotently', async () => {
            const stateDbDir = path.join(projDir, '.vhl');
            await fs.mkdir(stateDbDir, { recursive: true });
            const db = await open({
                filename: path.join(stateDbDir, 'state.db'),
                driver: sqlite3.Database
            });

            await db.exec(`
                CREATE TABLE IF NOT EXISTS project_modules (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    module_name TEXT UNIQUE NOT NULL,
                    module_type TEXT,
                    rel_path TEXT NOT NULL,
                    description TEXT,
                    status TEXT DEFAULT 'ACTIVE',
                    created_at DATETIME NOT NULL
                );
            `);

            const mgr = new VHLWorkspaceManager(tempWorkspace);
            await mgr.loadProject(PROJECT_NAME);

            // Verify rows in project_modules
            const rows = await db.all('SELECT * FROM project_modules');
            const modNames = rows.map(r => r.module_name);
            expect(modNames).toContain('sensor_block');
            expect(modNames).toContain('power_block');
            expect(modNames).toContain('main_board');
            expect(modNames).toContain('aux_board');

            const sensorRow = rows.find(r => r.module_name === 'sensor_block');
            expect(sensorRow.module_type).toBe('MODULE');
            expect(sensorRow.status).toBe('ACTIVE');

            const asmRow = rows.find(r => r.module_name === 'main_board');
            expect(asmRow.module_type).toBe('ASSEMBLY');
            expect(asmRow.status).toBe('ACTIVE');

            // Verify manager's project_modules only includes worker modules (not assemblies)
            expect(mgr.project_modules).toContain('sensor_block');
            expect(mgr.project_modules).toContain('power_block');
            expect(mgr.project_modules).not.toContain('main_board');
            expect(mgr.project_modules).not.toContain('aux_board');

            // Verify idempotency
            await mgr.syncStateDbWithFilesystem(db, ['sensor_block', 'power_block'], ['main_board', 'aux_board']);
            const rowsAfter = await db.all('SELECT * FROM project_modules');
            expect(rowsAfter.length).toBe(rows.length);

            await db.close();
            await mgr.closeProject();
        });
    });

    describe('3. Root Cluster Scaffolding (Master Archy & Namespaced Assembly Triads)', () => {
        it('provisions Master Archy card and scoped assembly triads under root worktree', async () => {
            await scaffoldRootCluster(rootWt, PROJECT_NAME, PROJECT_ROOT, ['main_board', 'aux_board']);

            const wellKnownDir = path.join(rootWt, '.agents', 'well_known');

            // 1. Verify Master Archy card is provisioned at .agents/well_known/archy.json
            const masterArchyFile = path.join(wellKnownDir, 'archy.json');
            expect(existsSync(masterArchyFile)).toBe(true);
            const masterArchyCard = JSON.parse(await fs.readFile(masterArchyFile, 'utf-8'));
            expect(masterArchyCard.name).toBe('archy');
            expect(masterArchyCard.capabilities).toContain('PR_REVIEW');
            expect(masterArchyCard.capabilities).toContain('BOUNDARY_ENFORCEMENT');
            expect(masterArchyCard.capabilities).toContain('HIL_ESCALATION');
            expect(masterArchyCard.system_prompt).toContain('Master Archy');
            expect(masterArchyCard.system_prompt).toContain('system-boundary.md');

            // 2. Verify scoped assembly agent triads
            for (const asm of ['main_board', 'aux_board']) {
                expect(existsSync(path.join(wellKnownDir, `${asm}_archy.json`))).toBe(true);
                expect(existsSync(path.join(wellKnownDir, `${asm}_ana.json`))).toBe(true);
                expect(existsSync(path.join(wellKnownDir, `${asm}_layout.json`))).toBe(true);

                const asmArchy = JSON.parse(await fs.readFile(path.join(wellKnownDir, `${asm}_archy.json`), 'utf-8'));
                expect(asmArchy.system_prompt).toContain(`assemblies/${asm}/`);

                const asmAna = JSON.parse(await fs.readFile(path.join(wellKnownDir, `${asm}_ana.json`), 'utf-8'));
                expect(asmAna.system_prompt).toContain(`assemblies/${asm}/`);

                const asmLayout = JSON.parse(await fs.readFile(path.join(wellKnownDir, `${asm}_layout.json`), 'utf-8'));
                expect(asmLayout.system_prompt).toContain(`assemblies/${asm}/`);
            }

            // 3. Verify root governance and assembly workflows
            const workflowsDir = path.join(rootWt, '.agents', 'workflows');
            const govPath = path.join(workflowsDir, 'root_governance.md');
            expect(existsSync(govPath)).toBe(true);
            const govContent = await fs.readFile(govPath, 'utf-8');
            expect(govContent).toContain('Master Archy');
            expect(govContent).toContain('Pull Request & Branch Integration Workflow');
            expect(govContent).toContain('Conflict Resolution & Human-in-the-Loop (HIL) Escalation');

            const asmWfPath = path.join(workflowsDir, 'assembly_synthesis.md');
            expect(existsSync(asmWfPath)).toBe(true);
            const asmWfContent = await fs.readFile(asmWfPath, 'utf-8');
            expect(asmWfContent).toContain('assemblies/<assembly>/');

            // 4. Validate cards using MESH card validator
            const cardsToValidate = [
                masterArchyFile,
                path.join(wellKnownDir, 'main_board_archy.json'),
                path.join(wellKnownDir, 'main_board_ana.json'),
                path.join(wellKnownDir, 'main_board_layout.json'),
                path.join(wellKnownDir, 'aux_board_archy.json'),
                path.join(wellKnownDir, 'aux_board_ana.json'),
                path.join(wellKnownDir, 'aux_board_layout.json')
            ];

            const validateScript = `
import sys
for dev_path in ["/Users/vivek/Agentics/MESH_Dev", "/Users/vivek/Agentics/MESH_Installed"]:
    if dev_path not in sys.path: sys.path.insert(0, dev_path)
try:
    from mesh.core.card_validator import load_and_validate_agent_card_file
except ImportError:
    from mosaic.core.card_validator import load_and_validate_agent_card_file

for p in sys.argv[1:]:
    valid, _, errs = load_and_validate_agent_card_file(p)
    if not valid or errs:
        print(f"Validation failed: {p}: {errs}", file=sys.stderr)
        sys.exit(1)
print("ALL_CARDS_VALID")
`;
            const checkOut = execSync(`python3 -c '${validateScript}' ${cardsToValidate.join(' ')}`).toString();
            expect(checkOut).toContain('ALL_CARDS_VALID');
        });
    });

    describe('4. Module Cluster Scaffolding (modules/${moduleName}/ without Workspace/)', () => {
        it('scaffolds module cluster with agent cards and workflow targeting modules/${moduleName}/ without Workspace/', async () => {
            await scaffoldModuleCluster(sensorWt, 'sensor_block', PROJECT_NAME, PROJECT_ROOT);

            const wellKnownDir = path.join(sensorWt, '.agents', 'well_known');
            const archyCard = JSON.parse(await fs.readFile(path.join(wellKnownDir, 'archy.json'), 'utf-8'));
            const librarianCard = JSON.parse(await fs.readFile(path.join(wellKnownDir, 'librarian.json'), 'utf-8'));
            const anaCard = JSON.parse(await fs.readFile(path.join(wellKnownDir, 'ana.json'), 'utf-8'));

            // Verify no Workspace references in agent prompts
            expect(archyCard.system_prompt).not.toContain('Workspace');
            expect(archyCard.system_prompt).toContain('modules/sensor_block/');
            expect(archyCard.system_prompt).toContain('modules/sensor_block/imports/');

            expect(librarianCard.system_prompt).not.toContain('Workspace');
            expect(librarianCard.system_prompt).toContain('modules/sensor_block/imports/');

            expect(anaCard.system_prompt).not.toContain('Workspace');
            expect(anaCard.system_prompt).toContain('modules/sensor_block/sensor_block.tsx');

            // Verify workflow contract references flattened layout
            const wfContent = await fs.readFile(path.join(sensorWt, '.agents', 'workflows', 'module_synthesis.md'), 'utf-8');
            expect(wfContent).not.toContain('sensor_block/Workspace/');
            expect(wfContent).toContain('modules/sensor_block/');
            expect(wfContent).toContain('modules/sensor_block/imports/');
        });
    });

    describe('5. WebUI Circuit Routes and Project Validation', () => {
        it('validates project containing modules/ or assemblies/ directories', async () => {
            const validMod = await isValidVhlProject(rootWt, PROJECT_NAME);
            expect(validMod.valid).toBe(true);

            // Standalone folder with only modules/
            const onlyModulesPath = path.join(tempWorkspace, 'only_modules_test');
            await fs.mkdir(path.join(onlyModulesPath, 'modules'), { recursive: true });
            const result = await isValidVhlProject(onlyModulesPath, 'only_modules_test');
            expect(result.valid).toBe(true);
        });

        it('GET /api/projects/:projectId/modules/:moduleName/circuit serves standardized modules/${mod}/${mod}.tsx with imports', async () => {
            // Write circuit and imports into standardized modules/sensor_block/
            const modDir = path.join(sensorWt, 'modules', 'sensor_block');
            const importsDir = path.join(modDir, 'imports');
            await fs.mkdir(importsDir, { recursive: true });

            await fs.writeFile(
                path.join(modDir, 'sensor_block.tsx'),
                'import { SensorChip } from "./imports/SensorChip";\nexport const SensorBlock = () => <SensorChip />;'
            );
            await fs.writeFile(
                path.join(importsDir, 'SensorChip.tsx'),
                'export const SensorChip = () => <chip name="S1" />;'
            );

            const res = await fetch(`${baseUrl}/api/projects/${PROJECT_NAME}/modules/sensor_block/circuit`);
            expect(res.status).toBe(200);

            const fsMap = await res.json();
            expect(fsMap['sensor_block.tsx']).toBeDefined();
            expect(fsMap['sensor_block.tsx']).toContain('circuit.add(<SensorBlock />)');
            expect(fsMap['./imports/SensorChip.tsx']).toBeDefined();
            expect(fsMap['./imports/SensorChip.tsx']).toContain('SensorChip');
        });

        it('POST /api/circuit/evaluate resolves circuits prioritizing modules/ path', async () => {
            const res = await fetch(`${baseUrl}/api/circuit/evaluate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    project_id: PROJECT_NAME,
                    module_name: 'sensor_block',
                    circuit_name: 'sensor_block.tsx'
                })
            });

            expect(res.status).toBe(200);
            const data = await res.json();
            expect(data).toHaveProperty('decision');
            expect(data).toHaveProperty('logs');
        });
    });
});
