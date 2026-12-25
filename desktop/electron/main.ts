import {installExamPortal} from "./examPortal";
import {installScan} from "./folderScan";
import {installFinals} from "./finalsWorkspace";
import {installConnections} from "./connections";
import { app, BrowserWindow, ipcMain, Menu, protocol, safeStorage, session, shell } from "electron";
import { ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const LOCAL_AGENT_PORT = process.env.LOCAL_AGENT_PORT || "18765";
const LOCAL_AGENT_URL = `http://127.0.0.1:${LOCAL_AGENT_PORT}`;
// Default points to localhost; set CLOUD_HELPER_URL or package a gitignored cloud-config.local.json alongside main.js.
function resolveCloudHelperUrl(): string {
  const fromEnv = (process.env.CLOUD_HELPER_URL || "").trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  try {
    const cfgPath = path.join(__dirname, "cloud-config.local.json");
    if (fs.existsSync(cfgPath)) {
      const rawText = fs.readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, "").trim();
      const parsed = JSON.parse(rawText) as { cloudHelperUrl?: string };
      if (parsed?.cloudHelperUrl && parsed.cloudHelperUrl.trim()) {
        return parsed.cloudHelperUrl.trim().replace(/\/+$/, "");
      }
    }
  } catch {
    // ignore malformed optional config
  }
  return "http://127.0.0.1:18090";
}

const CLOUD_HELPER_URL = resolveCloudHelperUrl();
const OFFLINE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Generate random 32-byte token per Electron launch for X-Local-Token protection.
const LOCAL_API_TOKEN = crypto.randomBytes(32).toString("hex");

// Register privileged custom protocol for serving bundled PDF.js worker, CMaps, and standard fonts under file://.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "pdfjs-asset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true,
    },
  },
]);

interface CachedSession {
  accessToken: string;
  expiresAt: string;
  cachedAt: number;
  user: {
    user_id: string;
    email: string;
    role: "admin" | "student";
  };
}

let sidecarProcess: ChildProcess | null = null;
let sidecarLogFd: number | null = null;
let mainWindow: BrowserWindow | null = null;
const clearScans=installScan(()=>mainWindow);
const clearFinals=installFinals(()=>mainWindow);
const resetScan=()=>{ clearScans(); clearFinals(); };
let closeExamPortal=()=>{};
let resetConnections=()=>{};

function getSidecarLogPath(): string {
  return path.join(app.getPath("userData"), "local_agent.log");
}

function appendSidecarLog(line: string): void {
  try {
    const logPath = getSidecarLogPath();
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
  } catch {
    // ignore log write failure
  }
}

function getSessionCachePath(): string {
  return path.join(app.getPath("userData"), "session-cache.enc");
}

