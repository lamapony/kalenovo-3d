// Small entry chunk: styles and the data downloads start at once, then the app (three.js
// and the village code, in their own chunks) loads in parallel with them.
import './style.css';
import { DATA_FILES, fetchData } from './prefetch.js';

for (const [file, type] of DATA_FILES) fetchData(file, type);
import('./main.js').catch(error => {
  console.error(error);
  const status = document.querySelector('#status');
  status.hidden = false; status.textContent = 'Не удалось открыть пейзаж. Обновите страницу.';
});
