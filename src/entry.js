// Small entry chunk: styles and the data downloads start at once, then the app (three.js
// and the village code, in their own chunks) loads in parallel with them.
import './style.css';
import { DATA_FILES, fetchData, fetchDogModelBuffer, registerLoadTasks } from './prefetch.js';
import { bindProgressBar, loadProgress } from './loadProgress.js';
import { bindCredits, bindHelp } from './help.js';
import { dogModelPreload, dogPlays, parseParams } from './params.js';
import { showStatus } from './ui.js';
import { captureClock } from './capture.js';

const params = parseParams(window.location.search);
// ?capture=1: the virtual clock goes in before three.js loads (frame-by-frame video capture).
if (params.capture) captureClock(window.performance);
const dogModel = dogModelPreload(params);
registerLoadTasks(loadProgress, { summer: params.season === 'summer', dogModel });
bindProgressBar(loadProgress);
for (const [file, type] of DATA_FILES) fetchData(file, type);
// The player dog's model with the data, so the first frame already shows it (main.js waits for it).
if (dogModel) fetchDogModelBuffer();
const dog = dogPlays(params);
bindHelp({ dog });
// Season icon and the dog's hint chip (style.css: .summer-only, .winter-only, .dog-only).
document.body.classList.toggle('summer', params.season === 'summer');
document.body.classList.toggle('dog', dog);
bindCredits();
// Touch layout (hint chips, stick room) from the start; touchControls.js also sets it at the first touch.
if (window.matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('touch');
import('./main.js').then(() => loadProgress.done('app'), error => {
  console.error(error);
  showStatus(document.querySelector('#status'), { message: 'Не удалось открыть пейзаж. Обновите страницу.', reload: true });
});