function getFallbackSecret(): Buffer {
  const keyPath = path.join(app.getPath("userData"), ".session.key");
  if (fs.existsSync(keyPath)) {
    return Buffer.from(fs.readFileSync(keyPath, "utf8").trim(), "hex");
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(keyPath, key.toString("hex"), { mode: 0o600 });
  return key;
}

function encryptPayload(plaintext: string): Buffer {
  if (safeStorage.isEncryptionAvailable()) {
    return Buffer.concat([Buffer.from("SAFE:"), safeStorage.encryptString(plaintext)]);
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getFallbackSecret(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("AESG:"), iv, tag, encrypted]);
}

function decryptPayload(blob: Buffer): string | null {
  try {
    const header = blob.subarray(0, 5).toString("utf8");
    const body = blob.subarray(5);
    if (header === "SAFE:" && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(body);
    }
    if (header === "AESG:" && body.length > 28) {
      const iv = body.subarray(0, 12);
      const tag = body.subarray(12, 28);
      const ciphertext = body.subarray(28);
      const decipher = crypto.createDecipheriv("aes-256-gcm", getFallbackSecret(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    }
  } catch {
    return null;
  }
  return null;
}

function saveSessionCache(session: Omit<CachedSession, "cachedAt">): void {
  const payload: CachedSession = {
    ...session,
    cachedAt: Date.now(),
  };
  const cachePath = getSessionCachePath();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, encryptPayload(JSON.stringify(payload)));
}

function loadSessionCache(): CachedSession | null {
  const cachePath = getSessionCachePath();
  if (!fs.existsSync(cachePath)) {
    return null;
  }
  const raw = decryptPayload(fs.readFileSync(cachePath));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as CachedSession;
    if (!parsed.accessToken || !parsed.cachedAt) {
      return null;
    }
    if (Date.now() - parsed.cachedAt > OFFLINE_CACHE_MAX_AGE_MS) {
      clearSessionCache();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearSessionCache(): void {
  const cachePath = getSessionCachePath();
  if (fs.existsSync(cachePath)) {
    fs.rmSync(cachePath, { force: true });
  }
}

function getLocalAgentDataDir(): string {
  return path.join(app.getPath("userData"), "local_agent_data");
}

function startLocalAgentSidecar(): void {
  const dataDir = getLocalAgentDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const logPath = getSidecarLogPath();
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  appendSidecarLog(`Starting local_agent sidecar (packaged=${app.isPackaged}, port=${LOCAL_AGENT_PORT})`);

  const cachedSession = loadSessionCache();
  const env = {
    ...process.env,
    LOCAL_API_TOKEN,
    LOCAL_AGENT_PORT,
    LOCAL_AGENT_DATA_DIR: dataDir,
    CLOUD_HELPER_URL,
    CLOUD_AUTH_TOKEN: cachedSession?.accessToken || process.env.CLOUD_AUTH_TOKEN || "",
  };

  const localAgentDir = app.isPackaged
    ? path.join(process.resourcesPath, "local_agent")
    : path.join(app.getAppPath(), "local_agent");

  let command: string;
  let args: string[];

  if (app.isPackaged) {
    command = path.join(localAgentDir, "local_agent.exe");
    args = [];
  } else {
    const venvPython = path.join(localAgentDir, ".venv", "Scripts", "python.exe");
    command = fs.existsSync(venvPython) ? venvPython : "python";
    args = ["run_sidecar.py"];
  }

  appendSidecarLog(`Spawning command=${command} args=${JSON.stringify(args)} cwd=${localAgentDir}`);
  if (app.isPackaged && !fs.existsSync(command)) {
    appendSidecarLog(`ERROR: sidecar executable missing at ${command}`);
    return;
  }

  sidecarLogFd = fs.openSync(logPath, "a");
  sidecarProcess = spawn(command, args, {
    cwd: localAgentDir,
    env,
    stdio: ["ignore", sidecarLogFd, sidecarLogFd],
    windowsHide: true,
  });

  sidecarProcess.on("error", (err: Error) => {
    appendSidecarLog(`Sidecar spawn error: ${err.message}`);
  });

  sidecarProcess.on("exit", (code: number | null, signal: string | null) => {
    appendSidecarLog(`Sidecar exited with code=${code} signal=${signal}`);
    sidecarProcess = null;
    if (sidecarLogFd !== null) {
      try {
        fs.closeSync(sidecarLogFd);
      } catch {
        // ignore
      }
      sidecarLogFd = null;
    }
  });
}

function probeLocalHealthOnce(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      `${LOCAL_AGENT_URL}/local/health`,
      { headers: { "X-Local-Token": LOCAL_API_TOKEN }, timeout: 1000 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("error", () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForLocalAgentReady(timeoutMs = 15000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!sidecarProcess) {
      appendSidecarLog("Sidecar process is not running while waiting for /local/health");
      return false;
    }
    if (await probeLocalHealthOnce()) {
      appendSidecarLog(`local_agent ready in ${Date.now() - startedAt}ms`);
      return true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  appendSidecarLog(`WARNING: timed out waiting for local_agent after ${timeoutMs}ms`);
  return false;
}

function stopLocalAgentSidecar(): void {
  if (!sidecarProcess || sidecarProcess.killed) {
    return;
  }
  if (process.platform === "win32" && sidecarProcess.pid) {
    spawn("taskkill", ["/PID", String(sidecarProcess.pid), "/T", "/F"], { windowsHide: true });
  } else {
    sidecarProcess.kill("SIGTERM");
  }
  sidecarProcess = null;
}

function configureFileOriginCorsBridge(): void {
  const allowedTargets = [`${CLOUD_HELPER_URL}/*`, `${LOCAL_AGENT_URL}/*`];
  session.defaultSession.webRequest.onHeadersReceived({ urls: allowedTargets }, (details, callback) => {
    const headers: Record<string, string[]> = { ...(details.responseHeaders || {}) };
    headers["Access-Control-Allow-Origin"] = ["*"];
    headers["Access-Control-Allow-Headers"] = ["Authorization, Content-Type, X-Local-Token, X-Cloud-Token"];
    headers["Access-Control-Allow-Methods"] = ["GET, POST, PUT, PATCH, DELETE, OPTIONS"];
    callback({ responseHeaders: headers });
  });
}

function registerPdfjsAssetProtocol(): void {
  const pdfjsRoot = path.resolve(app.getAppPath(), "renderer", "dist", "pdfjs");
  protocol.handle("pdfjs-asset", (request) => {
    try {
      const parsed = new URL(request.url);
      const rel = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      if (!rel || rel.includes("..")) {
        return new Response("Forbidden", { status: 403 });
      }
      const target = path.resolve(pdfjsRoot, rel);
      if (target !== pdfjsRoot && !target.startsWith(pdfjsRoot + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (!fs.existsSync(target)) {
        return new Response("Not Found", { status: 404 });
      }
      const data = fs.readFileSync(target);
      const ext = path.extname(target).toLowerCase();
      const mime =
        ext === ".mjs" || ext === ".js"
          ? "application/javascript; charset=utf-8"
          : "application/octet-stream";
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch {
      return new Response("Not Found", { status: 404 });
    }
  });
}

function createMainWindow(): void {
  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  }

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    title: "期末复习 AI 助教",
    backgroundColor: "#F3F6F3",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(app.getAppPath(), "electron", "dist", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (app.isPackaged) {
    mainWindow.setMenuBarVisibility(false);
  }

  // Keep Ctrl+Shift+I (and F12) DevTools shortcut working even when the top menu bar is hidden.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    const isCtrlShiftI = input.control && input.shift && String(input.key || "").toLowerCase() === "i";
    const isF12 = input.key === "F12";
    if (input.type === "keyDown" && (isCtrlShiftI || isF12)) {
      event.preventDefault();
      mainWindow?.webContents.toggleDevTools();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    const rendererIndex = path.join(app.getAppPath(), "renderer", "dist", "index.html");
    void mainWindow.loadFile(rendererIndex);
  }

  mainWindow.webContents.on("did-start-navigation", (_e,_url,inPlace,main)=>{if(main&&!inPlace){closeExamPortal();resetConnections();resetScan();}});
  mainWindow.webContents.on("render-process-gone",()=>{closeExamPortal();resetConnections();});
  mainWindow.on("closed", () => {
    closeExamPortal();
    resetScan();
    resetConnections();
    mainWindow = null;
  });
}

ipcMain.handle("runtime:get-config", () => ({
  localApiToken: LOCAL_API_TOKEN,
  localAgentUrl: LOCAL_AGENT_URL,
  cloudHelperUrl: CLOUD_HELPER_URL,
  pdfjsAssetBaseUrl: process.env.VITE_DEV_SERVER_URL ? "/pdfjs" : "pdfjs-asset://local",
}));

ipcMain.handle("material:open-raw", async (_event, rawRelPath: string) => {
  if (typeof rawRelPath !== "string" || !rawRelPath.trim()) {
    return { ok: false, error: "原件相对路径为空" };
  }
  const normalized = rawRelPath.trim();
  if (path.isAbsolute(normalized) || normalized.includes("..")) {
    return { ok: false, error: "拒绝访问非法路径" };
  }
  const dataRoot = path.resolve(getLocalAgentDataDir());
  const target = path.resolve(dataRoot, normalized);
  if (target !== dataRoot && !target.startsWith(dataRoot + path.sep)) {
    return { ok: false, error: "路径越界访问被拒绝" };
  }
  if (!fs.existsSync(target)) {
    return { ok: false, error: "本机原件文件不存在或已被移除" };
  }
  const errMsg = await shell.openPath(target);
  return { ok: errMsg === "", error: errMsg || undefined };
});

ipcMain.handle("shell:open-external", async (_event, rawUrl: string) => {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "链接地址为空" };
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, error: "仅支持打开 HTTP/HTTPS 公开网页链接" };
    }
    await shell.openExternal(parsed.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "打开外部链接失败" };
  }
});

ipcMain.handle("session:save", (_event, session: Omit<CachedSession, "cachedAt">) => {
  resetConnections();
  saveSessionCache(session);
  return { ok: true };
});

ipcMain.handle("session:load", () => loadSessionCache());

ipcMain.handle("session:clear", () => {
  closeExamPortal();
  resetScan();
  resetConnections();
  clearSessionCache();
  return { ok: true };
});

void app.whenReady().then(async () => {
  closeExamPortal=installExamPortal(()=>mainWindow);
  resetConnections=installConnections(()=>mainWindow,()=>{
    const cached=loadSessionCache();
    if(cached && Date.parse(cached.expiresAt)>Date.now()) return cached.user.user_id;
  },LOCAL_AGENT_URL,LOCAL_API_TOKEN);
  registerPdfjsAssetProtocol();
  configureFileOriginCorsBridge();
  startLocalAgentSidecar();
  await waitForLocalAgentReady(15000);
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("before-quit", () => {
  stopLocalAgentSidecar();
});

app.on("window-all-closed", () => {
  stopLocalAgentSidecar();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
