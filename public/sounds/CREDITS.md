# Sound credits

All three sounds were generated with ElevenLabs sound effects for the project owner. No
third-party samples or recordings are used. Mono, 44.1 kHz MP3.

| File | What | Length | Used by |
| --- | --- | --- | --- |
| `ambience-loop.mp3` | Village in the first snow: wind, distant village (loop) | 26.0 s | `src/audio/sounds.js` ambience |
| `snow-steps-loop.mp3` | Steps on snow (loop) | 8.0 s | `src/audio/sounds.js` steps, gain and rate follow the player's speed |
| `bark.mp3` | Dog bark | 3.0 s | `src/audio/sounds.js` bark of the player dog |

Fetched only after the first user gesture once the scene is shown (never on the loading
screen), and never with `?sound=0` or `?lifeFreeze=`.
