// Corações saindo de onde a pessoa clica no overlay (página aberta no navegador ou
// num monitor dentro do Minecraft). ?coracoes=0 no link desliga.
(function () {
  if (new URLSearchParams(location.search).get('coracoes') === '0') return;
  var CORES = ['#ff3d7f', '#ff6fa3', '#ff2d55', '#ff9ac1', '#25f4ee'];
  function coracoes(x, y) {
    if (document.querySelectorAll('.coracao').length > 60) return;
    for (let i = 0; i < 8; i++) {
      const c = document.createElement('span');
      c.className = 'coracao';
      c.setAttribute('aria-hidden', 'true');
      const t = 12 + Math.random() * 14;
      c.style.cssText = `position:fixed;z-index:9999;pointer-events:none;filter:drop-shadow(0 2px 4px rgba(0,0,0,.35));left:${x - t / 2}px;top:${y - t / 2}px;width:${t}px;height:${t}px;color:${CORES[Math.floor(Math.random() * CORES.length)]}`;
      c.innerHTML = '<svg viewBox="0 0 24 24" style="display:block;width:100%;height:100%;fill:currentColor"><path d="M12 21C5 15.5 2 12 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-3 7.5-10 13z"/></svg>';
      document.documentElement.appendChild(c); // fora do body, pra não mexer na arrumação do overlay
      const dx = (Math.random() - 0.5) * 110, dy = -50 - Math.random() * 80, giro = (Math.random() - 0.5) * 70;
      const a = c.animate([
        { transform: 'scale(.2)', opacity: 1 },
        { transform: `translate(${dx * 0.6}px, ${dy * 0.6}px) rotate(${giro * 0.6}deg) scale(1.15)`, opacity: 1, offset: 0.4 },
        { transform: `translate(${dx}px, ${dy}px) rotate(${giro}deg) scale(.7)`, opacity: 0 },
      ], { duration: 750 + Math.random() * 450, easing: 'cubic-bezier(.2,.7,.4,1)' });
      a.onfinish = a.oncancel = () => c.remove();
      setTimeout(() => c.remove(), 4000); // página escondida: a animação para e não avisa que acabou
    }
  }
  document.addEventListener('pointerdown', (e) => coracoes(e.clientX, e.clientY), true);
})();
