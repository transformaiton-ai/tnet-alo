'use strict';
// Settings live in settings.json in the user's Alo folder. API keys are kept
// apart, encrypted with Windows' own DPAPI through Electron safeStorage, and
// are only ever handed to the brain process as its environment.
const fs = require('fs');
const { safeStorage } = require('electron');
const paths = require('./paths');

const DEFAULTS = {
  onboarded: false,
  brain: 'claude',             // claude | chatgpt | openrouter | anthropic | openai | gemini | ollama | demo
  claudeModel: 'sonnet',       // with brain claude: sonnet | opus | haiku
  model: '',                   // e.g. anthropic/claude-haiku-5.5 for OpenRouter
  driveConsent: false,         // "Alo may use my mouse and keyboard"
  howAloWorks: 'do-it',        // watch | do-it | quiet
  quietApp: '',                // exe name for Do it quietly
  wake: 'hey-alo',             // hey-alo | push-to-talk | off
  voiceOn: true,
  voiceId: 6,                  // Kokoro speaker id
  voiceSpeed: 1.05,
  language: 'en',              // what you speak to Alo
  micId: '',                   // microphone deviceId ('' = Windows default)
  speakerId: '',               // speaker deviceId ('' = Windows default)
  hearing: 'standard',         // standard (whisper base) | better (whisper small)
  wander: true,                // Alo strolls around when idle
  sillyStuff: true,            // dances, farts, yawns
  position: null,              // {x,y} of Alo's window
  emailRules: [],
  emailCare: { on: false, everyMin: 5, since: null },
};

let cache = null;
const file = () => paths.userDir('settings.json');
const keyFile = () => paths.userDir('keys.bin');

function load() {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  return cache;
}

function readKeys() {
  try {
    const raw = fs.readFileSync(keyFile());
    if (!safeStorage.isEncryptionAvailable()) return {};
    return JSON.parse(safeStorage.decryptString(raw));
  } catch {
    return {};
  }
}

function setKey(vendor, value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot protect the key on this account');
  const keys = readKeys();
  if (value) keys[vendor] = value; else delete keys[vendor];
  fs.writeFileSync(keyFile(), safeStorage.encryptString(JSON.stringify(keys)));
}

function hasKey(vendor) {
  return Boolean(readKeys()[vendor]);
}

module.exports = { load, save, readKeys, setKey, hasKey, DEFAULTS };
