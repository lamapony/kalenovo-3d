export function setupSeasonButton(button, season, location) {
  const summer = season === 'summer';
  button.textContent = summer ? 'Лето · Включить зиму' : 'Зима · Включить лето';
  button.setAttribute('aria-pressed', String(summer));
  button.addEventListener('click', () => {
    const url = new URL(location.href);
    url.searchParams.set('season', summer ? 'winter' : 'summer');
    location.assign(url.href);
  });
}
