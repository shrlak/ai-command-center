// Runs before anything is drawn, so a dark window never starts out light.
{
  let look; try { look = localStorage.look; } catch { /* storage is off */ }
  document.documentElement.dataset.look = look === 'light' || look === 'dark' ? look : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
