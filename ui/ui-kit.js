// Star Tournaments · shared rendering helpers.

import { hasSocials } from './data.js';

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function avatarHtml({ src = '', name = '', size = 34, dim = false }) {
  const key = String(name).toLowerCase();
  const initials = String(name).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '–';
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const inner = typeof src === 'string' && src.startsWith('data:image/')
    ? `<img class="avatar-img" src="${esc(src)}" alt="">`
    : `<span class="avatar-mono" style="--mono-bg: hsl(${esc(hue)} 26% 16%); --mono-fg: hsl(${esc(hue)} 45% 60%)">${esc(initials)}</span>`;
  return `<span class="avatar${esc(dim ? ' dim' : '')}" style="--avatar: ${esc(size)}px" aria-hidden="true">${inner}</span>`;
}

export const STAR = (size = 10, color = 'var(--gold)') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 0 L7.4 4.6 L12 6 L7.4 7.4 L6 12 L4.6 7.4 L0 6 L4.6 4.6 Z" fill="${color}"></path></svg>`;

export function glyph(g, size = 34) {
  const pts = g.pts;
  const upto = g.closed ? pts.length - 1 : pts.length;
  let d = '';
  for (let i = 0; i < upto; i++) d += `${i === 0 ? 'M' : 'L'} ${pts[i][0]} ${pts[i][1]} `;
  if (g.closed) d += 'Z';
  const dots = pts.map((p, i) =>
    i === g.gold
      ? `<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="var(--gold)"></circle>`
      : `<circle cx="${p[0]}" cy="${p[1]}" r="2" fill="var(--text)"></circle>`
  ).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--line-strong)" stroke-width="1.2"></path>${dots}</svg>`;
}

export const starRule = () =>
  `<svg width="40" height="8" viewBox="0 0 40 8" aria-hidden="true"><line x1="0" y1="4" x2="30" y2="4" stroke="var(--line-strong)" stroke-width="1"></line><path d="M35 0.6 L35.9 3.1 L38.4 4 L35.9 4.9 L35 7.4 L34.1 4.9 L31.6 4 L34.1 3.1 Z" fill="var(--text-3)"></path></svg>`;

// Platform logos as inline SVG (currentColor, so they inherit tag states).
export function platIcon(kind, size = 12) {
  if (kind === 'tw') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 14 14" aria-label="Twitch"><path fill="currentColor" fill-rule="evenodd" d="M2.5 1 L1 3.5 V11 H3.9 V13.4 L6.3 11 H9 L13 7 V1 Z M6 3.6 h1.3 v3.2 H6 Z M9.2 3.6 h1.3 v3.2 H9.2 Z"></path></svg>`;
  }
  if (kind === 'ig') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 14 14" aria-label="Instagram" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="1.6" y="1.6" width="10.8" height="10.8" rx="3.1"></rect><circle cx="7" cy="7" r="2.6"></circle><circle cx="10.3" cy="3.7" r="0.8" fill="currentColor" stroke="none"></circle></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 14 14" aria-label="X"><path fill="currentColor" d="M1.6 1 H4.7 L7.4 4.9 L10.7 1 H12.6 L8.3 6.1 L13 13 H9.9 L6.8 8.5 L3 13 H1.1 L5.9 7.3 Z"></path></svg>`;
}

function socialUrl(value) {
  if (/[\s"']/.test(value)) return '';
  return /^https?:\/\//i.test(value) ? value : 'https://' + value;
}

export function socialLinks(socials, { size = 13, label = '' } = {}) {
  if (!hasSocials(socials)) return '';
  const links = [['twitch', 'tw'], ['instagram', 'ig'], ['twitter', 'x']].map(([key, icon]) => {
    const value = socials[key];
    if (typeof value !== 'string' || !value) return '';
    const href = socialUrl(value);
    return href
      ? `<a class="plat-tag on" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(value)}">${platIcon(icon, esc(size))}</a>`
      : `<span class="plat-tag">${esc(value)}</span>`;
  }).join('');
  return `<span class="socials"${label ? ` aria-label="${esc(label)}"` : ''}>${links}</span>`;
}

