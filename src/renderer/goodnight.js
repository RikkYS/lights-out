// The full-screen Goodnight shown at zero.
(function () {
  'use strict';
  const { words } = window.LO;
  const api = window.lightsOut;
  const $ = (id) => document.getElementById(id);

  function render(snap) {
    if (snap.phase !== 'goodnight' && snap.phase !== 'acting') return;
    const g = words.goodnight(snap);
    if ($('gnDetail').textContent !== g.detail) $('gnDetail').textContent = g.detail;
    const button = $('gnButton');
    const appeared = button.hidden && !!g.button;
    button.hidden = !g.button;
    if (g.button && button.textContent !== g.button) button.textContent = g.button;
    if (appeared) button.focus();
  }

  $('gnButton').addEventListener('click', () => api.cancel());
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') api.cancel(); });
  api.onState(render);
  api.getInitial().then((initial) => render(initial.snapshot));
})();
