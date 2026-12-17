'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, d) => fn(d));
contextBridge.exposeInMainWorld('alo', {
  hover: (b) => ipcRenderer.send('overlay:hover', b),
  drag: (dx, dy) => ipcRenderer.send('overlay:drag', { dx, dy }),
  dragEnd: () => ipcRenderer.send('overlay:drag-end'),
  context: () => ipcRenderer.send('overlay:context'),
  click: () => ipcRenderer.send('overlay:click'),
  power: (id) => ipcRenderer.send('overlay:power', id),
  ask: (t) => ipcRenderer.send('overlay:ask', t),
  confirm: (yes) => ipcRenderer.send('overlay:confirm', yes),
  stop: () => ipcRenderer.send('overlay:stop'),
  mic: (samples) => ipcRenderer.send('overlay:mic', samples),
  audioDone: () => ipcRenderer.send('overlay:audio-done'),
  state: () => ipcRenderer.invoke('overlay:state'),
  onMood: on('mood'), onSay: on('say'), onHeard: on('heard'), onConfirm: on('confirm'), onAudio: on('audio'),
  onLevel: on('level'), onVoice: on('voice'), onCursor: on('cursor'), onWalk: on('walk'), onWorking: on('working'),
  onTraining: on('training'), onAsk: on('ask'), onEmail: on('email'), onMicDevice: on('mic-device'), onSpeaker: on('speaker-device'),
});
