// Small entry chunk: styles and the data downloads start at once, then the app (three.js
// and the village code, in their own chunks) loads in parallel with them.
import './style.css';
import { DATA_FILES, fetchData, registerLoadTasks } from './prefetch.js';
import { bindProgressBar, loadProgress } from './loadProgress.js';
import { bindCredits, bindHelp } from './help.js';
import { parseParams } from './params.js';
import { showStatus } from './ui.js';

const params = parseParams(window.location.search);
registerLoadTasks(loadProgress, { summer: params.season === 'summer' });
bindProgressBar(loadProgress);
for (const [file, type] of DATA_FILES) fetchData(file, type);
const dog = params.life === 1 && params.player === 'dog';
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
