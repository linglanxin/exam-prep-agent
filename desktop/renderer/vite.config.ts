import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

function pdfjsStaticAssetsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(__dirname, "node_modules/pdfjs-dist");
  let outDir = path.resolve(__dirname, "dist");

  return {
    name: "copy-pdfjs-static-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const targetRoot = path.join(outDir, "pdfjs");
      fs.mkdirSync(targetRoot, { recursive: true });

      const workerSrc = path.join(pdfjsRoot, "build", "pdf.worker.min.mjs");
      if (fs.existsSync(workerSrc)) {
        fs.copyFileSync(workerSrc, path.join(targetRoot, "pdf.worker.min.mjs"));
      }
      for (const dirName of ["cmaps", "standard_fonts"] as const) {
        const srcDir = path.join(pdfjsRoot, dirName);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, path.join(targetRoot, dirName), { recursive: true });
        }
      }
    },
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const reqPath = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/+/, "");
        if (!reqPath || reqPath.includes("..")) {
          next();
          return;
        }
        let target: string;
        if (reqPath === "pdf.worker.min.mjs") {
          target = path.join(pdfjsRoot, "build", "pdf.worker.min.mjs");
        } else {
          target = path.resolve(pdfjsRoot, reqPath);
          if (!target.startsWith(pdfjsRoot + path.sep)) {
            res.statusCode = 403;
            res.end("Forbidden");
            return;
          }
        }
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
          next();
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.setHeader(
          "Content-Type",
          ext === ".mjs" || ext === ".js" ? "application/javascript; charset=utf-8" : "application/octet-stream"
        );
        fs.createReadStream(target).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: "./",
  server: {
    fs: { allow: [__dirname, path.resolve(__dirname, "../electron/examTable.ts")] },
  },
  plugins: [react(), pdfjsStaticAssetsPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/test/setup.ts",
  },
});
