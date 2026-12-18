const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("../renderer/node_modules/jsdom");
const grid = readFileSync(path.join(__dirname, "../renderer/src/test/grid.fixture.html"), "utf8");
const { collectFrames, portalUrl } = require("./dist/examPortal");

test("portal permits web addresses only", () => {
  for (const url of ["file:///private", "javascript:alert(1)", "http://localhost/", "https://a:b@portal.invalid/"])
    assert.throws(() => portalUrl(url));
  for (const scheme of ["http:", "https:"])
    assert.equal(portalUrl(scheme + "//portal.invalid/"), scheme + "//portal.invalid/");
});

test("extract split grid and standard nested frame without credentials", async () => {
  const dom = new JSDOM(grid + '<input type=password value="fixture-secret"><iframe></iframe>', {
    runScripts: "outside-only",
  });
  const inner = dom.window.frames[0];
  inner.document.body.innerHTML =
    "<table><tr><td>科目</td><td>考试时间</td></tr><tr><td>合成乙</td><td>2027/1/5 10:00</td></tr></table>";
  const framesInSubtree = [dom.window, inner].map((frame) => ({
    executeJavaScript: async (code) => frame.eval(code),
  }));
  const rows = await collectFrames({ framesInSubtree });
  assert.equal(rows.length, 3);
  assert.equal(rows[1].time, "2027-01-10(10:10-12:00)");
  assert.equal(rows[2].title, "合成乙");
  assert.ok(!JSON.stringify(rows).includes("fixture-secret"));
  dom.window.close();
});

test("temporary window has a unique partition, rejects foreign senders and clears on extract/reset", async (t) => {
  const key = require.resolve("electron"),
    old = require.cache[key];
  const memory = new EventEmitter(),
    profiles = [];
  let handler,
    win,
    clears = 0,
    reads = 0;
  Object.assign(memory, {
    clearStorageData: async () => {
      clears++;
    },
    closeAllConnections: async () => {},
    setPermissionCheckHandler() {},
    setPermissionRequestHandler() {},
  });
  class Window extends EventEmitter {
    constructor(options) {
      super();
      win = this;
      this.opts = options;
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler() {},
        mainFrame: {
          framesInSubtree: [
            {
              executeJavaScript: async () => {
                reads++;
                if (reads === 1) return [];
                if (reads === 2) return [{ title: "合成课程", time: "待定" }];
                return [{ title: "合成课程", time: "2027-01-10(10:10-12:00)" }];
              },
            },
          ],
        },
      });
    }
    isDestroyed() {
      return !!this.dead;
    }
    destroy() {
      this.dead = true;
      this.emit("closed");
    }
    async loadURL() {}
  }
  require.cache[key] = {
    exports: {
      BrowserWindow: Window,
      app: new EventEmitter(),
      session: {
        fromPartition: (name) => {
          profiles.push(name);
          return memory;
        },
      },
      ipcMain: {
        handle: (_, fn) => {
          handler = fn;
        },
      },
    },
  };
  const file = require.resolve("./dist/examPortal");
  delete require.cache[file];
  const portal = require(file);
  t.after(() => {
    require.cache[key] = old;
    delete require.cache[file];
  });
  const sender = { mainFrame: {} },
    event = { sender, senderFrame: sender.mainFrame };
  const reset = portal.installExamPortal(() => ({ webContents: sender, isDestroyed: () => false }));
  await assert.rejects(handler({ ...event, senderFrame: {} }, "open", "https://portal.invalid"));
  await handler(event, "open", "http://portal.invalid");
  const prefs = win.opts.webPreferences;
  assert.ok(
    prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.preload && prefs.session === memory,
  );
  assert.equal(reads, 0);
  let blocked = false;
  win.webContents.emit("will-frame-navigate", {
    url: "file:///private",
    preventDefault() {
      blocked = true;
    },
  });
  assert.ok(blocked);
  await t.test("empty extraction preserves the login until a successful retry", async () => {
    assert.deepEqual(await handler(event, "extract"), []);
    assert.deepEqual(await handler(event, "extract"), []);
    assert.ok(!win.isDestroyed() && clears === 0);
    assert.equal((await handler(event, "extract"))[0].title, "合成课程");
    assert.equal(profiles.length, 1);
    assert.ok(win.dead && clears === 1 && reads === 3);
    await assert.rejects(handler(event, "extract"), /请先打开教务系统/);
  });
  await handler(event, "open", "https://portal.invalid");
  reset();
  assert.equal(clears, 2);
  assert.notEqual(profiles[0], profiles[1]);
  assert.ok(profiles.every((name) => !name.startsWith("persist:")));
});
