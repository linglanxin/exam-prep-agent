// Run with Electron after build:electron. No account, server or real records needed.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { collectFrames } = require("./dist/examPortal");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "exam-smoke-")));
const timeout = setTimeout(() => app.exit(1), 15000);
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: "fixture" },
    });
    const html =
      fs.readFileSync(path.join(__dirname, "../renderer/src/test/grid.fixture.html"), "utf8") +
      '<iframe srcdoc="<table><tr><th>课程</th><th>时间</th></tr><tr><td>合成乙</td><td>2027/01/10 10:10</td></tr></table>"></iframe>';
    await win.loadURL("data:text/html;charset=utf-8;base64," + Buffer.from(html).toString("base64"));
    const rows = await collectFrames(win.webContents.mainFrame);
    assert.equal(rows.length, 3);
    assert.equal(rows.filter((r) => r.title === "合成课程甲").length, 2);
    assert.ok(rows.some((r) => r.title === "合成乙"));
    console.log("PASS Electron sandbox: jqGrid + iframe (3 rows)");
    clearTimeout(timeout);
    app.exit(0);
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