// A simple page header for role/utility pages (no tournament attached).
export function plainHead(title, meta, session, art = '') {
  return `
    <div class="page-head rise">
      <div class="page-head-left">
        ${typeof art === 'string' && art ? art : ''}
        <div>
          <div class="page-title">${title}</div>
          <div class="page-meta">${meta}</div>
        </div>
      </div>
      ${session ? `<span class="session">${session}</span>` : ''}
    </div>`;
}

export function scopeBar({ kind, badge, title, note, art = '' }) {
  return `<div class="scopebar scope-${esc(kind)}">
    ${art ? `<div class="scopebar-art">${art}</div>` : ''}
    <div class="scopebar-body">
      <div class="scopebar-badge mono">${esc(badge)}</div>
      <div class="scopebar-title">${esc(title)}</div>
      <div class="scopebar-note">${esc(note)}</div>
    </div>
  </div>`;
}

export function gameTabs(base, active, entries, includeAll = false) {
  const tabs = [
    includeAll ? `<a class="${!active ? 'tab active' : 'tab'}" href="#/${base}">ALL</a>` : '',
    ...entries.map(([key, label]) =>
      `<a class="${active === key ? 'tab active' : 'tab'}" href="#/${base}/${key}">${label}</a>`
    ),
  ].filter(Boolean).join('');
  return `<div class="tabs rise rise-2">${tabs}</div>`;
}

/* ---------- team cards and the roster overlay ---------- */

const DASH = '–';

// A stored logo is a data URL; anything else falls back to a monogram avatar.
export function teamLogoImg(logo, cls = 'team-card-logo') {
  return typeof logo === 'string' && logo.startsWith('data:image/')
    ? `<img class="${esc(cls)}" src="${esc(logo)}" alt="">`
    : '';
}

export function teamCardHtml({ id, name, logo, region, playerCount, leader = '', index = 0 }) {
  const art = teamLogoImg(logo) || avatarHtml({ name, size: 96 });
  return `<button class="team-card" type="button" data-team-card="${esc(id)}" aria-haspopup="dialog" style="--i: ${esc(index)}">
      <span class="team-card-art">${art}</span>
      <span class="team-card-name">${esc(name)}</span>
      <span class="team-card-meta">${esc(String(region).toUpperCase())}</span>
      <span class="team-card-meta">${esc(playerCount)}&#160;${Number(playerCount) === 1 ? 'PLAYER' : 'PLAYERS'}${leader ? ` · LED BY ${esc(leader)}` : ''}</span>
      <span class="team-card-rule"></span>
      <span class="team-card-foot">MEET THE ROSTER &#8594;</span>
    </button>`;
}

