# Third-party software in Alo

| Part | License | Where |
|---|---|---|
| [Freefall](https://github.com/walidboulanouar/freefall) (brain, Windows agent, protocol), commit 9f629e4 | MIT, Freefall contributors | `src/`, `clients/`, `protocol/`, `scripts/` |
| Python 3.13 embeddable (python.org), bundled in the installer | PSF License | `engine/brain/python` (built by CI) |
| The brain's Python dependencies, hash-locked | Their own licenses (see `scripts/brain-lock-windows.txt`) | `engine/brain/python/Lib/site-packages` |
| [Electron](https://www.electronjs.org/) | MIT | the app |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (sherpa-onnx-node 1.13.8) | Apache-2.0 | wake word, speech to text, voice |
| [uiohook-napi](https://github.com/SnosMe/uiohook-napi) | MIT | Train Alo (sees clicks and that keys were pressed, never which keys) |
| Wake word model: sherpa-onnx KWS zipformer gigaspeech 3.3M | Apache-2.0 | downloaded on first run |
| Voice activity: Silero VAD | MIT | downloaded on first run |
| Speech to text: OpenAI Whisper base (sherpa-onnx export) | MIT | downloaded on first run |
| Alo's voice: Kokoro 82M v1.1 multi-language (sherpa-onnx int8 export) | Apache-2.0 | downloaded on first run |
| espeak-ng data, inside the Kokoro package | GPL-3.0 (data files, used unmodified as a separate download) | downloaded on first run |

Alo, the robot character and the Transformaiton name and logo belong to Transformaiton and are not covered by the MIT license.
