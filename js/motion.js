'use strict';
/* Visual effects only. Watches the page; never reads or changes cart, order or
   account data, and makes no API calls. */
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const can = () => !calm.matches && typeof Element.prototype.animate === 'function';

  /* ---------- Hero film ---------- */
  const film = document.getElementById('hero-video'), toggle = document.getElementById('film-toggle');
  if (film && toggle) {
    let wanted = !calm.matches && !navigator.connection?.saveData, visible = true;
    const label = () => {
      toggle.textContent = film.paused ? '▶' : '❚❚';
      toggle.setAttribute('aria-label', film.paused ? 'Play video' : 'Pause video');
    };
    const sync = () => { if (wanted && visible) film.play().catch(label); else film.pause(); };
    film.muted = true;
    film.addEventListener('play', label); film.addEventListener('pause', label);
    toggle.addEventListener('click', () => { wanted = film.paused; sync(); });
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }).observe(film);
    else sync();
    label();
  }

  /* ---------- Reveal on scroll ---------- */
  const rise = (el, delay = 0) => el.animate(
    [{ opacity: 0, transform: 'translateY(26px)' }, { opacity: 1, transform: 'none' }],
    { duration: 520, delay, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
  const reveal = 'IntersectionObserver' in window && new IntersectionObserver(entries => {
    let n = 0;
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      reveal.unobserve(e.target);
      if (can()) rise(e.target, Math.min(n++, 7) * 60);
    }
  }, { rootMargin: '0px 0px -30px' });
  // Only things that start below the fold, so nothing already on screen blinks.
  const watch = el => { if (reveal && el.getBoundingClientRect().top > innerHeight) reveal.observe(el); };
  document.querySelectorAll('.home-gift, .home-pass, #vegetables > .panel').forEach(watch);

  // Product cards arrive one after another the first time each is drawn; typing
  // in search or switching a category does not replay it.
  const seen = new Set();
  document.querySelectorAll('.grid.products').forEach(grid => new MutationObserver(() => {
    let n = 0;
    grid.querySelectorAll('.product').forEach(card => {
      const id = card.querySelector('[data-add]')?.dataset.add || card.querySelector('h3')?.textContent;
      if (seen.has(id) || !card.offsetParent) return;
      seen.add(id);
      if (card.getBoundingClientRect().top > innerHeight) watch(card);
      else if (can()) rise(card, Math.min(n++, 10) * 45);
    });
  }).observe(grid, { childList: true }));

  /* ---------- Fly to cart ---------- */
  const badge = document.getElementById('badge'), cartButton = document.getElementById('open-cart');
  let source = null, count = Number(badge?.textContent) || 0;
  // Capture phase: remember the card before the app handles (or re-draws) it.
  document.addEventListener('click', e => {
    const button = e.target.closest('[data-add],[data-basket],#bucket-form button');
    if (!button) return;
    source = { box: button.getBoundingClientRect(), icon: button.closest('.product')?.querySelector('.emoji')?.textContent || '🧺', at: Date.now() };
  }, true);
  if (badge && cartButton) new MutationObserver(() => {
    const next = Number(badge.textContent) || 0, added = next > count;
    count = next;
    if (!added || !source || Date.now() - source.at > 800 || !can()) return;
    const target = cartButton.getBoundingClientRect(), from = source.box, chip = document.createElement('span');
    chip.className = 'fly'; chip.textContent = source.icon; chip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(chip);
    const x0 = from.left + from.width / 2 - 19, y0 = from.top - 20;
    // The header scrolls away, so aim for the top edge when the cart is off screen.
    const x1 = target.left + target.width / 2 - 19, y1 = Math.max(-10, target.top);
    chip.animate([
      { transform: `translate(${x0}px,${y0}px) scale(1.2)` },
      { transform: `translate(${(x0 + x1) / 2}px,${Math.max(0, Math.min(y0, y1) - 70)}px) scale(1.5) rotate(160deg)`, offset: .45 },
      { transform: `translate(${x1}px,${y1}px) scale(.4) rotate(360deg)` }
    ], { duration: 750, easing: 'ease-in-out' }).onfinish = () => {
      chip.remove();
      cartButton.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(.95)' }, { transform: 'scale(1)' }], 380);
    };
    source = null;
  }).observe(badge, { childList: true, characterData: true, subtree: true });

  /* ---------- Order confirmed ---------- */
  const success = document.getElementById('success');
  if (success) new MutationObserver(() => {
    const on = success.classList.contains('active');
    if (!on || success.dataset.party || !can()) { if (!on) delete success.dataset.party; return; }
    success.dataset.party = '1';
    const bits = ['🥬', '🍅', '🥕', '🎉', '✨', '🌶️'];
    for (let i = 0; i < 32; i++) {
      const s = document.createElement('span');
      s.className = 'confetti'; s.textContent = bits[i % bits.length]; s.setAttribute('aria-hidden', 'true');
      s.style.left = Math.random() * 92 + 'vw';
      s.style.fontSize = 16 + Math.random() * 16 + 'px';
      document.body.appendChild(s);
      s.animate([{ transform: 'translateY(0)' }, { transform: `translate(${Math.random() * 80 - 40}px,${innerHeight + 60}px) rotate(${Math.random() * 720 - 360}deg)` }],
        { duration: 1800 + Math.random() * 1600, delay: Math.random() * 500, easing: 'cubic-bezier(.3,.3,.7,1)', fill: 'backwards' }).onfinish = () => s.remove();
    }
  }).observe(success, { attributes: true, attributeFilter: ['class'] });
})();
