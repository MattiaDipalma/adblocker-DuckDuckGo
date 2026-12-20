// Test fixture for top pages: loads the player chosen by ?player= and counts its loads.
(() => {
  const frame = document.getElementById('player');
  const page = new URLSearchParams(location.search).get('player') ?? 'embed.html';
  if (frame) frame.src = `http://player.test/${page}`;
  let loads = 0;
  window.addEventListener('message', (event) => {
    if (event.data?.fixture !== 'player-loaded') return;
    loads += 1;
    document.documentElement.dataset.playerLoads = String(loads);
  });
})();
