import { contextBridge, ipcRenderer } from "electron";

export interface RuntimeConfig {
  localApiToken: string;
  localAgentUrl: string;
  cloudHelperUrl: string;
  pdfjsAssetBaseUrl?: string;
}

export interface DesktopSession {
  accessToken: string;
  expiresAt: string;
  cachedAt?: number;
  user: {
    user_id: string;
    email: string;
    role: "admin" | "student";
  };
}

contextBridge.exposeInMainWorld("desktopBridge", {
  examPortal: (op:string,value?:string)=>ipcRenderer.invoke("exam:portal",op,value),
  finals: (op:string,reader:string,value?:string)=>ipcRenderer.invoke("finals:workspace",op,reader,value),
  scanFolder: (op:string,id?:string)=>ipcRenderer.invoke("library:scan",op,id),
  studyBridge: (op:string,value?:unknown)=>ipcRenderer.invoke("study:bridge",op,value),
  getRuntimeConfig: (): Promise<RuntimeConfig> => ipcRenderer.invoke("runtime:get-config"),
  saveSession: (session: DesktopSession): Promise<{ ok: boolean }> => ipcRenderer.invoke("session:save", session),
  loadCachedSession: (): Promise<DesktopSession | null> => ipcRenderer.invoke("session:load"),
  clearSession: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("session:clear"),
  openMaterialRawFile: (rawRelPath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("material:open-raw", rawRelPath),
  openExternalUrl: (url: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("shell:open-external", url),
});
