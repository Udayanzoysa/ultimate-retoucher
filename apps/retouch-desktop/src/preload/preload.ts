import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AppState, MenuCommand, RetouchBridge } from "../shared/contract.ts";

// Each call is its own named channel; the renderer never gets ipcRenderer itself.
const call = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(`retouch:${name}`, ...args);

const bridge: RetouchBridge = {
  getState: call("getState"),
  onState(listener: (state: AppState) => void) {
    const forward = (_event: unknown, state: AppState) => listener(state);
    ipcRenderer.on("retouch:state", forward);
    return () => { ipcRenderer.off("retouch:state", forward); };
  },
  onMenuCommand(listener: (command: MenuCommand) => void) {
    const forward = (_event: unknown, command: MenuCommand) => listener(command);
    ipcRenderer.on("retouch:menu", forward);
    return () => { ipcRenderer.off("retouch:menu", forward); };
  },
  setMenuState: call("setMenuState"),
  openPhotos: call("openPhotos"),
  openFolder: call("openFolder"),
  addPhotos: call("addPhotos"),
  dropPaths: call("dropPaths"),
  // Dropped files: only the preload can learn their paths. A file that is not on disk has none and is left out.
  pathsFor: (files: File[]) => files.map((file) => webUtils.getPathForFile(file)).filter((path) => path !== ""),
  openSession: call("openSession"),
  closeSession: call("closeSession"),
  renameSession: call("renameSession"),
  removeSession: call("removeSession"),
  relinkPhoto: call("relinkPhoto"),
  setSessionEngine: call("setSessionEngine"),
  engineFacts: call("engineFacts"),
  processPremium: call("processPremium"),
  exportPhotos: call("exportPhotos"),
  saveBack: call("saveBack"),
  retryExport: call("retryExport"),
  retryBatch: call("retryBatch"),
  cancelBatch: call("cancelBatch"),
  pauseExports: call("pauseExports"),
  resumeExports: call("resumeExports"),
  setExportWorkers: call("setExportWorkers"),
  exportRows: call("exportRows"),
  openExportFolder: call("openExportFolder"),
  cancelExport: call("cancelExport"),
  showExport: call("showExport"),
  saveTemplate: call("saveTemplate"),
  deleteTemplate: call("deleteTemplate"),
  chooseFolder: call("chooseFolder"),
  dismissNotice: call("dismissNotice"),
  dismissImport: call("dismissImport"),
  setRetouch: call("setRetouch"),
  setCloudTools: call("setCloudTools"),
  applyToPhotos: call("applyToPhotos"),
  openTools: call("openTools"),
  retryTool: call("retryTool"),
  toolChange: call("toolChange"),
  saveMask: call("saveMask"),
  loadMask: call("loadMask"),
  skinMask: call("skinMask"),
  skinMaskData: call("skinMaskData"),
  setSkinMask: call("setSkinMask"),
  saveSkinMask: call("saveSkinMask"),
  setRaw: call("setRaw"),
  beginRawWorkspace: call("beginRawWorkspace"),
  finishRawWorkspace: call("finishRawWorkspace"),
  rawNeutral: call("rawNeutral"),
  accountSignIn: call("accountSignIn"),
  accountRenew: call("accountRenew"),
  accountSignOut: call("accountSignOut"),
  accountOpenDevices: call("accountOpenDevices"),
};

contextBridge.exposeInMainWorld("retouch", bridge);
