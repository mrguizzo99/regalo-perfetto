/* ==========================================================================
   Regalo Perfetto — App Logic, Matching Engine & Local Persistence
   ========================================================================== */

import {
  ROUNDED_ICONS,
  INTEREST_CATEGORIES,
  QUICK_CUSTOM_SUGGESTIONS,
  OCCASIONS,
  GIFT_CATALOG,
  buildAmazonUrl,
  buildLdlcUrl,
  buildAliExpressUrl,
  buildCustomInterestGiftCard,
  getProductImage
} from './catalog.js';

const STORAGE_KEY = 'regalo_perfetto_v1';

const DEFAULT_STATE = {
  activeTab: 'explore',
  activeProfileId: null,
  personName: '',
  occasion: 'natale',
  selectedInterests: ['tech', 'caffe'],
  customInterests: [],
  budget: 'all',
  amazonDirectOnly: false,
  savedGiftIds: [],
  profiles: [
    {
      id: 'demo-marco',
      name: 'Marco',
      occasion: 'natale',
      selectedInterests: ['tech', 'pc', 'caffe'],
      customInterests: ['Espresso specialty'],
      savedGiftIds: ['ugreen-nexode-pro-65w', 'timemore-chestnut-c3']
    },
    {
      id: 'demo-giulia',
      name: 'Giulia & Luca',
      occasion: 'matrimonio',
      selectedInterests: ['casa', 'audio', 'viaggi'],
      customInterests: [],
      savedGiftIds: ['sonos-era-100', 'le-creuset-cocotte-24']
    }
  ],
  theme: 'light'
};

