'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, d) => fn(d));
contextBridge.exposeInMainWorld('alo', {
  get: () => ipcRenderer.invoke('panel:get'),
  save: (p) => ipcRenderer.invoke('panel:save', p),
  setKey: (vendor, value) => ipcRenderer.invoke('panel:set-key', { vendor, value }),
  models: () => ipcRenderer.invoke('panel:models'),
  restart: () => ipcRenderer.invoke('panel:restart'),
  update: () => ipcRenderer.invoke('panel:update'),
  onUpdate: (fn) => ipcRenderer.on('update', (_e, m) => fn(m)),
  claudeCheck: (model) => ipcRenderer.invoke('panel:claude-check', model),
  lessonDelete: (id) => ipcRenderer.invoke('panel:lesson-delete', id),
  lessonSave: (id, text) => ipcRenderer.invoke('panel:lesson-save', { id, text }),
  emailSend: (ids) => ipcRenderer.invoke('panel:email-send', ids),
  emailTest: () => ipcRenderer.invoke('panel:email-test'),
  tryTask: (t) => ipcRenderer.invoke('panel:try', t),
  open: (w) => ipcRenderer.invoke('panel:open', w),
  copyReport: () => ipcRenderer.invoke('panel:copy-report'),
  testSound: () => ipcRenderer.invoke('panel:test-sound'),
  testMic: (samples) => ipcRenderer.invoke('panel:test-mic', samples),
  voiceState: () => ipcRenderer.invoke('panel:voice-state'),
  onTestSound: on('test-sound'), onTestMic: on('test-mic'), onVoiceState: on('voice-state'), onHeard: on('heard'),
  onSection: on('section'), onModels: on('models-progress'), onSay: on('say'), onEmailNews: on('email-news'), onSettings: on('settings'),
});
