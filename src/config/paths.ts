// src/config/paths.ts

import path from "path";
import { fileURLToPath } from "url";
import { existsSync } from "fs";
import * as os from 'os';

/**
 * Node.js ES modules do not provide __dirname / __filename.
 * This is the canonical, runtime-safe way to reconstruct them.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * PROJECT_ROOT
 *
 * This file lives at:
 *   src/config/paths.ts   (dev)
 *   dist/config/paths.js  (prod)
 *
 * Going two levels up always lands us at project root.
 */
export const PROJECT_ROOT = path.resolve(__dirname, "..", "..");

/**
 * Source directory (TypeScript)
 * Useful for tools that need to reason about original sources.
 */
export const SRC_DIR = path.join(PROJECT_ROOT, "src");

/**
 * Local component library directory.
 *
 * This is the ONLY place where librarian-added and imported components live.
 * Anything here is guaranteed to be validated.
 */
export const LOCAL_LIBRARY_DIR = process.env.VHL_LIBRARY_DIR || path.join(PROJECT_ROOT, "lib");

/**
 * Imports directory.
 * Historically separate, now unified with LOCAL_LIBRARY_DIR.
 */
export const IMPORTS_DIR = LOCAL_LIBRARY_DIR;

/**
 * Temporary working directory.
 *
 * Used for:
 * - staging new components
 * - validation harness execution
 * - transient files
 *
 * This directory may be created and deleted freely.
 */
export const TEMP_DIR = path.join(PROJECT_ROOT, ".tmp");

/**
 * Canonical user workspace directory.
 *
 * Standardized to ~/Documents/vhl-projects (or ~/vhl-projects).
 * Storing user projects inside the source code tree is an antipattern; user projects
 * belong in the user document space, exactly like KiCad or Arduino.
 */
function resolveWorkspaceDir(): string {
    if (process.env.VHL_WORKSPACE_DIR) {
        return path.resolve(process.env.VHL_WORKSPACE_DIR);
    }
    const docsDir = path.join(os.homedir(), "Documents");
    return existsSync(docsDir)
        ? path.join(docsDir, "vhl-projects")
        : path.join(os.homedir(), "vhl-projects");
}

export const WORKSPACE_DIR = resolveWorkspaceDir();