// The card is never wrapped in a link: only the name is, so the social links
// inside stay clickable and no anchor ends up nested in another anchor.
export function playerCardHtml({ id = null, ign, jersey, photo, rank, socials, quote, bio, index = 0 }) {
  const portrait = typeof photo === 'string' && photo.startsWith('data:image/')
    ? `<img class="player-card-photo" src="${esc(photo)}" alt="">`
    : avatarHtml({ name: ign, size: 120 });
  const name = id === null || id === undefined || id === ''
    ? esc(ign)
    : `<a href="#/player/${esc(id)}">${esc(ign)}</a>`;
  const links = socialLinks(socials, { size: 12 });
  return `<article class="player-card" style="--i: ${esc(index)}">
      <div class="player-card-portrait">
        ${portrait}
        ${jersey ? `<span class="player-card-num mono">#${esc(jersey)}</span>` : ''}
      </div>
      <div class="player-card-body">
        <div class="player-card-name">${name}</div>
        <div class="player-card-line"><span class="player-card-key mono">RANK</span><span class="player-card-value">${rank ? esc(rank) : DASH}</span></div>
        <div class="player-card-line"><span class="player-card-key mono">SOCIALS</span><span class="player-card-value">${links || DASH}</span></div>
        ${quote ? `<blockquote class="player-card-quote">&ldquo;${esc(quote)}&rdquo;</blockquote>` : ''}
        ${bio ? `<p class="player-card-bio">${esc(bio)}</p>` : ''}
      </div>
    </article>`;
}

// One empty overlay shell per page render; wireRosterOverlay fills it on click.
export function rosterOverlayHtml() {
  return `<div class="roster-overlay" data-roster-overlay hidden>
      <div class="roster-backdrop" data-roster-close></div>
      <div class="roster-modal" role="dialog" aria-modal="true" aria-labelledby="roster-modal-title" tabindex="-1">
        <div class="roster-modal-head">
          <span data-roster-art></span>
          <span class="roster-modal-id">
            <span class="roster-modal-title" id="roster-modal-title" data-roster-title></span>
            <span class="roster-modal-meta" data-roster-meta></span>
          </span>
          <span data-roster-socials></span>
          <button class="roster-close" type="button" data-roster-close aria-label="Close">&#10005;</button>
        </div>
        <div class="player-card-grid" data-roster-cards></div>
      </div>
    </div>`;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// resolve(id) returns { title, meta, art, socials, cards } for the clicked team.
export function wireRosterOverlay(container, resolve) {
  const overlay = container.querySelector('[data-roster-overlay]');
  if (!overlay) return () => {};
  const modal = overlay.querySelector('.roster-modal');
  const artBox = overlay.querySelector('[data-roster-art]');
  const titleBox = overlay.querySelector('[data-roster-title]');
  const metaBox = overlay.querySelector('[data-roster-meta]');
  const socialBox = overlay.querySelector('[data-roster-socials]');
  const cardBox = overlay.querySelector('[data-roster-cards]');
  let opener = null;
  let timer = null;

  function reset() {
    if (timer) { clearTimeout(timer); timer = null; }
    overlay.classList.remove('open');
    overlay.hidden = true;
    opener = null;
    document.body.classList.remove('has-overlay');
  }

  function open(button) {
    const data = resolve(button.dataset.teamCard);
    if (!data) return;
    if (timer) { clearTimeout(timer); timer = null; }
    artBox.innerHTML = data.art || '';
    titleBox.textContent = data.title || '';
    metaBox.textContent = data.meta || '';
    socialBox.innerHTML = data.socials || '';
    cardBox.innerHTML = (data.cards || []).join('');
    opener = button;
    overlay.hidden = false;
    document.body.classList.add('has-overlay');
    requestAnimationFrame(() => overlay.classList.add('open'));
    modal.focus();
  }

  function close() {
    if (overlay.hidden) return;
    const button = opener;
    overlay.classList.remove('open');
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      overlay.hidden = true;
      cardBox.innerHTML = '';
      document.body.classList.remove('has-overlay');
      if (button && button.isConnected) button.focus();
    }, 200);
    opener = null;
  }

  function onClick(event) {
    const card = event.target.closest('[data-team-card]');
    if (card && container.contains(card)) { open(card); return; }
    const closer = event.target.closest('[data-roster-close]');
    if (closer && overlay.contains(closer)) close();
  }

  function onKeydown(event) {
    if (!overlay.isConnected || overlay.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const stops = [...modal.querySelectorAll(FOCUSABLE)];
    if (!stops.length) { event.preventDefault(); modal.focus(); return; }
    const first = stops[0];
    const last = stops[stops.length - 1];
    const here = document.activeElement;
    const outside = !modal.contains(here) || here === modal;
    if (event.shiftKey ? (outside || here === first) : (outside || here === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  // The router replaces the view on every navigation, so a stale controller
  // lets go of the page instead of leaving it locked behind a dead backdrop.
  function onHashChange() {
    reset();
    if (!overlay.isConnected) window.removeEventListener('hashchange', onHashChange);
  }

  container.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('hashchange', onHashChange);
  return () => {
    container.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKeydown);
    window.removeEventListener('hashchange', onHashChange);
    reset();
  };
}
