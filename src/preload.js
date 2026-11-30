'use strict';
// The only bridge between the page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('lightsOut', {
  getInitial: () => call('get-initial'),
  saveSettings: (patch) => call('save-settings', patch),
  start: (request) => call('start', request),
  cancel: () => call('cancel'),
  snooze: (minutes) => call('snooze', minutes),
  openApp: () => call('open-app'),
  loadSound: (scene) => call('load-sound', scene),
  hidePanel: () => call('hide-panel'),
  onSettings: (callback) => {
    const listener = (event, settings) => callback(settings);
    ipcRenderer.on('settings', listener);
    return () => ipcRenderer.removeListener('settings', listener);
  },
  dismiss: () => call('dismiss'),
  listProcesses: () => call('list-processes'),
  minimize: () => call('minimize'),
  close: () => call('close'),
  remoteInfo: () => call('remote-info'),
  remoteForget: () => call('remote-forget'),
  appInfo: () => call('app-info'),
  checkUpdate: () => call('check-update'),
  openLink: (name) => call('open-link', name),
  onRemote: (callback) => {
    const listener = (event, info) => callback(info);
    ipcRenderer.on('remote', listener);
    return () => ipcRenderer.removeListener('remote', listener);
  },
  onState: (callback) => {
    const listener = (event, snapshot) => callback(snapshot);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  }
});
