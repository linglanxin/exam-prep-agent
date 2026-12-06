declare const __dirname: string;
declare const process: {
  env: Record<string, string | undefined>;
  platform: string;
  resourcesPath: string;
};

declare class Buffer extends Uint8Array {
  static from(data: string | Uint8Array, encoding?: string): Buffer;
  static concat(list: Uint8Array[]): Buffer;
  toString(encoding?: string): string;
  subarray(begin?: number, end?: number): Buffer;
}

declare module "node:child_process" {
  export interface ChildProcess {
    pid?: number;
    killed: boolean;
    kill(signal?: string): boolean;
    on(event: string, listener: (...args: any[]) => void): this;
  }
  export function spawn(command: string, args: string[], options?: Record<string, any>): ChildProcess;
}

declare module "node:crypto" {
  const crypto: {
    randomBytes(size: number): Buffer;
    createCipheriv(alg: string, key: Buffer, iv: Buffer): {
      update(data: string, enc: string): Buffer;
      final(): Buffer;
      getAuthTag(): Buffer;
    };
    createDecipheriv(alg: string, key: Buffer, iv: Buffer): {
      setAuthTag(tag: Buffer): void;
      update(data: Buffer): Buffer;
      final(): Buffer;
    };
  };
  export default crypto;
}

declare module "node:fs" {
  const fs: {
    existsSync(p: string): boolean;
    readFileSync(p: string, enc: string): string;
    readFileSync(p: string): Buffer;
    writeFileSync(p: string, data: string | Buffer, opts?: Record<string, any>): void;
    appendFileSync(p: string, data: string, enc?: string): void;
    openSync(p: string, flags: string): number;
    closeSync(fd: number): void;
    mkdirSync(p: string, opts?: { recursive?: boolean }): void;
    rmSync(p: string, opts?: { force?: boolean; recursive?: boolean }): void;
  };
  export default fs;
}

declare module "node:http" {
  export interface IncomingMessage {
    statusCode?: number;
    resume(): void;
  }
  export interface ClientRequest {
    on(event: string, listener: (...args: any[]) => void): this;
    setTimeout(msecs: number, callback?: () => void): this;
    destroy(): void;
  }
  const http: {
    get(
      url: string,
      options: { headers?: Record<string, string>; timeout?: number },
      callback: (res: IncomingMessage) => void
    ): ClientRequest;
  };
  export default http;
}

declare module "node:path" {
  const path: {
    join(...paths: string[]): string;
    resolve(...paths: string[]): string;
    dirname(p: string): string;
    extname(p: string): string;
    isAbsolute(p: string): boolean;
    sep: string;
  };
  export default path;
}

declare module "electron" {
  export interface App {
    isPackaged: boolean;
    getAppPath(): string;
    getPath(name: string): string;
    whenReady(): Promise<void>;
    on(event: string, listener: (...args: any[]) => void): void;
    quit(): void;
  }
  export interface WebContents {
    toggleDevTools(): void;
    on(event: string, listener: (...args: any[]) => void): void;
  }
  export class BrowserWindow {
    constructor(options?: Record<string, any>);
    webContents: WebContents;
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    setMenuBarVisibility(visible: boolean): void;
    on(event: string, listener: (...args: any[]) => void): void;
    static getAllWindows(): BrowserWindow[];
  }
  export const Menu: {
    setApplicationMenu(menu: any): void;
  };
  export const session: {
    defaultSession: {
      webRequest: {
        onHeadersReceived(
          filter: { urls: string[] },
          listener: (
            details: { responseHeaders?: Record<string, string[]> },
            callback: (resp: { responseHeaders?: Record<string, string[]> }) => void
          ) => void
        ): void;
      };
    };
  };
  export const app: App;
  export const ipcMain: {
    handle(channel: string, listener: (event: any, ...args: any[]) => any): void;
  };
  export const ipcRenderer: {
    invoke(channel: string, ...args: any[]): Promise<any>;
  };
  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: Record<string, any>): void;
  };
  export const safeStorage: {
    isEncryptionAvailable(): boolean;
    encryptString(plainText: string): Buffer;
    decryptString(encrypted: Buffer): string;
  };
  export const protocol: {
    registerSchemesAsPrivileged(
      customSchemes: Array<{
        scheme: string;
        privileges?: {
          standard?: boolean;
          secure?: boolean;
          bypassCSP?: boolean;
          allowServiceWorkers?: boolean;
          supportFetchAPI?: boolean;
          corsEnabled?: boolean;
          stream?: boolean;
        };
      }>
    ): void;
    handle(scheme: string, handler: (request: { url: string }) => Response | Promise<Response>): void;
  };
  export const shell: {
    openPath(fullPath: string): Promise<string>;
    openExternal(url: string): Promise<void>;
  };
}