let state = loadState();
let deferredInstallPrompt = null;
let toastTimer = null;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      selectedInterests: Array.isArray(parsed.selectedInterests) ? parsed.selectedInterests : ['tech'],
      customInterests: Array.isArray(parsed.customInterests) ? parsed.customInterests : [],
      savedGiftIds: Array.isArray(parsed.savedGiftIds) ? parsed.savedGiftIds : [],
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : structuredClone(DEFAULT_STATE.profiles)
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function persistState() {
  // Sync current active profile if one is selected
  if (state.activeProfileId) {
    const idx = state.profiles.findIndex((p) => p.id === state.activeProfileId);
    if (idx !== -1 && state.personName.trim()) {
      state.profiles[idx] = {
        ...state.profiles[idx],
        name: state.personName.trim(),
        occasion: state.occasion,
        selectedInterests: [...state.selectedInterests],
        customInterests: [...state.customInterests],
        savedGiftIds: [...state.savedGiftIds]
      };
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function showToast(message) {
  const el = document.getElementById('toast-pill');
  if (!el) return;
  el.textContent = message;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('visible');
  }, 2300);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '🎁';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function matchesBudget(price, budget) {
  if (price === null || price === undefined || budget === 'all') return true;
  if (budget === 'under50') return price <= 50;
  if (budget === '50to150') return price > 50 && price <= 150;
  if (budget === 'over150') return price > 150;
  return true;
}

function computeRecommendations() {
  const { occasion, selectedInterests, customInterests, budget } = state;
  const hasAnyFilter = selectedInterests.length > 0 || customInterests.length > 0;

  const scored = [];
  const customHitCounts = new Map(customInterests.map((c) => [c, 0]));

  for (const item of GIFT_CATALOG) {
    if (!item.occasions.includes(occasion)) continue;
    if (!matchesBudget(item.price, budget)) continue;

    let score = 0;
    const matchedLabels = [];

    // Preset category match
    for (const catId of selectedInterests) {
      if (item.interests.includes(catId)) {
        score += 10;
        const cat = INTEREST_CATEGORIES.find((c) => c.id === catId);
        if (cat) matchedLabels.push(cat.label);
      }
    }

    // Custom interest semantic match against title, brand, model, description, keywords
    const haystack = [
      item.title,
      item.brand,
      item.model,
      item.description,
      ...(item.keywords || [])
    ]
      .join(' ')
      .toLowerCase();

    for (const custom of customInterests) {
      const cleanCustom = custom.trim().toLowerCase();
      if (!cleanCustom) continue;
      const tokens = cleanCustom.split(/\s+/).filter((t) => t.length >= 3);
      const fullMatch = haystack.includes(cleanCustom);
      const tokenMatch = tokens.length > 0 && tokens.some((tok) => haystack.includes(tok));

      if (fullMatch || tokenMatch) {
        score += fullMatch ? 18 : 11;
        matchedLabels.push(custom);
        customHitCounts.set(custom, (customHitCounts.get(custom) || 0) + 1);
      }
    }

    // Occasion flagship boost for Matrimonio
    if (occasion === 'matrimonio' && item.price >= 140) {
      score += 3;
    }

    if (!hasAnyFilter || score > 0) {
      scored.push({
        ...item,
        score,
        matchedLabels: matchedLabels.slice(0, 3)
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || parseFloat(b.rating) - parseFloat(a.rating));

  // Append verified custom search cards for custom interests with few catalog hits
  for (const custom of customInterests) {
    if ((customHitCounts.get(custom) || 0) < 2) {
      scored.unshift(buildCustomInterestGiftCard(custom, occasion, budget));
    }
  }

  return scored;
}

/* Render Helpers */
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', state.theme === 'dark' ? '#1a1614' : '#f9f4ee');
  }
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.innerHTML = state.theme === 'dark'
      ? `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`
      : `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  }
}

function renderProfilesStrip() {
  const container = document.getElementById('profiles-strip');
  if (!container) return;

  const chipsHtml = state.profiles
    .map((prof) => {
      const isActive = state.activeProfileId === prof.id;
      return `
        <button type="button" class="profile-chip ${isActive ? 'active' : ''}" data-profile-id="${escapeHtml(prof.id)}">
          <span class="profile-avatar">${escapeHtml(getInitials(prof.name))}</span>
          <span>${escapeHtml(prof.name)}</span>
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    ${chipsHtml}
    <button type="button" class="profile-chip new-profile-chip" id="new-blank-profile-btn">
      + Nuova persona
    </button>
  `;
}

function renderOccasions() {
  const grid = document.getElementById('occasion-grid');
  if (!grid) return;

  grid.innerHTML = OCCASIONS.map((occ) => {
    const active = state.occasion === occ.id;
    return `
      <button type="button" class="occasion-pill ${active ? 'active' : ''}" data-occasion="${occ.id}" id="occ-btn-${occ.id}">
        <span class="occ-icon-wrap">${occ.icon}</span>
        <span>${escapeHtml(occ.label)}</span>
      </button>
    `;
  }).join('');
}

function renderInterests() {
  const wrap = document.getElementById('interests-wrap');
  if (!wrap) return;

  wrap.innerHTML = INTEREST_CATEGORIES.map((cat) => {
    const selected = state.selectedInterests.includes(cat.id);
    return `
      <button type="button" class="interest-pill ${selected ? 'selected' : ''}" data-interest="${cat.id}" id="int-btn-${cat.id}">
        <span class="int-icon">${cat.icon}</span>
        <span>${escapeHtml(cat.label)}</span>
      </button>
    `;
  }).join('');

  // Quick custom suggestions (hide already added ones)
  const quickRow = document.getElementById('quick-suggestions-row');
  if (quickRow) {
    const available = QUICK_CUSTOM_SUGGESTIONS.filter(
      (s) => !state.customInterests.some((c) => c.toLowerCase() === s.toLowerCase())
    );
    quickRow.innerHTML = available.length
      ? `<span class="quick-hint-label">Idee rapide:</span>` +
        available
          .map(
            (s) =>
              `<button type="button" class="mini-suggest-pill" data-quick-custom="${escapeHtml(s)}">+ ${escapeHtml(s)}</button>`
          )
          .join('')
      : '';
  }

  // Active custom tags
  const activeTags = document.getElementById('custom-tags-active');
  if (activeTags) {
    activeTags.innerHTML = state.customInterests
      .map(
        (tag, idx) => `
        <span class="custom-tag-chip">
          <span>${escapeHtml(tag)}</span>
          <button type="button" class="custom-tag-remove" data-remove-custom="${idx}" aria-label="Rimuovi ${escapeHtml(tag)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </span>
      `
      )
      .join('');
  }
}

function renderFiltersBar() {
  document.querySelectorAll('.budget-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.budget === state.budget);
  });

  const amzBtn = document.getElementById('amazon-direct-toggle');
  if (amzBtn) {
    amzBtn.classList.toggle('on', state.amazonDirectOnly);
    amzBtn.setAttribute('aria-pressed', String(state.amazonDirectOnly));
    amzBtn.innerHTML = state.amazonDirectOnly
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Solo Venduto da Amazon`
      : `Solo Venduto da Amazon`;
  }
}

function renderGiftCardHtml(item) {
  const isSaved = state.savedGiftIds.includes(item.id);
  const name = state.personName.trim();
  const occObj = OCCASIONS.find((o) => o.id === state.occasion) || OCCASIONS[0];
  const iconSvg = ROUNDED_ICONS[item.categoryIcon] || ROUNDED_ICONS.tech;

  const whyRaw = item.whyText || (item.why && (item.why[state.occasion] || item.why.natale || item.why.compleanno)) || '';
  const whyPrefix = name ? `Per ${escapeHtml(name)} (${escapeHtml(occObj.label)}): ` : `${escapeHtml(occObj.label)}: `;

  const priceText = item.priceDisplay || `~ ${item.price} €`;

  const tagsToRender = item.matchedLabels && item.matchedLabels.length
    ? item.matchedLabels
    : (item.interests || []).slice(0, 2).map((id) => {
        const found = INTEREST_CATEGORIES.find((c) => c.id === id);
        return found ? found.label : id;
      });

  // Store Buttons
  const storeLinks = [];

  if (item.stores?.amazon) {
    const amzUrl = buildAmazonUrl(item.stores.amazon, state.amazonDirectOnly);
    const amzSub = state.amazonDirectOnly ? 'Venduto da Amazon.it' : 'Verificato 4★+';
    storeLinks.push(`
      <a href="${escapeHtml(amzUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill-link store-amazon">
        <span class="store-pill-left">
          <span class="store-dot">a</span>
          <span>
            Amazon.it
            <span class="store-sub">${escapeHtml(amzSub)}</span>
          </span>
        </span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
      </a>
    `);
  }

  if (item.stores?.ldlc) {
    const ldlcUrl = buildLdlcUrl(item.stores.ldlc);
    storeLinks.push(`
      <a href="${escapeHtml(ldlcUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill-link store-ldlc">
        <span class="store-pill-left">
          <span class="store-dot">L</span>
          <span>
            LDLC
            <span class="store-sub">Vendita Diretta UE</span>
          </span>
        </span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
      </a>
    `);
  }

  if (item.stores?.aliexpress) {
    const aliUrl = buildAliExpressUrl(item.stores.aliexpress.query);
    const aliBadge = item.stores.aliexpress.badge || 'Official Store';
    storeLinks.push(`
      <a href="${escapeHtml(aliUrl)}" target="_blank" rel="noopener noreferrer" class="store-pill-link store-ali">
        <span class="store-pill-left">
          <span class="store-dot">A</span>
          <span>
            AliExpress
            <span class="store-sub">${escapeHtml(aliBadge)}</span>
          </span>
        </span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
      </a>
    `);
  }

  const antiFakeHtml = item.antiFakeNote
    ? `<div class="store-blocked-note">
         <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
         <span>${escapeHtml(item.antiFakeNote)}</span>
       </div>`
    : '';

  const imgSrc = getProductImage(item);

  return `
    <article class="gift-card">
      <div>
        <div class="gift-image-stage">
          <span class="stage-cat-badge" aria-hidden="true">${iconSvg}</span>
          <img
            src="${escapeHtml(imgSrc)}"
            alt="${escapeHtml(item.brand + ' ' + item.title)}"
            class="gift-product-img"
            width="320"
            height="220"
            loading="lazy"
            decoding="async"
          />
          <button type="button" class="save-gift-btn ${isSaved ? 'saved' : ''}" data-save-gift="${escapeHtml(item.id)}" aria-label="Salva nei preferiti">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          </button>
        </div>

        <div class="gift-card-top">
          <div class="gift-meta-head">
            <div class="gift-brand-row">
              <span class="brand-verified-pill">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                ${escapeHtml(item.brand)}
              </span>
              <span class="rating-pill">★ ${escapeHtml(item.rating)}</span>
            </div>
            <h3 class="gift-title">${escapeHtml(item.title)}</h3>
          </div>
        </div>

        <p class="gift-description" style="margin-top: 11px;">${escapeHtml(item.description)}</p>

        ${
          whyRaw
            ? `<div class="gift-why-box" style="margin-top: 10px;">
                 <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12v10H4V12"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                 <span><strong>${whyPrefix}</strong>${escapeHtml(whyRaw)}</span>
               </div>`
            : ''
        }
      </div>

      <div>
        <div class="gift-tags-price-row" style="margin-bottom: 10px;">
          <div class="gift-match-tags">
            ${tagsToRender.map((t) => `<span class="match-tag">${escapeHtml(t)}</span>`).join('')}
          </div>
          <span class="price-badge">${escapeHtml(priceText)}</span>
        </div>

        <div class="stores-section">
          <div class="stores-label">
            <span>ACQUISTO DIRETTO VERIFICATO</span>
            <span>Zero Fake</span>
          </div>
          <div class="store-buttons-row">
            ${storeLinks.join('')}
          </div>
          ${antiFakeHtml}
        </div>
      </div>
    </article>
  `;
}

function renderResults() {
  const titleEl = document.getElementById('results-heading');
  const countEl = document.getElementById('results-count');
  const gridEl = document.getElementById('gifts-grid');
  if (!gridEl) return;

  const occObj = OCCASIONS.find((o) => o.id === state.occasion) || OCCASIONS[0];
  const name = state.personName.trim();
  if (titleEl) {
    titleEl.textContent = name
      ? `Regali per ${name} • ${occObj.label}`
      : `Consigliati per ${occObj.label}`;
  }

  const results = computeRecommendations();
  if (countEl) {
    countEl.textContent = `${results.length} ${results.length === 1 ? 'idea' : 'idee'}`;
  }

  if (results.length === 0) {
    gridEl.innerHTML = `
      <div class="empty-state-box" style="grid-column: 1 / -1;">
        <div class="empty-state-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </div>
        <h3>Nessun regalo in questa fascia di prezzo</h3>
        <p>Prova ad allargare il filtro budget su "Qualsiasi" o aggiungi un altro interesse.</p>
        <button type="button" class="pill-action-btn primary" id="reset-budget-btn">Mostra tutte le fasce</button>
      </div>
    `;
    return;
  }

  gridEl.innerHTML = results.map((item) => renderGiftCardHtml(item)).join('');
}

function renderPeopleView() {
  const container = document.getElementById('people-list-container');
  if (!container) return;

  if (state.profiles.length === 0) {
    container.innerHTML = `
      <div class="empty-state-box">
        <div class="empty-state-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
        </div>
        <h3>Nessuna persona salvata</h3>
        <p>Scrivi il nome nella schermata Esplora e tocca "Salva" per ritrovare sempre interessi e idee regalo.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.profiles
    .map((prof) => {
      const occ = OCCASIONS.find((o) => o.id === prof.occasion)?.label || 'Natale';
      const totalInt = (prof.selectedInterests?.length || 0) + (prof.customInterests?.length || 0);
      const savedCnt = prof.savedGiftIds?.length || 0;
      return `
        <div class="person-saved-card">
          <div class="person-saved-info">
            <div class="person-saved-avatar">${escapeHtml(getInitials(prof.name))}</div>
            <div class="person-saved-meta">
              <h3>${escapeHtml(prof.name)}</h3>
              <p>${escapeHtml(occ)} • ${totalInt} interessi • ${savedCnt} salvati</p>
            </div>
          </div>
          <div class="person-card-actions">
            <button type="button" class="pill-action-btn primary" data-open-profile="${escapeHtml(prof.id)}">Apri</button>
            <button type="button" class="icon-pill-btn" data-delete-profile="${escapeHtml(prof.id)}" aria-label="Elimina profilo">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderSavedView() {
  const container = document.getElementById('saved-gifts-container');
  const shareBtn = document.getElementById('share-wishlist-btn');
  if (!container) return;

  const savedItems = GIFT_CATALOG.filter((g) => state.savedGiftIds.includes(g.id));
  if (shareBtn) {
    shareBtn.style.display = savedItems.length > 0 ? 'inline-flex' : 'none';
  }

  if (savedItems.length === 0) {
    container.innerHTML = `
      <div class="empty-state-box">
        <div class="empty-state-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
        </div>
        <h3>Nessun regalo ancora salvato</h3>
        <p>Tocca il cuore stondato su qualsiasi prodotto per creare la lista dei regali preferiti${state.personName.trim() ? ` per ${escapeHtml(state.personName.trim())}` : ''}.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = `<div class="gifts-grid">${savedItems.map((item) => renderGiftCardHtml(item)).join('')}</div>`;
}

function renderDockAndViews() {
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${state.activeTab}`);
  });

  document.querySelectorAll('.dock-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.activeTab);
  });

  const savedBadge = document.getElementById('dock-saved-badge');
  if (savedBadge) {
    const count = state.savedGiftIds.length;
    savedBadge.style.display = count > 0 ? 'inline-flex' : 'none';
    savedBadge.textContent = String(count);
  }

  const peopleBadge = document.getElementById('dock-people-badge');
  if (peopleBadge) {
    const pCount = state.profiles.length;
    peopleBadge.style.display = pCount > 0 ? 'inline-flex' : 'none';
    peopleBadge.textContent = String(pCount);
  }
}

function syncNameInputUI() {
  const input = document.getElementById('person-name-input');
  const clearBtn = document.getElementById('clear-name-btn');
  if (input && document.activeElement !== input) {
    input.value = state.personName;
  }
  if (clearBtn) {
    clearBtn.style.display = state.personName.trim() ? 'inline-flex' : 'none';
  }
}

function renderAll() {
  applyTheme();
  syncNameInputUI();
  renderProfilesStrip();
  renderOccasions();
  renderInterests();
  renderFiltersBar();
  renderResults();
  renderPeopleView();
  renderSavedView();
  renderDockAndViews();
}

/* Actions */
function addCustomInterest(rawText) {
  const cleaned = rawText.trim().replace(/\s+/g, ' ');
  if (!cleaned) return;
  if (cleaned.length > 40) {
    showToast('Interesse troppo lungo (max 40 caratteri)');
    return;
  }
  const exists = state.customInterests.some((c) => c.toLowerCase() === cleaned.toLowerCase());
  if (exists) {
    showToast('Interesse già presente');
    return;
  }
  state.customInterests.push(cleaned);
  persistState();
  renderInterests();
  renderResults();
  showToast(`Aggiunto "${cleaned}"`);
}

function saveCurrentPersonProfile() {
  const name = state.personName.trim();
  if (!name) {
    showToast('Inserisci prima il nome della persona');
    document.getElementById('person-name-input')?.focus();
    return;
  }

  const existing = state.profiles.find(
    (p) => p.id === state.activeProfileId || p.name.toLowerCase() === name.toLowerCase()
  );

  if (existing) {
    existing.name = name;
    existing.occasion = state.occasion;
    existing.selectedInterests = [...state.selectedInterests];
    existing.customInterests = [...state.customInterests];
    existing.savedGiftIds = [...state.savedGiftIds];
    state.activeProfileId = existing.id;
    showToast(`Profilo di ${name} aggiornato`);
  } else {
    const newId = `prof-${Date.now()}`;
    state.profiles.unshift({
      id: newId,
      name,
      occasion: state.occasion,
      selectedInterests: [...state.selectedInterests],
      customInterests: [...state.customInterests],
      savedGiftIds: [...state.savedGiftIds]
    });
    state.activeProfileId = newId;
    showToast(`${name} salvato tra le Persone`);
  }

  persistState();
  renderAll();
}

function activateProfile(profileId) {
  const prof = state.profiles.find((p) => p.id === profileId);
  if (!prof) return;
  state.activeProfileId = prof.id;
  state.personName = prof.name;
  state.occasion = prof.occasion || 'natale';
  state.selectedInterests = [...(prof.selectedInterests || [])];
  state.customInterests = [...(prof.customInterests || [])];
  state.savedGiftIds = [...(prof.savedGiftIds || [])];
  state.activeTab = 'explore';
  persistState();
  renderAll();
  showToast(`Profilo di ${prof.name} caricato`);
}

async function shareWishlist() {
  const savedItems = GIFT_CATALOG.filter((g) => state.savedGiftIds.includes(g.id));
  if (!savedItems.length) return;
  const who = state.personName.trim() ? ` per ${state.personName.trim()}` : '';
  const occ = OCCASIONS.find((o) => o.id === state.occasion)?.label || '';
  const lines = savedItems.map(
    (item, idx) => `${idx + 1}. ${item.brand} ${item.model} (~${item.price}€)\n   ${buildAmazonUrl(item.stores.amazon, state.amazonDirectOnly)}`
  );
  const text = `🎁 Idee Regalo Verificate${who} (${occ}):\n\n${lines.join('\n\n')}`;

  if (navigator.share) {
    try {
      await navigator.share({ title: `Idee Regalo${who}`, text });
      return;
    } catch {
      // User cancelled share sheet
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast('Lista copiata negli appunti!');
  } catch {
    showToast('Impossibile copiare automaticamente');
  }
}

/* Event Listeners */
function bindEvents() {
  // Recipient Name Live Input
  const nameInput = document.getElementById('person-name-input');
  nameInput?.addEventListener('input', (e) => {
    state.personName = e.target.value;
    syncNameInputUI();
    persistState();
    renderResults();
    renderSavedView();
  });

  document.getElementById('clear-name-btn')?.addEventListener('click', () => {
    state.personName = '';
    state.activeProfileId = null;
    if (nameInput) nameInput.value = '';
    persistState();
    renderAll();
  });

  document.getElementById('save-person-btn')?.addEventListener('click', saveCurrentPersonProfile);

  // Custom Interest Form
  const customForm = document.getElementById('custom-interest-form');
  const customInput = document.getElementById('custom-interest-input');
  customForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!customInput) return;
    addCustomInterest(customInput.value);
    customInput.value = '';
  });

  // Theme Toggle
  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    persistState();
    applyTheme();
  });

  // Install Sheet Modal
  const sheetBackdrop = document.getElementById('install-sheet-backdrop');
  document.getElementById('open-install-btn')?.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      deferredInstallPrompt = null;
      return;
    }
    sheetBackdrop?.classList.add('open');
  });

  document.getElementById('close-install-sheet-btn')?.addEventListener('click', () => {
    sheetBackdrop?.classList.remove('open');
  });

  sheetBackdrop?.addEventListener('click', (e) => {
    if (e.target === sheetBackdrop) sheetBackdrop.classList.remove('open');
  });

  // Share Wishlist
  document.getElementById('share-wishlist-btn')?.addEventListener('click', shareWishlist);

  // Delegated Clicks
  document.body.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    // Profile chip selection
    const profChip = target.closest('[data-profile-id]');
    if (profChip) {
      activateProfile(profChip.getAttribute('data-profile-id'));
      return;
    }

    if (target.closest('#new-blank-profile-btn')) {
      state.activeProfileId = null;
      state.personName = '';
      state.selectedInterests = ['tech'];
      state.customInterests = [];
      state.savedGiftIds = [];
      const inp = document.getElementById('person-name-input');
      if (inp) {
        inp.value = '';
        inp.focus();
      }
      persistState();
      renderAll();
      showToast('Pronto per una nuova persona');
      return;
    }

    // Occasion Pill
    const occBtn = target.closest('[data-occasion]');
    if (occBtn) {
      state.occasion = occBtn.getAttribute('data-occasion');
      persistState();
      renderOccasions();
      renderResults();
      return;
    }

    if (target.closest('#clear-interests-btn')) {
      state.selectedInterests = [];
      state.customInterests = [];
      persistState();
      renderInterests();
      renderResults();
      showToast('Interessi azzerati');
      return;
    }

    // Preset Interest Pill
    const intBtn = target.closest('[data-interest]');
    if (intBtn) {
      const id = intBtn.getAttribute('data-interest');
      const idx = state.selectedInterests.indexOf(id);
      if (idx >= 0) {
        state.selectedInterests.splice(idx, 1);
      } else {
        state.selectedInterests.push(id);
      }
      persistState();
      renderInterests();
      renderResults();
      return;
    }

    // Quick custom suggestion
    const quickBtn = target.closest('[data-quick-custom]');
    if (quickBtn) {
      addCustomInterest(quickBtn.getAttribute('data-quick-custom'));
      return;
    }

    // Remove custom tag
    const rmCustom = target.closest('[data-remove-custom]');
    if (rmCustom) {
      const idx = Number(rmCustom.getAttribute('data-remove-custom'));
      if (!Number.isNaN(idx)) {
        state.customInterests.splice(idx, 1);
        persistState();
        renderInterests();
        renderResults();
      }
      return;
    }

    // Budget Pill
    const budgetBtn = target.closest('[data-budget]');
    if (budgetBtn) {
      state.budget = budgetBtn.getAttribute('data-budget');
      persistState();
      renderFiltersBar();
      renderResults();
      return;
    }

    if (target.closest('#reset-budget-btn')) {
      state.budget = 'all';
      persistState();
      renderFiltersBar();
      renderResults();
      return;
    }

    // Amazon Direct Toggle
    if (target.closest('#amazon-direct-toggle')) {
      state.amazonDirectOnly = !state.amazonDirectOnly;
      persistState();
      renderFiltersBar();
      renderResults();
      renderSavedView();
      showToast(
        state.amazonDirectOnly
          ? 'Filtro attivo: Solo Venduto e Spedito da Amazon.it'
          : 'Filtro attivo: Brand Ufficiali & 4★+ su Amazon.it'
      );
      return;
    }

    // Save/Unsave Gift Heart
    const saveGiftBtn = target.closest('[data-save-gift]');
    if (saveGiftBtn) {
      const giftId = saveGiftBtn.getAttribute('data-save-gift');
      const idx = state.savedGiftIds.indexOf(giftId);
      if (idx >= 0) {
        state.savedGiftIds.splice(idx, 1);
        showToast('Rimosso dai salvati');
      } else {
        state.savedGiftIds.push(giftId);
        showToast('Salvato nei preferiti ♥');
      }
      persistState();
      renderResults();
      renderSavedView();
      renderPeopleView();
      renderDockAndViews();
      return;
    }

    // Dock Navigation Tabs
    const dockTab = target.closest('[data-tab]');
    if (dockTab) {
      state.activeTab = dockTab.getAttribute('data-tab');
      persistState();
      renderDockAndViews();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Open / Delete Profile from People View
    const openProf = target.closest('[data-open-profile]');
    if (openProf) {
      activateProfile(openProf.getAttribute('data-open-profile'));
      return;
    }

    const delProf = target.closest('[data-delete-profile]');
    if (delProf) {
      const id = delProf.getAttribute('data-delete-profile');
      state.profiles = state.profiles.filter((p) => p.id !== id);
      if (state.activeProfileId === id) state.activeProfileId = null;
      persistState();
      renderAll();
      showToast('Profilo rimosso');
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });
}

/* Boot & Service Worker */
document.addEventListener('DOMContentLoaded', () => {
  // Load first demo profile if fresh state has empty name? Keep clean & let user tap Marco/Giulia or type immediately!
  const nameInput = document.getElementById('person-name-input');
  if (nameInput) nameInput.value = state.personName;
  bindEvents();
  renderAll();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
