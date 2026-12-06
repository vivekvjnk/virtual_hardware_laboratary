import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { WORKSPACE_DIR } from "../config/paths.js";
import { setProjectDir } from "./projectContext.js";
import { VHLWebUI } from "./vhlWebUI.js";

const WORKSPACE_PATH = WORKSPACE_DIR;

// Ensure canonical user workspace directory exists
if (!existsSync(WORKSPACE_PATH)) {
  await fs.mkdir(WORKSPACE_PATH, { recursive: true });
}

console.log("[VHLWebUI] Starting Native Substrate...");
console.log(`[VHLWebUI] Workspace Path: ${WORKSPACE_PATH}`);

setProjectDir(null);

const webui = new VHLWebUI(WORKSPACE_PATH);
await webui.isReady;
console.log(`[VHLWebUI] Native Substrate active on API port ${webui.getApiPort()}`);
