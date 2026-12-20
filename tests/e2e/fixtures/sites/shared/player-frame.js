// Test fixture for player pages: reports each load to the parent and records "played".
(() => {
  parent.postMessage({ fixture: 'player-loaded' }, '*');
  document.addEventListener('click', (event) => {
    if (event.target.closest?.('#play, #player')) document.documentElement.dataset.played = '1';
  });
})();
