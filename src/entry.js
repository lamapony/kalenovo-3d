// Small entry chunk: styles and the data downloads start at once, then the app (three.js
// and the village code, in their own chunks) loads in parallel with them.
import './style.css';
import { DATA_FILES, fetchData, registerLoadTasks } from './prefetch.js';
import { bindProgressBar, loadProgress } from './loadProgress.js';
import { bindCredits, bindHelp } from './help.js';
import { parseParams } from './params.js';

const params = parseParams(window.location.search);
registerLoadTasks(loadProgress, { summer: params.season === 'summer' });
bindProgressBar(loadProgress);
for (const [file, type] of DATA_FILES) fetchData(file, type);
bindHelp({ dog: params.life === 1 && params.player === 'dog' });
bindCredits();
// Touch layout (hint text, stick room) from the start; touchControls.js also sets it at the first touch.
if (window.matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('touch');
import('./main.js').then(() => loadProgress.done('app'), error => {
  console.error(error);
  const status = document.querySelector('#status');
  status.hidden = false; status.textContent = 'Не удалось открыть пейзаж. Обновите страницу.';
});
