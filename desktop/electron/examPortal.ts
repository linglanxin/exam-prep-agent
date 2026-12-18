import { app, BrowserWindow, ipcMain, session, type WebFrameMain } from "electron";
import { randomUUID } from "node:crypto";
import { examRows, type ExamFields } from "./examTable";

export function portalUrl(value: unknown): string {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim()))
    throw Error("请输入 HTTP 或 HTTPS 教务网址");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Error("教务网址无效");
  }
  if (url.username || url.password || /^(localhost\.?|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(url.hostname))
    throw Error("不支持本机地址或带登录凭据的网址");
  return url.href;
}

export async function collectFrames(main: Pick<WebFrameMain, "framesInSubtree">) {
  const script = "(" + examRows.toString() + ")(document)";
  const result: ExamFields[] = [];
  const frames = main.framesInSubtree;
  if (frames.length > 100) throw Error("页面包含过多框架，请单独打开考试查询页");
  for (const frame of frames) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rows: unknown = await Promise.race([
        frame.executeJavaScript(script),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("读取超时")), 3000);
        }),
      ]);
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const item: ExamFields = {};
        for (const key of ["title", "name", "time", "date", "location", "seat", "note"] as const)
          if (typeof row[key] === "string") item[key] = row[key].slice(0, 500);
        if ((item.title || item.name) && (item.time || item.date)) result.push(item);
        if (result.length > 500) throw new RangeError();
      }
    } catch (error) {
      if (error instanceof RangeError || String(error).includes("500 条考试"))
        throw Error("一次最多提取 500 条考试，请缩小查询范围");
      // An iframe can disappear during navigation. Never forward its page or error text.
    } finally {
      clearTimeout(timer);
    }
  }
  return result;
}

export function installExamPortal(owner: () => BrowserWindow | null) {
  let current: BrowserWindow | null = null;
  function close() {
    const win = current;
    current = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
  app.on("before-quit", close);
  ipcMain.handle("exam:portal", async (event, op, value) => {
    const host = owner();
    if (
      !host ||
      host.isDestroyed() ||
      event.sender !== host.webContents ||
      event.senderFrame !== host.webContents.mainFrame
    )
      throw Error("窗口不可用");
    if (op === "close") {
      close();
      return;
    }
    if (op === "extract") {
      const win = current;
      if (!win || win.isDestroyed()) throw Error("请先打开教务系统");
      try {
        const rows = await collectFrames(win.webContents.mainFrame);
        if (current !== win) throw Error("教务窗口已关闭");
        return rows;
      } finally {
        if (current === win) close();
      }
    }
    if (op !== "open") throw Error("操作不可用");
    const target = portalUrl(value);
    close();
    const memory = session.fromPartition("exam-" + randomUUID(), { cache: false });
    memory.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
    memory.setPermissionCheckHandler(() => false);
    memory.on("will-download", (e) => e.preventDefault());
    const win = new BrowserWindow({
      width: 1140,
      height: 800,
      autoHideMenuBar: true,
      title: "教务系统 · 临时窗口",
      webPreferences: {
        session: memory,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        devTools: false,
        webviewTag: false,
      },
    });
    current = win;
    win.once("closed", () => {
      if (current === win) current = null;
      void memory.clearStorageData().catch(() => {});
      void memory.closeAllConnections().catch(() => {});
    });
    const contents = win.webContents;
    function allowed(url: string) {
      try {
        portalUrl(url);
        return true;
      } catch {
        return false;
      }
    }
    contents.on("will-frame-navigate", (event) => {
      if (!allowed(event.url) && event.url !== "about:blank" && event.url !== "about:srcdoc")
        event.preventDefault();
    });
    contents.on("will-redirect", (event, url) => {
      if (!allowed(url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (current === win && allowed(url)) void win.loadURL(url).catch(() => {});
      return { action: "deny" };
    });
    try {
      await win.loadURL(target);
    } catch {
      if (current === win) {
        close();
        throw Error("无法打开教务页，请检查地址和校园网连接");
      }
    }
  });
  return close;
}
