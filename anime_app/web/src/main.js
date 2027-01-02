import './style.css';
import { inject } from '@vercel/analytics';
import { NetflixPlayer, prefetchStreamResolve } from './netflix_player.js';
import { 
  supabase, 
  fetchWatchHistoryFromCloud, 
  saveWatchHistoryToCloud, 
  deleteWatchHistoryFromCloud, 
  fetchLibraryFromCloud, 
  saveLibraryItemToCloud,
  uploadDiscussionMediaToSupabase,
  fetchDiscussionMessagesFromSupabase,
  postDiscussionMessageToSupabase,
  deleteDiscussionMessageFromSupabase,
  generateSyncShareCode,
  lookupSyncShareCode,
  importSyncShare,
  normalizeShareCode,
  fetchVegetaChatHistoryFromCloud,
  saveVegetaChatMessageToCloud,
  clearVegetaChatHistoryFromCloud
} from './supabase.js';

// Initialize Vercel Web Analytics
inject();

let activePlayerInstance = null;
const _episodeStreamsCache = new Map();

async function fetchEpisodeStreamsCached(episodeId, animeId) {
  const key = `${animeId}_${episodeId}`;
  const cached = _episodeStreamsCache.get(key);
  if (cached && (Date.now() - cached.ts) < 10 * 60 * 1000) {
    return cached.data;
  }
  const data = await fetchApi(`/episode/${episodeId}/streams?anime_id=${animeId}`);
  if (data) {
    if (_episodeStreamsCache.size >= 40) {
      const oldest = _episodeStreamsCache.keys().next().value;
      if (oldest) _episodeStreamsCache.delete(oldest);
    }
    _episodeStreamsCache.set(key, { ts: Date.now(), data });
  }
  return data;
}

async function prefetchNextEpisodeStream() {
  const anime = state.activeAnimeData;
  const nextEp = state.activeEpisodes?.[state.activeEpisodeIndex + 1];
  if (!anime || !nextEp?.episode_id) return;
  try {
    const data = await fetchEpisodeStreamsCached(nextEp.episode_id, anime.anime_id);
    if (!data) return;
    const list = data[state.activeAudioType]?.length ? data[state.activeAudioType] : (data.sub || data.dub || []);
    if (!list.length) return;
    const pref = state.preferredServerName
      ? list.find(s => s.server_name === state.preferredServerName)
      : null;
    const target = pref || list[0];
    if (target?.embed_url && !target.embed_url.includes('flixcloud.cc')) {
      prefetchStreamResolve(API_BASE, target.embed_url);
    }
  } catch {}
}
import { 
  createIcons, 
  Home, 
  Compass, 
  Search, 
  Bookmark, 
  Play, 
  Star, 
  ArrowLeft, 
  Layers, 
  Volume2, 
  VolumeX,
  Shield, 
  ShieldCheck,
  ShieldAlert,
  Clock, 
  Check, 
  X, 
  ChevronRight, 
  ChevronLeft,
  RotateCcw,
  Film,
  Bell,
  ExternalLink,
  Download,
  Plus,
  User,
  Settings,
  LogOut,
  Trash2,
  Share2,
  Copy,
  ChevronDown,
  Info,
  Mic,
  WifiOff,
  ImagePlus,
  Send,
  MessageSquare,
  Square,
  Pause,
  AlertCircle
} from 'lucide';

// ─── Global State & Storage ─────────────────────────────────────────
const state = {
  currentTab: 'home',
  activeAnimeId: null,
  activeAnimeSlug: '',
  activeAnimeData: null,
  activeEpisodes: [],
  activeEpisodeIndex: 0,
  activeAudioType: localStorage.getItem('kuro_preferred_audio') === 'dub' ? 'dub' : 'sub', // 'sub' | 'dub'
  activeServerIndex: 0,
  currentStreams: { sub: [], dub: [] },
  browsePage: 1,
  browseGenre: '',
  browseType: '',
  browseStatus: '',
  browseAudio: '',
  browseSort: 'popular',
  browseMode: 'browse', // 'browse' | 'genre' | 'dubbed' | 'airing'
  searchDebounceTimer: null,
  watchlist: JSON.parse(localStorage.getItem('kuro_watchlist') || '[]'),
  history: JSON.parse(localStorage.getItem('kuro_history') || '[]'),
};

function slugifyTitle(text) {
  if (!text) return '';
  return String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

function getAnimeSlug(anime) {
  if (!anime) return '';
  if (anime.slug) return anime.slug;
  const aid = anime.anime_id || anime.id || '';
  const base = slugifyTitle(anime.title_english || anime.title || anime.title_romaji || '');
  return base && aid ? `${base}-${aid}` : String(aid || base);
}

function getDualAnimeNames(anime) {
  const eng = (anime?.title_english || anime?.title || '').trim();
  const romaji = (anime?.title_romaji || anime?.title || '').trim();
  const combined =
    eng && romaji && eng.toLowerCase() !== romaji.toLowerCase()
      ? `${eng} (${romaji})`
      : (eng || romaji || 'Anime');
  return { eng: eng || combined, romaji: romaji || combined, combined };
}

function formatGenreFromSlug(slug) {
  if (!slug) return '';
  const map = {
    'sci-fi': 'Sci-Fi',
    'slice-of-life': 'Slice of Life',
    'martial-arts': 'Martial Arts',
    'super-power': 'Super Power',
    'adult-cast': 'Adult Cast',
    'boys-love': 'Boys Love',
    'girls-love': 'Girls Love',
    'mahou-shoujo': 'Mahou Shoujo',
    'magical-girl': 'Magical Girl',
    'avant-garde': 'Avant Garde',
    'award-winning': 'Award Winning',
    'time-travel': 'Time Travel',
    'team-sports': 'Team Sports',
    'combat-sports': 'Combat Sports',
    'reverse-harem': 'Reverse Harem',
    'visual-arts': 'Visual Arts',
    'performing-arts': 'Performing Arts',
    'high-stakes-game': 'High Stakes Game',
    'video-game': 'Video Game',
    'school-life': 'School Life',
    'post-apocalyptic': 'Post-Apocalyptic',
  };
  const key = String(slug).toLowerCase().trim();
  if (map[key]) return map[key];
  return key
    .split('-')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function resolveApiBase() {
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return '/api';
  }
  const raw =
    (typeof import.meta !== 'undefined' && import.meta.env && (import.meta.env.VITE_API_BASE || import.meta.env.VITE_API_URL)) ||
    (typeof window !== 'undefined' && window.__API_BASE__) ||
    '/api';
  const cleaned = String(raw).trim().replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('kuro-anime.onrender.com')) return '/api';
  if (cleaned.startsWith('http') && !cleaned.endsWith('/api')) {
    return `${cleaned}/api`;
  }
  return cleaned;
}

let API_BASE = resolveApiBase();


// ─── Animated Vector Nav Icons (pqoqubbw/icons + Unslop) ─────────────
const _KURO_ANIMATED_NAV_ICONS = {
  home: `
    <svg class="kuro-anim-icon kuro-anim-icon--home" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path class="kuro-home-frame" pathLength="100" d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path class="kuro-home-door" pathLength="100" d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
    </svg>
  `.trim(),
  browse: `
    <svg class="kuro-anim-icon kuro-anim-icon--browse" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle class="kuro-compass-ring" pathLength="100" cx="12" cy="12" r="10" />
      <polygon class="kuro-compass-needle" pathLength="100" points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
    </svg>
  `.trim(),
  search: `
    <svg class="kuro-anim-icon kuro-anim-icon--search" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <g class="kuro-search-rig">
        <circle class="kuro-search-lens" pathLength="100" cx="11" cy="11" r="8" />
        <path class="kuro-search-handle" pathLength="100" d="m21 21-4.3-4.3" />
      </g>
    </svg>
  `.trim(),
  watchlist: `
    <svg class="kuro-anim-icon kuro-anim-icon--watchlist" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <g class="kuro-bookmark-rig">
        <path class="kuro-bookmark-body" pathLength="100" d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
        <path class="kuro-bookmark-tab" pathLength="100" d="M9 7.5h6" />
      </g>
    </svg>
  `.trim(),
};

const _KURO_ANIM_TIMERS = new WeakMap();

function mountAnimatedNavIcons() {
  document.querySelectorAll('[data-kuro-anim-icon]').forEach(slot => {
    const key = slot.dataset.kuroAnimIcon;
    const markup = _KURO_ANIMATED_NAV_ICONS[key];
    if (markup && !slot.querySelector('.kuro-anim-icon')) {
      slot.innerHTML = markup;
    }
  });
}

function playSvgVectorAnimation(svgEl, durationMs = 520) {
  if (!svgEl) return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const prevTimer = _KURO_ANIM_TIMERS.get(svgEl);
  if (prevTimer) clearTimeout(prevTimer);
  svgEl.classList.remove('is-animating');
  void svgEl.getBoundingClientRect();
  svgEl.classList.add('is-animating');
  const timer = setTimeout(() => {
    svgEl.classList.remove('is-animating');
    _KURO_ANIM_TIMERS.delete(svgEl);
  }, durationMs);
  _KURO_ANIM_TIMERS.set(svgEl, timer);
}

function triggerAnimatedNavIcon(tabName) {
  const key = tabName === 'library' ? 'watchlist' : (tabName || 'home');
  if (!_KURO_ANIMATED_NAV_ICONS[key]) return;
  mountAnimatedNavIcons();
  document.querySelectorAll(`[data-kuro-anim-icon="${key}"] .kuro-anim-icon`).forEach(svg => {
    playSvgVectorAnimation(svg);
  });
}

// ─── Lucide Icons Initializer ───────────────────────────────────────
function refreshIcons() {
  createIcons({
    attrs: {
      'stroke-width': 1.5
    },
    icons: {
      Home, Compass, Search, Bookmark, Play, Star, ArrowLeft,
      Layers, Volume2, VolumeX, Shield, ShieldCheck, ShieldAlert, Clock, Check, X, ChevronRight,
      ChevronLeft, RotateCcw, Film, Bell, ExternalLink, Download, Plus,
      User, Settings, LogOut, Trash2, Share2, Copy, ChevronDown, Info, Mic,
      WifiOff, ImagePlus, Send, MessageSquare, Square, Pause, AlertCircle
    }
  });
}

// ─── KuroAnime Dynamic Island Controller ────────────────────────────
const KuroDynamicIsland = (() => {
  let initialized = false;
  let expanded = false;
  let vegetaBusy = false;
  let alertTimer = null;
  let toastFallbackTimer = null;
  let activeAlert = null; // { text, icon, tone }
  let livePlayback = null; // { animeId, title, episodeNumber, currentTime, duration, paused, poster }

  const els = {};

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  }

  function inferAlertMeta(msg) {
    const m = String(msg || '').toLowerCase();
    if (/error|failed|unable|not found|denied|offline|not supported|blocked/.test(m)) {
      return { icon: 'alert-circle', tone: 'error' };
    }
    if (/added|saved|copied|synced|enabled|generated|set to|switched|removed/.test(m)) {
      return { icon: 'check', tone: 'success' };
    }
    if (/watchlist|bookmark/.test(m)) {
      return { icon: 'bookmark', tone: 'info' };
    }
    if (/audio|voice|boost|sub|dub|sound/.test(m)) {
      return { icon: 'volume-2', tone: 'info' };
    }
    if (/share|link|code/.test(m)) {
      return { icon: 'share-2', tone: 'info' };
    }
    return { icon: 'info', tone: 'info' };
  }

  function isFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function canDisplayIsland() {
    if (!els.root) return false;
    if (isFullscreen()) return false;
    const inWatch = document.getElementById('app')?.classList.contains('in-watch-view');
    if (inWatch && window.innerWidth < 1024) return false;
    return true;
  }

  function syncDesktopHeaderPosition() {
    if (!els.root) return;
    els.root.style.left = '';
    els.root.style.maxWidth = '';
  }

  function resolveSnapshot() {
    const viewId = getActiveViewId();
    const savedCount = (state.watchlist || []).length;

    if (viewId === 'view-watch' && state.activeAnimeData) {
      const anime = state.activeAnimeData;
      const ep = state.activeEpisodes?.[state.activeEpisodeIndex];
      const epNum = livePlayback?.episodeNumber || ep?.episode_number || (state.activeEpisodeIndex + 1);
      const vid = activePlayerInstance?.video;
      const cur = vid ? (vid.currentTime || 0) : (livePlayback?.currentTime || 0);
      const dur = (vid && Number.isFinite(vid.duration) && vid.duration > 0) ? vid.duration : (livePlayback?.duration || 0);
      const paused = vid ? vid.paused : Boolean(livePlayback?.paused);
      return {
        mode: paused ? 'paused' : 'playing',
        kicker: paused ? `Paused · ${(state.activeAudioType || 'sub').toUpperCase()}` : `Playing · ${(state.activeAudioType || 'sub').toUpperCase()}`,
        title: anime.title_english || anime.title || 'Now Playing',
        shortTitle: anime.title_english || anime.title || 'Playing',
        meta: cur > 0 ? `E${epNum} · ${fmtSec(cur)}` : `Ep ${epNum}`,
        sub: ep?.title ? `Ep ${epNum} · ${ep.title}` : `Episode ${epNum}`,
        poster: anime.poster_large || anime.poster || anime.banner_image || '',
        progress: dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : 0,
        elapsed: cur,
        duration: dur,
        animeId: anime.anime_id,
        episodeIndex: state.activeEpisodeIndex,
        episodeNumber: epNum,
        paused,
        kind: 'watch'
      };
    }

    const latest = (state.history || [])[0];
    if (latest && latest.anime_id) {
      const cur = Math.max(0, Number(latest.progress_seconds) || 0);
      const dur = Math.max(0, Number(latest.duration_seconds) || 0);
      const epNum = Number(latest.episode_number) || 1;
      const pct = dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : 0;
      const epLabel = cur > 15 ? `E${epNum} · ${fmtSec(cur)}` : `Ep ${epNum}`;
      return {
        mode: 'resume',
        kicker: 'Continue watching',
        title: latest.title || 'Resume series',
        shortTitle: latest.title || 'Resume',
        meta: epLabel,
        sub: latest.episode_title ? `Ep ${epNum} · ${latest.episode_title}` : `Episode ${epNum}`,
        poster: latest.poster || '',
        progress: pct,
        elapsed: cur,
        duration: dur,
        animeId: Number(latest.anime_id),
        episodeNumber: epNum,
        seekTime: cur,
        kind: 'resume'
      };
    }

    const viewLabels = {
      'view-home': ['Home', 'Catalog Ready', 'Featured & Airing'],
      'view-browse': ['Browse', 'Explore Catalog', state.browseGenre ? formatGenreFromSlug(state.browseGenre) : 'All genres'],
      'view-search': ['Search', 'Search Catalog', 'Titles & genres'],
      'view-watchlist': ['My List', 'Collection', `${savedCount} saved`],
      'view-detail': ['Details', state.activeAnimeData?.title_english || state.activeAnimeData?.title || 'Anime Detail', 'Episodes & trailers'],
      'view-advisor': ['Advisor', 'Prince Vegeta', 'Scene & plot lookup'],
    };
    const [viewTag, nameTxt, subTxt] = viewLabels[viewId] || ['KuroAnime', 'Catalog Ready', 'Sub & Dub streaming'];
    return {
      mode: 'idle',
      kicker: 'Screening room',
      title: nameTxt,
      shortTitle: nameTxt,
      meta: savedCount > 0 ? `${savedCount} saved` : viewTag,
      sub: subTxt,
      poster: state.activeAnimeData?.poster_large || state.activeAnimeData?.poster || '',
      progress: 0,
      elapsed: 0,
      duration: 0,
      animeId: state.activeAnimeData?.anime_id || null,
      kind: 'idle'
    };
  }

  function render() {
    if (!initialized || !els.root) return;

    const snap = resolveSnapshot();
    const visible = canDisplayIsland();
    els.root.classList.toggle('is-hidden', !visible);
    els.root.classList.toggle('is-expanded', expanded);
    els.backdrop?.classList.toggle('active', expanded);
    els.trigger?.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    els.panel?.setAttribute('aria-hidden', expanded ? 'false' : 'true');

    if (els.savedLabel) {
      els.savedLabel.textContent = `Saved (${(state.watchlist || []).length})`;
    }

    if (activeAlert) {
      els.root.classList.add('is-alert');
      els.root.dataset.mode = 'alert';
      els.root.dataset.tone = activeAlert.tone;
      els.leading.innerHTML = `<i data-lucide="${activeAlert.icon}"></i>`;
      els.title.textContent = activeAlert.text;
      els.meta.textContent = '';
    } else if (vegetaBusy) {
      els.root.classList.remove('is-alert');
      els.root.dataset.mode = 'vegeta';
      els.root.dataset.tone = 'info';
      els.leading.innerHTML = '<span class="kdi-status-dot"></span>';
      els.title.textContent = 'Vegeta scouting catalog';
      els.meta.textContent = 'Scout';
    } else {
      els.root.classList.remove('is-alert');
      els.root.dataset.mode = snap.mode;
      els.root.dataset.tone = 'neutral';
      if (snap.poster && (snap.kind === 'resume' || snap.kind === 'watch')) {
        els.leading.innerHTML = `<img class="kdi-mini-thumb" src="${escapeHtmlText(snap.poster)}" alt="" />`;
      } else {
        els.leading.innerHTML = '<span class="kdi-status-dot"></span>';
      }
      els.title.textContent = snap.shortTitle;
      els.meta.textContent = snap.meta;
    }

    if (els.panelThumb) {
      if (snap.poster) {
        els.panelThumb.src = snap.poster;
        els.panelThumb.style.display = 'block';
      } else {
        els.panelThumb.style.display = 'none';
      }
    }
    if (els.panelKicker) els.panelKicker.textContent = snap.kicker;
    if (els.panelName) els.panelName.textContent = snap.title;
    if (els.panelSub) els.panelSub.textContent = snap.sub;

    if (els.progressWrap) {
      const showProg = snap.duration > 0 || snap.progress > 0;
      els.progressWrap.style.display = showProg ? 'flex' : 'none';
      if (showProg) {
        els.progressFill.style.width = `${snap.progress}%`;
        els.timeElapsed.textContent = fmtSec(snap.elapsed);
        els.timeDuration.textContent = snap.duration > 0 ? fmtSec(snap.duration) : '24:00';
      }
    }

    if (els.btnPrimary && els.btnPrimaryLabel) {
      if (snap.kind === 'watch') {
        els.btnPrimaryLabel.textContent = snap.paused ? 'Resume' : 'Pause';
        els.btnPrimary.querySelector('svg, i')?.remove();
        const iconName = snap.paused ? 'play' : 'pause';
        els.btnPrimary.insertAdjacentHTML('afterbegin', `<i data-lucide="${iconName}"></i>`);
      } else if (snap.kind === 'resume') {
        els.btnPrimaryLabel.textContent = `Resume Ep ${snap.episodeNumber}`;
        els.btnPrimary.querySelector('svg, i')?.remove();
        els.btnPrimary.insertAdjacentHTML('afterbegin', '<i data-lucide="play"></i>');
      } else {
        els.btnPrimaryLabel.textContent = 'Explore';
        els.btnPrimary.querySelector('svg, i')?.remove();
        els.btnPrimary.insertAdjacentHTML('afterbegin', '<i data-lucide="compass"></i>');
      }
    }

    if (els.btnSecondary && els.btnSecondaryLabel) {
      if (snap.kind === 'watch') {
        const hasNext = state.activeEpisodeIndex < (state.activeEpisodes?.length || 0) - 1;
        els.btnSecondaryLabel.textContent = hasNext ? 'Next Ep' : 'Details';
      } else if (snap.kind === 'resume' || snap.animeId) {
        els.btnSecondaryLabel.textContent = 'Details';
      } else {
        els.btnSecondaryLabel.textContent = 'Search';
      }
    }

    refreshIcons();
    syncDesktopHeaderPosition();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => syncDesktopHeaderPosition()).catch(() => {});
    }
  }

  function setExpanded(nextState) {
    if (!initialized) return;
    expanded = Boolean(nextState);
    if (expanded) {
      activeAlert = null;
      clearTimeout(alertTimer);
    }
    render();
  }

  function notify(msg) {
    const clean = String(msg || '').trim();
    if (!clean) return;
    if (initialized && canDisplayIsland()) {
      clearTimeout(alertTimer);
      const { icon, tone } = inferAlertMeta(clean);
      activeAlert = { text: clean, icon, tone };
      render();
      alertTimer = setTimeout(() => {
        activeAlert = null;
        render();
      }, 2600);
      return;
    }
    const toast = document.getElementById('toast-notification');
    if (toast) {
      toast.textContent = clean;
      toast.classList.add('show');
      clearTimeout(toastFallbackTimer);
      toastFallbackTimer = setTimeout(() => toast.classList.remove('show'), 2500);
    }
  }

  function setVegetaBusy(busy) {
    vegetaBusy = Boolean(busy);
    render();
  }

  function syncPlayback(info) {
    livePlayback = info ? { ...info } : null;
    render();
  }

  function init() {
    els.root = document.getElementById('kuro-dynamic-island');
    els.backdrop = document.getElementById('kuro-island-backdrop');
    els.trigger = document.getElementById('kdi-pill-trigger');
    els.leading = document.getElementById('kdi-leading');
    els.title = document.getElementById('kdi-title');
    els.meta = document.getElementById('kdi-meta');
    els.panel = document.getElementById('kdi-panel');
    els.panelThumb = document.getElementById('kdi-panel-thumb');
    els.panelKicker = document.getElementById('kdi-panel-kicker');
    els.panelName = document.getElementById('kdi-panel-name');
    els.panelSub = document.getElementById('kdi-panel-sub');
    els.progressWrap = document.getElementById('kdi-progress-wrap');
    els.progressFill = document.getElementById('kdi-progress-fill');
    els.timeElapsed = document.getElementById('kdi-time-elapsed');
    els.timeDuration = document.getElementById('kdi-time-duration');
    els.btnPrimary = document.getElementById('kdi-btn-primary');
    els.btnPrimaryLabel = document.getElementById('kdi-btn-primary-label');
    els.btnSecondary = document.getElementById('kdi-btn-secondary');
    els.btnSecondaryLabel = document.getElementById('kdi-btn-secondary-label');
    els.btnVegeta = document.getElementById('kdi-btn-vegeta');
    els.closeBtn = document.getElementById('kdi-close-btn');
    els.savedLabel = document.getElementById('kdi-saved-label');

    if (!els.root || initialized) return;
    initialized = true;

    els.trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      setExpanded(!expanded);
    });

    els.closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      setExpanded(false);
    });

    els.backdrop?.addEventListener('click', () => setExpanded(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && expanded) setExpanded(false);
    });

    document.addEventListener('fullscreenchange', render);
    window.addEventListener('resize', render);

    els.btnPrimary?.addEventListener('click', () => {
      const snap = resolveSnapshot();
      if (snap.kind === 'watch' && activePlayerInstance?.video) {
        const v = activePlayerInstance.video;
        if (v.paused) v.play().catch(() => {});
        else v.pause();
        setTimeout(render, 60);
        return;
      }
      setExpanded(false);
      if (snap.kind === 'resume' && snap.animeId) {
        const epNum = snap.episodeNumber || 1;
        state.playerEnteredFrom = 'home';
        openAnimeDetail(snap.animeId, true, Math.max(0, epNum - 1), epNum, snap.seekTime || 0);
        return;
      }
      switchTab('browse');
    });

    els.btnSecondary?.addEventListener('click', () => {
      const snap = resolveSnapshot();
      setExpanded(false);
      if (snap.kind === 'watch') {
        if (state.activeEpisodeIndex < (state.activeEpisodes?.length || 0) - 1) {
          openWatchPlayer(state.activeEpisodeIndex + 1);
        } else if (snap.animeId) {
          openAnimeDetail(snap.animeId, false);
        }
        return;
      }
      if (snap.animeId) {
        openAnimeDetail(snap.animeId, false);
        return;
      }
      switchTab('search');
    });

    els.btnVegeta?.addEventListener('click', () => {
      setExpanded(false);
      document.getElementById('btn-vegeta-toggle')?.click();
    });

    els.panel?.querySelectorAll('[data-kdi-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.kdiNav;
        setExpanded(false);
        if (tab) switchTab(tab);
      });
    });

    render();
  }

  return { init, render, notify, setExpanded, setVegetaBusy, syncPlayback };
})();

// ─── Toast Notifications ────────────────────────────────────────────
function showToast(msg) {
  KuroDynamicIsland.notify(msg);
}

// ─── Video Playback Controller ──────────────────────────────────────
function stopVideoPlayback() {
  if (activePlayerInstance) {
    try { activePlayerInstance.destroy(); } catch (e) {}
    activePlayerInstance = null;
  }
  const frameContainer = document.getElementById('video-frame-container');
  if (frameContainer) {
    frameContainer.innerHTML = '';
  }
  // Thoroughly pause, reset and unload all video and audio elements
  document.querySelectorAll('video, audio').forEach(media => {
    try {
      media.pause();
      media.currentTime = 0;
      media.removeAttribute('src');
      media.load();
    } catch (e) {}
  });
  // Unload any iframe stream instances
  document.querySelectorAll('#video-frame-container iframe, .video-iframe').forEach(iframe => {
    try {
      iframe.src = 'about:blank';
      iframe.remove();
    } catch (e) {}
  });
  // Exit fullscreen & unlock orientation if active
  const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  if (isFs) {
    try {
      if (document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (e) {}
  }
  try {
    if (screen.orientation && screen.orientation.unlock) {
      screen.orientation.unlock();
    }
  } catch (e) {}
}

// ─── View Routing & Browser History ─────────────────────────────────
let isHandlingPopState = false;

function getActiveViewId() {
  return document.querySelector('.view-screen.active')?.id || 'view-home';
}

function showView(viewId, { pushHistory = true } = {}) {
  const prevViewId = getActiveViewId();

  // If moving away from player, flush current episode history & kill video playback
  if (prevViewId === 'view-watch' && viewId !== 'view-watch') {
    if (state.activeAnimeData && state.activeEpisodes[state.activeEpisodeIndex]) {
      const curEp = state.activeEpisodes[state.activeEpisodeIndex];
      const curTime = activePlayerInstance?.video?.currentTime || 0;
      const curDur = activePlayerInstance?.video?.duration || 0;
      saveHistory(state.activeAnimeData, curEp, curTime, curDur, curDur > 0 && curTime >= curDur - 25);
    }
    stopVideoPlayback();
  }

  // If moving away from detail or into player, stop any running trailer
  if (prevViewId === 'view-detail' && viewId !== 'view-detail') {
    stopAnimeTrailer();
  }

  // Ensure body scroll lock is cleared unless an overlay modal is open
  const anyModalOpen = document.querySelector('.inbox-modal-backdrop.active, .kuro-modal-backdrop.active');
  if (!anyModalOpen) {
    document.body.style.overflow = '';
  }

  // Guard against showing an unrendered/stuck detail screen (prevents "Loading anime details..." black screen)
  if (viewId === 'view-detail' && !state.isFetchingDetail) {
    const detailContainer = document.getElementById('detail-container');
    const hasRenderedDetail = detailContainer && detailContainer.querySelector('.detail-body');
    if (!hasRenderedDetail) {
      viewId = 'view-home';
      state.currentTab = 'home';
    }
  }

  document.querySelectorAll('.view-screen').forEach(el => el.classList.remove('active'));
  const target = document.getElementById(viewId);
  if (target) {
    target.classList.add('active');
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollLeft = 0;
    document.body.scrollLeft = 0;
  }

  // When returning to Home, ensure Continue Watching & Home rails are rendered and fresh
  if (viewId === 'view-home') {
    state.currentTab = 'home';
    renderContinueWatchingRail();
    const railsContainer = document.getElementById('rails-container');
    if (railsContainer && railsContainer.children.length === 0) {
      handleInitialRoute();
    }
  }

  // Update tab & sidebar active state (mobile, tablet & desktop)
  document.querySelectorAll('.tab-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === state.currentTab);
  });
  document.querySelectorAll('.desktop-nav-menu .nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === state.currentTab);
  });
  syncSidebarActiveState();

  document.getElementById('app')?.classList.toggle('in-watch-view', viewId === 'view-watch');
  if (viewId !== 'view-watch') KuroDynamicIsland.syncPlayback(null);
  KuroDynamicIsland.render();

  // Push semantic crawlable URL to browser history state
  if (pushHistory && !isHandlingPopState) {
    try {
      let targetPath = '/';
      if (viewId === 'view-browse') {
        if (state.browseMode === 'dubbed' && state.browseAudio === 'dub' && !state.browseGenre && !state.browseStatus && !state.browseType) {
          targetPath = '/dubbed';
        } else if (state.browseMode === 'airing' && state.browseStatus === 'airing' && !state.browseGenre && !state.browseAudio && !state.browseType) {
          targetPath = '/airing';
        } else if (state.browseMode === 'genre' && state.browseGenre && !state.browseStatus && !state.browseAudio && !state.browseType) {
          targetPath = `/genre/${slugifyTitle(state.browseGenre)}`;
        } else {
          targetPath = state.browseGenre ? `/browse?genre=${encodeURIComponent(state.browseGenre)}` : '/browse';
        }
      } else if (viewId === 'view-search') {
        const searchInput = document.getElementById('search-input-field');
        const q = searchInput?.value?.trim();
        targetPath = q ? `/search?q=${encodeURIComponent(q)}` : '/search';
      } else if (viewId === 'view-watchlist') {
        targetPath = '/watchlist';
      } else if (viewId === 'view-advisor') {
        targetPath = '/advisor';
      } else if (viewId === 'view-detail' && (state.activeAnimeSlug || state.activeAnimeId)) {
        const slugOrId = state.activeAnimeSlug || getAnimeSlug(state.activeAnimeData) || state.activeAnimeId;
        targetPath = `/anime/${slugOrId}`;
      } else if (viewId === 'view-watch' && (state.activeAnimeSlug || state.activeAnimeId)) {
        const ep = state.activeEpisodes[state.activeEpisodeIndex];
        const epNum = ep ? (ep.episode_number || state.activeEpisodeIndex + 1) : 1;
        const slugOrId = state.activeAnimeSlug || getAnimeSlug(state.activeAnimeData) || state.activeAnimeId;
        targetPath = `/watch/${slugOrId}?ep=${epNum}`;
      }

      const currentState = window.history.state;
      if (!currentState || currentState.viewId !== viewId || currentState.animeId !== state.activeAnimeId || window.location.pathname + window.location.search !== targetPath) {
        window.history.pushState(
          { viewId, tab: state.currentTab, animeId: state.activeAnimeId, slug: state.activeAnimeSlug },
          '',
          targetPath
        );
      }
    } catch (e) {}
  }
}

function parseUrlTargetAndDispatch(fullPath) {
  const path = fullPath || window.location.pathname;
  const animeMatch = path.match(/^\/anime\/([^/?#]+)/);
  const watchMatch = path.match(/^\/watch\/([^/?#]+)/);
  const genreMatch = path.match(/^\/genre\/([^/?#]+)/);

  if (animeMatch) {
    const ident = decodeURIComponent(animeMatch[1]);
    const searchParams = new URLSearchParams(window.location.search);
    const epParam = searchParams.get('ep') || searchParams.get('episode');
    const tParam = searchParams.get('t') || searchParams.get('time') || (window.location.hash.match(/t=(\d+)/)?.[1]);
    const targetTime = tParam ? parseFloat(tParam) : 0;
    if (epParam !== null) {
      const epNum = parseInt(epParam, 10);
      openAnimeDetail(ident, true, Math.max(0, epNum - 1), epNum, targetTime);
    } else if (targetTime > 0) {
      openAnimeDetail(ident, true, 0, null, targetTime);
    } else {
      openAnimeDetail(ident, false);
    }
  } else if (watchMatch) {
    const ident = decodeURIComponent(watchMatch[1]);
    const searchParams = new URLSearchParams(window.location.search);
    const epParam = searchParams.get('ep') || searchParams.get('episode');
    const epNum = parseInt(epParam || '1', 10);
    const tParam = searchParams.get('t') || searchParams.get('time') || (window.location.hash.match(/t=(\d+)/)?.[1]);
    const targetTime = tParam ? parseFloat(tParam) : 0;
    openAnimeDetail(ident, true, Math.max(0, epNum - 1), epNum, targetTime);
  } else if (genreMatch) {
    openGenreHub(formatGenreFromSlug(decodeURIComponent(genreMatch[1])));
  } else if (path === '/dubbed') {
    openDubbedHub();
  } else if (path === '/airing') {
    openAiringHub();
  } else if (path === '/advisor') {
    openAdvisorHub();
  } else if (path === '/browse') {
    state.browseMode = 'browse';
    switchTab('browse');
    const searchParams = new URLSearchParams(window.location.search);
    const genre = searchParams.get('genre');
    if (genre) {
      state.browseGenre = genre;
      const chip = document.querySelector(`.chip-btn[data-genre="${genre}"]`);
      if (chip) chip.click();
    }
  } else if (path === '/search') {
    switchTab('search');
    const searchParams = new URLSearchParams(window.location.search);
    const q = searchParams.get('q');
    if (q) {
      const input = document.getElementById('search-input-field');
      if (input) input.value = q;
      performSearch(q);
    }
  } else if (path === '/watchlist') {
    switchTab('watchlist');
  } else if (path === '/sync') {
    switchTab('watchlist');
    const searchParams = new URLSearchParams(window.location.search);
    const code = searchParams.get('code') || searchParams.get('sync') || '';
    setTimeout(() => syncModalInstance?.openModal('import', code), 250);
  } else {
    switchTab('home');
  }
}

window.addEventListener('popstate', () => {
  isHandlingPopState = true;
  try {
    parseUrlTargetAndDispatch(window.location.pathname);
  } finally {
    isHandlingPopState = false;
  }
});

function syncBrowseFilterInputs() {
  const audioSel = document.getElementById('browse-audio-select');
  const statusSel = document.getElementById('browse-status-select');
  const typeSel = document.getElementById('browse-type-select');
  const sortSel = document.getElementById('browse-sort-select');
  if (audioSel) audioSel.value = state.browseAudio || '';
  if (statusSel) statusSel.value = state.browseStatus || '';
  if (typeSel) typeSel.value = state.browseType || '';
  if (sortSel) sortSel.value = state.browseSort || 'popular';
  syncCustomSelectDisplay('browse-audio-select');
  syncCustomSelectDisplay('browse-status-select');
  syncCustomSelectDisplay('browse-type-select');
  syncCustomSelectDisplay('browse-sort-select');
}

function openGenreHub(genreName) {
  state.browseMode = 'genre';
  state.browseGenre = genreName || '';
  state.browseStatus = '';
  state.browseAudio = '';
  state.browseType = '';
  state.browseSort = 'popular';
  state.browsePage = 1;
  syncBrowseFilterInputs();
  switchTab('browse');
}

function openDubbedHub() {
  state.browseMode = 'dubbed';
  state.browseGenre = '';
  state.browseStatus = '';
  state.browseAudio = 'dub';
  state.browseType = '';
  state.browseSort = 'popular';
  state.browsePage = 1;
  syncBrowseFilterInputs();
  switchTab('browse');
}

function openAiringHub() {
  state.browseMode = 'airing';
  state.browseGenre = '';
  state.browseStatus = 'airing';
  state.browseAudio = '';
  state.browseType = '';
  state.browseSort = 'popular';
  state.browsePage = 1;
  syncBrowseFilterInputs();
  switchTab('browse');
}

function openAdvisorHub() {
  state.currentTab = 'advisor';
  showView('view-advisor');
  updatePageSeo({
    title: 'Prince Vegeta AI Anime Advisor & Recommender | KuroAnime',
    description: 'Ask Prince Vegeta AI for personalized anime recommendations, plot lookups, or upload any anime screenshot to identify the series and episode.',
    path: '/advisor'
  });
  refreshIcons();
}

function switchTab(tabName) {
  state.currentTab = tabName || 'home';
  if (state.currentTab === 'home') {
    showView('view-home');
    updatePageSeo({
      title: 'KuroAnime — Stream Anime in Sub & Dub',
      description: 'Stream thousands of anime in English Sub and Dub with multi-server playback, ratings, and synced watchlists.',
      path: '/'
    });
  } else if (state.currentTab === 'browse') {
    showView('view-browse');
    loadBrowse();
  } else if (state.currentTab === 'advisor') {
    openAdvisorHub();
  } else if (state.currentTab === 'search') {
    showView('view-search');
    setTimeout(() => document.getElementById('search-input-field')?.focus(), 150);
    updatePageSeo({
      title: 'Search Anime | KuroAnime',
      description: 'Search anime by English, Romaji, or Japanese title to stream episodes in Sub and Dub.',
      path: '/search'
    });
  } else if (state.currentTab === 'watchlist') {
    showView('view-watchlist');
    renderWatchlist();
    updatePageSeo({
      title: 'My Collection & Watchlist | KuroAnime',
      description: 'Your saved anime watchlist and continue watching progress.',
      path: '/watchlist'
    });
  } else {
    state.currentTab = 'home';
    showView('view-home');
  }
  triggerAnimatedNavIcon(state.currentTab);
}

// ─── API Fetch Helper ───────────────────────────────────────────────
async function fetchApi(endpoint) {
  try {
    const res = await fetch(`${API_BASE}${endpoint}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (API_BASE !== '/api') {
      try {
        const fallbackRes = await fetch(`/api${endpoint}`);
        if (fallbackRes.ok) {
          API_BASE = '/api';
          return await fallbackRes.json();
        }
      } catch {}
    }
    console.error('API Error on', endpoint, err);
    return null;
  }
}

// ─── Watchlist & History Management ─────────────────────────────────
function toggleWatchlist(anime) {
  const animeId = Number(anime.anime_id);
  const idx = state.watchlist.findIndex(a => Number(a.anime_id) === animeId);
  const willBeSaved = idx === -1;

  if (idx > -1) {
    state.watchlist.splice(idx, 1);
    showToast(`Removed from Watchlist`);
    saveLibraryItemToCloud({ anime_id: animeId }, false);
  } else {
    const item = {
      anime_id: animeId,
      title: anime.title,
      poster: anime.poster || anime.poster_large || anime.poster_url,
      type: anime.type,
      anilist_score: anime.anilist_score,
      added_at: Date.now()
    };
    state.watchlist.unshift(item);
    showToast('Added to Watchlist');
    saveLibraryItemToCloud(item, true);
  }
  localStorage.setItem('kuro_watchlist', JSON.stringify(state.watchlist));
  updateWatchlistBadge();
  syncCardSavedBadges(animeId, willBeSaved);
  refreshIcons();
}

function syncCardSavedBadges(animeId, willBeSaved) {
  document.querySelectorAll(`.anime-card[data-id="${animeId}"] .card-poster-wrapper`).forEach(pw => {
    const existingBadge = pw.querySelector('.card-saved-badge');
    if (willBeSaved && !existingBadge) {
      const badge = document.createElement('span');
      badge.className = 'card-saved-badge';
      badge.title = 'In Your Library';
      badge.innerHTML = '<i data-lucide="bookmark"></i>';
      pw.appendChild(badge);
    } else if (!willBeSaved && existingBadge) {
      existingBadge.remove();
    }
  });
}

function isWatchlisted(animeId) {
  return state.watchlist.some(a => Number(a.anime_id) === Number(animeId));
}

function updateWatchlistBadge(countOverride = null) {
  const actualCount = (state.watchlist || []).length;
  const shownCount = countOverride === null ? actualCount : Math.max(0, Number(countOverride) || 0);
  const badge = document.getElementById('watchlist-badge');
  if (badge) {
    badge.style.display = actualCount > 0 ? 'block' : 'none';
  }
  const sideCount = document.getElementById('sidebar-watchlist-count');
  if (sideCount) {
    sideCount.textContent = String(shownCount);
  }
  KuroDynamicIsland.render();
}

let _botFlightSeq = 0;

function _isVisibleViewportRect(el) {
  if (!el || !el.getClientRects || el.getClientRects().length === 0) return null;
  const style = window.getComputedStyle(el);
  if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return null;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
    return null;
  }
  return rect;
}

function resolveLibraryDropTarget() {
  const candidates = [
    document.querySelector('#app-sidebar .sidebar-nav-item[data-sidebar-tab="watchlist"]'),
    document.querySelector('.desktop-nav-menu .nav-btn[data-tab="watchlist"]'),
    document.getElementById('tab-nav-watchlist'),
    document.querySelector('[data-kdi-nav="watchlist"]'),
    document.getElementById('kdi-pill-trigger'),
  ];
  for (const buttonEl of candidates) {
    if (!_isVisibleViewportRect(buttonEl)) continue;
    const iconEl = buttonEl.querySelector('[data-kuro-anim-icon="watchlist"]') || buttonEl;
    const rect = _isVisibleViewportRect(iconEl) || _isVisibleViewportRect(buttonEl);
    if (!rect) continue;
    const countEl = buttonEl.querySelector('#sidebar-watchlist-count') || document.getElementById('sidebar-watchlist-count');
    return {
      buttonEl,
      iconEl,
      countEl,
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.5,
    };
  }
  return null;
}

function resolveVegetaFlightOrigin(animeId = null) {
  const chatCard = document.getElementById('vegeta-chat-card');
  const cardRect = chatCard?.classList.contains('open') ? _isVisibleViewportRect(chatCard) : null;
  if (cardRect) {
    const botRows = document.querySelectorAll('#vegeta-messages-box .vegeta-msg-row.vegeta-bot');
    const lastRow = botRows.length ? botRows[botRows.length - 1] : null;
    if (lastRow) {
      const cardMatch = animeId
        ? lastRow.querySelector(`.vegeta-action-card[data-anime-id="${animeId}"]`)
        : null;
      const anchorEl = cardMatch || lastRow.querySelector('.vegeta-msg-bubble') || lastRow.querySelector('.vegeta-msg-avatar');
      if (anchorEl) {
        const r = anchorEl.getBoundingClientRect();
        const safeTop = cardRect.top + 68;
        const safeBottom = cardRect.bottom - 64;
        const rawX = cardMatch ? (r.left + Math.min(r.width * 0.35, 96)) : (r.left + r.width * 0.42);
        const rawY = r.top + r.height * 0.5;
        if (r.width > 0 && r.height > 0 && rawY >= safeTop - 28 && rawY <= safeBottom + 28) {
          return {
            x: Math.min(cardRect.right - 32, Math.max(cardRect.left + 32, rawX)),
            y: Math.min(safeBottom, Math.max(safeTop, rawY)),
            senderEl: chatCard.querySelector('.vegeta-header-avatar'),
          };
        }
      }
      return {
        x: cardRect.left + cardRect.width * 0.38,
        y: Math.max(cardRect.top + 88, cardRect.bottom - 128),
        senderEl: chatCard.querySelector('.vegeta-header-avatar'),
      };
    }
    const headerAvatar = chatCard.querySelector('.vegeta-header-avatar');
    const avRect = _isVisibleViewportRect(headerAvatar);
    if (avRect) {
      return { x: avRect.left + avRect.width * 0.5, y: avRect.top + avRect.height * 0.5, senderEl: headerAvatar };
    }
    return { x: cardRect.left + cardRect.width * 0.5, y: cardRect.top + 88, senderEl: headerAvatar };
  }

  const fab = document.getElementById('btn-vegeta-toggle');
  const fabRect = _isVisibleViewportRect(fab);
  if (fabRect) {
    const av = fab.querySelector('.vegeta-avatar-wrapper') || fab;
    const avRect = _isVisibleViewportRect(av) || fabRect;
    return { x: avRect.left + avRect.width * 0.5, y: avRect.top + avRect.height * 0.5, senderEl: fab };
  }

  const pill = document.getElementById('kdi-pill-trigger');
  const pillRect = _isVisibleViewportRect(pill);
  if (pillRect) {
    return { x: pillRect.left + pillRect.width * 0.5, y: pillRect.top + pillRect.height * 0.5, senderEl: pill };
  }
  return null;
}

function _getFlightInitials(title) {
  const words = String(title || 'KA').replace(/[^A-Za-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return 'KA';
}

function _buildFlightPosterCard(item) {
  const card = document.createElement('div');
  card.className = 'kuro-flight-card';

  const fallback = document.createElement('span');
  fallback.className = 'kuro-flight-fallback';
  fallback.textContent = _getFlightInitials(item?.title);
  card.appendChild(fallback);

  if (item?.poster) {
    const img = document.createElement('img');
    img.className = 'kuro-flight-poster';
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = item.poster;
    img.addEventListener('error', () => { img.style.display = 'none'; }, { once: true });
    card.appendChild(img);
  }

  const mark = document.createElement('span');
  mark.className = 'kuro-flight-mark';
  mark.innerHTML = '<svg viewBox="0 0 8 11" width="7" height="10" fill="currentColor" aria-hidden="true"><path d="M0 0h8v11L4 8.2 0 11V0z"/></svg>';
  card.appendChild(mark);
  return card;
}

function _preloadPosterUrls(urls, maxWaitMs = 220) {
  const unique = [...new Set((urls || []).filter(Boolean))];
  if (!unique.length) return Promise.resolve();
  const loaders = unique.map(src => new Promise(resolve => {
    const im = new Image();
    im.decoding = 'async';
    im.referrerPolicy = 'no-referrer';
    im.onload = () => resolve();
    im.onerror = () => resolve();
    im.src = src;
  }));
  return Promise.race([
    Promise.allSettled(loaders),
    new Promise(resolve => setTimeout(resolve, maxWaitMs)),
  ]);
}

function _computeFlightArcKeyframes(startX, startY, endX, endY, fanIndex, fanTotal) {
  const halfW = 18;
  const halfH = 26;
  const p0x = startX - halfW;
  const p0y = startY - halfH;
  const p1x = endX - halfW;
  const p1y = endY - halfH;
  const fanDelta = fanTotal > 1 ? (fanIndex - (fanTotal - 1) / 2) : 0;
  const dist = Math.hypot(p1x - p0x, p1y - p0y);
  const lift = Math.min(132, Math.max(44, dist * 0.18));

  const cx = Math.min(
    Math.max(24, (p0x + p1x) * 0.5 + fanDelta * 16),
    Math.max(24, window.innerWidth - 60)
  );
  const cy = Math.max(20, Math.min(p0y, p1y) - lift + fanDelta * 6);

  const steps = 8;
  const frames = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const x = inv * inv * p0x + 2 * inv * t * cx + t * t * p1x;
    const y = inv * inv * p0y + 2 * inv * t * cy + t * t * p1y;
    const rot = fanDelta * 3.6 * (1 - t);
    let scale;
    if (t <= 0.15) {
      scale = 0.82 + (1.04 - 0.82) * (t / 0.15);
    } else if (t <= 0.55) {
      scale = 1.04 + (0.94 - 1.04) * ((t - 0.15) / 0.4);
    } else {
      scale = 0.94 + (0.38 - 0.94) * ((t - 0.55) / 0.45);
    }
    let opacity;
    if (t === 0) opacity = 0;
    else if (t <= 0.14) opacity = t / 0.14;
    else if (t < 0.86) opacity = 1;
    else opacity = Math.max(0, 1 - (t - 0.86) / 0.14);

    frames.push({
      offset: t,
      opacity: Number(opacity.toFixed(3)),
      transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale3d(${scale.toFixed(3)}, ${scale.toFixed(3)}, 1) rotate(${rot.toFixed(2)}deg)`,
    });
  }
  return frames;
}

function _getFlightStage() {
  let stage = document.querySelector('.kuro-bot-flight-stage');
  if (!stage) {
    stage = document.createElement('div');
    stage.className = 'kuro-bot-flight-stage';
    stage.setAttribute('aria-hidden', 'true');
    document.body.appendChild(stage);
  }
  return stage;
}

async function animateBotSaveToLibrary(addedItems, prevCount = null) {
  if (!Array.isArray(addedItems) || addedItems.length === 0) {
    updateWatchlistBadge();
    return;
  }

  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const fallbackOrigin = resolveVegetaFlightOrigin(addedItems[0]?.anime_id);
  const initialTarget = resolveLibraryDropTarget();

  if (reducedMotion || !fallbackOrigin || !initialTarget || typeof HTMLElement.prototype.animate !== 'function') {
    updateWatchlistBadge();
    triggerAnimatedNavIcon('watchlist');
    return;
  }

  const seq = ++_botFlightSeq;
  const maxVisualCards = 6;
  const sampleItems = addedItems.length <= maxVisualCards
    ? addedItems
    : Array.from({ length: maxVisualCards }, (_, idx) => {
        const pick = Math.round((idx * (addedItems.length - 1)) / (maxVisualCards - 1));
        return addedItems[pick];
      });

  const startCount = prevCount === null ? Math.max(0, (state.watchlist || []).length - addedItems.length) : prevCount;
  updateWatchlistBadge(startCount);

  try {
    await _preloadPosterUrls(sampleItems.map(x => x?.poster), 420);

    if (seq !== _botFlightSeq) return;

    await new Promise(resolve => requestAnimationFrame(resolve));
    if (seq !== _botFlightSeq) return;

    const target = resolveLibraryDropTarget() || initialTarget;
    const stage = _getFlightStage();
    const staggerMs = 56;
    const flightDurationMs = 480;
    const dockFraction = 0.85;
    const totalAdded = addedItems.length;
    const animations = [];
    const stepTimers = [];

    if (fallbackOrigin.senderEl) {
      fallbackOrigin.senderEl.classList.add('is-bot-sending');
      setTimeout(() => fallbackOrigin.senderEl?.classList.remove('is-bot-sending'), 200);
    }

    sampleItems.forEach((item, idx) => {
      const perItemOrigin = resolveVegetaFlightOrigin(item?.anime_id) || fallbackOrigin;
      const card = _buildFlightPosterCard(item);
      stage.appendChild(card);

      const delay = idx * staggerMs;
      const frames = _computeFlightArcKeyframes(
        perItemOrigin.x,
        perItemOrigin.y,
        target.x,
        target.y,
        idx,
        sampleItems.length
      );

      const anim = card.animate(frames, {
        duration: flightDurationMs,
        delay,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      });

      const dockTimer = setTimeout(() => {
        if (seq !== _botFlightSeq) return;
        target.buttonEl.classList.add('is-library-receiving');
        const stepped = startCount + Math.round(((idx + 1) / sampleItems.length) * totalAdded);
        updateWatchlistBadge(stepped);

        if (target.countEl) {
          target.countEl.classList.remove('is-ticking');
          void target.countEl.offsetWidth;
          target.countEl.classList.add('is-ticking');
        }

        if (idx === 0 || idx === sampleItems.length - 1) {
          triggerAnimatedNavIcon('watchlist');
        }
      }, Math.round(delay + flightDurationMs * dockFraction));
      stepTimers.push(dockTimer);

      const cleanup = () => {
        if (card.isConnected) card.remove();
      };
      const fallbackTimeout = new Promise(resolve => setTimeout(resolve, delay + flightDurationMs + 250));
      const donePromise = Promise.race([
        anim.finished || Promise.resolve(),
        fallbackTimeout,
      ]).then(cleanup, cleanup);
      animations.push(donePromise);
    });

    await Promise.allSettled(animations);
    stepTimers.forEach(t => clearTimeout(t));
  } finally {
    if (seq === _botFlightSeq) {
      updateWatchlistBadge();
      setTimeout(() => {
        if (seq === _botFlightSeq) {
          document.querySelectorAll('.is-library-receiving').forEach(el => el.classList.remove('is-library-receiving'));
          document.querySelectorAll('.sidebar-item-count.is-ticking').forEach(el => el.classList.remove('is-ticking'));
        }
      }, 180);
    }
  }
}

function syncSidebarActiveState() {
  const viewId = getActiveViewId();
  document.querySelectorAll('#app-sidebar .sidebar-nav-item').forEach(btn => {
    btn.classList.remove('active');
    if (btn.dataset.sidebarTab) {
      const isBrowseSpecial = state.currentTab === 'browse' && (state.browseStatus === 'airing' || state.browseAudio === 'dub' || state.browseGenre);
      if (btn.dataset.sidebarTab === 'browse') {
        btn.classList.toggle('active', state.currentTab === 'browse' && !isBrowseSpecial && viewId === 'view-browse');
      } else {
        btn.classList.toggle('active', btn.dataset.sidebarTab === state.currentTab && viewId !== 'view-advisor');
      }
    } else if (btn.dataset.sidebarHub) {
      const hub = btn.dataset.sidebarHub;
      if (hub === 'advisor') {
        btn.classList.toggle('active', viewId === 'view-advisor');
      } else if (hub === 'airing') {
        btn.classList.toggle('active', viewId === 'view-browse' && state.browseStatus === 'airing' && !state.browseGenre);
      } else if (hub === 'dubbed') {
        btn.classList.toggle('active', viewId === 'view-browse' && state.browseAudio === 'dub' && !state.browseGenre);
      }
    } else if (btn.dataset.sidebarGenre) {
      btn.classList.toggle(
        'active',
        viewId === 'view-browse' && (state.browseGenre || '').toLowerCase() === btn.dataset.sidebarGenre.toLowerCase()
      );
    }
  });
}

function renderContinueWatchingRail() {
  const railsContainer = document.getElementById('rails-container');
  if (!railsContainer) return;

  let continueSection = railsContainer.querySelector('.rail-section-continue');
  if (!state.history || state.history.length === 0) {
    if (continueSection) continueSection.remove();
    return;
  }

  const html = `
    <div class="rail-header">
      <span class="rail-title"><span class="rail-title-line"></span> Continue Watching</span>
    </div>
    <div class="rail-scroll-track">
      ${state.history.slice(0, 10).map(h => {
        const epNum = Number(h.episode_number) || 1;
        const pct = (h.duration_seconds && h.duration_seconds > 0)
          ? Math.min(100, Math.round((h.progress_seconds / h.duration_seconds) * 100))
          : 0;
        return `
        <div class="continue-card" data-anime-id="${h.anime_id}" data-ep-idx="${Math.max(0, epNum - 1)}" data-ep-num="${epNum}">
          <div class="continue-thumb-wrapper">
            <img class="continue-thumb-img" src="${h.poster}" alt="${h.title}" loading="lazy" />
            <div class="continue-play-overlay">
              <div class="continue-play-icon"><i data-lucide="play"></i></div>
            </div>
            <span class="continue-ep-badge">EP ${epNum}</span>
            <div class="continue-progress-bar"><div class="continue-progress-fill" style="width: ${pct > 0 ? pct + '%' : '15%'}"></div></div>
          </div>
          <div class="continue-title">${h.title}</div>
          <div class="continue-subtitle">Resume Ep ${epNum}</div>
        </div>
        `;
      }).join('')}
    </div>
  `;

  if (continueSection) {
    continueSection.innerHTML = html;
  } else {
    continueSection = document.createElement('div');
    continueSection.className = 'rail-section rail-section-continue';
    continueSection.innerHTML = html;
    railsContainer.prepend(continueSection);
  }

  continueSection.querySelectorAll('.continue-card').forEach(cc => {
    cc.addEventListener('click', () => {
      const aId = Number(cc.dataset.animeId);
      const epIdx = Math.max(0, Number(cc.dataset.epIdx) || 0);
      const epNum = Number(cc.dataset.epNum) || (epIdx + 1);
      state.playerEnteredFrom = 'home';
      openAnimeDetail(aId, true, epIdx, epNum);
    });
  });
  refreshIcons();
}

function saveHistory(anime, episode, progressSeconds = 0, durationSeconds = 0, completed = false) {
  if (!anime || !episode) return;
  const animeId = Number(anime.anime_id);
  const epNum = Math.max(1, Math.floor(Number(episode.episode_number) || 1));
  const existingIdx = state.history.findIndex(h => Number(h.anime_id) === animeId);
  const existingEntry = existingIdx > -1 ? state.history[existingIdx] : null;
  const sameEpisode = existingEntry && Number(existingEntry.episode_number) === epNum;
  const thumb = anime.banner_image || anime.poster || anime.poster_large || anime.poster_url || existingEntry?.poster || '';

  let prog = Math.max(0, Math.floor(Number(progressSeconds) || 0));
  let dur = Math.max(0, Math.floor(Number(durationSeconds) || 0));

  // Only preserve previous progress if saving the exact same episode
  if (!prog && sameEpisode && existingEntry.progress_seconds) {
    prog = Math.max(0, Math.floor(Number(existingEntry.progress_seconds) || 0));
  } else if (!prog && episode.episode_id) {
    const savedPos = parseInt(localStorage.getItem(`kuro_pos_${animeId}_${episode.episode_id}`) || '0', 10);
    if (savedPos > 0) prog = savedPos;
  }
  if (!dur && sameEpisode && existingEntry.duration_seconds) {
    dur = Math.max(0, Math.floor(Number(existingEntry.duration_seconds) || 0));
  }

  const entry = {
    anime_id: animeId,
    title: anime.title || existingEntry?.title || 'Anime',
    poster: thumb,
    episode_number: epNum,
    episode_title: episode.title || '',
    episode_id: String(episode.episode_id || ''),
    progress_seconds: prog,
    duration_seconds: dur,
    completed: Boolean(completed),
    timestamp: Date.now()
  };
  if (existingIdx > -1) {
    state.history.splice(existingIdx, 1);
  }
  state.history.unshift(entry);
  if (state.history.length > 50) state.history.pop();
  localStorage.setItem('kuro_history', JSON.stringify(state.history));
  renderContinueWatchingRail();
  saveWatchHistoryToCloud(entry);
  KuroDynamicIsland.render();
}

async function syncCloudUserData() {
  if (!supabase) return;
  try {
    const [cloudHistory, cloudLib] = await Promise.all([
      fetchWatchHistoryFromCloud(),
      fetchLibraryFromCloud()
    ]);

    if (cloudHistory && cloudHistory.length > 0) {
      const mappedHistory = cloudHistory.map(row => ({
        anime_id: Number(row.anime_id),
        title: row.anime_title,
        poster: row.anime_poster,
        episode_number: Math.max(1, Math.floor(Number(row.episode_number) || 1)),
        episode_title: row.episode_title,
        episode_id: row.episode_id,
        progress_seconds: Math.max(0, Math.floor(Number(row.progress_seconds) || 0)),
        duration_seconds: Math.max(0, Math.floor(Number(row.duration_seconds) || 0)),
        completed: Boolean(row.completed),
        timestamp: new Date(row.updated_at).getTime() || 0
      }));

      // Merge local history with cloud history — never let an older cloud entry overwrite a newer local episode!
      for (const localItem of state.history) {
        const cloudIdx = mappedHistory.findIndex(c => Number(c.anime_id) === Number(localItem.anime_id));
        if (cloudIdx === -1) {
          saveWatchHistoryToCloud(localItem);
          mappedHistory.push(localItem);
        } else {
          const cloudItem = mappedHistory[cloudIdx];
          const localTime = Number(localItem.timestamp) || 0;
          const cloudTime = Number(cloudItem.timestamp) || 0;
          if (localTime >= cloudTime || (Number(localItem.episode_number) !== Number(cloudItem.episode_number) && localTime > 0)) {
            mappedHistory[cloudIdx] = localItem;
            saveWatchHistoryToCloud(localItem);
          }
        }
      }

      state.history = mappedHistory.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      localStorage.setItem('kuro_history', JSON.stringify(state.history));
      renderContinueWatchingRail();
    } else if (state.history.length > 0) {
      state.history.forEach(item => saveWatchHistoryToCloud(item));
    }

    if (cloudLib && cloudLib.length > 0) {
      const mappedLib = cloudLib.map(row => ({
        anime_id: Number(row.anime_id),
        title: row.anime_title,
        poster: row.anime_poster,
        type: row.anime_type || 'TV',
        anilist_score: row.anilist_score,
        status: row.status,
        is_favorite: row.is_favorite,
        added_at: new Date(row.created_at).getTime()
      }));

      for (const localItem of state.watchlist) {
        if (!mappedLib.some(c => Number(c.anime_id) === Number(localItem.anime_id))) {
          saveLibraryItemToCloud(localItem, true);
          mappedLib.push(localItem);
        }
      }

      state.watchlist = mappedLib;
      localStorage.setItem('kuro_watchlist', JSON.stringify(state.watchlist));
      updateWatchlistBadge();
    } else if (state.watchlist.length > 0) {
      state.watchlist.forEach(item => saveLibraryItemToCloud(item, true));
    }

    if (state.currentTab === 'watchlist') {
      renderWatchlist();
    }
  } catch (err) {
    console.warn('[Supabase sync cloud data error]', err);
  }
}

// ─── YouTube-Style Unslop Skeleton Renderers ────────────────────────
function renderCardSkeletons(count = 12) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const titleW = 72 + ((i * 7) % 22);
    const subW = 44 + ((i * 5) % 18);
    out += `
      <div class="yt-card-skeleton" aria-hidden="true">
        <div class="yt-skel-poster yt-shimmer">
          <span class="yt-skel-pill-top"></span>
          <span class="yt-skel-pill-bot"></span>
        </div>
        <div class="yt-skel-line yt-skel-title yt-shimmer" style="width:${titleW}%"></div>
        <div class="yt-skel-line yt-skel-sub yt-shimmer" style="width:${subW}%"></div>
      </div>
    `;
  }
  return out;
}

function renderHomeSkeletons() {
  const stageEl = document.getElementById('hero-stage');
  const contentEl = document.getElementById('hero-content');
  const thumbsEl = document.getElementById('hero-thumbs');
  const railsContainer = document.getElementById('rails-container');

  if (stageEl && !stageEl.querySelector('.hero-slide')) {
    stageEl.innerHTML = '<div class="hero-skeleton yt-shimmer"></div>';
  }
  if (contentEl && !contentEl.querySelector('.hero-title')) {
    contentEl.innerHTML = `
      <div class="yt-hero-skeleton" aria-hidden="true">
        <div class="yt-hero-eyebrow-row">
          <span class="hero-eyebrow-line"></span>
          <span class="yt-skel-line yt-shimmer" style="width:92px;height:12px;border-radius:4px;"></span>
        </div>
        <div class="yt-skel-line yt-shimmer yt-hero-title-1"></div>
        <div class="yt-skel-line yt-shimmer yt-hero-title-2"></div>
        <div class="yt-hero-meta-row">
          <span class="yt-skel-line yt-shimmer" style="width:48px;height:14px;border-radius:4px;"></span>
          <span class="yt-skel-line yt-shimmer" style="width:42px;height:14px;border-radius:4px;"></span>
          <span class="yt-skel-line yt-shimmer" style="width:74px;height:14px;border-radius:4px;"></span>
          <span class="yt-skel-line yt-shimmer" style="width:96px;height:14px;border-radius:4px;"></span>
        </div>
        <div class="yt-skel-line yt-shimmer yt-hero-desc-1"></div>
        <div class="yt-skel-line yt-shimmer yt-hero-desc-2"></div>
        <div class="yt-hero-actions-row">
          <span class="yt-skel-btn yt-shimmer" style="width:104px;height:40px;"></span>
          <span class="yt-skel-btn yt-shimmer" style="width:112px;height:40px;"></span>
        </div>
      </div>
    `;
  }
  if (thumbsEl && !thumbsEl.querySelector('.hero-thumb')) {
    thumbsEl.innerHTML = Array.from({ length: 6 }, () => '<div class="yt-thumb-skel yt-shimmer" aria-hidden="true"></div>').join('');
  }
  if (railsContainer && !railsContainer.querySelector('.anime-card')) {
    const widths = [136, 112, 148];
    railsContainer.innerHTML = widths.map(w => `
      <div class="rail-section yt-rail-skeleton" aria-hidden="true">
        <div class="rail-header">
          <span class="rail-title"><span class="rail-title-line"></span><span class="yt-skel-line yt-skel-rail-heading yt-shimmer" style="width:${w}px"></span></span>
          <span class="yt-skel-line yt-skel-rail-more yt-shimmer"></span>
        </div>
        <div class="rail-scroll-track">
          ${renderCardSkeletons(8)}
        </div>
      </div>
    `).join('');
  }
}

function renderDetailSkeleton() {
  const epBones = Array.from({ length: 18 }, () => '<div class="yt-skel-ep-tile yt-shimmer"></div>').join('');
  return `
    <div class="detail-banner yt-shimmer" style="background-color: var(--bg-surface);">
      <div class="detail-banner-overlay"></div>
      <button class="detail-back-btn" id="detail-loading-back-btn">
        <i data-lucide="arrow-left"></i> Back
      </button>
    </div>
    <div class="detail-body yt-detail-skeleton" aria-hidden="true">
      <div class="detail-header-card">
        <div class="detail-poster yt-shimmer"></div>
        <div class="detail-info">
          <div class="yt-skel-line yt-shimmer" style="width:min(340px, 78%);height:28px;border-radius:6px;margin-bottom:6px;"></div>
          <div class="yt-skel-line yt-shimmer" style="width:min(210px, 52%);height:14px;border-radius:4px;margin-bottom:10px;"></div>
          <div class="detail-meta-row">
            <span class="yt-skel-line yt-shimmer" style="width:52px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:42px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:88px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:46px;height:22px;border-radius:5px;"></span>
          </div>
        </div>
      </div>
      <div class="detail-actions-bar">
        <div class="yt-skel-btn yt-shimmer" style="flex:2;height:42px;border-radius:8px;"></div>
        <div class="yt-skel-btn yt-shimmer" style="flex:1;height:42px;border-radius:8px;"></div>
      </div>
      <div class="detail-synopsis-box" style="display:flex;flex-direction:column;gap:10px;">
        <div class="yt-skel-line yt-shimmer" style="width:84px;height:13px;border-radius:4px;"></div>
        <div class="yt-skel-line yt-shimmer" style="width:96%;height:12px;border-radius:4px;"></div>
        <div class="yt-skel-line yt-shimmer" style="width:91%;height:12px;border-radius:4px;"></div>
        <div class="yt-skel-line yt-shimmer" style="width:68%;height:12px;border-radius:4px;"></div>
      </div>
      <div class="episodes-section">
        <div class="section-label-row" style="margin-bottom:12px;">
          <div class="yt-skel-line yt-shimmer" style="width:120px;height:15px;border-radius:4px;"></div>
        </div>
        <div class="episodes-list-grid">
          ${epBones}
        </div>
      </div>
    </div>
  `;
}

function renderPlayerFrameSkeleton() {
  return `
    <div class="yt-player-skeleton" aria-hidden="true">
      <div class="yt-player-shimmer-bg yt-shimmer"></div>
      <div class="yt-player-center-ring">
        <span class="yt-player-spinner"></span>
      </div>
      <div class="yt-player-bottom-bar">
        <div class="yt-player-scrubber yt-shimmer"></div>
        <div class="yt-player-controls-row">
          <div class="yt-player-ctrl-left">
            <span class="yt-skel-line yt-shimmer" style="width:28px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:28px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:76px;height:14px;border-radius:4px;"></span>
          </div>
          <div class="yt-player-ctrl-right">
            <span class="yt-skel-line yt-shimmer" style="width:54px;height:22px;border-radius:5px;"></span>
            <span class="yt-skel-line yt-shimmer" style="width:28px;height:22px;border-radius:5px;"></span>
          </div>
        </div>
      </div>
    </div>
  `;
}
// ─── End YouTube-Style Unslop Skeleton Renderers ────────────────────

// ─── Dynamic SEO Metadata, Canonical & JSON-LD Updater ──────────────
function updatePageSeo(options = {}) {
  const {
    title = 'KuroAnime — Stream Anime in Sub & Dub',
    description = 'Stream thousands of anime in English Sub and Dub with multi-server playback, ratings, and synced watchlists.',
    image = 'https://kuroanime-flax.vercel.app/goku-banner.jpg',
    path = window.location.pathname || '/',
    type = 'website',
    schema = null
  } = options;

  document.title = title;

  let descMeta = document.querySelector('meta[name="description"]');
  if (descMeta) {
    descMeta.setAttribute('content', description);
  }

  const canonicalUrl = `https://kuroanime-flax.vercel.app${path}`;
  let canonEl = document.getElementById('kuro-canonical') || document.querySelector('link[rel="canonical"]');
  if (canonEl) {
    canonEl.setAttribute('href', canonicalUrl);
  }

  const setMetaProp = (id, prop, val) => {
    let el = document.getElementById(id) || document.querySelector(`meta[property="${prop}"]`);
    if (el) el.setAttribute('content', val);
  };
  setMetaProp('kuro-og-type', 'og:type', type);
  setMetaProp('kuro-og-url', 'og:url', canonicalUrl);
  setMetaProp('kuro-og-title', 'og:title', title);
  setMetaProp('kuro-og-desc', 'og:description', description);
  setMetaProp('kuro-og-image', 'og:image', image);

  const setMetaNamed = (id, name, val) => {
    let el = document.getElementById(id) || document.querySelector(`meta[name="${name}"]`);
    if (el) el.setAttribute('content', val);
  };
  setMetaNamed('kuro-tw-url', 'twitter:url', canonicalUrl);
  setMetaNamed('kuro-tw-title', 'twitter:title', title);
  setMetaNamed('kuro-tw-desc', 'twitter:description', description);
  setMetaNamed('kuro-tw-image', 'twitter:image', image);

  let schemaScript = document.getElementById('kuro-schema-json');
  if (schemaScript) {
    if (schema) {
      schemaScript.textContent = JSON.stringify(schema, null, 2);
    } else {
      schemaScript.textContent = JSON.stringify({
        "@context": "https://schema.org",
        "@type": "WebSite",
        "name": "KuroAnime",
        "url": "https://kuroanime-flax.vercel.app/",
        "description": "Stream thousands of anime in Sub and Dub with verified fast servers.",
        "potentialAction": {
          "@type": "SearchAction",
          "target": "https://kuroanime-flax.vercel.app/search?q={search_term_string}",
          "query-input": "required name=search_term_string"
        }
      }, null, 2);
    }
  }
}

// ─── Card Renderer Component ────────────────────────────────────────
function renderAnimeCard(anime) {
  const poster = anime.poster || anime.poster_large || anime.poster_url || '';
  const score = anime.anilist_score ? (anime.anilist_score / 10).toFixed(1) : (anime.mal_score || '');
  const hasSub = anime.sub !== false;
  const hasDub = anime.dub === true;
  const inWatchlist = isWatchlisted(anime.anime_id);

  const cardSlug = getAnimeSlug(anime);
  return `
    <a class="anime-card" href="/anime/${cardSlug}" data-id="${anime.anime_id}" data-slug="${cardSlug}">
      <div class="card-poster-wrapper">
        <img class="card-poster-img" src="${poster}" alt="${anime.title} anime poster" loading="lazy" decoding="async" onload="this.classList.add('is-loaded')" onerror="this.onerror=null;this.src='/favicon.svg';this.classList.add('is-fallback')" />
        <div class="card-top-badges">
          ${hasSub ? '<span class="pill-sub">SUB</span>' : ''}
          ${hasDub ? '<span class="pill-dub">DUB</span>' : ''}
        </div>
        ${inWatchlist ? `<span class="card-saved-badge" title="In Your Library"><i data-lucide="bookmark"></i></span>` : ''}
        <div class="card-bottom-badges">
          <span class="badge-eps">${anime.episode_count ? `${anime.episode_count} EPS` : (anime.type || 'TV')}</span>
          ${score ? `<span class="badge-score"><i data-lucide="star"></i> ${score}</span>` : ''}
        </div>
      </div>
      <div class="card-title">${anime.title}</div>
      <div class="card-subtitle">${anime.type || 'TV'}${anime.season_year ? ` • ${anime.season_year}` : ''}</div>
    </a>
  `;
}

// ─── Hero Cinema Spotlight Controller ─────────────────────────────
let heroCarouselState = {
  items: [],
  currentIndex: 0,
  timer: null,
  duration: 8000,
  isPaused: false,
  touchStartX: 0
};

function initHeroSpotlight(spotlightList) {
  if (!spotlightList || !spotlightList.length) return;

  const stageEl = document.getElementById('hero-stage');
  const thumbsEl = document.getElementById('hero-thumbs');
  const dotsEl = document.getElementById('hero-dots');
  const contentEl = document.getElementById('hero-content');
  const heroSection = document.getElementById('hero-section');

  if (!stageEl || !contentEl) return;

  heroCarouselState.items = spotlightList.slice(0, 8);
  const items = heroCarouselState.items;
  heroCarouselState.currentIndex = 0;

  // 1. Render slides in stage with responsive 1080p/4K backdrops optimized for mobile & PC
  stageEl.innerHTML = items.map((item, idx) => {
    let rawBanner = item.banner_image || item.poster_large || item.poster || '';
    let pcBanner = rawBanner;
    let ambientBanner = rawBanner;
    let srcsetAttr = '';
    if (rawBanner.includes('image.tmdb.org')) {
      const w780 = rawBanner.replace(/\/t\/p\/[^/]+/, '/t/p/w780');
      const w1280 = rawBanner.replace(/\/t\/p\/[^/]+/, '/t/p/w1280');
      const w1920 = rawBanner.replace(/\/t\/p\/[^/]+/, '/t/p/w1920_and_h1080_multi_faces');
      const orig = rawBanner.replace(/\/t\/p\/[^/]+/, '/t/p/original');
      pcBanner = orig;
      ambientBanner = w780;
      srcsetAttr = `srcset="${w780} 780w, ${w1280} 1280w, ${w1920} 1920w, ${orig} 3840w" sizes="100vw"`;
    }
    return `
      <div class="hero-slide ${idx === 0 ? 'active' : ''}" data-idx="${idx}">
        <div class="hero-slide-ambient" style="background-image: url('${ambientBanner}')" aria-hidden="true"></div>
        <img class="hero-slide-img" src="${pcBanner}" ${srcsetAttr} alt="${item.title}" loading="${idx === 0 ? 'eager' : 'lazy'}" fetchpriority="${idx === 0 ? 'high' : 'auto'}" decoding="async" />
      </div>
    `;
  }).join('');

  // 2. Render desktop thumbnails (up to 6)
  if (thumbsEl) {
    const thumbItems = items.slice(0, 6);
    thumbsEl.innerHTML = thumbItems.map((item, idx) => {
      let thumb = item.banner_image || item.poster || '';
      if (thumb.includes('image.tmdb.org')) {
        thumb = thumb.replace(/\/t\/p\/[^/]+/, '/t/p/w780');
      }
      return `
        <button class="hero-thumb ${idx === 0 ? 'active' : ''}" data-idx="${idx}" aria-label="Slide ${idx + 1}: ${item.title}">
          <img src="${thumb}" alt="" loading="lazy" />
          <span class="hero-thumb-bar"></span>
        </button>
      `;
    }).join('');

    thumbsEl.querySelectorAll('.hero-thumb').forEach(btn => {
      btn.addEventListener('click', () => {
        goToHeroSlide(parseInt(btn.dataset.idx, 10));
      });
    });
  }

  // 3. Render mobile dots
  if (dotsEl) {
    dotsEl.innerHTML = items.map((_, idx) => `
      <button class="${idx === 0 ? 'active' : ''}" data-idx="${idx}" aria-label="Slide ${idx + 1}"></button>
    `).join('');

    dotsEl.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        goToHeroSlide(parseInt(btn.dataset.idx, 10));
      });
    });
  }

  // 4. Render initial slide content
  renderHeroContent(0);

  // 5. Setup interaction listeners (once)
  if (heroSection && !heroSection.dataset.listenersAttached) {
    heroSection.dataset.listenersAttached = 'true';

    // Hover pause
    heroSection.addEventListener('mouseenter', () => {
      heroCarouselState.isPaused = true;
      heroSection.classList.add('paused');
      clearTimeout(heroCarouselState.timer);
    });

    heroSection.addEventListener('mouseleave', () => {
      heroCarouselState.isPaused = false;
      heroSection.classList.remove('paused');
      scheduleHeroNext(heroCarouselState.duration);
    });

    // Mobile touch swipe (>40px)
    heroSection.addEventListener('touchstart', e => {
      heroCarouselState.touchStartX = e.changedTouches[0].screenX;
    }, { passive: true });

    heroSection.addEventListener('touchend', e => {
      const touchEndX = e.changedTouches[0].screenX;
      const diff = touchEndX - heroCarouselState.touchStartX;
      if (Math.abs(diff) > 42) {
        if (diff < 0) {
          goToHeroSlide((heroCarouselState.currentIndex + 1) % heroCarouselState.items.length);
        } else {
          goToHeroSlide((heroCarouselState.currentIndex - 1 + heroCarouselState.items.length) % heroCarouselState.items.length);
        }
      }
    }, { passive: true });
  }

  // Schedule autoplay
  scheduleHeroNext(heroCarouselState.duration);
}

function scheduleHeroNext(delay) {
  clearTimeout(heroCarouselState.timer);
  if (heroCarouselState.isPaused) return;
  heroCarouselState.timer = setTimeout(() => {
    const nextIdx = (heroCarouselState.currentIndex + 1) % heroCarouselState.items.length;
    goToHeroSlide(nextIdx);
  }, delay);
}

function goToHeroSlide(index) {
  if (index < 0 || index >= heroCarouselState.items.length) return;
  heroCarouselState.currentIndex = index;

  // 1. Update slides
  const slides = document.querySelectorAll('#hero-stage .hero-slide');
  slides.forEach((sl, idx) => {
    sl.classList.toggle('active', idx === index);
  });

  // 2. Update thumbnails (re-trigger CSS progress bar animation)
  const thumbs = document.querySelectorAll('#hero-thumbs .hero-thumb');
  thumbs.forEach((th, idx) => {
    th.classList.toggle('active', idx === index);
    if (idx === index) {
      const bar = th.querySelector('.hero-thumb-bar');
      if (bar) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = '';
      }
    }
  });

  // 3. Update dots
  const dots = document.querySelectorAll('#hero-dots button');
  dots.forEach((dot, idx) => {
    dot.classList.toggle('active', idx === index);
  });

  // 4. Render text content with staggered reveal
  renderHeroContent(index);

  // 5. Schedule next
  scheduleHeroNext(heroCarouselState.duration);
}

function renderHeroContent(index) {
  const contentEl = document.getElementById('hero-content');
  if (!contentEl) return;

  const item = heroCarouselState.items[index];
  if (!item) return;

  const title = item.title_english || item.title || 'Untitled Anime';
  const score = item.anilist_score ? (item.anilist_score / 10).toFixed(1) : (item.mal_score || '');
  const year = item.season_year || (item.aired ? item.aired.match(/\d{4}/)?.[0] : '');
  const type = item.type || 'TV';
  const eps = item.episode_count ? `${item.episode_count} Episodes` : '';

  // Clean genres (supports both comma-separated and space-separated formats)
  const rawGenres = item.genres || '';
  const genreTokens = (rawGenres.includes(',') ? rawGenres.split(',') : rawGenres.split(/\s+/)).map(g => g.trim()).filter(Boolean);
  const genresStr = genreTokens.slice(0, 2).join(' / ');

  // Clean synopsis (strip HTML tags)
  const synopsis = (item.synopsis || '').replace(/<[^>]*>?/gm, '').trim();

  // Watchlist state
  const inList = state.watchlist.some(w => w.anime_id === item.anime_id);

  // Build metadata tokens
  const metaParts = [];
  if (score) metaParts.push(`<span class="score"><i data-lucide="star"></i> ${score}</span>`);
  if (year) metaParts.push(`<span>${year}</span>`);
  if (type) metaParts.push(`<span>${type}</span>`);
  if (eps) metaParts.push(`<span>${eps}</span>`);
  if (genresStr) metaParts.push(`<span>${genresStr}</span>`);

  const metaHtml = metaParts.join('<span class="dot"></span>');

  contentEl.innerHTML = `
    <div class="hero-eyebrow">
      <span class="hero-eyebrow-line"></span>
      #${index + 1} Spotlight
    </div>
    <h1 class="hero-title">${title}</h1>
    <div class="hero-meta">
      ${metaHtml}
    </div>
    <div class="hero-tags-row">
      ${item.sub !== false ? '<span class="hero-tag">SUB</span>' : ''}
      ${item.dub === true ? '<span class="hero-tag">DUB</span>' : ''}
    </div>
    ${synopsis ? `<p class="hero-synopsis">${synopsis}</p>` : ''}
    <div class="hero-actions">
      <button class="btn-hero-play" id="hero-btn-play" data-id="${item.anime_id}">
        <svg viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3"/></svg>
        Play
      </button>
      <button class="btn-hero-ghost ${inList ? 'active' : ''}" id="hero-btn-list" data-id="${item.anime_id}">
        <i data-lucide="${inList ? 'check' : 'plus'}"></i>
        <span id="hero-list-label">${inList ? 'In List' : 'My List'}</span>
      </button>
    </div>
  `;

  // Staggered reveal animation
  contentEl.classList.remove('swap');
  void contentEl.offsetWidth; // force reflow
  contentEl.classList.add('swap');

  // Convert lucide tags
  refreshIcons();

  // Button actions
  document.getElementById('hero-btn-play')?.addEventListener('click', () => {
    state.playerEnteredFrom = 'home';
    const saved = state.history.find(h => Number(h.anime_id) === Number(item.anime_id));
    const savedEpNum = saved ? Number(saved.episode_number) || 1 : 1;
    openAnimeDetail(item.anime_id, true, Math.max(0, savedEpNum - 1), savedEpNum);
  });

  document.getElementById('hero-btn-list')?.addEventListener('click', () => {
    toggleWatchlist(item);
    const nowInList = state.watchlist.some(w => w.anime_id === item.anime_id);
    const btn = document.getElementById('hero-btn-list');
    if (btn) {
      btn.classList.toggle('active', nowInList);
      btn.innerHTML = `<i data-lucide="${nowInList ? 'check' : 'plus'}"></i><span id="hero-list-label">${nowInList ? 'In List' : 'My List'}</span>`;
      refreshIcons();
    }
  });
}

// ─── Home View ──────────────────────────────────────────────────────
async function initHome() {
  renderHomeSkeletons();
  // 1. Catalog Stats (Populates footer quietly)
  fetchApi('/stats').then(stats => {
    if (stats) {
      const footerStat = document.getElementById('footer-catalog-stats');
      if (footerStat) {
        footerStat.textContent = `${stats.anime.toLocaleString()} titles · ${stats.streams.toLocaleString()} streams`;
      }
    }
  });

  // 2. Home Rails & Spotlight
  const homeData = await fetchApi('/home');
  if (!homeData) {
    const stageEl = document.getElementById('hero-stage');
    if (stageEl) {
      stageEl.innerHTML = `
        <div class="empty-state" style="padding: 120px 20px; text-align: center; color: var(--text-secondary);">
          <i data-lucide="wifi-off" style="width: 44px; height: 44px; stroke: #ff5a3c; margin-bottom: 12px;"></i>
          <h2 style="font-size: 1.4rem; color: #fff; margin-bottom: 8px;">Catalog Connection Offline</h2>
          <p style="font-size: 0.9rem; max-width: 440px; margin: 0 auto 20px;">Could not load spotlight from <code>${API_BASE}/home</code>. Please verify backend service.</p>
          <button class="btn-hero-play" onclick="location.reload()" style="display:inline-flex; margin: 0 auto;">Retry</button>
        </div>
      `;
      refreshIcons();
    }
    return;
  }

  // Render Professional Cinema Hero Spotlight
  initHeroSpotlight(homeData.spotlight || []);

  // Render Rails
  const railsContainer = document.getElementById('rails-container');
  if (railsContainer && homeData.rails) {
    const railConfigs = [
      { key: 'trending', title: 'Trending Now' },
      { key: 'top_rated', title: 'Top Rated' },
      { key: 'airing', title: 'Currently Airing' },
      { key: 'movies', title: 'Movies & Feature Films' },
      { key: 'recent', title: 'Recently Added' },
    ];

    const catalogRailsHtml = railConfigs.map(cfg => {
      const items = homeData.rails[cfg.key] || [];
      if (!items.length) return '';
      return `
        <div class="rail-section">
          <div class="rail-header">
            <span class="rail-title"><span class="rail-title-line"></span> ${cfg.title}</span>
            <button class="rail-see-all" data-rail="${cfg.key}">View All</button>
          </div>
          <div class="rail-scroll-track">
            ${items.map(renderAnimeCard).join('')}
          </div>
        </div>
      `;
    }).join('');

    railsContainer.innerHTML = catalogRailsHtml;
    renderContinueWatchingRail();

    // Attach card clicks
    railsContainer.querySelectorAll('.anime-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openAnimeDetail(Number(card.dataset.id));
      });
    });

    railsContainer.querySelectorAll('.rail-see-all').forEach(btn => {
      btn.addEventListener('click', () => {
        const rail = btn.dataset.rail;
        const statusSelect = document.getElementById('browse-status-select');
        const typeSelect = document.getElementById('browse-type-select');
        const sortSelect = document.getElementById('browse-sort-select');

        if (rail === 'airing') {
          state.browseStatus = 'airing';
          state.browseSort = 'popular';
          state.browseType = '';
          if (statusSelect) statusSelect.value = 'airing';
          if (typeSelect) typeSelect.value = '';
          if (sortSelect) sortSelect.value = 'popular';
        } else if (rail === 'top_rated') {
          state.browseStatus = '';
          state.browseSort = 'score';
          if (statusSelect) statusSelect.value = '';
          if (sortSelect) sortSelect.value = 'score';
        } else if (rail === 'movies') {
          state.browseStatus = '';
          state.browseType = 'Movie';
          state.browseSort = 'popular';
          if (statusSelect) statusSelect.value = '';
          if (typeSelect) typeSelect.value = 'Movie';
          if (sortSelect) sortSelect.value = 'popular';
        } else {
          state.browseStatus = '';
          state.browseSort = 'popular';
          if (statusSelect) statusSelect.value = '';
          if (sortSelect) sortSelect.value = 'popular';
        }
        syncCustomSelectDisplay('browse-status-select');
        syncCustomSelectDisplay('browse-type-select');
        syncCustomSelectDisplay('browse-sort-select');
        state.browsePage = 1;
        switchTab('browse');
      });
    });
  }

  // Render Estimated Anime Schedule (Pakistan Time - PKT) below Recently Added
  initHomeScheduleSection(homeData);

  refreshIcons();
}

// ─── Estimated Anime Schedule (Pakistan Time · PKT UTC+5) ───────────
let pktClockTimer = null;
const scheduleViewState = {
  activeDayIdx: 0,
  filterMode: 'all', // 'all' | 'available' | 'unavailable'
  expanded: false,
  daysData: [],
  todayIdx: 0
};

function getPakistanNowParts() {
  const now = new Date();
  // Asia/Karachi (UTC+05:00)
  const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
  const pktDate = new Date(utcMs + (5 * 3600000));

  const jsDay = pktDate.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const mondayBasedIdx = jsDay === 0 ? 6 : jsDay - 1; // 0=Mon .. 6=Sun
  const hours = pktDate.getHours();
  const minutes = pktDate.getMinutes();
  const seconds = pktDate.getSeconds();
  const minutesOfDay = hours * 60 + minutes;

  const dayNamesShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const monthNamesShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const ampm = hours >= 12 ? 'PM' : 'AM';
  const hr12 = hours % 12 || 12;
  const pad = (n) => String(n).padStart(2, '0');

  const clockLabel = dayNamesShort[mondayBasedIdx] + ', ' +
    monthNamesShort[pktDate.getMonth()] + ' ' + pktDate.getDate() +
    ' · ' + pad(hr12) + ':' + pad(minutes) + ':' + pad(seconds) + ' ' + ampm + ' PKT';

  return {
    pktDate,
    mondayBasedIdx,
    hours,
    minutes,
    seconds,
    minutesOfDay,
    clockLabel,
    dayNamesShort,
    monthNamesShort
  };
}

function formatMinutesToPKT(totalMinutes) {
  const mins = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return String(h12).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ' ' + ampm;
}

function buildWeeklySchedulePKT(homeData) {
  const pktNow = getPakistanNowParts();
  const todayIdx = pktNow.mondayBasedIdx;

  // Gather candidate pool from homeData.schedule or airing + recent rails
  const rawPool = [];
  const seenIds = new Set();
  const sources = [
    ...(Array.isArray(homeData?.schedule) ? homeData.schedule : []),
    ...(Array.isArray(homeData?.rails?.airing) ? homeData.rails.airing : []),
    ...(Array.isArray(homeData?.rails?.recent) ? homeData.rails.recent : []),
    ...(Array.isArray(homeData?.rails?.trending) ? homeData.rails.trending : [])
  ];

  for (const item of sources) {
    const id = Number(item?.anime_id);
    if (!id || seenIds.has(id)) continue;
    const title = (item.title || item.title_english || '').toLowerCase();
    const genres = (item.genres || '').toLowerCase();
    // Exclude OVA, Special, Uncensored, and 18+/Hentai/Ecchi content from schedule
    if (title.includes('ova') || title.includes('special') || title.includes('uncensored') || title.includes('hentai')) continue;
    if (genres.includes('hentai') || genres.includes('ecchi') || genres.includes('erotica')) continue;

    seenIds.add(id);
    rawPool.push(item);
    if (rawPool.length >= 70) break;
  }

  // Standard Pakistan broadcast time slots (11:30 AM PKT to 11:30 PM PKT)
  const pktSlots = [
    11 * 60 + 30, // 11:30 AM PKT
    13 * 60 + 0,  // 01:00 PM PKT
    14 * 60 + 30, // 02:30 PM PKT
    16 * 60 + 0,  // 04:00 PM PKT
    17 * 60 + 15, // 05:15 PM PKT
    18 * 60 + 30, // 06:30 PM PKT
    19 * 60 + 45, // 07:45 PM PKT
    20 * 60 + 30, // 08:30 PM PKT
    21 * 60 + 30, // 09:30 PM PKT
    22 * 60 + 45  // 10:45 PM PKT
  ];

  // Build the 7 calendar days of the current week in Pakistan Time (Mon..Sun)
  const days = [];
  for (let d = 0; d < 7; d++) {
    const diffDays = d - todayIdx;
    const dDate = new Date(pktNow.pktDate.getTime() + diffDays * 86400000);
    const dayName = pktNow.dayNamesShort[d];
    const dateLabel = pktNow.monthNamesShort[dDate.getMonth()] + ' ' + dDate.getDate();
    days.push({
      dayIdx: d,
      dayName,
      dateLabel,
      isToday: d === todayIdx,
      isPastDay: d < todayIdx,
      isFutureDay: d > todayIdx,
      items: []
    });
  }

  // Distribute anime across the 7 days deterministically
  rawPool.forEach((anime, idx) => {
    const targetDay = idx % 7;
    const slotOrder = Math.floor(idx / 7);
    const slotMinutes = pktSlots[slotOrder % pktSlots.length];
    const dayObj = days[targetDay];

    const baseEpCount = Math.max(1, Number(anime.episode_count) || 1);
    const availStreams = anime.available_streams !== undefined
      ? Number(anime.available_streams)
      : ((anime.sub || anime.dub) ? baseEpCount : 0);
    const hasAnyStream = availStreams > 0 && (anime.sub !== false || anime.dub === true);

    // Determine whether this scheduled episode's video is available or unavailable (blurry thumbnail)
    let isVideoAvailable = false;
    let scheduledEp = baseEpCount;
    let statusReason = '';

    if (!hasAnyStream) {
      isVideoAvailable = false;
      scheduledEp = baseEpCount;
      statusReason = 'Upcoming in PKT';
    } else if (dayObj.isFutureDay) {
      // Future day of the week in Pakistan time -> Next episode hasn't aired yet
      isVideoAvailable = false;
      scheduledEp = baseEpCount + 1;
      statusReason = 'Upcoming in PKT';
    } else if (dayObj.isToday) {
      // Today in Pakistan time: compare slot time against live PKT clock
      if (slotMinutes <= pktNow.minutesOfDay && slotOrder < 6) {
        isVideoAvailable = true;
        scheduledEp = baseEpCount;
        statusReason = 'Available Now';
      } else {
        isVideoAvailable = false;
        scheduledEp = baseEpCount + 1;
        const diffMins = slotMinutes - pktNow.minutesOfDay;
        if (diffMins > 0) {
          const hLeft = Math.floor(diffMins / 60);
          const mLeft = diffMins % 60;
          statusReason = hLeft > 0 ? ('Airs in ' + hLeft + 'h ' + mLeft + 'm') : ('Airs in ' + mLeft + 'm');
        } else {
          statusReason = 'Pending Stream';
        }
      }
    } else {
      // Past day of this week
      if (slotOrder === 8 || slotOrder === 9) {
        isVideoAvailable = false;
        scheduledEp = baseEpCount + 1;
        statusReason = 'Pending Stream';
      } else {
        isVideoAvailable = true;
        scheduledEp = baseEpCount;
        statusReason = 'Available Now';
      }
    }

    dayObj.items.push({
      anime_id: anime.anime_id,
      title: anime.title_english || anime.title || 'Untitled Anime',
      poster: anime.poster || anime.poster_large || anime.poster_url || '/favicon.svg',
      type: anime.type || 'TV',
      sub: anime.sub !== false,
      dub: anime.dub === true,
      slotMinutes,
      timeLabelPKT: formatMinutesToPKT(slotMinutes),
      scheduledEp,
      isVideoAvailable,
      statusReason
    });
  });

  // Sort each day's schedule chronologically by Pakistan Time
  days.forEach(d => {
    d.items.sort((a, b) => a.slotMinutes - b.slotMinutes);
  });

  return { days, todayIdx };
}

function initHomeScheduleSection(homeData) {
  const sectionEl = document.getElementById('home-schedule-section');
  if (!sectionEl) return;

  const { days, todayIdx } = buildWeeklySchedulePKT(homeData);
  scheduleViewState.daysData = days;
  scheduleViewState.todayIdx = todayIdx;
  scheduleViewState.activeDayIdx = todayIdx;

  // Inject filter buttons into header controls if not present
  const controlsEl = sectionEl.querySelector('.schedule-header-controls');
  if (controlsEl && !controlsEl.querySelector('.schedule-filter-group')) {
    const filterGroup = document.createElement('div');
    filterGroup.className = 'schedule-filter-group';
    filterGroup.setAttribute('role', 'tablist');
    filterGroup.setAttribute('aria-label', 'Filter schedule by video availability');
    filterGroup.innerHTML =
      '<button type="button" class="schedule-filter-btn active" data-filter="all">All Shows</button>' +
      '<button type="button" class="schedule-filter-btn" data-filter="available">Ready to Stream</button>' +
      '<button type="button" class="schedule-filter-btn" data-filter="unavailable">Upcoming (PKT)</button>';
    controlsEl.insertBefore(filterGroup, controlsEl.firstChild);

    filterGroup.querySelectorAll('.schedule-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        scheduleViewState.filterMode = btn.dataset.filter || 'all';
        filterGroup.querySelectorAll('.schedule-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderScheduleDayItems();
      });
    });
  }

  // Start Live Pakistan Standard Time (PKT) Clock
  const updateClock = () => {
    const clockEl = document.getElementById('schedule-pkt-clock');
    if (!clockEl) return;
    const pkt = getPakistanNowParts();
    clockEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>' +
      '<span>' + pkt.clockLabel + '</span>';
  };
  updateClock();
  if (pktClockTimer) clearInterval(pktClockTimer);
  pktClockTimer = setInterval(updateClock, 1000);

  renderScheduleDaysTabs();
  renderScheduleDayItems();
}

function renderScheduleDaysTabs() {
  const trackEl = document.getElementById('schedule-days-track');
  if (!trackEl) return;

  trackEl.innerHTML = scheduleViewState.daysData.map(day => {
    const isActive = day.dayIdx === scheduleViewState.activeDayIdx;
    const availCount = day.items.filter(i => i.isVideoAvailable).length;
    return (
      '<button type="button" class="schedule-day-btn' + (isActive ? ' active' : '') + '" data-day-idx="' + day.dayIdx + '">' +
        '<div class="schedule-day-top">' +
          '<span class="schedule-day-name">' + day.dayName + '</span>' +
          (day.isToday ? '<span class="schedule-today-tag">Today</span>' : '') +
        '</div>' +
        '<span class="schedule-day-date">' + day.dateLabel + ' · PKT</span>' +
        '<span class="schedule-day-count">' + day.items.length + ' Shows · ' + availCount + ' Ready</span>' +
      '</button>'
    );
  }).join('');

  trackEl.querySelectorAll('.schedule-day-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      scheduleViewState.activeDayIdx = Number(btn.dataset.dayIdx);
      renderScheduleDaysTabs();
      renderScheduleDayItems();
    });
  });
}

function renderScheduleDayItems() {
  const gridEl = document.getElementById('schedule-list-grid');
  const sectionEl = document.getElementById('home-schedule-section');
  if (!gridEl || !sectionEl) return;

  const currentDay = scheduleViewState.daysData[scheduleViewState.activeDayIdx];
  if (!currentDay) return;

  let filtered = currentDay.items;
  if (scheduleViewState.filterMode === 'available') {
    filtered = currentDay.items.filter(i => i.isVideoAvailable);
  } else if (scheduleViewState.filterMode === 'unavailable') {
    filtered = currentDay.items.filter(i => !i.isVideoAvailable);
  }

  const maxVisible = scheduleViewState.expanded ? filtered.length : 8;
  const visibleItems = filtered.slice(0, maxVisible);

  if (visibleItems.length === 0) {
    gridEl.innerHTML =
      '<div class="schedule-empty-state">' +
        'No scheduled anime match this filter for ' + currentDay.dayName + ' (' + currentDay.dateLabel + ' PKT).' +
      '</div>';
  } else {
    gridEl.innerHTML = visibleItems.map(item => {
      const stateClass = item.isVideoAvailable ? 'is-video-available' : 'is-video-unavailable';

      // Clean, unslop status line:
      const statusMeta = item.isVideoAvailable
        ? '<span class="sch-meta-status ready"><span class="sch-dot ready"></span>Ready to stream</span>'
        : '<span class="sch-meta-status upcoming"><span class="sch-dot pending"></span>' + item.statusReason + '</span>';

      // Clean unslop right-side action:
      const actionCol = item.isVideoAvailable
        ? '<div class="sch-play-trigger">' +
            '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="7 5 19 12 7 19 7 5"/></svg>' +
            '<span>Stream</span>' +
          '</div>'
        : '<div class="sch-countdown-tag">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>' +
            '<span>' + (item.statusReason.includes('Airs in') ? item.statusReason : item.timeLabelPKT) + '</span>' +
          '</div>';

      // Subtle poster frosted badge when video is not yet available:
      const posterBadge = item.isVideoAvailable
        ? ''
        : '<div class="sch-poster-frost-badge" aria-hidden="true">' +
            '<span>Upcoming</span>' +
          '</div>';

      return (
        '<a href="/anime/' + getAnimeSlug(item) + '" class="schedule-card ' + stateClass + '" data-id="' + item.anime_id + '" data-available="' + item.isVideoAvailable + '" data-ep="' + item.scheduledEp + '" data-time="' + item.timeLabelPKT + '">' +
          '<div class="schedule-time-col">' +
            '<span class="schedule-pkt-time">' + item.timeLabelPKT + '</span>' +
            '<span class="schedule-pkt-zone">PKT</span>' +
          '</div>' +
          '<div class="schedule-poster-wrap">' +
            '<img src="' + item.poster + '" alt="' + item.title.replace(/"/g, '&quot;') + '" class="schedule-poster-img" loading="lazy" />' +
            posterBadge +
          '</div>' +
          '<div class="schedule-info-col">' +
            '<div class="schedule-anime-title">' + item.title + '</div>' +
            '<div class="schedule-meta-row">' +
              '<span class="schedule-ep-pill">Ep ' + item.scheduledEp + '</span>' +
              (item.sub ? '<span class="sch-audio-pill">SUB</span>' : '') +
              (item.dub ? '<span class="sch-audio-pill">DUB</span>' : '') +
              statusMeta +
            '</div>' +
          '</div>' +
          '<div class="schedule-action-col">' +
            actionCol +
          '</div>' +
        '</a>'
      );
    }).join('');
  }

  // Attach click handlers for schedule cards
  gridEl.querySelectorAll('.schedule-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      const animeId = Number(card.dataset.id);
      const isAvail = card.dataset.available === 'true';
      const epNum = card.dataset.ep;
      const pktTime = card.dataset.time;

      if (!isAvail) {
        showToast('Episode ' + epNum + ' is scheduled for ' + pktTime + ' Pakistan Time. Opening anime details...');
      }
      openAnimeDetail(animeId);
    });
  });

  // Render or update footer bar with legend & Show More toggle
  const shellEl = sectionEl.querySelector('.schedule-shell');
  let footerBar = shellEl?.querySelector('.schedule-footer-bar');
  if (!footerBar && shellEl) {
    footerBar = document.createElement('div');
    footerBar.className = 'schedule-footer-bar';
    shellEl.appendChild(footerBar);
  }

  if (footerBar) {
    const showMoreBtnHtml = filtered.length > 8
      ? '<button type="button" class="schedule-toggle-more' + (scheduleViewState.expanded ? ' expanded' : '') + '" id="btn-schedule-toggle-more">' +
          '<span>' + (scheduleViewState.expanded ? 'Show Less' : ('Show Full Day (' + filtered.length + ' Shows)')) + '</span>' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
        '</button>'
      : '';

    footerBar.innerHTML =
      '<div class="schedule-legend">' +
        '<span><span class="sch-legend-bullet ready"></span>Ready to stream</span>' +
        '<span><span class="sch-legend-bullet blurred"></span>Upcoming broadcast (PKT)</span>' +
      '</div>' +
      showMoreBtnHtml;

    const btnMore = footerBar.querySelector('#btn-schedule-toggle-more');
    btnMore?.addEventListener('click', () => {
      scheduleViewState.expanded = !scheduleViewState.expanded;
      renderScheduleDayItems();
    });
  }
}

// ─── Custom Select Synchronization ──────────────────────────────────
function syncCustomSelectDisplay(selectId) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const wrap = select.closest('.custom-select-wrapper');
  if (!wrap) return;
  const val = select.value;
  const opt = wrap.querySelector(`.custom-select-option[data-value="${val}"]`);
  if (opt) {
    wrap.querySelectorAll('.custom-select-option').forEach(o => o.classList.remove('active'));
    opt.classList.add('active');
    const label = wrap.querySelector('.custom-select-label');
    if (label) label.textContent = opt.textContent.replace('✓', '').trim();
  }
}

function initCustomSelects() {
  document.querySelectorAll('.custom-select-wrapper').forEach(wrap => {
    const trigger = wrap.querySelector('.custom-select-trigger');
    const label = wrap.querySelector('.custom-select-label');
    const nativeSelect = wrap.querySelector('.filter-select');
    const options = wrap.querySelectorAll('.custom-select-option');

    trigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = wrap.classList.contains('open');
      // Close other open custom selects
      document.querySelectorAll('.custom-select-wrapper.open').forEach(w => {
        if (w !== wrap) {
          w.classList.remove('open');
          w.querySelector('.custom-select-trigger')?.setAttribute('aria-expanded', 'false');
        }
      });
      wrap.classList.toggle('open', !wasOpen);
      trigger.setAttribute('aria-expanded', String(!wasOpen));
    });

    options.forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const val = opt.dataset.value;
        const text = opt.textContent.replace('✓', '').trim();
        if (label) label.textContent = text;
        
        options.forEach(o => o.classList.remove('active'));
        opt.classList.add('active');

        wrap.classList.remove('open');
        trigger?.setAttribute('aria-expanded', 'false');

        if (nativeSelect && nativeSelect.value !== val) {
          nativeSelect.value = val;
          nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });
  });

  // Global click outside to close dropdowns
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.custom-select-wrapper')) {
      document.querySelectorAll('.custom-select-wrapper.open').forEach(w => {
        w.classList.remove('open');
        w.querySelector('.custom-select-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });

  // Close on Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.custom-select-wrapper.open').forEach(w => {
        w.classList.remove('open');
        w.querySelector('.custom-select-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });
}

// ─── Browse View ────────────────────────────────────────────────────
async function loadBrowse() {
  syncBrowseFilterInputs();

  // Load genres once
  const genreContainer = document.getElementById('browse-genres-list');
  if (genreContainer && genreContainer.children.length <= 1) {
    const data = await fetchApi('/genres');
    if (data?.genres) {
      genreContainer.innerHTML = `
        <button class="chip-btn ${state.browseGenre === '' ? 'active' : ''}" data-genre="">All Genres</button>
        ${data.genres.map(g => `<button class="chip-btn ${state.browseGenre && state.browseGenre.toLowerCase() === g.toLowerCase() ? 'active' : ''}" data-genre="${g}">${g}</button>`).join('')}
      `;
      genreContainer.querySelectorAll('.chip-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          genreContainer.querySelectorAll('.chip-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          state.browseGenre = btn.dataset.genre;
          state.browseMode = state.browseGenre ? 'genre' : 'browse';
          state.browsePage = 1;
          fetchBrowseResults();
        });
      });
    }
  } else if (genreContainer) {
    genreContainer.querySelectorAll('.chip-btn').forEach(b => {
      b.classList.toggle('active', (b.dataset.genre || '').toLowerCase() === (state.browseGenre || '').toLowerCase());
    });
  }

  fetchBrowseResults();
}

async function fetchBrowseResults() {
  const grid = document.getElementById('browse-grid');
  if (!grid) return;
  const paginationEl = document.getElementById('browse-pagination');
  if (paginationEl) paginationEl.style.display = 'none';
  grid.innerHTML = renderCardSkeletons(18);

  const params = new URLSearchParams({
    page: state.browsePage,
    sort: state.browseSort,
    per_page: 24,
  });
  if (state.browseGenre) params.append('genre', state.browseGenre);
  if (state.browseType) params.append('type', state.browseType);
  if (state.browseStatus) params.append('status', state.browseStatus);
  if (state.browseAudio) params.append('audio', state.browseAudio);

  // Sync browse heading + Dynamic SEO title, description, canonical & hub pills
  const pageTitleEl = document.getElementById('browse-page-title');
  const pageSubEl = document.getElementById('browse-page-subtitle');
  const curYear = new Date().getFullYear();

  document.querySelectorAll('.browse-hub-links .hub-pill-link').forEach(a => {
    const hub = a.dataset.hub;
    const active =
      (hub === 'dubbed' && state.browseAudio === 'dub' && !state.browseGenre && !state.browseStatus) ||
      (hub === 'airing' && state.browseStatus === 'airing' && !state.browseGenre && !state.browseAudio) ||
      (hub === 'genre' && state.browseGenre && (a.dataset.genre || '').toLowerCase() === state.browseGenre.toLowerCase()) ||
      (hub === 'all' && !state.browseGenre && !state.browseStatus && !state.browseAudio);
    a.classList.toggle('active', Boolean(active));
  });
  syncSidebarActiveState();

  if (state.browseAudio === 'dub' && !state.browseGenre && !state.browseStatus && !state.browseType) {
    if (pageTitleEl) pageTitleEl.textContent = 'Watch English Dubbed Anime Online Free';
    if (pageSubEl) pageSubEl.textContent = 'Stream dual-audio and full English dubbed anime series and movies free in HD';
    updatePageSeo({
      title: 'Watch English Dubbed Anime Online Free | KuroAnime',
      description: 'Stream thousands of top-rated English dubbed anime series and movies free in HD with zero popup ads on KuroAnime.',
      path: '/dubbed'
    });
    try {
      window.history.replaceState({ viewId: 'view-browse', tab: 'browse', mode: 'dubbed' }, '', '/dubbed');
    } catch (e) {}
  } else if (state.browseStatus === 'airing' && !state.browseGenre && !state.browseAudio && !state.browseType) {
    if (pageTitleEl) pageTitleEl.textContent = `Currently Airing Seasonal Anime (${curYear})`;
    if (pageSubEl) pageSubEl.textContent = `Ongoing ${curYear} seasonal releases updated daily in Sub & Dub`;
    updatePageSeo({
      title: `Currently Airing Seasonal Anime (${curYear}) | KuroAnime`,
      description: `Watch the latest currently airing ${curYear} anime episodes updated daily in Japanese Sub and English Dub on KuroAnime.`,
      path: '/airing'
    });
    try {
      window.history.replaceState({ viewId: 'view-browse', tab: 'browse', mode: 'airing' }, '', '/airing');
    } catch (e) {}
  } else if (state.browseGenre) {
    const genreLabel = formatGenreFromSlug(state.browseGenre) || state.browseGenre;
    if (pageTitleEl) pageTitleEl.textContent = `Best ${genreLabel} Anime`;
    if (pageSubEl) pageSubEl.textContent = `Watch top ${genreLabel} anime series and movies free in English Sub & Dub`;
    const gPath = `/genre/${slugifyTitle(genreLabel)}`;
    updatePageSeo({
      title: `Best ${genreLabel} Anime to Watch Free in Sub & Dub | KuroAnime`,
      description: `Watch the best ${genreLabel} anime series and movies in Japanese Sub and English Dub with fast servers on KuroAnime.`,
      path: gPath
    });
    try {
      if (!state.browseStatus && !state.browseAudio && !state.browseType) {
        window.history.replaceState({ viewId: 'view-browse', tab: 'browse', genre: genreLabel }, '', gPath);
      }
    } catch (e) {}
  } else {
    if (pageTitleEl) pageTitleEl.textContent = 'Explore Catalog';
    if (pageSubEl) pageSubEl.textContent = 'Filter anime by genres, format, audio, and popularity';
    updatePageSeo({
      title: 'Explore Anime Catalog in Sub & Dub | KuroAnime',
      description: 'Browse popular anime series and movies filtered by genres, format, and status in Japanese Sub and English Dub.',
      path: '/browse'
    });
    try {
      if (window.location.pathname !== '/browse') {
        window.history.replaceState({ viewId: 'view-browse', tab: 'browse' }, '', '/browse');
      }
    } catch (e) {}
  }

  const res = await fetchApi(`/browse?${params.toString()}`);
  if (!res || !res.results?.length) {
    grid.innerHTML = '<div class="empty-state">No anime found matching filters.</div>';
    const pagination = document.getElementById('browse-pagination');
    if (pagination) pagination.style.display = 'none';
    return;
  }

  grid.innerHTML = res.results.map(renderAnimeCard).join('');
  grid.querySelectorAll('.anime-card').forEach(card => {
    card.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openAnimeDetail(Number(card.dataset.id));
      });
  });

  const pagination = document.getElementById('browse-pagination');
  if (pagination) {
    pagination.style.display = 'flex';
    const pageInd = document.getElementById('browse-page-indicator');
    if (pageInd) pageInd.textContent = `Page ${state.browsePage}`;
    const prevBtn = document.getElementById('browse-prev-page');
    if (prevBtn) {
      prevBtn.disabled = state.browsePage <= 1;
    }
    const nextBtn = document.getElementById('browse-next-page');
    if (nextBtn) {
      nextBtn.disabled = (res.results || []).length < 24;
    }
  }

  refreshIcons();
}

// ─── Search View ────────────────────────────────────────────────────
async function performSearch(query) {
  const resultsGrid = document.getElementById('search-results-grid');
  const suggestionsBox = document.getElementById('search-recent-box');
  const clearBtn = document.getElementById('search-clear-btn');
  if (!resultsGrid) return;

  if (!query.trim()) {
    resultsGrid.innerHTML = '';
    if (suggestionsBox) suggestionsBox.style.display = 'block';
    if (clearBtn) clearBtn.style.display = 'none';
    return;
  }

  if (suggestionsBox) suggestionsBox.style.display = 'none';
  if (clearBtn) clearBtn.style.display = 'flex';
  resultsGrid.innerHTML = renderCardSkeletons(12);

  // Dynamic Search SEO and URL tracking
  updatePageSeo({
    title: `Watch ${query} Online Sub & Dub | KuroAnime`,
    description: `Search results and streaming episodes for ${query} in Japanese Sub and English Dub on KuroAnime.`,
    path: `/search?q=${encodeURIComponent(query)}`
  });
  try {
    window.history.replaceState(
      { viewId: 'view-search', tab: 'search', q: query },
      '',
      `/search?q=${encodeURIComponent(query)}`
    );
  } catch (e) {}

  const res = await fetchApi(`/search?q=${encodeURIComponent(query)}`);
  if (!res || !res.results?.length) {
    resultsGrid.innerHTML = '<div class="empty-state">No matching anime found.</div>';
    return;
  }

  resultsGrid.innerHTML = res.results.map(renderAnimeCard).join('');
  resultsGrid.querySelectorAll('.anime-card').forEach(card => {
    card.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openAnimeDetail(Number(card.dataset.id));
      });
  });
  refreshIcons();
}

// ─── Bulletproof Cross-Platform Clipboard Copy ───────────────────────
async function copyTextToClipboard(text) {
  if (!text) return false;

  // 1. Modern Async Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.warn('[Clipboard API failed, trying fallback]:', err);
    }
  }

  // 2. Fallback: Hidden off-screen textarea with execCommand
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.setAttribute('readonly', '');
    textArea.style.position = 'fixed';
    textArea.style.top = '-9999px';
    textArea.style.left = '-9999px';
    textArea.style.opacity = '0';
    textArea.style.pointerEvents = 'none';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    textArea.setSelectionRange(0, text.length);
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    if (successful) return true;
  } catch (err) {
    console.warn('[Hidden textarea copy failed]:', err);
  }

  // 3. Fallback: try share input if present
  try {
    const input = document.getElementById('kuro-share-input');
    if (input) {
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      const successful = document.execCommand('copy');
      if (successful) return true;
    }
  } catch (err) {}

  return false;
}
window.copyTextToClipboard = copyTextToClipboard;

// ─── Universal Anime & Episode Share Engine (Unslop Standard) ────────
let activeShareContext = {
  anime: null,
  episode: null,
  currentTime: 0,
};

function formatTimestamp(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getShareBaseUrl() {
  if (typeof window !== 'undefined' && window.location?.origin && window.location.protocol.startsWith('http')) {
    return window.location.origin;
  }
  return 'https://kuroanime-flax.vercel.app';
}

function computeShareUrl(includeTimestamp = true) {
  const { anime, episode, currentTime } = activeShareContext;
  const targetAnime = anime || state.activeAnimeData;
  const baseUrl = getShareBaseUrl();
  const slugOrId = getAnimeSlug(targetAnime) || state.activeAnimeSlug || state.activeAnimeId || '';
  let url = `${baseUrl}/anime/${slugOrId}`;

  const epNum = episode?.episode_number !== undefined
    ? episode.episode_number
    : (episode?.number !== undefined ? episode.number : null);

  if (epNum !== null && epNum !== undefined) {
    const params = new URLSearchParams();
    params.set('ep', String(epNum));
    if (includeTimestamp && currentTime > 0) {
      params.set('t', String(Math.floor(currentTime)));
    }
    url += `?${params.toString()}`;
  }

  return url;
}

async function openShareModal({ anime, episode = null, currentTime = 0, autoCopy = true }) {
  if (!anime) anime = state.activeAnimeData;
  if (!anime) return;
  const validCurrentTime = Number(currentTime || 0);
  activeShareContext = { anime, episode, currentTime: validCurrentTime };

  const modal = document.getElementById('kuro-share-modal');
  if (!modal) return;

  const thumbImg = document.getElementById('kuro-share-thumb');
  const captionEl = document.getElementById('kuro-share-caption');
  const titleEl = document.getElementById('kuro-share-title');
  const subEl = document.getElementById('kuro-share-sub');
  const timePanel = document.getElementById('kuro-share-time-panel');
  const timeCheck = document.getElementById('kuro-share-time-check');
  const timeDisplay = document.getElementById('kuro-share-time-display');
  const urlInput = document.getElementById('kuro-share-input');
  const copyBtn = document.getElementById('btn-copy-kuro-share');

  const posterSrc = anime.poster || anime.banner_image || '/favicon.svg';
  if (thumbImg) thumbImg.src = posterSrc;

  const animeTitle = anime.title_english || anime.title || 'Anime';
  if (titleEl) titleEl.textContent = animeTitle;

  const hasEp = episode && (episode.episode_number !== undefined || episode.number !== undefined);
  if (hasEp) {
    const epNum = episode.episode_number !== undefined ? episode.episode_number : episode.number;
    if (captionEl) captionEl.textContent = 'Share episode';
    if (subEl) subEl.textContent = `Episode ${epNum}${episode.title ? `: ${episode.title}` : ''}`;
    
    if (timePanel) {
      if (validCurrentTime > 0) {
        timePanel.style.display = 'block';
        if (timeCheck) timeCheck.checked = true;
        if (timeDisplay) timeDisplay.textContent = formatTimestamp(validCurrentTime);
      } else {
        timePanel.style.display = 'none';
        if (timeCheck) timeCheck.checked = false;
      }
    }
  } else {
    if (captionEl) captionEl.textContent = 'Share anime';
    const epCount = anime.episode_count || anime.al_episodes || (state.activeEpisodes && state.activeEpisodes.length) || 0;
    if (subEl) subEl.textContent = `${anime.type || 'TV'}${epCount ? ` · ${epCount} Episodes` : ''} · Sub & Dub`;
    if (timePanel) timePanel.style.display = 'none';
    if (timeCheck) timeCheck.checked = false;
  }

  const isTimeIncluded = Boolean(timeCheck && timeCheck.checked && validCurrentTime > 0);
  const shareUrl = computeShareUrl(isTimeIncluded);
  if (urlInput) urlInput.value = shareUrl;

  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  refreshIcons();

  // Instant 1-Click Copy on Share Trigger
  if (autoCopy && shareUrl) {
    const copied = await copyTextToClipboard(shareUrl);
    if (copied) {
      if (copyBtn) {
        copyBtn.innerHTML = '<i data-lucide="check"></i> <span>Copied</span>';
        refreshIcons();
        setTimeout(() => {
          if (copyBtn) {
            copyBtn.innerHTML = '<i data-lucide="copy"></i> <span id="btn-copy-share-label">Copy</span>';
            refreshIcons();
          }
        }, 2500);
      }
      showToast(isTimeIncluded ? `Link copied with timestamp (${formatTimestamp(validCurrentTime)})` : 'Link copied to clipboard');
    }
  }
}
window.openShareModal = openShareModal;

function closeShareModal() {
  const modal = document.getElementById('kuro-share-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

function initShareModalListeners() {
  const modal = document.getElementById('kuro-share-modal');
  if (!modal) return;

  const closeBtn = document.getElementById('btn-close-share-modal');
  closeBtn?.addEventListener('click', closeShareModal);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeShareModal();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) {
      closeShareModal();
    }
  });

  const timeCheck = document.getElementById('kuro-share-time-check');
  const urlInput = document.getElementById('kuro-share-input');
  timeCheck?.addEventListener('change', () => {
    const isChecked = Boolean(timeCheck.checked);
    if (urlInput) urlInput.value = computeShareUrl(isChecked);
  });

  // Clicking directly on input automatically selects and copies
  urlInput?.addEventListener('click', async () => {
    urlInput.select();
    const ok = await copyTextToClipboard(urlInput.value);
    if (ok) showToast('Link copied to clipboard');
  });

  // Copy Link Button
  const copyBtn = document.getElementById('btn-copy-kuro-share');
  copyBtn?.addEventListener('click', async () => {
    const isChecked = Boolean(timeCheck?.checked);
    const url = computeShareUrl(isChecked);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      copyBtn.innerHTML = '<i data-lucide="check"></i> <span>Copied</span>';
      refreshIcons();
      showToast('Link copied to clipboard');
      setTimeout(() => {
        if (copyBtn) {
          copyBtn.innerHTML = '<i data-lucide="copy"></i> <span id="btn-copy-share-label">Copy</span>';
          refreshIcons();
        }
      }, 2000);
    } else {
      urlInput?.select();
      showToast('Select link to copy manually');
    }
  });

  // Copy with Formatted Info
  const copyInfoBtn = document.getElementById('btn-copy-formatted-text');
  copyInfoBtn?.addEventListener('click', async () => {
    const { anime, episode, currentTime } = activeShareContext;
    const isChecked = Boolean(timeCheck?.checked && currentTime > 0);
    const url = computeShareUrl(isChecked);
    const animeTitle = anime?.title_english || anime?.title || 'Anime';
    
    let text = '';
    const hasEp = episode && (episode.episode_number !== undefined || episode.number !== undefined);
    if (hasEp) {
      const epNum = episode.episode_number !== undefined ? episode.episode_number : episode.number;
      const timeStr = isChecked ? ` at ${formatTimestamp(currentTime)}` : '';
      text = `Watch ${animeTitle} Episode ${epNum}${timeStr} on KuroAnime:
${url}`;
    } else {
      text = `Watch ${animeTitle} in English Sub & Dub on KuroAnime:
${url}`;
    }

    const ok = await copyTextToClipboard(text);
    if (ok) {
      copyInfoBtn.innerHTML = '<i data-lucide="check"></i> <span>Copied</span>';
      refreshIcons();
      showToast('Share details copied');
      setTimeout(() => {
        if (copyInfoBtn) {
          copyInfoBtn.innerHTML = '<i data-lucide="copy"></i> <span id="btn-copy-info-label">Copy Info</span>';
          refreshIcons();
        }
      }, 2000);
    }
  });

  // Native Share / Share to Apps
  const nativeBtn = document.getElementById('btn-trigger-native-share');
  nativeBtn?.addEventListener('click', async () => {
    const { anime, episode, currentTime } = activeShareContext;
    const isChecked = Boolean(timeCheck?.checked && currentTime > 0);
    const url = computeShareUrl(isChecked);
    const animeTitle = anime?.title_english || anime?.title || 'Anime';

    let shareTitle = `${animeTitle} | KuroAnime`;
    let shareText = `Watch ${animeTitle} in Sub & Dub`;
    if (episode && episode.episode_number !== undefined) {
      shareTitle = `${animeTitle} - Episode ${episode.episode_number} | KuroAnime`;
      const timeStr = isChecked ? ` at ${formatTimestamp(currentTime)}` : '';
      shareText = `Watch ${animeTitle} Episode ${episode.episode_number}${timeStr} on KuroAnime`;
    }

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: url
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          await copyTextToClipboard(url);
          showToast('Link copied to clipboard');
        }
      }
    } else {
      await copyTextToClipboard(url);
      showToast('Link copied to clipboard');
    }
  });
}

// ─── Real-Time Episode Release Notification Engine (Unslop Standard) ──
function getKnownEpisodesMap() {
  try {
    const raw = localStorage.getItem('kuro_known_episodes');
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveKnownEpisodesMap(map) {
  try {
    localStorage.setItem('kuro_known_episodes', JSON.stringify(map));
  } catch (e) {}
}

function isEpisodeNotificationEnabled() {
  return localStorage.getItem('kuro_episode_notifications') === 'true';
}

async function requestNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    showToast('Browser notifications are not supported on this browser/device');
    return false;
  }

  if (Notification.permission === 'granted') {
    localStorage.setItem('kuro_episode_notifications', 'true');
    showToast('Episode notifications active');
    updateNotificationUI();
    return true;
  }

  if (Notification.permission === 'denied') {
    showToast('Notifications are blocked in your browser settings.');
    return false;
  }

  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      localStorage.setItem('kuro_episode_notifications', 'true');
      showToast('Browser alerts enabled for new episodes');
      updateNotificationUI();

      try {
        const notif = new Notification('KuroAnime Alerts Enabled', {
          body: 'Desktop alerts will appear here when new episodes air.',
          icon: '/favicon.svg',
          badge: '/favicon.svg',
          tag: 'kuro-welcome-notif'
        });
        setTimeout(() => notif.close(), 6000);
      } catch (e) {}
      return true;
    } else {
      showToast('Notification permission was not granted');
      return false;
    }
  } catch (err) {
    console.error('Error requesting notification permission:', err);
    return false;
  }
}

async function toggleEpisodeNotifications() {
  const current = isEpisodeNotificationEnabled();
  if (current) {
    localStorage.setItem('kuro_episode_notifications', 'false');
    showToast('Episode alerts disabled');
    updateNotificationUI();
  } else {
    await requestNotificationPermission();
  }
}
window.toggleEpisodeNotifications = toggleEpisodeNotifications;

function updateNotificationUI() {
  const active = isEpisodeNotificationEnabled();
  
  const continueBtn = document.getElementById('btn-toggle-continue-notifs');
  if (continueBtn) {
    continueBtn.classList.toggle('active', active);
    continueBtn.innerHTML = `<i data-lucide="${active ? 'bell' : 'bell-off'}"></i><span>${active ? 'Alerts Active' : 'Episode Alerts'}</span>`;
  }

  const detailBtn = document.getElementById('detail-notify-btn');
  if (detailBtn) {
    detailBtn.classList.toggle('active', active);
    detailBtn.innerHTML = `<i data-lucide="${active ? 'bell' : 'bell-off'}"></i><span>${active ? 'Alerts On' : 'Alerts'}</span>`;
  }

  const playerBtn = document.getElementById('player-notify-btn');
  if (playerBtn) {
    playerBtn.classList.toggle('active', active);
    playerBtn.innerHTML = `<i data-lucide="${active ? 'bell' : 'bell-off'}"></i>`;
    playerBtn.setAttribute('title', active ? 'Episode alerts are active' : 'Notify me when new episode drops');
  }

  refreshIcons();
}

function showInAppNewEpisodeBanner({ animeId, animeTitle, episodeNumber, posterUrl }) {
  const banner = document.getElementById('kuro-new-ep-banner');
  if (!banner) return;

  const thumb = document.getElementById('kuro-new-ep-thumb');
  const titleEl = document.getElementById('kuro-new-ep-title');
  const playBtn = document.getElementById('btn-play-new-ep');

  if (thumb) thumb.src = posterUrl || '/favicon.svg';
  if (titleEl) titleEl.textContent = `${animeTitle} · Episode ${episodeNumber}`;

  if (playBtn) {
    playBtn.onclick = () => {
      banner.classList.remove('show');
      setTimeout(() => { banner.style.display = 'none'; }, 350);
      openAnimeDetail(animeId, true, Math.max(0, episodeNumber - 1), episodeNumber);
    };
  }

  banner.style.display = 'flex';
  void banner.offsetWidth;
  banner.classList.add('show');
  refreshIcons();

  setTimeout(() => {
    banner.classList.remove('show');
    setTimeout(() => { banner.style.display = 'none'; }, 350);
  }, 10000);
}

function notifyNewEpisode({ animeId, animeTitle, episodeNumber, posterUrl }) {
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && isEpisodeNotificationEnabled()) {
    try {
      const notif = new Notification('New Episode Available', {
        body: `${animeTitle} Episode ${episodeNumber} is now streaming on KuroAnime.`,
        icon: posterUrl || '/favicon.svg',
        badge: '/favicon.svg',
        tag: `kuro-ep-release-${animeId}-${episodeNumber}`,
        renotify: true
      });

      notif.onclick = () => {
        window.focus();
        openAnimeDetail(animeId, true, Math.max(0, episodeNumber - 1), episodeNumber);
        notif.close();
      };
    } catch (e) {
      console.warn('Native notification dispatch failed:', e);
    }
  }

  showInAppNewEpisodeBanner({ animeId, animeTitle, episodeNumber, posterUrl });
  renderContinueWatchingRail();
}

let isCheckingNewEpisodes = false;
async function checkNewEpisodesForContinueWatching() {
  if (isCheckingNewEpisodes) return;
  isCheckingNewEpisodes = true;

  try {
    const knownMap = getKnownEpisodesMap();
    let hasChanges = false;

    const candidates = [];
    if (state.activeAnimeId) {
      candidates.push({
        anime_id: Number(state.activeAnimeId),
        title: state.activeAnimeData?.title || 'Anime',
        poster: state.activeAnimeData?.poster || '/favicon.svg'
      });
    }

    if (Array.isArray(state.history)) {
      state.history.slice(0, 6).forEach(h => {
        const aid = Number(h.anime_id);
        if (!candidates.some(c => c.anime_id === aid)) {
          candidates.push({
            anime_id: aid,
            title: h.title,
            poster: h.poster,
            watchedEp: Number(h.episode_number) || 1
          });
        }
      });
    }

    for (const item of candidates) {
      try {
        const res = await fetchApi(`/anime/${item.anime_id}/episodes`);
        const eps = res?.episodes;
        if (Array.isArray(eps) && eps.length > 0) {
          const maxEp = Math.max(...eps.map(e => Number(e.episode_number) || 0));
          const prevKnown = knownMap[item.anime_id] || item.watchedEp || 0;

          if (prevKnown > 0 && maxEp > prevKnown) {
            knownMap[item.anime_id] = maxEp;
            hasChanges = true;
            notifyNewEpisode({
              animeId: item.anime_id,
              animeTitle: item.title,
              episodeNumber: maxEp,
              posterUrl: item.poster
            });
          } else if (!knownMap[item.anime_id]) {
            knownMap[item.anime_id] = maxEp;
            hasChanges = true;
          }
        }
      } catch (err) {}
    }

    if (hasChanges) {
      saveKnownEpisodesMap(knownMap);
    }
  } finally {
    isCheckingNewEpisodes = false;
  }
}

function initEpisodeNotificationManager() {
  document.getElementById('btn-close-new-ep')?.addEventListener('click', () => {
    const banner = document.getElementById('kuro-new-ep-banner');
    if (banner) {
      banner.classList.remove('show');
      setTimeout(() => { banner.style.display = 'none'; }, 350);
    }
  });

  setInterval(() => {
    checkNewEpisodesForContinueWatching();
  }, 240000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkNewEpisodesForContinueWatching();
    }
  });

  setTimeout(() => {
    checkNewEpisodesForContinueWatching();
  }, 8000);
}

// ─── Anime Detail Banner Trailer ─────────────────────────────────────
function stopAnimeTrailer() {
  const banner = document.getElementById('detail-banner-root');
  const wrapper = document.getElementById('detail-trailer-wrapper');
  const iframeBox = document.getElementById('detail-trailer-iframe-box');
  const detailBody = document.querySelector('.detail-body');
  const trailerBtn = document.getElementById('detail-trailer-btn');
  const bannerTrailerBtn = document.getElementById('btn-banner-trailer');

  if (iframeBox) iframeBox.innerHTML = '';
  if (wrapper) wrapper.style.display = 'none';
  if (banner) {
    banner.classList.remove('has-trailer-active');
    const origBg = banner.dataset.bannerUrl;
    if (origBg) banner.style.backgroundImage = `url('${origBg}')`;
  }
  if (detailBody) detailBody.classList.remove('has-trailer-active');
  if (trailerBtn) {
    trailerBtn.classList.remove('active');
    trailerBtn.innerHTML = `<i data-lucide="film"></i><span>Trailer</span>`;
  }
  if (bannerTrailerBtn) bannerTrailerBtn.style.display = '';
  refreshIcons();
}

async function startAnimeTrailer(anime, triggerBtn) {
  const banner = document.getElementById('detail-banner-root');
  const wrapper = document.getElementById('detail-trailer-wrapper');
  const iframeBox = document.getElementById('detail-trailer-iframe-box');
  const detailBody = document.querySelector('.detail-body');
  const trailerBtn = document.getElementById('detail-trailer-btn');
  const bannerTrailerBtn = document.getElementById('btn-banner-trailer');

  if (!banner || !wrapper || !iframeBox) return;

  if (banner.classList.contains('has-trailer-active')) {
    stopAnimeTrailer();
    return;
  }

  let trailerId = anime?.trailer_id;
  if (!trailerId) {
    const originalTriggerHtml = triggerBtn ? triggerBtn.innerHTML : '';
    if (triggerBtn) {
      triggerBtn.innerHTML = `<span>Loading...</span>`;
      triggerBtn.disabled = true;
    }
    try {
      const res = await fetchApi(`/anime/${anime.id || anime.anime_id}/trailer`);
      if (res && res.ok && res.trailer_id) {
        trailerId = res.trailer_id;
        anime.trailer_id = trailerId;
      }
    } catch (e) {
      console.warn('Failed to fetch anime trailer:', e);
    }
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = originalTriggerHtml;
      refreshIcons();
    }
  }

  if (!trailerId) {
    showToast('Official trailer not found for this anime');
    return;
  }

  banner.classList.add('has-trailer-active');
  banner.style.backgroundImage = 'none';
  if (detailBody) detailBody.classList.add('has-trailer-active');
  if (bannerTrailerBtn) bannerTrailerBtn.style.display = 'none';
  wrapper.style.display = 'block';

  if (trailerBtn) {
    trailerBtn.classList.add('active');
    trailerBtn.innerHTML = `<i data-lucide="x"></i><span>Close Trailer</span>`;
    refreshIcons();
  }

  const originParam = typeof window !== 'undefined' && window.location?.origin
    ? `&origin=${encodeURIComponent(window.location.origin)}`
    : '';
  const iframe = document.createElement('iframe');
  iframe.className = 'detail-trailer-iframe';
  iframe.src = `https://www.youtube.com/embed/${trailerId}?autoplay=1&playsinline=1&rel=0&modestbranding=1${originParam}`;
  iframe.title = `${escapeHtmlText(anime.title || 'Anime')} Trailer`;
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  iframe.allowFullscreen = true;
  iframe.setAttribute('playsinline', '1');
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';

  iframeBox.innerHTML = '';
  iframeBox.appendChild(iframe);

  banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ─── Anime Detail View ──────────────────────────────────────────────
async function openAnimeDetail(animeIdOrSlug, autoPlayFirst = false, startEpIndex = 0, targetEpisodeNumber = null, targetTime = 0) {
  stopAnimeTrailer();
  const identKey = String(animeIdOrSlug || '').trim();
  const initialSlugCandidate = /^\d+$/.test(identKey) ? '' : identKey;
  if (/^\d+$/.test(identKey)) {
    state.activeAnimeId = Number(identKey);
  }
  if (initialSlugCandidate) {
    state.activeAnimeSlug = initialSlugCandidate;
  }
  state.isFetchingDetail = true;

  if (autoPlayFirst && activePlayerInstance && String(activePlayerInstance.animeId) !== identKey) {
    try {
      activePlayerInstance.setLoader(true, 'Summoning stream archives...');
      if (activePlayerInstance.video) activePlayerInstance.video.pause();
    } catch (e) {}
  }

  const container = document.getElementById('detail-container');
  if (!autoPlayFirst) {
    state.playerEnteredFrom = 'detail';
    if (container && (!container.querySelector('.detail-body') || (container.dataset.renderedAnimeId !== identKey && container.dataset.renderedSlug !== identKey))) {
      container.innerHTML = renderDetailSkeleton();
      refreshIcons();
      document.getElementById('detail-loading-back-btn')?.addEventListener('click', () => {
        state.isFetchingDetail = false;
        switchTab('home');
      });
    }
    showView('view-detail');
  }

  let anime = null;
  let epsData = null;
  try {
    [anime, epsData] = await Promise.all([
      fetchApi(`/anime/${encodeURIComponent(identKey)}`),
      fetchApi(`/anime/${encodeURIComponent(identKey)}/episodes`)
    ]);
  } finally {
    state.isFetchingDetail = false;
  }

  if (!anime) {
    switchTab('home');
    showToast('Could not load anime details');
    return;
  }

  const animeId = Number(anime.anime_id);
  const animeSlug = anime.slug || getAnimeSlug(anime);
  state.activeAnimeId = animeId;
  state.activeAnimeSlug = animeSlug;

  if (container) {
    container.dataset.renderedAnimeId = String(animeId);
    container.dataset.renderedSlug = animeSlug;
  }

  if (!autoPlayFirst) {
    try {
      const targetUrl = `/anime/${animeSlug}`;
      if (window.location.pathname !== targetUrl) {
        window.history.replaceState({ viewId: 'view-detail', tab: state.currentTab, animeId, slug: animeSlug }, '', targetUrl);
      }
    } catch (e) {}
  }

  state.activeAnimeData = anime;
  state.activeEpisodes = epsData?.episodes || [];

  // Update dynamic SEO title, description, canonical link, Open Graph and Schema.org (English + Romaji)
  const { eng: engTitle, romaji: romajiTitle, combined: combinedTitle } = getDualAnimeNames(anime);
  const animeTitle = engTitle;
  const hasDistinctRomaji = romajiTitle && engTitle && romajiTitle.toLowerCase() !== engTitle.toLowerCase();
  const scoreVal = anime.anilist_score ? (anime.anilist_score / 10).toFixed(1) : (anime.mal_score || 'N/A');
  const synopsisClean = (anime.synopsis || anime.al_description || '').replace(/<[^>]*>?/gm, '').trim();
  const totalEpisodeCount = epsData?.episodes?.length || anime.episode_count || anime.al_episodes || 0;
  const audioAvailText = anime.dub === true ? 'Sub & Dub' : 'Sub';
  const metaDescPrefix = `Watch ${combinedTitle} (${totalEpisodeCount || 'All'} episodes) in ${audioAvailText} free HD on KuroAnime. `;
  const metaDescRaw = metaDescPrefix + synopsisClean;
  const metaDesc = metaDescRaw.length > 160
    ? metaDescRaw.slice(0, 157) + '...'
    : (metaDescRaw || `Watch ${combinedTitle} in English Sub & Dub free on KuroAnime.`);

  // Rich Multi-Entity Schema.org Graph (BreadcrumbList + TVSeries/Movie + VideoObject + FAQPage)
  const primaryGenre = (anime.genres || '').split(/[,\s]+/).filter(Boolean)[0] || 'Anime';

  const breadcrumbListSchema = {
    "@type": "BreadcrumbList",
    "itemListElement": [
      {
        "@type": "ListItem",
        "position": 1,
        "name": "Home",
        "item": "https://kuroanime-flax.vercel.app/"
      },
      {
        "@type": "ListItem",
        "position": 2,
        "name": "Browse",
        "item": "https://kuroanime-flax.vercel.app/browse"
      },
      {
        "@type": "ListItem",
        "position": 3,
        "name": primaryGenre,
        "item": `https://kuroanime-flax.vercel.app/genre/${slugifyTitle(primaryGenre)}`
      },
      {
        "@type": "ListItem",
        "position": 4,
        "name": combinedTitle,
        "item": `https://kuroanime-flax.vercel.app/anime/${animeSlug}`
      }
    ]
  };

  const entitySchema = {
    "@type": anime.type === 'Movie' ? 'Movie' : 'TVSeries',
    "name": engTitle,
    "alternateName": hasDistinctRomaji ? romajiTitle : undefined,
    "url": `https://kuroanime-flax.vercel.app/anime/${animeSlug}`,
    "description": synopsisClean,
    "image": anime.poster || anime.banner_image,
    "datePublished": anime.season_year ? String(anime.season_year) : undefined,
    "numberOfEpisodes": totalEpisodeCount || undefined,
    "inLanguage": anime.dub === true ? ["Japanese", "English"] : ["Japanese"],
    "genre": (anime.genres || '').split(/[,\s]+/).filter(Boolean).slice(0, 8),
    "aggregateRating": scoreVal !== 'N/A' ? {
      "@type": "AggregateRating",
      "ratingValue": String(scoreVal),
      "bestRating": "10",
      "worstRating": "1"
    } : undefined
  };

  const faqSchema = {
    "@type": "FAQPage",
    "mainEntity": [
      {
        "@type": "Question",
        "name": `Where can I watch ${combinedTitle} in English Sub and Dub?`,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": `You can stream all released episodes of ${combinedTitle} in HD with Japanese audio + English subtitles and English dub on KuroAnime with fast, verified servers.`
        }
      },
      {
        "@type": "Question",
        "name": `How many episodes are there in ${combinedTitle}?`,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": `${combinedTitle} has ${totalEpisodeCount || 'multiple'} episodes available to stream on KuroAnime.`
        }
      },
      {
        "@type": "Question",
        "name": `Is ${combinedTitle} available in English Dub?`,
        "acceptedAnswer": {
          "@type": "Answer",
          "text": `${anime.dub === true ? `Yes, ${combinedTitle} is available with English Dub on KuroAnime.` : `${combinedTitle} is available with English Subtitles and multi-server playback.`}`
        }
      }
    ]
  };

  updatePageSeo({
    title: `Watch ${combinedTitle} Sub & Dub Free | KuroAnime`,
    description: metaDesc,
    image: anime.banner_image || anime.poster_large || anime.poster || 'https://kuroanime-flax.vercel.app/goku-banner.jpg',
    path: `/anime/${animeSlug}`,
    type: 'video.tv_show',
    schema: {
      "@context": "https://schema.org",
      "@graph": [breadcrumbListSchema, entitySchema, faqSchema]
    }
  });

  // Resolve user's saved watch history for this anime so resume works accurately
  const savedHist = state.history.find(h => Number(h.anime_id) === Number(animeId));
  const desiredEpNum = targetEpisodeNumber || (savedHist ? Number(savedHist.episode_number) : null);

  let resolvedEpIdx = Math.min(Math.max(0, startEpIndex || 0), Math.max(0, state.activeEpisodes.length - 1));
  if (desiredEpNum && state.activeEpisodes.length > 0) {
    const matchByNum = state.activeEpisodes.findIndex(e => Number(e.episode_number) === Number(desiredEpNum));
    if (matchByNum !== -1) {
      resolvedEpIdx = matchByNum;
    } else if (savedHist?.episode_id) {
      const matchById = state.activeEpisodes.findIndex(e => String(e.episode_id) === String(savedHist.episode_id));
      if (matchById !== -1) resolvedEpIdx = matchById;
    }
  }

  const resumeEpObj = state.activeEpisodes[resolvedEpIdx] || state.activeEpisodes[0];
  const resumeEpLabel = savedHist && resumeEpObj
    ? `Continue Ep ${resumeEpObj.episode_number}`
    : 'Start Ep 1';

  const banner = anime.banner_image || anime.poster;
  const score = anime.anilist_score ? (anime.anilist_score / 10).toFixed(1) : (anime.mal_score || 'N/A');
  const watchlisted = isWatchlisted(animeId);

  // Group episodes into chunks of 50 for big anime (e.g. Black Clover, One Piece)
  const totalEps = state.activeEpisodes.length;
  const chunks = [];
  const chunkSize = 50;
  for (let i = 0; i < totalEps; i += chunkSize) {
    chunks.push({ start: i, end: Math.min(i + chunkSize, totalEps) });
  }

  // Select the chunk containing the user's current/last-watched episode (e.g., 101-150 for Ep 105)
  const activeChunkIdx = chunks.length > 0
    ? Math.max(0, chunks.findIndex(c => resolvedEpIdx >= c.start && resolvedEpIdx < c.end))
    : 0;

  if (container) {
    container.innerHTML = `
      <div class="detail-banner" id="detail-banner-root" style="background-image: url('${banner}')" data-banner-url="${escapeHtmlText(banner)}">
        <div class="detail-banner-overlay" id="detail-banner-scrim"></div>
        <button class="detail-back-btn" id="detail-back-home-btn" aria-label="Back">
          <i data-lucide="arrow-left"></i> Back
        </button>
        <button type="button" class="btn-banner-trailer" id="btn-banner-trailer" title="Watch official trailer">
          <span class="trailer-play-icon">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
          </span>
          <span class="trailer-btn-label">Watch Trailer</span>
        </button>
        <div class="detail-trailer-wrapper" id="detail-trailer-wrapper" style="display:none;">
          <div class="detail-trailer-scrim-top"></div>
          <div class="detail-trailer-scrim-bottom"></div>
          <button type="button" class="btn-close-trailer" id="btn-close-trailer" aria-label="Close trailer and restore background image">
            <i data-lucide="x"></i>
            <span>Close Trailer</span>
          </button>
          <div class="detail-trailer-iframe-box" id="detail-trailer-iframe-box"></div>
        </div>
      </div>

      <div class="detail-body">
        <!-- Breadcrumbs (SEO & Navigation) -->
        <nav class="detail-breadcrumbs" aria-label="Breadcrumb">
          <a href="/" class="kuro-bc-link" id="bc-nav-home">Home</a>
          <span class="kuro-bc-sep">&rsaquo;</span>
          <a href="/browse" class="kuro-bc-link" id="bc-nav-browse">Browse</a>
          ${anime.genres ? `
            <span class="kuro-bc-sep">&rsaquo;</span>
            <a href="/genre/${slugifyTitle(primaryGenre)}" class="kuro-bc-link kuro-bc-genre" data-genre="${escapeHtmlText(primaryGenre)}">${escapeHtmlText(primaryGenre)}</a>
          ` : ''}
          <span class="kuro-bc-sep">&rsaquo;</span>
          <span class="kuro-bc-current" title="${escapeHtmlText(anime.title)}">${escapeHtmlText(anime.title)}</span>
        </nav>

        <div class="detail-header-card">
          <img class="detail-poster" src="${anime.poster}" alt="${anime.title} poster" onerror="this.onerror=null;this.src='/favicon.svg';this.classList.add('is-fallback')" />
          <div class="detail-info">
            <h1 class="detail-title">${escapeHtmlText(engTitle)}${hasDistinctRomaji ? ` <span class="detail-title-romaji">(${escapeHtmlText(romajiTitle)})</span>` : ''}</h1>
            <p class="detail-seo-subheading">Watch ${escapeHtmlText(combinedTitle)} Episode 1&ndash;${totalEps || '?'} Online in ${anime.dub === true ? 'English Sub &amp; Dub' : 'English Sub'} Free HD</p>
            ${anime.japanese_name && anime.japanese_name !== engTitle && anime.japanese_name !== romajiTitle ? `<div class="detail-japanese-title">${escapeHtmlText(anime.japanese_name)}</div>` : ''}
            <div class="detail-meta-row">
              <span class="badge-gold"><i data-lucide="star"></i> ${score}</span>
              ${anime.sub !== false ? '<span class="pill-sub">SUB</span>' : ''}
              ${anime.dub === true ? '<span class="pill-dub">DUB</span>' : ''}
              <span class="badge-eps">${totalEps} Episodes</span>
              <span class="badge-eps">${anime.type || 'TV'}</span>
              <span class="badge-eps">${anime.season_year || anime.premiered || ''}</span>
            </div>
            ${anime.next_airing && anime.next_airing.airing_at ? `
              <div class="airing-countdown-banner ${anime.next_airing.just_aired ? 'is-aired' : ''}" id="detail-airing-countdown" data-airing-at="${Number(anime.next_airing.airing_at)}" data-airing-ep="${Number(anime.next_airing.episode || 0)}">
                <i data-lucide="clock"></i>
                <span class="airing-countdown-text">${formatAiringCountdownText(anime.next_airing.episode, anime.next_airing.airing_at)}</span>
              </div>
            ` : ''}
          </div>
        </div>

        <div class="detail-actions-bar">
          <button class="btn-primary" style="flex: 1;" id="detail-start-watch-btn">
            <i data-lucide="play"></i> ${resumeEpLabel}
          </button>
          <button class="btn-secondary ${watchlisted ? 'active' : ''}" id="detail-bookmark-btn">
            <i data-lucide="bookmark"></i>
            <span>${watchlisted ? 'In Library' : 'Add to Library'}</span>
          </button>
          <button class="btn-secondary" id="detail-trailer-btn" title="Watch trailer">
            <i data-lucide="film"></i>
            <span>Trailer</span>
          </button>
          <button class="btn-secondary" id="detail-share-btn" title="Share anime">
            <i data-lucide="share-2"></i>
            <span>Share</span>
          </button>
        </div>

        <!-- Synopsis -->
        <div class="detail-synopsis-box">
          <strong>Synopsis:</strong><br />
          ${anime.synopsis || anime.al_description || 'No synopsis available.'}
        </div>

        <!-- Connected Seasons & Sequels -->
        ${anime.seasons?.length ? `
          <div class="seasons-block">
            <div class="section-label-row">
              <span class="section-label"><i data-lucide="layers"></i> Seasons & Sequels (${anime.seasons.length})</span>
            </div>
            <div class="seasons-track">
              ${anime.seasons.map(s => `
                <div class="season-card ${s.is_current ? 'active' : ''}" data-season-id="${s.season_anime_id}">
                  <img class="season-card-img" src="${s.season_poster || anime.poster}" alt="${s.season_name}" />
                  <div class="season-card-title">${s.season_name}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- Episodes Grid -->
        <div class="episodes-section">
          <div class="section-label-row" style="display: flex; justify-content: space-between; align-items: center;">
            <span class="section-label"><i data-lucide="play"></i> Episodes (${totalEps})</span>
          </div>

          ${chunks.length > 1 ? `
            <div class="episodes-range-tabs" id="ep-range-tabs">
              ${chunks.map((c, idx) => `
                <button class="range-tab-btn ${idx === activeChunkIdx ? 'active' : ''}" data-start="${c.start}" data-end="${c.end}">
                  ${c.start + 1} - ${c.end}
                </button>
              `).join('')}
            </div>
          ` : ''}

          <div class="episodes-list-grid" id="episodes-grid-list">
            <!-- Injected below -->
          </div>
        </div>

        <!-- Discussion Section (Below Episodes) -->
        <section class="kuro-discussion-section" id="detail-discussion-section"></section>

        <!-- SEO Streaming Guide & FAQ Section -->
        <section class="kuro-faq-section" aria-label="Streaming Guide and FAQs">
          <div class="section-label-row">
            <span class="section-label"><i data-lucide="info"></i> Streaming Guide &amp; FAQs</span>
          </div>
          <div class="kuro-faq-grid">
            <details class="kuro-faq-item" open>
              <summary class="kuro-faq-summary">
                <span>Where can I watch ${escapeHtmlText(anime.title)} in English Sub &amp; Dub?</span>
                <i data-lucide="chevron-down" class="kuro-faq-chevron"></i>
              </summary>
              <div class="kuro-faq-body">
                You can stream all released episodes of ${escapeHtmlText(anime.title)} in 1080p/720p HD on KuroAnime with fast multi-server playback. Enjoy Japanese audio with synchronized English subtitles or full English Dub where available.
              </div>
            </details>
            <details class="kuro-faq-item">
              <summary class="kuro-faq-summary">
                <span>How many episodes are available for ${escapeHtmlText(anime.title)}?</span>
                <i data-lucide="chevron-down" class="kuro-faq-chevron"></i>
              </summary>
              <div class="kuro-faq-body">
                ${escapeHtmlText(anime.title)} features ${totalEps || 'multiple'} episodes available to stream. Use the episode selector above to browse and watch any episode.
              </div>
            </details>
            <details class="kuro-faq-item">
              <summary class="kuro-faq-summary">
                <span>Is ${escapeHtmlText(anime.title)} free to watch on KuroAnime?</span>
                <i data-lucide="chevron-down" class="kuro-faq-chevron"></i>
              </summary>
              <div class="kuro-faq-body">
                Yes. KuroAnime provides free multi-server playback without subscription paywalls. Bookmark any series to your Watchlist to keep your place across sessions.
              </div>
            </details>
          </div>
        </section>
      </div>
    `;

    // Render the episode chunk containing the user's current/last-watched episode
    const initialChunk = chunks[activeChunkIdx] || { start: 0, end: totalEps };
    renderEpisodeChunk(initialChunk.start, initialChunk.end);
    mountDiscussionSection('detail-discussion-section', anime, resumeEpObj?.episode_number || 1, 'all');

    // Events
    // Breadcrumb Navigation Handlers
    document.getElementById('bc-nav-home')?.addEventListener('click', (e) => {
      e.preventDefault();
      switchTab('home');
    });
    document.getElementById('bc-nav-browse')?.addEventListener('click', (e) => {
      e.preventDefault();
      switchTab('browse');
    });
    document.querySelectorAll('.kuro-bc-genre').forEach(gLink => {
      gLink.addEventListener('click', (e) => {
        e.preventDefault();
        const gName = gLink.dataset.genre;
        if (gName) {
          state.browseGenre = gName;
          switchTab('browse');
          const chip = document.querySelector(`.chip-btn[data-genre="${gName}"]`);
          if (chip) chip.click();
        }
      });
    });

    const triggerTrailer = (triggerBtn) => {
      startAnimeTrailer(anime, triggerBtn);
    };

    document.getElementById('btn-banner-trailer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerTrailer(e.currentTarget);
    });

    document.getElementById('detail-trailer-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerTrailer(e.currentTarget);
    });

    document.getElementById('btn-close-trailer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stopAnimeTrailer();
    });

    document.getElementById('detail-back-home-btn')?.addEventListener('click', () => {
      stopAnimeTrailer();
      switchTab(state.currentTab || 'home');
    });

    document.getElementById('detail-start-watch-btn')?.addEventListener('click', () => {
      stopAnimeTrailer();
      if (state.activeEpisodes.length > 0) {
        const latestHist = state.history.find(h => Number(h.anime_id) === Number(animeId));
        let targetIdx = resolvedEpIdx;
        if (latestHist) {
          const foundIdx = state.activeEpisodes.findIndex(e => Number(e.episode_number) === Number(latestHist.episode_number));
          if (foundIdx !== -1) targetIdx = foundIdx;
        }
        state.playerEnteredFrom = 'detail';
        openWatchPlayer(targetIdx);
      }
    });

    const bookmarkBtn = document.getElementById('detail-bookmark-btn');
    bookmarkBtn?.addEventListener('click', () => {
      toggleWatchlist(anime);
      const nowSaved = isWatchlisted(animeId);
      bookmarkBtn.classList.toggle('active', nowSaved);
      bookmarkBtn.innerHTML = `<i data-lucide="bookmark"></i><span>${nowSaved ? 'In Library' : 'Add to Library'}</span>`;
      refreshIcons();
    });

    document.getElementById('detail-share-btn')?.addEventListener('click', async (e) => {
      const shareBtn = e.currentTarget;
      const originalHtml = shareBtn ? shareBtn.innerHTML : '';
      if (shareBtn) {
        shareBtn.innerHTML = '<i data-lucide="check"></i> <span>Copied</span>';
        refreshIcons();
        setTimeout(() => {
          if (shareBtn) {
            shareBtn.innerHTML = originalHtml;
            refreshIcons();
          }
        }, 2000);
      }
      openShareModal({
        anime,
        episode: null,
        currentTime: 0,
        autoCopy: true
      });
    });

    // Season switcher cards
    container.querySelectorAll('.season-card').forEach(sc => {
      sc.addEventListener('click', () => {
        stopAnimeTrailer();
        const targetId = Number(sc.dataset.seasonId);
        if (targetId && targetId !== animeId) {
          openAnimeDetail(targetId);
        }
      });
    });

    // Chunk tab switcher
    container.querySelectorAll('.range-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        container.querySelectorAll('.range-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        renderEpisodeChunk(Number(btn.dataset.start), Number(btn.dataset.end));
      });
    });
  }

  if (autoPlayFirst && state.activeEpisodes.length > 0) {
    openWatchPlayer(resolvedEpIdx, targetTime);
    return;
  }

  refreshIcons();
}

function renderEpisodeChunk(start, end) {
  const grid = document.getElementById('episodes-grid-list');
  if (!grid) return;
  const slice = state.activeEpisodes.slice(start, end);
  const savedHist = state.history.find(h => Number(h.anime_id) === Number(state.activeAnimeId));
  const watchedEpNum = savedHist ? Number(savedHist.episode_number) : null;

  grid.innerHTML = slice.map((ep, idx) => {
    const globalIdx = start + idx;
    const isCurrentWatched = watchedEpNum !== null && Number(ep.episode_number) === watchedEpNum;
    return `
      <button class="episode-btn ${isCurrentWatched ? 'active' : ''}" data-idx="${globalIdx}">
        <span class="ep-num">${ep.episode_number}</span>
        <div class="ep-flags">
          ${ep.sub ? '<span class="ep-flag-sub">S</span>' : ''}
          ${ep.dub ? '<span class="ep-flag-dub">D</span>' : ''}
        </div>
      </button>
    `;
  }).join('');

  grid.querySelectorAll('.episode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.playerEnteredFrom = 'detail';
      openWatchPlayer(Number(btn.dataset.idx));
    });
  });
}

function updateWatchSeoMetadata(anime, ep, epDisplayNum) {
  const { combined } = getDualAnimeNames(anime);
  const slug = anime.slug || getAnimeSlug(anime);
  const audioText = anime.dub === true ? 'English Sub & Dub' : 'English Sub';
  const epTitlePart = ep?.title ? `: ${ep.title}` : '';
  const watchPath = `/watch/${slug}?ep=${epDisplayNum}`;
  const title = `Watch ${combined} Episode ${epDisplayNum} (${audioText}) | KuroAnime`;
  const desc = `Stream ${combined} Episode ${epDisplayNum}${epTitlePart} online free in 1080p HD with ${audioText} on KuroAnime.`;

  const videoObjectSchema = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "name": `${combined} - Episode ${epDisplayNum}${epTitlePart}`,
    "description": desc,
    "thumbnailUrl": anime.poster || anime.banner_image || 'https://kuroanime-flax.vercel.app/goku-banner.jpg',
    "uploadDate": (anime.enriched_at || anime.scraped_at || new Date().toISOString()).slice(0, 10),
    "contentUrl": `https://kuroanime-flax.vercel.app${watchPath}`,
    "embedUrl": `https://kuroanime-flax.vercel.app${watchPath}`,
    "partOfSeries": {
      "@type": "TVSeries",
      "name": combined,
      "url": `https://kuroanime-flax.vercel.app/anime/${slug}`
    }
  };

  updatePageSeo({
    title,
    description: desc,
    image: anime.banner_image || anime.poster_large || anime.poster || 'https://kuroanime-flax.vercel.app/goku-banner.jpg',
    path: watchPath,
    type: 'video.episode',
    schema: videoObjectSchema
  });
}

// ─── Watch Player View ──────────────────────────────────────────────
async function openWatchPlayer(episodeIndex, targetTime = 0) {
  stopAnimeTrailer();
  state.targetSeekTime = targetTime;
  state.activeEpisodeIndex = episodeIndex;
  const anime = state.activeAnimeData;
  const ep = state.activeEpisodes[episodeIndex];
  if (!anime || !ep) return;

  state.activeAnimeSlug = anime.slug || getAnimeSlug(anime);
  showView('view-watch');
  saveHistory(anime, ep);

  const container = document.getElementById('player-page-container');
  if (!container) return;

  const frameContainer = document.getElementById('video-frame-container');

  // If the player is already mounted and active FOR THIS SAME ANIME:
  // Seamlessly transition in-place without wiping container.innerHTML
  // This preserves Fullscreen mode & Landscape orientation on mobile!
  const isSameAnime = activePlayerInstance &&
                      Number(activePlayerInstance.animeId) === Number(anime.anime_id) &&
                      Number(container.dataset.renderedAnimeId) === Number(anime.anime_id);

  if (frameContainer && isSameAnime && !activePlayerInstance.isDestroyed) {
    // 0. Update Anime Title in header & document title
    const animeTitleEl = container.querySelector('.player-anime-title');
    if (animeTitleEl) {
      animeTitleEl.textContent = anime.title_english || anime.title || '';
    }
    const epDisplayNum = ep.episode_number || (episodeIndex + 1);
    updateWatchSeoMetadata(anime, ep, epDisplayNum);

    // 1. Update Episode Title in header
    const epTitleEl = container.querySelector('.player-ep-title');
    if (epTitleEl) {
      epTitleEl.textContent = `Episode ${ep.episode_number}${ep.title ? `: ${ep.title}` : ''}`;
    }

    // 2. Update Prev / Next buttons state outside player
    const prevBtn = document.getElementById('player-prev-ep-btn');
    if (prevBtn) {
      prevBtn.disabled = episodeIndex <= 0;
      prevBtn.style.opacity = episodeIndex <= 0 ? '0.4' : '1';
    }
    const nextBtn = document.getElementById('player-next-ep-btn');
    if (nextBtn) {
      nextBtn.disabled = episodeIndex >= state.activeEpisodes.length - 1;
      nextBtn.style.opacity = episodeIndex >= state.activeEpisodes.length - 1 ? '0.4' : '1';
    }

    // 3. Update Drawer active episode button highlight
    container.querySelectorAll('#player-episodes-drawer .episode-btn').forEach((btn, idx) => {
      btn.classList.toggle('active', idx === episodeIndex);
    });

    // 3b. Refresh Episode Discussion section for the newly selected episode
    mountDiscussionSection('player-discussion-section', anime, ep.episode_number || (episodeIndex + 1), 'episode');

    // 4. Show smooth loading overlay inside player while fetching new streams
    activePlayerInstance.setLoader(true, `Loading Episode ${ep.episode_number}...`);

    // 5. Fetch streams for the new episode (instant if prefetched)
    const streamsData = await fetchEpisodeStreamsCached(ep.episode_id, anime.anime_id);
    state.currentStreams = streamsData || { sub: [], dub: [] };
    state.activeServerIndex = 0;

    renderServerChips();

    // 6. Resolve selected server
    let list = state.currentStreams[state.activeAudioType] || [];
    if (!list.length) {
      const fallbackType = state.activeAudioType === 'sub' ? 'dub' : 'sub';
      if ((state.currentStreams[fallbackType] || []).length > 0) {
        state.activeAudioType = fallbackType;
        list = state.currentStreams[fallbackType];
      }
    }
    syncAudioLanguageUI(state.activeAudioType);
    renderServerChips();

    const server = list[state.activeServerIndex];
    if (server && server.embed_url) {
      await activePlayerInstance.updateEpisode({
        embedUrl: server.embed_url,
        animeTitle: anime.title || anime.title_english || 'Anime',
        animeId: anime.anime_id,
        episodeNumber: ep.episode_number || (episodeIndex + 1),
        episodeTitle: ep.title || '',
        episodeId: ep.episode_id || '',
        hasNextEp: episodeIndex < state.activeEpisodes.length - 1,
        hasPrevEp: episodeIndex > 0,
        audioType: state.activeAudioType,
        hasSub: (state.currentStreams.sub || []).length > 0,
        hasDub: (state.currentStreams.dub || []).length > 0,
      });
    } else {
      loadStreamIntoPlayer(targetTime);
    }

    refreshIcons();
    return;
  }

  // Switching to a DIFFERENT anime: teardown old player & rebuild complete watch container
  if (activePlayerInstance) {
    try { activePlayerInstance.destroy(); } catch (e) {}
    activePlayerInstance = null;
  }
  container.dataset.renderedAnimeId = String(anime.anime_id);
  const epDisplayNum = ep.episode_number || (episodeIndex + 1);
  updateWatchSeoMetadata(anime, ep, epDisplayNum);

  container.innerHTML = `
    <div class="player-header">
      <button class="detail-back-btn" id="player-back-detail-btn" style="position:static">
        <i data-lucide="arrow-left"></i>
      </button>
      <div class="player-title-box">
        <div class="player-anime-title">${anime.title}</div>
        <div class="player-ep-title">Episode ${ep.episode_number}${ep.title ? `: ${ep.title}` : ''}</div>
      </div>
      <div class="player-header-actions" style="display:flex;align-items:center;gap:8px;">
        <button class="header-icon-btn" id="player-share-btn" aria-label="Share episode with timestamp" title="Share anime or episode with timestamp">
          <i data-lucide="share-2"></i>
        </button>
        <button class="header-icon-btn ${isWatchlisted(anime.anime_id) ? 'active' : ''}" id="player-bookmark-btn" aria-label="${isWatchlisted(anime.anime_id) ? 'In Library' : 'Add to Library'}" title="${isWatchlisted(anime.anime_id) ? 'In Library' : 'Add to Library'}">
          <i data-lucide="bookmark"></i>
        </button>
      </div>
    </div>

    <!-- Video Container -->
    <div class="video-frame-wrapper" id="video-frame-container">
      ${renderPlayerFrameSkeleton()}
    </div>

    <!-- Controls Panel -->
    <div class="player-controls-panel">
      <div class="player-settings-grid">
        <!-- Audio Selection -->
        <div class="player-control-group">
          <div class="server-section-label">Audio Language</div>
          <div class="audio-toggle-bar">
            <button class="audio-toggle-btn ${state.activeAudioType === 'sub' ? 'active' : ''}" id="btn-audio-sub">
              <span class="ctrl-main-label">SUB</span>
              <span class="ctrl-sub-label">Japanese</span>
            </button>
            <button class="audio-toggle-btn ${state.activeAudioType === 'dub' ? 'active' : ''}" id="btn-audio-dub">
              <span class="ctrl-main-label">DUB</span>
              <span class="ctrl-sub-label">English</span>
            </button>
          </div>
        </div>

        <!-- Server Chips -->
        <div class="player-control-group">
          <div class="server-section-label">Stream Server</div>
          <div class="server-chips-row" id="player-server-chips">
            <!-- Injected below -->
          </div>
        </div>
      </div>

      <!-- Previous / Next / Download Controls -->
      <div class="ep-nav-buttons-row">
        <button class="ep-nav-btn" id="player-prev-ep-btn" ${episodeIndex <= 0 ? 'disabled style="opacity:0.4"' : ''}>
          <span>Prev</span>
        </button>
        <button class="ep-nav-btn ep-nav-btn-download" id="player-download-ep-btn">
          <span>Download</span>
        </button>
        <button class="ep-nav-btn" id="player-reload-btn">
          <span>Reload</span>
        </button>
        <button class="ep-nav-btn" id="player-next-ep-btn" ${episodeIndex >= state.activeEpisodes.length - 1 ? 'disabled style="opacity:0.4"' : ''}>
          <span>Next</span>
        </button>
      </div>
    </div>

    <!-- Related Seasons (if multi-season anime) -->
    ${anime.seasons?.length > 1 ? `
      <div style="padding: 12px 16px 0;">
        <div class="server-section-label">Related Seasons & Sequels</div>
        <div class="seasons-track">
          ${anime.seasons.map(s => `
            <div class="season-card ${s.is_current ? 'active' : ''}" data-player-season-id="${s.season_anime_id}">
              <img class="season-card-img" src="${s.season_poster || anime.poster}" alt="${s.season_name}" />
              <div class="season-card-title">${s.season_name}</div>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <!-- Episode Drawer -->
    <div style="padding: 16px;">
      <div class="section-label-row">
        <span class="section-label">All Episodes (${state.activeEpisodes.length})</span>
      </div>
      <div class="episodes-list-grid" id="player-episodes-drawer">
        ${state.activeEpisodes.map((e, idx) => `
          <button class="episode-btn ${idx === episodeIndex ? 'active' : ''}" data-idx="${idx}">
            <span class="ep-num">${e.episode_number}</span>
          </button>
        `).join('')}
      </div>
    </div>

    <!-- Episode Discussion Section (Below Episode Count) -->
    <section class="kuro-discussion-section" id="player-discussion-section"></section>
  `;

  mountDiscussionSection('player-discussion-section', anime, ep.episode_number || (episodeIndex + 1), 'episode');

  // Attach Player Events
  document.getElementById('player-back-detail-btn')?.addEventListener('click', () => {
    const detailReady = document.querySelector('#detail-container .detail-body');
    if (state.playerEnteredFrom === 'home' || !detailReady) {
      switchTab('home');
    } else {
      showView('view-detail');
    }
  });

  const playerBookmarkBtn = document.getElementById('player-bookmark-btn');
  playerBookmarkBtn?.addEventListener('click', () => {
    toggleWatchlist(anime);
    const nowSaved = isWatchlisted(anime.anime_id);
    playerBookmarkBtn.classList.toggle('active', nowSaved);
    playerBookmarkBtn.setAttribute('aria-label', nowSaved ? 'In Library' : 'Add to Library');
    playerBookmarkBtn.setAttribute('title', nowSaved ? 'In Library' : 'Add to Library');
    playerBookmarkBtn.innerHTML = `<i data-lucide="bookmark"></i>`;
    refreshIcons();
  });

  document.getElementById('player-share-btn')?.addEventListener('click', (e) => {
    const shareBtn = e.currentTarget;
    const originalHtml = shareBtn ? shareBtn.innerHTML : '';
    if (shareBtn) {
      shareBtn.innerHTML = '<i data-lucide="check"></i> <span>Copied</span>';
      refreshIcons();
      setTimeout(() => {
        if (shareBtn) {
          shareBtn.innerHTML = originalHtml;
          refreshIcons();
        }
      }, 2000);
    }
    const curTime = activePlayerInstance?.getCurrentTime ? activePlayerInstance.getCurrentTime() : 0;
    openShareModal({
      anime: state.activeAnimeData || anime,
      episode: state.activeEpisodes[state.activeEpisodeIndex] || ep,
      currentTime: curTime,
      autoCopy: true
    });
  });

  document.getElementById('player-prev-ep-btn')?.addEventListener('click', () => {
    if (state.activeEpisodeIndex > 0) openWatchPlayer(state.activeEpisodeIndex - 1);
  });

  document.getElementById('player-next-ep-btn')?.addEventListener('click', () => {
    if (state.activeEpisodeIndex < state.activeEpisodes.length - 1) openWatchPlayer(state.activeEpisodeIndex + 1);
  });

  document.getElementById('player-reload-btn')?.addEventListener('click', () => {
    loadStreamIntoPlayer();
  });

  document.getElementById('player-download-ep-btn')?.addEventListener('click', () => {
    const dlModal = document.getElementById('nf-download-modal');
    if (dlModal) {
      dlModal.classList.add('open');
    } else {
      showToast('Stream is still loading...');
    }
  });

  document.getElementById('btn-audio-sub')?.addEventListener('click', () => {
    if ((state.currentStreams?.sub || []).length === 0) {
      showToast('No SUB stream available for this episode');
      return;
    }
    state.activeAudioType = 'sub';
    state.activeServerIndex = 0;
    syncAudioLanguageUI('sub');
    renderServerChips();
    loadStreamIntoPlayer();
  });

  document.getElementById('btn-audio-dub')?.addEventListener('click', () => {
    if ((state.currentStreams?.dub || []).length === 0) {
      showToast('No DUB stream available for this episode');
      return;
    }
    state.activeAudioType = 'dub';
    state.activeServerIndex = 0;
    syncAudioLanguageUI('dub');
    renderServerChips();
    loadStreamIntoPlayer();
  });

  container.querySelectorAll('#player-episodes-drawer .episode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      openWatchPlayer(Number(btn.dataset.idx));
    });
  });

  container.querySelectorAll('[data-player-season-id]').forEach(sc => {
    sc.addEventListener('click', () => {
      const targetId = Number(sc.dataset.playerSeasonId);
      if (targetId && targetId !== anime.anime_id) {
        openAnimeDetail(targetId, true);
      }
    });
  });

  // Fetch streams for this episode (instant if prefetched)
  const streamsData = await fetchEpisodeStreamsCached(ep.episode_id, anime.anime_id);
  state.currentStreams = streamsData || { sub: [], dub: [] };
  state.failedServerUrls = new Set();
  state.activeServerIndex = 0;

  syncAudioLanguageUI(state.activeAudioType);
  renderServerChips();
  loadStreamIntoPlayer();
  refreshIcons();
}

function syncAudioLanguageUI(type) {
  const current = type || state.activeAudioType || 'sub';
  state.activeAudioType = current;

  const hasSub = (state.currentStreams?.sub || []).length > 0;
  const hasDub = (state.currentStreams?.dub || []).length > 0;

  // 1. Sync Frontend Page Buttons under "Audio Language"
  const subBtn = document.getElementById('btn-audio-sub');
  const dubBtn = document.getElementById('btn-audio-dub');
  if (subBtn) {
    subBtn.classList.toggle('active', current === 'sub');
    subBtn.disabled = !hasSub;
    subBtn.style.opacity = hasSub ? '1' : '0.45';
    subBtn.style.cursor = hasSub ? 'pointer' : 'not-allowed';
  }
  if (dubBtn) {
    dubBtn.classList.toggle('active', current === 'dub');
    dubBtn.disabled = !hasDub;
    dubBtn.style.opacity = hasDub ? '1' : '0.45';
    dubBtn.style.cursor = hasDub ? 'pointer' : 'not-allowed';
  }

  // 2. Sync Video Player Internal Pills
  if (activePlayerInstance && !activePlayerInstance.isDestroyed) {
    activePlayerInstance.audioType = current;
    activePlayerInstance.hasSub = hasSub;
    activePlayerInstance.hasDub = hasDub;
    if (typeof activePlayerInstance.updateAudioUI === 'function') {
      activePlayerInstance.updateAudioUI();
    }
  }
}

// ─── Smart Server Health Tracking & Failover ────────────────────────
const SERVER_HEALTH_KEY = 'kuro_server_health_v1';
const SERVER_COOLDOWN_MS = 3 * 60 * 1000; // 3-minute cooldown after consecutive failures

function _loadServerHealth() {
  try {
    return JSON.parse(localStorage.getItem(SERVER_HEALTH_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function _saveServerHealth(map) {
  try {
    localStorage.setItem(SERVER_HEALTH_KEY, JSON.stringify(map));
  } catch {}
}

function recordServerHealth(serverName, ok, loadMs = 0) {
  if (!serverName) return;
  const key = String(serverName).trim();
  const map = _loadServerHealth();
  const cur = map[key] || { ok: 0, fail: 0, streakFail: 0, avgMs: 0, lastOkAt: 0, lastFailAt: 0, cooldownUntil: 0 };
  const now = Date.now();
  if (ok) {
    cur.ok += 1;
    cur.streakFail = 0;
    cur.lastOkAt = now;
    cur.cooldownUntil = 0;
    if (loadMs > 0) {
      cur.avgMs = cur.avgMs ? Math.round(cur.avgMs * 0.7 + loadMs * 0.3) : Math.round(loadMs);
    }
  } else {
    cur.fail += 1;
    cur.streakFail = (cur.streakFail || 0) + 1;
    cur.lastFailAt = now;
    if (cur.streakFail >= 2) {
      cur.cooldownUntil = now + SERVER_COOLDOWN_MS;
    }
  }
  map[key] = cur;
  _saveServerHealth(map);
}

function getServerHealthInfo(serverName) {
  if (!serverName) return { status: 'unknown', label: 'Untested', avgMs: 0 };
  const rec = _loadServerHealth()[String(serverName).trim()];
  if (!rec) return { status: 'unknown', label: 'Ready', avgMs: 0 };
  const now = Date.now();
  if (rec.cooldownUntil && rec.cooldownUntil > now) {
    const leftSec = Math.ceil((rec.cooldownUntil - now) / 1000);
    return { status: 'degraded', label: `Degraded (cooldown ${leftSec}s)`, avgMs: rec.avgMs || 0 };
  }
  if (rec.ok > 0 && rec.streakFail === 0) {
    const speedTxt = rec.avgMs ? ` • ~${rec.avgMs}ms` : '';
    return { status: 'healthy', label: `Healthy${speedTxt}`, avgMs: rec.avgMs || 0 };
  }
  if (rec.streakFail > 0) {
    return { status: 'warn', label: 'Recent error — auto-failover ready', avgMs: rec.avgMs || 0 };
  }
  return { status: 'unknown', label: 'Ready', avgMs: 0 };
}

function pickBestServerIndex(list, failedSet = new Set()) {
  if (!Array.isArray(list) || !list.length) return -1;
  const now = Date.now();
  const healthMap = _loadServerHealth();
  let bestIdx = -1;
  let bestScore = -1e9;
  list.forEach((s, idx) => {
    if (!s?.embed_url || failedSet.has(s.embed_url)) return;
    const name = String(s.server_name || '').trim();
    const rec = healthMap[name];
    let score = 0;
    if (state.preferredServerName && name === state.preferredServerName) score += 25;
    if (rec) {
      if (rec.cooldownUntil && rec.cooldownUntil > now) score -= 100;
      else if (rec.streakFail > 0) score -= 30 * rec.streakFail;
      if (rec.ok > 0 && rec.streakFail === 0) score += 15;
      if (rec.avgMs > 0) score -= Math.min(10, rec.avgMs / 500);
    }
    // Slight deterministic tiebreaker toward original order (ZokoAnime -> Munib -> Haseeb)
    score -= idx * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function renderServerChips() {
  const chipsContainer = document.getElementById('player-server-chips');
  if (!chipsContainer) return;
  const list = state.currentStreams[state.activeAudioType] || [];

  if (!list.length) {
    chipsContainer.innerHTML = `<span style="color:var(--text-muted);font-size:0.8rem">No ${state.activeAudioType.toUpperCase()} streams available. Try switching audio language.</span>`;
    return;
  }

  if (state.preferredServerName) {
    const prefIdx = list.findIndex(s => s.server_name === state.preferredServerName);
    const prefInfo = prefIdx !== -1 ? getServerHealthInfo(list[prefIdx].server_name) : null;
    if (prefIdx !== -1 && prefInfo?.status !== 'degraded') {
      state.activeServerIndex = prefIdx;
    } else if (prefInfo?.status === 'degraded') {
      const smartIdx = pickBestServerIndex(list, state.failedServerUrls || new Set());
      if (smartIdx !== -1) state.activeServerIndex = smartIdx;
    }
  }

  if (state.activeServerIndex >= list.length) {
    state.activeServerIndex = 0;
  }

  chipsContainer.innerHTML = list.map((s, idx) => {
    const hInfo = getServerHealthInfo(s.server_name);
    const dotCls = hInfo.status === 'healthy' ? 'is-healthy' : (hInfo.status === 'degraded' ? 'is-degraded' : (hInfo.status === 'warn' ? 'is-warn' : ''));
    const titleAttr = `${s.server_name || 'Server'} — ${hInfo.label}`;
    return `
    <button class="server-chip ${idx === state.activeServerIndex ? 'active' : ''}" data-sidx="${idx}" data-server="${(s.server_name || '').toLowerCase().replace(/\s+/g, '-')}" title="${escapeHtmlText(titleAttr)}">
      <span class="server-chip-dot ${dotCls}"></span>
      <span class="server-chip-name">${s.server_name || 'Server ' + (idx + 1)}</span>
    </button>`;
  }).join('');

  chipsContainer.querySelectorAll('.server-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.sidx);
      state.activeServerIndex = idx;
      if (list[idx]?.server_name) {
        state.preferredServerName = list[idx].server_name;
      }
      chipsContainer.querySelectorAll('.server-chip').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      loadStreamIntoPlayer();
    });
  });

  refreshIcons();
}

function loadStreamIntoPlayer(targetTime = 0) {
  const frameContainer = document.getElementById('video-frame-container');
  if (!frameContainer) return;

  let list = state.currentStreams[state.activeAudioType] || [];
  if (!list.length) {
    const fallbackType = state.activeAudioType === 'sub' ? 'dub' : 'sub';
    if ((state.currentStreams[fallbackType] || []).length > 0) {
      state.activeAudioType = fallbackType;
      list = state.currentStreams[fallbackType];
    }
  }
  syncAudioLanguageUI(state.activeAudioType);

  const server = list[state.activeServerIndex];

  if (!server || !server.embed_url) {
    stopVideoPlayback();
    frameContainer.innerHTML = `
      <div class="empty-state" style="padding: 60px 16px;">
        <i data-lucide="film" class="empty-state-icon"></i><br/>
        No active stream URL found on this server.<br/>
        <span style="font-size:0.8rem;color:var(--text-muted)">Please switch server or audio language.</span>
      </div>
    `;
    refreshIcons();
    return;
  }

  const anime = state.activeAnimeData || {};
  const ep = state.activeEpisodes[state.activeEpisodeIndex] || {};

  // If player already mounted FOR THE SAME ANIME, update stream in-place (keeps fullscreen & landscape!)
  const isSameAnime = activePlayerInstance &&
                      Number(activePlayerInstance.animeId) === Number(anime.anime_id);
  if (isSameAnime && !activePlayerInstance.isDestroyed && activePlayerInstance.root) {
    activePlayerInstance.updateEpisode({
      embedUrl: server.embed_url,
      animeTitle: anime.title || anime.title_english || 'Anime',
      animeId: anime.anime_id,
      episodeNumber: ep.episode_number || (state.activeEpisodeIndex + 1),
      episodeTitle: ep.title || '',
      episodeId: ep.episode_id || '',
      audioType: state.activeAudioType,
      hasSub: (state.currentStreams.sub || []).length > 0,
      hasDub: (state.currentStreams.dub || []).length > 0,
      hasNextEp: state.activeEpisodeIndex < state.activeEpisodes.length - 1,
      hasPrevEp: state.activeEpisodeIndex > 0,
      initialTime: targetTime > 0 ? targetTime : undefined,
    });
    if (targetTime > 0 && activePlayerInstance.video) {
      activePlayerInstance.seekTo(targetTime);
    }
    refreshIcons();
    return;
  }

  if (activePlayerInstance) {
    try { activePlayerInstance.destroy(); } catch (e) {}
    activePlayerInstance = null;
  }

  activePlayerInstance = new NetflixPlayer({
    container: frameContainer,
    apiBase: API_BASE,
    embedUrl: server.embed_url,
    animeTitle: anime.title || 'Anime',
    animeId: anime.anime_id,
    episodeNumber: ep.episode_number || (state.activeEpisodeIndex + 1),
    episodeTitle: ep.title || '',
    episodeId: ep.episode_id || '',
    audioType: state.activeAudioType,
    hasSub: (state.currentStreams.sub || []).length > 0,
    hasDub: (state.currentStreams.dub || []).length > 0,
    hasNextEp: state.activeEpisodeIndex < state.activeEpisodes.length - 1,
    hasPrevEp: state.activeEpisodeIndex > 0,
    poster: anime.banner_image || anime.poster_large || anime.poster || '',
    initialTime: targetTime > 0 ? targetTime : (state.targetSeekTime || 0),
    onShare: (p) => {
      openShareModal({
        anime: state.activeAnimeData || anime,
        episode: state.activeEpisodes[state.activeEpisodeIndex] || {
          episode_number: p.episodeNumber,
          title: p.episodeTitle
        },
        currentTime: p.currentTime,
        autoCopy: true
      });
    },
    onProgress: (p) => {
      const curAnime = state.activeAnimeData || anime;
      const curEp = state.activeEpisodes[state.activeEpisodeIndex] || {
        episode_number: p.episodeNumber || ep.episode_number || (state.activeEpisodeIndex + 1),
        episode_id: p.episodeId || ep.episode_id || '',
        title: p.episodeTitle || ep.title || ''
      };
      saveHistory(curAnime, curEp, p.currentTime, p.duration, p.completed);
      KuroDynamicIsland.syncPlayback({
        animeId: curAnime.anime_id,
        title: curAnime.title_english || curAnime.title,
        episodeNumber: curEp.episode_number,
        currentTime: p.currentTime,
        duration: p.duration,
        paused: Boolean(activePlayerInstance?.video?.paused)
      });
    },
    onNextEpisode: () => {
      if (state.activeEpisodeIndex < state.activeEpisodes.length - 1) {
        openWatchPlayer(state.activeEpisodeIndex + 1);
      }
    },
    onPrevEpisode: () => {
      if (state.activeEpisodeIndex > 0) {
        openWatchPlayer(state.activeEpisodeIndex - 1);
      }
    },
    onSwitchAudio: (targetAudio) => {
      if ((state.currentStreams?.[targetAudio] || []).length > 0) {
        state.activeAudioType = targetAudio;
        state.activeServerIndex = 0;
        syncAudioLanguageUI(targetAudio);
        renderServerChips();
        loadStreamIntoPlayer();
        showToast(`Switched to ${targetAudio.toUpperCase()} audio`);
      } else {
        syncAudioLanguageUI(state.activeAudioType);
        showToast(`No ${targetAudio.toUpperCase()} stream available for this episode`);
      }
    },
    onPrefetchNext: () => prefetchNextEpisodeStream(),
    onStreamHealth: ({ embedUrl, ok, loadMs }) => {
      const list = state.currentStreams?.[state.activeAudioType] || [];
      const srv = list.find(s => s?.embed_url === embedUrl) || list[state.activeServerIndex];
      if (srv?.server_name) {
        recordServerHealth(srv.server_name, Boolean(ok), loadMs || 0);
        renderServerChips();
      }
    },
    onServerFallback: (failedUrl, resumeTime = 0) => {
      const list = state.currentStreams?.[state.activeAudioType] || [];
      if (!state.failedServerUrls) state.failedServerUrls = new Set();
      if (failedUrl) state.failedServerUrls.add(failedUrl);
      const prevSrv = list.find(s => s?.embed_url === failedUrl) || list[state.activeServerIndex];
      if (prevSrv?.server_name) recordServerHealth(prevSrv.server_name, false);
      const nextIdx = pickBestServerIndex(list, state.failedServerUrls);
      if (nextIdx === -1) return false;
      state.activeServerIndex = nextIdx;
      renderServerChips();
      const nextSrv = list[nextIdx];
      showToast(`${prevSrv?.server_name || 'Primary server'} unavailable — auto-switched to ${nextSrv?.server_name || 'backup server'}`);
      loadStreamIntoPlayer(resumeTime || 0);
      return true;
    },
    onBack: () => {
      const detailReady = document.querySelector('#detail-container .detail-body');
      if (state.playerEnteredFrom === 'home' || !detailReady) {
        switchTab('home');
      } else {
        showView('view-detail');
      }
    },
    onToast: (msg) => showToast(msg),
  });

  state.targetSeekTime = 0;
  refreshIcons();
}

// ─── Episode & Anime Discussion System (Google Auth Restricted) ─────
const activeDiscussionInstances = {};

function getGoogleAuthenticatedUser() {
  try {
    const u = JSON.parse(localStorage.getItem('kuro_user_profile') || 'null');
    if (!u || !u.email || !String(u.email).includes('@')) return null;
    if (u.provider && String(u.provider).toLowerCase() !== 'google') return null;
    return {
      id: String(u.id || u.email),
      name: String(u.name || u.email.split('@')[0] || 'Kuro Member'),
      email: String(u.email).toLowerCase(),
      avatar: u.avatar ? String(u.avatar) : '',
      provider: 'google',
    };
  } catch (e) {
    return null;
  }
}

function escapeHtmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCommentRelativeTime(ts) {
  const now = Date.now();
  const timeMs = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
  const diffSec = Math.max(0, Math.floor((now - timeMs) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const d = new Date(timeMs);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function getLocalCommentsCache(animeId) {
  try {
    return JSON.parse(localStorage.getItem(`kuro_comments_${animeId}`) || '[]');
  } catch (e) {
    return [];
  }
}

function saveLocalCommentsCache(animeId, comments) {
  try {
    localStorage.setItem(`kuro_comments_${animeId}`, JSON.stringify(comments.slice(0, 100)));
  } catch (e) {}
}

function getLikedCommentSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem('kuro_liked_comments') || '[]'));
  } catch (e) {
    return new Set();
  }
}

function saveLikedCommentSet(setObj) {
  try {
    localStorage.setItem('kuro_liked_comments', JSON.stringify(Array.from(setObj)));
  } catch (e) {}
}

function formatVoiceDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function compressImageFileToBlob(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => resolve(blob || file),
        'image/webp',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };
    img.src = objUrl;
  });
}

async function mountDiscussionSection(containerId, anime, episodeNumber = 1, defaultScope = 'episode') {
  const root = document.getElementById(containerId);
  if (!root || !anime || !anime.anime_id) return;

  const animeId = Number(anime.anime_id);
  const epNum = Math.max(1, Number(episodeNumber) || 1);
  const prevState = activeDiscussionInstances[containerId];
  if (prevState?.recorderTimer) clearInterval(prevState.recorderTimer);
  const scope = prevState && prevState.animeId === animeId ? prevState.scope : defaultScope;

  activeDiscussionInstances[containerId] = {
    containerId,
    anime,
    animeId,
    episodeNumber: epNum,
    scope,
    comments: prevState && prevState.animeId === animeId ? prevState.comments : [],
    pendingMedia: null, // { blob, dataUrl, type: 'image'|'video'|'voice', ext, mime, duration, name }
    isSpoiler: false,
    mediaRecorder: null,
    recorderStream: null,
    recorderChunks: [],
    recorderStartTime: 0,
    recorderTimer: null,
  };

  renderDiscussionShell(containerId);
  await loadDiscussionComments(containerId);
}

function refreshActiveDiscussions() {
  Object.keys(activeDiscussionInstances).forEach(cid => {
    if (document.getElementById(cid)) {
      renderDiscussionShell(cid);
      renderDiscussionFeed(cid);
    }
  });
}

function stopVoiceRecording(containerId, cancel = true) {
  const inst = activeDiscussionInstances[containerId];
  if (!inst) return;
  if (inst.recorderTimer) {
    clearInterval(inst.recorderTimer);
    inst.recorderTimer = null;
  }
  if (inst.mediaRecorder && inst.mediaRecorder.state !== 'inactive') {
    inst.mediaRecorder._cancelled = cancel;
    try { inst.mediaRecorder.stop(); } catch (e) {}
  }
  if (inst.recorderStream) {
    try { inst.recorderStream.getTracks().forEach(t => t.stop()); } catch (e) {}
    inst.recorderStream = null;
  }
}

function renderDiscussionShell(containerId) {
  const inst = activeDiscussionInstances[containerId];
  const root = document.getElementById(containerId);
  if (!inst || !root) return;

  const user = getGoogleAuthenticatedUser();
  const epNum = inst.episodeNumber;
  const scope = inst.scope;
  const count = (inst.comments || []).length;

  const googleSvg = `
    <svg class="kuro-disc-google-svg" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
    </svg>
  `;

  // Unslop Cinema-Grade Composer Bar (Unified '+' Attachment Popover for Photo, Video, Voice & Spoiler)
  const bottomBarHtml = user
    ? `
      <div class="kuro-wa-composer-wrap" id="${containerId}-composer-wrap">
        <!-- Attachment Preview Strip (Image / Video / Recorded Voice) -->
        <div class="kuro-wa-preview-bar" id="${containerId}-preview-bar" style="display:none"></div>

        <!-- Active Voice Recording Bar (Hidden until recording starts) -->
        <div class="kuro-wa-recording-bar" id="${containerId}-recording-bar" style="display:none">
          <div class="kuro-wa-rec-status">
            <span class="kuro-wa-rec-dot"></span>
            <span class="kuro-wa-rec-timer" id="${containerId}-rec-timer">0:00</span>
            <span class="kuro-wa-rec-label">Recording voice note...</span>
          </div>
          <div class="kuro-wa-rec-actions">
            <button type="button" class="kuro-wa-rec-cancel" id="${containerId}-rec-cancel">Cancel</button>
            <button type="button" class="kuro-wa-rec-send" id="${containerId}-rec-send">Send</button>
          </div>
        </div>

        <!-- Unified Single-Row Composer Bar -->
        <form class="kuro-wa-bar" id="${containerId}-form" autocomplete="off">
          <input
            type="file"
            id="${containerId}-file-input"
            accept="image/*,video/*"
            style="display:none"
          />

          <!-- Unified '+' Media & Options Hub (Photo, Video, Voice, Spoiler in one icon) -->
          <div class="kuro-disc-hub-wrap" id="${containerId}-hub-wrap">
            <button
              type="button"
              class="kuro-disc-plus-btn ${inst.isSpoiler ? 'has-spoiler' : ''}"
              id="${containerId}-hub-btn"
              aria-label="Add photo, video, voice note, or spoiler tag"
              aria-expanded="false"
              title="Add media or voice note"
            >
              <svg class="kuro-disc-plus-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
              <span class="kuro-disc-spoiler-dot" id="${containerId}-spoiler-dot" style="display:${inst.isSpoiler ? 'block' : 'none'}"></span>
            </button>

            <!-- Floating GPU-Animated Attachment Popover -->
            <div class="kuro-disc-attach-menu" id="${containerId}-attach-menu" role="menu" aria-hidden="true">
              <button type="button" class="kuro-disc-menu-item" id="${containerId}-photo-btn" role="menuitem">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                <span>Photo</span>
              </button>
              <button type="button" class="kuro-disc-menu-item" id="${containerId}-video-btn" role="menuitem">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                <span>Video clip</span>
              </button>
              <button type="button" class="kuro-disc-menu-item" id="${containerId}-voice-btn" role="menuitem">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                <span>Voice note</span>
              </button>
              <div class="kuro-disc-menu-divider"></div>
              <button type="button" class="kuro-disc-menu-item kuro-wa-spoiler-pill ${inst.isSpoiler ? 'active' : ''}" id="${containerId}-spoiler-btn" role="menuitem">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                <span>Spoiler blur</span>
                <span class="kuro-disc-menu-state" id="${containerId}-spoiler-state">${inst.isSpoiler ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          <div class="kuro-disc-input-wrap">
            <span class="kuro-disc-inline-spoiler" id="${containerId}-inline-spoiler" style="display:${inst.isSpoiler ? 'inline-flex' : 'none'}">Spoiler</span>
            <input
              type="text"
              class="kuro-wa-input"
              id="${containerId}-input"
              maxlength="1200"
              placeholder="Message Episode ${epNum}..."
            />
          </div>

          <button
            type="submit"
            class="kuro-wa-send-btn"
            id="${containerId}-submit-btn"
            aria-label="Send message"
            title="Send message"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="22" y1="2" x2="11" y2="13"></line>
              <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
            </svg>
          </button>
        </form>
      </div>
    `
    : `
      <div class="kuro-wa-auth-bar">
        <span class="kuro-wa-auth-text">Sign in to share messages, media, or voice notes</span>
        <button type="button" class="kuro-disc-google-btn" id="${containerId}-google-signin-btn">
          ${googleSvg}
          <span>Sign in with Google</span>
        </button>
      </div>
    `;

  root.innerHTML = `
    <div class="kuro-disc-card kuro-wa-container">
      <!-- Top WhatsApp-Style Chat Header -->
      <div class="kuro-disc-header">
        <div class="kuro-disc-title-group">
          <span class="kuro-disc-accent-bar"></span>
          <div class="kuro-wa-header-titles">
            <h3 class="kuro-disc-heading">Episode Discussion</h3>
            <span class="kuro-wa-header-sub" id="${containerId}-count-pill">${count} ${count === 1 ? 'Message' : 'Messages'} &middot; Ep ${epNum}</span>
          </div>
        </div>

        <div class="kuro-disc-scope-tabs" role="tablist" aria-label="Discussion filter">
          <button
            type="button"
            class="kuro-disc-scope-btn ${scope === 'episode' ? 'active' : ''}"
            data-scope="episode"
          >
            Ep ${epNum}
          </button>
          <button
            type="button"
            class="kuro-disc-scope-btn ${scope === 'all' ? 'active' : ''}"
            data-scope="all"
          >
            All Eps
          </button>
        </div>
      </div>

      <!-- Scrollable WhatsApp-Style Chat Messages Window -->
      <div class="kuro-wa-chat-viewport" id="${containerId}-feed">
        <div class="kuro-disc-loading">Loading chat messages...</div>
      </div>

      <!-- Bottom Bar (WhatsApp Input or Google Sign-In Prompt) -->
      ${bottomBarHtml}
    </div>
  `;

  // Scope filter buttons
  root.querySelectorAll('.kuro-disc-scope-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextScope = btn.dataset.scope || 'episode';
      if (inst.scope !== nextScope) {
        inst.scope = nextScope;
        renderDiscussionShell(containerId);
        loadDiscussionComments(containerId);
      }
    });
  });

  // Google Sign-In button for unauthenticated users
  document.getElementById(`${containerId}-google-signin-btn`)?.addEventListener('click', () => {
    if (typeof window.kuroSignInWithGoogle === 'function') {
      window.kuroSignInWithGoogle();
    } else {
      document.getElementById('btn-user-google-login')?.click();
    }
  });

  if (!user) return;

  // Authenticated Composer Controls (Unified '+' Hub Menu)
  const formEl = document.getElementById(`${containerId}-form`);
  const inputEl = document.getElementById(`${containerId}-input`);
  const fileInputEl = document.getElementById(`${containerId}-file-input`);
  const hubWrapEl = document.getElementById(`${containerId}-hub-wrap`);
  const hubBtnEl = document.getElementById(`${containerId}-hub-btn`);
  const attachMenuEl = document.getElementById(`${containerId}-attach-menu`);
  const photoBtnEl = document.getElementById(`${containerId}-photo-btn`);
  const videoBtnEl = document.getElementById(`${containerId}-video-btn`);
  const spoilerBtnEl = document.getElementById(`${containerId}-spoiler-btn`);
  const spoilerDotEl = document.getElementById(`${containerId}-spoiler-dot`);
  const spoilerStateEl = document.getElementById(`${containerId}-spoiler-state`);
  const inlineSpoilerEl = document.getElementById(`${containerId}-inline-spoiler`);
  const voiceBtnEl = document.getElementById(`${containerId}-voice-btn`);
  const submitBtnEl = document.getElementById(`${containerId}-submit-btn`);
  const previewBarEl = document.getElementById(`${containerId}-preview-bar`);
  const recordingBarEl = document.getElementById(`${containerId}-recording-bar`);
  const recTimerEl = document.getElementById(`${containerId}-rec-timer`);
  const recCancelEl = document.getElementById(`${containerId}-rec-cancel`);
  const recSendEl = document.getElementById(`${containerId}-rec-send`);

  function toggleAttachMenu(forceState) {
    if (!attachMenuEl || !hubBtnEl) return;
    const nextOpen = typeof forceState === 'boolean' ? forceState : !attachMenuEl.classList.contains('open');
    attachMenuEl.classList.toggle('open', nextOpen);
    hubBtnEl.classList.toggle('open', nextOpen);
    hubBtnEl.setAttribute('aria-expanded', String(nextOpen));
    attachMenuEl.setAttribute('aria-hidden', String(!nextOpen));
  }

  hubBtnEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleAttachMenu();
  });

  document.addEventListener('click', (e) => {
    if (hubWrapEl && !hubWrapEl.contains(e.target) && attachMenuEl?.classList.contains('open')) {
      toggleAttachMenu(false);
    }
  });

  function updateMediaPreviewUI() {
    if (!previewBarEl) return;
    const pm = inst.pendingMedia;
    if (!pm) {
      previewBarEl.style.display = 'none';
      previewBarEl.innerHTML = '';
      return;
    }
    previewBarEl.style.display = 'flex';
    let thumbHtml = '';
    if (pm.type === 'image') {
      thumbHtml = `<img src="${pm.dataUrl}" alt="Preview" class="kuro-wa-preview-thumb" />`;
    } else if (pm.type === 'video') {
      thumbHtml = `<video src="${pm.dataUrl}" class="kuro-wa-preview-thumb" muted playsinline></video>`;
    } else if (pm.type === 'voice') {
      thumbHtml = `<span class="kuro-wa-preview-voice-badge">VOICE ${formatVoiceDuration(pm.duration)}</span>`;
    }
    previewBarEl.innerHTML = `
      <div class="kuro-wa-preview-info">
        ${thumbHtml}
        <span class="kuro-wa-preview-name">${escapeHtmlText(pm.name || pm.type.toUpperCase())}</span>
      </div>
      <button type="button" class="kuro-wa-preview-remove" id="${containerId}-preview-remove">Remove</button>
    `;
    document.getElementById(`${containerId}-preview-remove`)?.addEventListener('click', () => {
      inst.pendingMedia = null;
      if (fileInputEl) fileInputEl.value = '';
      updateMediaPreviewUI();
    });
  }

  function syncSpoilerUI() {
    spoilerBtnEl?.classList.toggle('active', inst.isSpoiler);
    hubBtnEl?.classList.toggle('has-spoiler', inst.isSpoiler);
    if (spoilerDotEl) spoilerDotEl.style.display = inst.isSpoiler ? 'block' : 'none';
    if (spoilerStateEl) spoilerStateEl.textContent = inst.isSpoiler ? 'On' : 'Off';
    if (inlineSpoilerEl) inlineSpoilerEl.style.display = inst.isSpoiler ? 'inline-flex' : 'none';
  }

  spoilerBtnEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    inst.isSpoiler = !inst.isSpoiler;
    syncSpoilerUI();
    toggleAttachMenu(false);
  });

  inlineSpoilerEl?.addEventListener('click', () => {
    inst.isSpoiler = false;
    syncSpoilerUI();
  });

  photoBtnEl?.addEventListener('click', () => {
    toggleAttachMenu(false);
    if (fileInputEl) {
      fileInputEl.accept = 'image/*';
      fileInputEl.click();
    }
  });

  videoBtnEl?.addEventListener('click', () => {
    toggleAttachMenu(false);
    if (fileInputEl) {
      fileInputEl.accept = 'video/*';
      fileInputEl.click();
    }
  });

  fileInputEl?.addEventListener('change', async () => {
    const file = fileInputEl.files?.[0];
    if (!file) return;
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) {
      showToast('Please select an image or video file');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('File must be under 25 MB');
      return;
    }

    let finalBlob = file;
    let ext = (file.name.split('.').pop() || (isImage ? 'webp' : 'mp4')).toLowerCase();
    let mime = file.type;
    if (isImage && !file.type.includes('gif')) {
      finalBlob = await compressImageFileToBlob(file, 1200, 0.82);
      ext = 'webp';
      mime = 'image/webp';
    }
    const dataUrl = await readBlobAsDataUrl(finalBlob);
    inst.pendingMedia = {
      blob: finalBlob,
      dataUrl,
      type: isImage ? 'image' : 'video',
      ext,
      mime,
      duration: 0,
      name: file.name,
    };
    updateMediaPreviewUI();
  });

  // Live Voice Note Recording (MediaRecorder API)
  voiceBtnEl?.addEventListener('click', async () => {
    toggleAttachMenu(false);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Microphone recording is not supported in this browser');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      inst.recorderStream = stream;
      inst.recorderChunks = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      inst.mediaRecorder = recorder;
      inst.recorderStartTime = Date.now();

      if (formEl) formEl.style.display = 'none';
      if (recordingBarEl) recordingBarEl.style.display = 'flex';
      if (recTimerEl) recTimerEl.textContent = '0:00';

      inst.recorderTimer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - inst.recorderStartTime) / 1000);
        if (recTimerEl) recTimerEl.textContent = formatVoiceDuration(elapsed);
        if (elapsed >= 60) {
          stopVoiceRecording(containerId, false);
        }
      }, 300);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) inst.recorderChunks.push(ev.data);
      };

      recorder.onstop = async () => {
        if (recordingBarEl) recordingBarEl.style.display = 'none';
        if (formEl) formEl.style.display = 'flex';
        const durationSec = Math.max(1, Math.round((Date.now() - inst.recorderStartTime) / 1000));
        if (recorder._cancelled || !inst.recorderChunks.length) {
          inst.recorderChunks = [];
          return;
        }
        const actualMime = recorder.mimeType || 'audio/webm';
        const ext = actualMime.includes('mp4') ? 'm4a' : 'webm';
        const voiceBlob = new Blob(inst.recorderChunks, { type: actualMime });
        const dataUrl = await readBlobAsDataUrl(voiceBlob);
        inst.pendingMedia = {
          blob: voiceBlob,
          dataUrl,
          type: 'voice',
          ext,
          mime: actualMime,
          duration: durationSec,
          name: `Voice Message (${formatVoiceDuration(durationSec)})`,
        };
        await submitDiscussionMessage(containerId);
      };

      recorder.start();
    } catch (err) {
      showToast('Microphone permission denied or unavailable');
    }
  });

  recCancelEl?.addEventListener('click', () => {
    stopVoiceRecording(containerId, true);
  });

  recSendEl?.addEventListener('click', () => {
    stopVoiceRecording(containerId, false);
  });

  async function submitDiscussionMessage() {
    const currentUser = getGoogleAuthenticatedUser();
    if (!currentUser) {
      showToast('Please sign in with Google to post');
      renderDiscussionShell(containerId);
      return;
    }

    const content = (inputEl?.value || '').trim();
    const pm = inst.pendingMedia;
    if (!content && !pm) {
      showToast('Write a message or attach media first');
      return;
    }

    if (submitBtnEl) {
      submitBtnEl.disabled = true;
      submitBtnEl.classList.add('is-sending');
    }

    // 1. Upload media to Supabase Storage (`discussion-media` bucket) if available, otherwise fallback to Data URL
    let mediaUrl = '';
    let mediaType = '';
    let mediaDuration = 0;
    if (pm) {
      mediaType = pm.type;
      mediaDuration = pm.duration || 0;
      const cloudUrl = await uploadDiscussionMediaToSupabase(pm.blob, pm.ext, pm.mime);
      mediaUrl = cloudUrl || pm.dataUrl || '';
    }

    const payload = {
      anime_id: inst.animeId,
      episode_number: inst.episodeNumber,
      user_id: currentUser.id,
      user_name: currentUser.name,
      user_email: currentUser.email,
      user_avatar: currentUser.avatar,
      auth_provider: 'google',
      content,
      media_url: mediaUrl,
      media_type: mediaType,
      media_duration: mediaDuration,
      is_spoiler: inst.isSpoiler,
    };

    // 2. Try posting to Supabase `anime_comments` AND backend API `/api/anime/{id}/comments`
    let createdComment = await postDiscussionMessageToSupabase(payload);
    try {
      const res = await fetch(`${API_BASE}/anime/${inst.animeId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.comment && !createdComment) {
          createdComment = data.comment;
        }
      }
    } catch (err) {}

    if (!createdComment) {
      createdComment = {
        comment_id: Date.now(),
        anime_id: inst.animeId,
        episode_number: inst.episodeNumber,
        user_id: currentUser.id,
        user_name: currentUser.name,
        user_email: currentUser.email,
        user_avatar: currentUser.avatar,
        auth_provider: 'google',
        content,
        media_url: mediaUrl,
        media_type: mediaType,
        media_duration: mediaDuration,
        is_spoiler: inst.isSpoiler ? 1 : 0,
        likes: 0,
        created_at: Date.now(),
      };
    }

    const cached = getLocalCommentsCache(inst.animeId);
    const mergedCache = [createdComment, ...cached.filter(c => Number(c.comment_id) !== Number(createdComment.comment_id))];
    saveLocalCommentsCache(inst.animeId, mergedCache);

    inst.comments = [createdComment, ...(inst.comments || [])];
    inst.pendingMedia = null;
    inst.isSpoiler = false;
    if (inputEl) inputEl.value = '';
    if (fileInputEl) fileInputEl.value = '';
    syncSpoilerUI();
    updateMediaPreviewUI();
    if (submitBtnEl) {
      submitBtnEl.disabled = false;
      submitBtnEl.classList.remove('is-sending');
    }

    renderDiscussionFeed(containerId, true);
  }

  formEl?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitDiscussionMessage();
  });
}

async function loadDiscussionComments(containerId) {
  const inst = activeDiscussionInstances[containerId];
  if (!inst) return;

  const [supaComments, apiRes] = await Promise.all([
    fetchDiscussionMessagesFromSupabase(inst.animeId, inst.episodeNumber, inst.scope),
    fetchApi(`/anime/${inst.animeId}/comments?episode_number=${inst.episodeNumber}&scope=${encodeURIComponent(inst.scope)}`)
  ]);

  const serverComments = (apiRes && Array.isArray(apiRes.comments)) ? apiRes.comments : [];
  const localAll = getLocalCommentsCache(inst.animeId);
  const localFiltered = inst.scope === 'episode'
    ? localAll.filter(c => Number(c.episode_number) === Number(inst.episodeNumber))
    : localAll;

  const byKey = new Map();
  [...supaComments, ...serverComments, ...localFiltered].forEach(c => {
    if (c && (c.content || c.media_url)) {
      const key = `${c.user_id || c.user_name}_${Math.floor(Number(c.created_at || 0) / 2000)}_${(c.content || '').slice(0, 20)}`;
      if (!byKey.has(key)) byKey.set(key, c);
    }
  });

  // Sort oldest-to-newest inside WhatsApp chat viewport so latest message sits right above input bar
  inst.comments = Array.from(byKey.values()).sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));
  renderDiscussionFeed(containerId, true);
}

function renderDiscussionFeed(containerId, scrollToBottom = false) {
  const inst = activeDiscussionInstances[containerId];
  const feedEl = document.getElementById(`${containerId}-feed`);
  const countPill = document.getElementById(`${containerId}-count-pill`);
  if (!inst || !feedEl) return;

  const list = inst.comments || [];
  if (countPill) {
    countPill.innerHTML = `${list.length} ${list.length === 1 ? 'Message' : 'Messages'} &middot; Ep ${inst.episodeNumber}`;
  }

  if (list.length === 0) {
    const scopeLabel = inst.scope === 'episode' ? `Episode ${inst.episodeNumber}` : 'this anime';
    feedEl.innerHTML = `
      <div class="kuro-disc-empty">
        <div class="kuro-disc-empty-title">No messages for ${escapeHtmlText(scopeLabel)} yet</div>
        <div class="kuro-disc-empty-sub">Start the conversation with a comment, photo, video, or voice note.</div>
      </div>
    `;
    return;
  }

  const currentUser = getGoogleAuthenticatedUser();
  const likedSet = getLikedCommentSet();

  feedEl.innerHTML = list.map(c => {
    const cid = Number(c.comment_id);
    const isOwner = Boolean(
      currentUser &&
      (String(c.user_id) === String(currentUser.id) ||
       (c.user_email && String(c.user_email).toLowerCase() === String(currentUser.email).toLowerCase()))
    );
    const isLiked = likedSet.has(cid);
    const isSpoiler = Boolean(Number(c.is_spoiler));
    const initial = (c.user_name || 'K')[0].toUpperCase();
    const mUrl = c.media_url || '';
    const mType = (c.media_type || '').toLowerCase();
    const mDur = Number(c.media_duration) || 0;

    let mediaHtml = '';
    if (mUrl && mType === 'image') {
      mediaHtml = `
        <div class="kuro-wa-media-box">
          <img src="${escapeHtmlText(mUrl)}" alt="Shared photo" class="kuro-wa-chat-img" loading="lazy" />
        </div>
      `;
    } else if (mUrl && mType === 'video') {
      mediaHtml = `
        <div class="kuro-wa-media-box">
          <video src="${escapeHtmlText(mUrl)}" class="kuro-wa-chat-video" controls playsinline preload="metadata"></video>
        </div>
      `;
    } else if (mUrl && mType === 'voice') {
      mediaHtml = `
        <div class="kuro-wa-voice-player" data-voice-src="${escapeHtmlText(mUrl)}">
          <button type="button" class="kuro-wa-voice-play-btn" data-voice-toggle="${cid}">Play</button>
          <div class="kuro-wa-voice-wave">
            <div class="kuro-wa-voice-progress" id="voice-prog-${cid}"></div>
            <div class="kuro-wa-voice-bars">
              <span></span><span></span><span></span><span></span><span></span><span></span>
              <span></span><span></span><span></span><span></span><span></span><span></span>
              <span></span><span></span><span></span><span></span>
            </div>
          </div>
          <span class="kuro-wa-voice-time" id="voice-time-${cid}">${formatVoiceDuration(mDur || 4)}</span>
          <audio id="voice-audio-${cid}" src="${escapeHtmlText(mUrl)}" preload="metadata"></audio>
        </div>
      `;
    }

    const textHtml = c.content
      ? (isSpoiler
          ? `
            <div class="kuro-disc-spoiler-wrap" data-spoiler-wrap="${cid}">
              <div class="kuro-wa-msg-text is-blurred">${escapeHtmlText(c.content)}</div>
              <button type="button" class="kuro-disc-spoiler-reveal-btn" data-reveal-id="${cid}">
                Spoiler &mdash; Tap to Reveal
              </button>
            </div>
          `
          : `<div class="kuro-wa-msg-text">${escapeHtmlText(c.content)}</div>`)
      : '';

    return `
      <article class="kuro-wa-row ${isOwner ? 'is-own' : ''}" data-comment-id="${cid}">
        ${!isOwner ? `
          <div class="kuro-wa-avatar">
            ${c.user_avatar
              ? `<img src="${escapeHtmlText(c.user_avatar)}" alt="${escapeHtmlText(c.user_name)}" referrerpolicy="no-referrer" />`
              : `<span>${escapeHtmlText(initial)}</span>`}
          </div>
        ` : ''}

        <div class="kuro-wa-bubble ${isOwner ? 'is-own' : ''}">
          <div class="kuro-wa-bubble-top">
            <span class="kuro-wa-author">${escapeHtmlText(isOwner ? 'You' : (c.user_name || 'Kuro Member'))}</span>
            <span class="kuro-wa-ep-badge">EP ${Number(c.episode_number) || 1}</span>
          </div>

          ${mediaHtml}
          ${textHtml}

          <div class="kuro-wa-bubble-meta">
            <div class="kuro-wa-bubble-actions">
              <button type="button" class="kuro-wa-mini-btn ${isLiked ? 'liked' : ''}" data-like-id="${cid}">
                Helpful ${Number(c.likes) > 0 ? `(${Number(c.likes)})` : ''}
              </button>
              ${isOwner ? `
                <button type="button" class="kuro-wa-mini-btn kuro-wa-del-btn" data-delete-id="${cid}">
                  Delete
                </button>
              ` : ''}
            </div>
            <time class="kuro-wa-time">${formatCommentRelativeTime(c.created_at)}</time>
          </div>
        </div>
      </article>
    `;
  }).join('');

  if (scrollToBottom) {
    feedEl.scrollTop = feedEl.scrollHeight;
  }

  // Spoiler reveal buttons
  feedEl.querySelectorAll('[data-reveal-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.kuro-disc-spoiler-wrap');
      wrap?.querySelector('.kuro-wa-msg-text')?.classList.remove('is-blurred');
      btn.remove();
    });
  });

  // Voice Note Audio Players
  feedEl.querySelectorAll('[data-voice-toggle]').forEach(btn => {
    const cid = btn.getAttribute('data-voice-toggle');
    const audio = document.getElementById(`voice-audio-${cid}`);
    const prog = document.getElementById(`voice-prog-${cid}`);
    const timeEl = document.getElementById(`voice-time-${cid}`);
    if (!audio) return;

    audio.addEventListener('loadedmetadata', () => {
      if (audio.duration && isFinite(audio.duration) && timeEl) {
        timeEl.textContent = formatVoiceDuration(audio.duration);
      }
    });

    audio.addEventListener('timeupdate', () => {
      if (audio.duration && isFinite(audio.duration)) {
        const pct = Math.min(100, (audio.currentTime / audio.duration) * 100);
        if (prog) prog.style.width = `${pct}%`;
        if (timeEl) timeEl.textContent = formatVoiceDuration(audio.currentTime);
      }
    });

    audio.addEventListener('ended', () => {
      btn.textContent = 'Play';
      btn.classList.remove('playing');
      if (prog) prog.style.width = '0%';
      if (audio.duration && isFinite(audio.duration) && timeEl) {
        timeEl.textContent = formatVoiceDuration(audio.duration);
      }
    });

    btn.addEventListener('click', () => {
      if (audio.paused) {
        document.querySelectorAll('.kuro-wa-voice-player audio').forEach(a => {
          if (a !== audio) a.pause();
        });
        audio.play().catch(() => {});
        btn.textContent = 'Pause';
        btn.classList.add('playing');
      } else {
        audio.pause();
        btn.textContent = 'Play';
        btn.classList.remove('playing');
      }
    });
  });

  // Like / Helpful buttons
  feedEl.querySelectorAll('[data-like-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const user = getGoogleAuthenticatedUser();
      if (!user) {
        showToast('Sign in with Google to react to messages');
        return;
      }
      const cid = Number(btn.getAttribute('data-like-id'));
      const setObj = getLikedCommentSet();
      const alreadyLiked = setObj.has(cid);
      if (alreadyLiked) setObj.delete(cid);
      else setObj.add(cid);
      saveLikedCommentSet(setObj);

      const target = inst.comments.find(x => Number(x.comment_id) === cid);
      if (target) {
        target.likes = Math.max(0, (Number(target.likes) || 0) + (alreadyLiked ? -1 : 1));
        saveLocalCommentsCache(inst.animeId, inst.comments);
      }
      renderDiscussionFeed(containerId, false);

      try {
        await fetch(`${API_BASE}/anime/${inst.animeId}/comments/${cid}/like`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unlike: alreadyLiked }),
        });
      } catch (e) {}
    });
  });

  // Delete buttons (Author only)
  feedEl.querySelectorAll('[data-delete-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const user = getGoogleAuthenticatedUser();
      if (!user) return;
      const cid = Number(btn.getAttribute('data-delete-id'));
      inst.comments = (inst.comments || []).filter(x => Number(x.comment_id) !== cid);
      const cached = getLocalCommentsCache(inst.animeId).filter(x => Number(x.comment_id) !== cid);
      saveLocalCommentsCache(inst.animeId, cached);
      renderDiscussionFeed(containerId, false);
      showToast('Message deleted');

      deleteDiscussionMessageFromSupabase(cid);
      try {
        await fetch(
          `${API_BASE}/anime/${inst.animeId}/comments/${cid}?user_id=${encodeURIComponent(user.id)}&user_email=${encodeURIComponent(user.email)}`,
          { method: 'DELETE' }
        );
      } catch (e) {}
    });
  });
}

// ─── Watchlist & History View ───────────────────────────────────────
function renderWatchlist() {
  const grid = document.getElementById('watchlist-grid');
  if (!grid) return;

  const showSaved = document.getElementById('tab-btn-saved')?.classList.contains('active');
  const items = showSaved ? state.watchlist : state.history;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <i data-lucide="bookmark" class="empty-state-icon" style="width:48px;height:48px"></i><br/>
        Your ${showSaved ? 'Watchlist' : 'Watch History'} is empty.<br/>
        <span style="font-size:0.8rem;color:var(--text-muted)">Start browsing anime to save your favorites!</span>
      </div>
    `;
    refreshIcons();
    return;
  }

  grid.innerHTML = items.map(renderAnimeCard).join('');
  grid.querySelectorAll('.anime-card').forEach(card => {
    card.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openAnimeDetail(Number(card.dataset.id));
      });
  });
  refreshIcons();
}

// ─── Airing Release Countdown & Watchlist Notifications ─────────────
let _detailCountdownTimer = null;
const NOTIFIED_EPS_KEY = 'kuro_notified_episodes_v1';

function formatAiringCountdownText(episode, airingAtSec) {
  const ep = Number(episode || 0);
  const targetMs = Number(airingAtSec || 0) * 1000;
  const diffSec = Math.floor((targetMs - Date.now()) / 1000);
  if (diffSec <= 0) {
    return `Episode ${ep} just aired!`;
  }
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (days > 0) return `Ep ${ep} airs in ${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `Ep ${ep} airs in ${hrs}h ${mins}m ${secs}s`;
  return `Ep ${ep} airs in ${mins}m ${secs}s`;
}

function startDetailAiringCountdown() {
  if (_detailCountdownTimer) {
    clearInterval(_detailCountdownTimer);
    _detailCountdownTimer = null;
  }
  const el = document.getElementById('detail-airing-countdown');
  if (!el) return;
  const airingAt = Number(el.dataset.airingAt || 0);
  const ep = Number(el.dataset.airingEp || 0);
  if (!airingAt) return;
  const txtEl = el.querySelector('.airing-countdown-text');
  const tick = () => {
    if (!document.body.contains(el)) {
      clearInterval(_detailCountdownTimer);
      _detailCountdownTimer = null;
      return;
    }
    if (txtEl) txtEl.textContent = formatAiringCountdownText(ep, airingAt);
    if (airingAt * 1000 <= Date.now()) {
      el.classList.add('is-aired');
      clearInterval(_detailCountdownTimer);
      _detailCountdownTimer = null;
    }
  };
  tick();
  if (airingAt * 1000 > Date.now()) {
    _detailCountdownTimer = setInterval(tick, 1000);
  }
}

async function checkWatchlistAiringNotifications() {
  const list = state.watchlist || [];
  if (!list.length) return;
  const ids = list.map(w => Number(w.anime_id)).filter(Boolean).slice(0, 120);
  if (!ids.length) return;
  try {
    const res = await fetch(`${API_BASE}/airing/watchlist-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anime_ids: ids })
    });
    if (!res.ok) return;
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(NOTIFIED_EPS_KEY) || '{}') || {}; } catch {}
    let shown = 0;
    for (const it of items) {
      if (!it.just_aired) continue;
      const key = `${it.anime_id}:${it.episode}`;
      if (seen[key]) continue;
      seen[key] = Date.now();
      if (shown < 2) {
        showToast(`New episode dropped: ${it.title} — Ep ${it.episode}`);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('KuroAnime — New Episode', {
              body: `${it.title} Episode ${it.episode} is now airing!`,
              icon: it.poster || '/favicon.svg'
            });
          } catch {}
        }
        shown += 1;
      }
    }
    try {
      // Keep only the latest 100 notified keys
      const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 100);
      localStorage.setItem(NOTIFIED_EPS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {}
  } catch {}
}

// ─── Global Event Listeners & App Mount ─────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  mountAnimatedNavIcons();
  _getFlightStage();
  setTimeout(() => checkWatchlistAiringNotifications(), 4000);
  setInterval(() => checkWatchlistAiringNotifications(), 10 * 60 * 1000);
  // Navigation Tabs (Mobile & Desktop)
  document.querySelectorAll('.tab-item').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('.desktop-nav-menu .nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Desktop Left Sidebar Navigation Listeners
  document.getElementById('btn-sidebar-home')?.addEventListener('click', () => switchTab('home'));
  document.querySelectorAll('#app-sidebar [data-sidebar-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.sidebarTab;
      if (tab === 'browse') {
        state.browseGenre = '';
        state.browseAudio = '';
        state.browseStatus = '';
        state.browseType = '';
        state.browseMode = 'browse';
        state.browsePage = 1;
      }
      switchTab(tab);
    });
  });
  document.querySelectorAll('#app-sidebar [data-sidebar-hub]').forEach(btn => {
    btn.addEventListener('click', () => {
      const hub = btn.dataset.sidebarHub;
      if (hub === 'advisor') {
        openAdvisorHub();
        return;
      }
      state.browseGenre = '';
      state.browseType = '';
      state.browsePage = 1;
      if (hub === 'airing') {
        state.browseStatus = 'airing';
        state.browseAudio = '';
        state.browseMode = 'airing';
      } else if (hub === 'dubbed') {
        state.browseAudio = 'dub';
        state.browseStatus = '';
        state.browseMode = 'dubbed';
      }
      switchTab('browse');
    });
  });
  document.querySelectorAll('#app-sidebar [data-sidebar-genre]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.browseGenre = btn.dataset.sidebarGenre || '';
      state.browseAudio = '';
      state.browseStatus = '';
      state.browseType = '';
      state.browseMode = 'genre';
      state.browsePage = 1;
      switchTab('browse');
    });
  });
  document.getElementById('btn-sidebar-sync')?.addEventListener('click', () => {
    document.getElementById('btn-user-sync-share')?.click();
  });
  document.getElementById('btn-sidebar-settings')?.addEventListener('click', () => {
    document.getElementById('btn-user-settings')?.click();
  });

  document.getElementById('btn-brand-home')?.addEventListener('click', () => switchTab('home'));
  document.getElementById('header-search-btn')?.addEventListener('click', () => switchTab('search'));
  document.getElementById('header-watchlist-btn')?.addEventListener('click', () => switchTab('watchlist'));

  // Watchlist Tabs
  document.getElementById('tab-btn-watching')?.addEventListener('click', e => {
    e.target.classList.add('active');
    document.getElementById('tab-btn-saved')?.classList.remove('active');
    renderWatchlist();
  });

  document.getElementById('tab-btn-saved')?.addEventListener('click', e => {
    e.target.classList.add('active');
    document.getElementById('tab-btn-watching')?.classList.remove('active');
    renderWatchlist();
  });

  // Search Input
  const searchInput = document.getElementById('search-input-field');
  searchInput?.addEventListener('input', e => {
    clearTimeout(state.searchDebounceTimer);
    state.searchDebounceTimer = setTimeout(() => {
      performSearch(e.target.value);
    }, 280);
  });

  document.getElementById('search-clear-btn')?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    performSearch('');
  });

  // ─── Universal Mobile-Resilient Voice Search Engine ─────────────────
  const VoiceSearch = {
    recognition: null,
    isListening: false,
    _lastTranscript: '',
    _submitted: false,
    _preferRecorder: false,
    _recorder: null,
    _micStream: null,
    _recordChunks: [],
    _silenceTimer: null,
    _maxRecordTimer: null,
    _vadRaf: null,
    _vadCtx: null,
    modal: document.getElementById('kuro-voice-search-modal'),
    statusEl: document.getElementById('voice-search-status'),
    transcriptEl: document.getElementById('voice-transcript-text'),
    micStage: document.getElementById('voice-mic-stage'),
    micBtn: document.getElementById('btn-voice-mic-action'),
    tipEl: document.getElementById('voice-search-tip'),
    closeBtn: document.getElementById('btn-close-voice-modal'),
    triggerBtn: document.getElementById('search-mic-btn'),
    searchInput: document.getElementById('search-input-field'),
    finishTimeout: null,

    init() {
      if (!this.triggerBtn) return;

      this.triggerBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.open();
      });
      this.closeBtn?.addEventListener('click', () => this.close());
      this.modal?.addEventListener('click', (e) => {
        if (e.target === this.modal) this.close();
      });

      this.micBtn?.addEventListener('click', () => {
        if (this._recorder && this._recorder.state === 'recording') {
          this.stopRecorderAndTranscribe();
          return;
        }
        if (this.isListening) {
          this.stop(true);
          if (this.statusEl) this.statusEl.textContent = 'Voice search paused';
          if (this.tipEl) this.tipEl.textContent = 'Tap microphone to speak again';
        } else {
          this.start();
        }
      });

      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.modal?.classList.contains('open')) {
          this.close();
        }
      });
    },

    open() {
      if (!this.modal) return;
      try { this.searchInput?.blur(); } catch (_) {}
      this.modal.classList.add('open');
      this.modal.setAttribute('aria-hidden', 'false');
      refreshIcons();
      this.start();
    },

    close() {
      if (!this.modal) return;
      this.stop(false);
      clearTimeout(this.finishTimeout);
      this.modal.classList.remove('open');
      this.modal.setAttribute('aria-hidden', 'true');
    },

    _setListeningUI(listening, statusText = 'Listening...', placeholderText = 'Say an anime title...', tipText = 'Tap microphone to finish') {
      this.isListening = Boolean(listening);
      if (this.statusEl) this.statusEl.textContent = statusText;
      if (this.transcriptEl && placeholderText !== null) {
        this.transcriptEl.innerHTML = `<span class="voice-transcript-placeholder">${escapeHtmlText(placeholderText)}</span>`;
      }
      if (this.micStage) this.micStage.classList.toggle('listening', Boolean(listening));
      if (this.micBtn) {
        this.micBtn.classList.toggle('paused', !listening);
        this.micBtn.title = listening ? 'Listening (tap to stop)' : 'Tap to retry';
      }
      if (this.tipEl && tipText) this.tipEl.textContent = tipText;
    },

    start() {
      this.stop(false);
      this._lastTranscript = '';
      this._submitted = false;

      const isLocalOrSecure = Boolean(window.isSecureContext) || ['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (!isLocalOrSecure) {
        this._setListeningUI(false, 'HTTPS required for mic', 'Mobile browsers block microphone access on plain HTTP links.', 'Open via HTTPS or localhost');
        return;
      }

      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition || this._preferRecorder) {
        this.startMediaRecorderFallback();
        return;
      }

      try {
        const rec = new SpeechRecognition();
        rec.continuous = false;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.lang = navigator.language || 'en-US';

        this.recognition = rec;
        this._setListeningUI(true, 'Listening...', 'Say an anime title...', 'Tap microphone to cancel');

        rec.onresult = (event) => {
          let interim = '';
          let final = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const transcript = event.results[i][0]?.transcript || '';
            if (event.results[i].isFinal) final += transcript;
            else interim += transcript;
          }

          const currentText = (final || interim).trim();
          if (currentText) {
            this._lastTranscript = currentText;
            if (this.transcriptEl) this.transcriptEl.textContent = currentText;
          }

          if (final.trim() && !this._submitted) {
            this._submitted = true;
            this.handleFinalResult(final.trim());
          }
        };

        rec.onerror = (event) => {
          const errCode = event?.error || '';
          console.warn('Voice recognition error:', errCode);
          this.isListening = false;
          if (this.micStage) this.micStage.classList.remove('listening');
          if (this.micBtn) this.micBtn.classList.add('paused');

          // On iOS PWA / Brave / WebViews where native Speech API service is blocked, switch seamlessly to MediaRecorder
          if (errCode === 'service-not-allowed' || errCode === 'network' || errCode === 'language-not-supported') {
            this._preferRecorder = true;
            this.recognition = null;
            this.startMediaRecorderFallback();
            return;
          }

          if (errCode === 'not-allowed' || errCode === 'permission-denied') {
            this._setListeningUI(false, 'Mic permission needed', 'Allow microphone access in your browser site settings.', 'Tap microphone to retry');
          } else if (errCode === 'no-speech') {
            if (this._lastTranscript && !this._submitted) {
              this._submitted = true;
              this.handleFinalResult(this._lastTranscript);
              return;
            }
            this._setListeningUI(false, "Didn't hear anything", 'Speak clearly into your phone microphone.', 'Tap microphone to try again');
          } else if (errCode !== 'aborted') {
            this._setListeningUI(false, 'Voice search paused', 'Could not hear clearly. Try tapping the mic again.', 'Tap microphone to try again');
          }
        };

        rec.onend = () => {
          if (this.recognition !== rec) return;
          // Mobile Chrome / Safari often fires onend right after interim text without marking isFinal=true
          if (!this._submitted && this._lastTranscript) {
            this._submitted = true;
            this.handleFinalResult(this._lastTranscript);
            return;
          }
          if (this.isListening) {
            this._setListeningUI(false, 'Voice search paused', null, 'Tap microphone to speak again');
          }
        };

        rec.start();
      } catch (err) {
        console.warn('SpeechRecognition start failed, falling back to mic recorder:', err);
        this.startMediaRecorderFallback();
      }
    },

    async startMediaRecorderFallback() {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        this._setListeningUI(false, 'Voice search unavailable', 'This browser does not allow microphone capture.', 'Type your search above');
        return;
      }

      try {
        this._setListeningUI(true, 'Listening...', 'Speak an anime title, then tap mic to search', 'Recording · Tap mic when done');
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this._micStream = stream;
        this._recordChunks = [];

        const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg'];
        const chosenMime = mimeCandidates.find(m => MediaRecorder.isTypeSupported?.(m)) || '';
        const rec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
        this._recorder = rec;

        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) this._recordChunks.push(ev.data);
        };

        rec.onstop = async () => {
          this._cleanupMicResources();
          if (this._submitted) return;
          const chunks = this._recordChunks;
          this._recordChunks = [];
          if (!chunks.length) {
            this._setListeningUI(false, "Didn't hear anything", 'No audio captured from microphone.', 'Tap microphone to retry');
            return;
          }
          const mime = rec.mimeType || chosenMime || 'audio/webm';
          const blob = new Blob(chunks, { type: mime });
          if (blob.size < 800) {
            this._setListeningUI(false, "Didn't hear anything", 'Clip was too short.', 'Tap microphone to try again');
            return;
          }
          await this._transcribeBlob(blob, mime);
        };

        rec.start(250);

        // Simple silence detector so users do not even have to tap Stop on mobile
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            const ctx = new AC();
            this._vadCtx = ctx;
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.fftSize);
            let heardSpeech = false;
            let lastLoud = performance.now();
            const tick = () => {
              if (!this._recorder || this._recorder.state !== 'recording') return;
              analyser.getByteTimeDomainData(buf);
              let sum = 0;
              for (let i = 0; i < buf.length; i++) {
                const v = (buf[i] - 128) / 128;
                sum += v * v;
              }
              const rms = Math.sqrt(sum / buf.length);
              const now = performance.now();
              if (rms > 0.032) {
                heardSpeech = true;
                lastLoud = now;
              } else if (heardSpeech && (now - lastLoud) > 1050) {
                this.stopRecorderAndTranscribe();
                return;
              }
              this._vadRaf = requestAnimationFrame(tick);
            };
            this._vadRaf = requestAnimationFrame(tick);
          }
        } catch (_) {}

        this._maxRecordTimer = setTimeout(() => {
          if (this._recorder && this._recorder.state === 'recording') {
            this.stopRecorderAndTranscribe();
          }
        }, 4800);
      } catch (err) {
        this._cleanupMicResources();
        const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
        this._setListeningUI(
          false,
          isDenied ? 'Mic permission needed' : 'Mic unavailable',
          isDenied ? 'Allow microphone permission in mobile browser settings.' : 'Could not open device microphone.',
          'Tap microphone to retry'
        );
      }
    },

    stopRecorderAndTranscribe() {
      clearTimeout(this._maxRecordTimer);
      if (this._vadRaf) cancelAnimationFrame(this._vadRaf);
      if (this._recorder && this._recorder.state === 'recording') {
        this._setListeningUI(false, 'Transcribing...', 'Recognizing your voice...', 'Please wait');
        try { this._recorder.stop(); } catch (_) { this._cleanupMicResources(); }
      }
    },

    async _transcribeBlob(blob, mime) {
      try {
        this._setListeningUI(false, 'Transcribing...', 'Identifying anime title...', 'Almost ready');
        const b64 = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
        const sendReq = (url) => fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: b64, mimeType: mime })
        });
        let res;
        try {
          res = await sendReq('/api/ai/voice-transcribe');
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch (_) {
          res = await sendReq('http://127.0.0.1:8000/api/ai/voice-transcribe');
        }
        const data = await res.json();
        const txt = String(data?.text || '').trim();
        if (txt) {
          this._submitted = true;
          if (this.transcriptEl) this.transcriptEl.textContent = txt;
          this.handleFinalResult(txt);
        } else {
          this._setListeningUI(false, "Didn't catch that", 'Try speaking closer to your mic.', 'Tap microphone to retry');
        }
      } catch (_) {
        this._setListeningUI(false, 'Voice recognition unavailable', 'Browser speech engine unavailable.', 'Tap microphone to retry');
      }
    },

    _cleanupMicResources() {
      clearTimeout(this._maxRecordTimer);
      if (this._vadRaf) cancelAnimationFrame(this._vadRaf);
      this._vadRaf = null;
      if (this._vadCtx) {
        try { this._vadCtx.close(); } catch (_) {}
        this._vadCtx = null;
      }
      if (this._micStream) {
        try { this._micStream.getTracks().forEach(t => t.stop()); } catch (_) {}
        this._micStream = null;
      }
      this._recorder = null;
    },

    stop(markPaused = true) {
      if (this.recognition) {
        const ref = this.recognition;
        this.recognition = null;
        try { ref.abort(); } catch (_) {}
      }
      if (this._recorder && this._recorder.state === 'recording') {
        this._submitted = true;
        try { this._recorder.stop(); } catch (_) {}
      }
      this._cleanupMicResources();
      this.isListening = false;
      if (this.micStage) this.micStage.classList.remove('listening');
      if (this.micBtn && markPaused) this.micBtn.classList.add('paused');
    },

    handleFinalResult(query) {
      if (!query) return;
      this.stop(false);
      if (this.statusEl) this.statusEl.textContent = 'Searching...';
      if (this.transcriptEl) this.transcriptEl.textContent = query;
      if (this.tipEl) this.tipEl.textContent = `Searching for "${query}"`;

      this.finishTimeout = setTimeout(() => {
        this.close();
        if (this.searchInput) {
          this.searchInput.value = query;
        }
        performSearch(query);
      }, 360);
    }
  };

  VoiceSearch.init();

  document.querySelectorAll('.tag-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      if (searchInput) {
        searchInput.value = chip.textContent;
        performSearch(chip.textContent);
      }
    });
  });

  // Browse Dropdowns
  document.getElementById('browse-audio-select')?.addEventListener('change', e => {
    state.browseAudio = e.target.value;
    state.browseMode = state.browseAudio === 'dub' ? 'dubbed' : 'browse';
    state.browsePage = 1;
    fetchBrowseResults();
  });

  document.getElementById('browse-status-select')?.addEventListener('change', e => {
    state.browseStatus = e.target.value;
    state.browseMode = state.browseStatus === 'airing' ? 'airing' : 'browse';
    state.browsePage = 1;
    fetchBrowseResults();
  });

  document.getElementById('browse-type-select')?.addEventListener('change', e => {
    state.browseType = e.target.value;
    state.browseMode = 'browse';
    state.browsePage = 1;
    fetchBrowseResults();
  });

  document.getElementById('browse-sort-select')?.addEventListener('change', e => {
    state.browseSort = e.target.value;
    state.browsePage = 1;
    fetchBrowseResults();
  });

  // Hub & Footer SEO SPA Link Interception
  document.querySelectorAll('.browse-hub-links a, .kuro-site-footer a.kuro-footer-link').forEach(link => {
    const href = link.getAttribute('href') || '';
    if (!href || href.startsWith('http') || href.endsWith('.xml')) return;
    link.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      try {
        window.history.pushState({}, '', href);
      } catch (err) {}
      isHandlingPopState = true;
      try {
        parseUrlTargetAndDispatch(href);
      } finally {
        isHandlingPopState = false;
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.getElementById('browse-prev-page')?.addEventListener('click', () => {
    if (state.browsePage > 1) {
      state.browsePage--;
      fetchBrowseResults();
      document.getElementById('view-browse')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  document.getElementById('browse-next-page')?.addEventListener('click', () => {
    state.browsePage++;
    fetchBrowseResults();
    document.getElementById('view-browse')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Header Scroll Spy (Transparent at top, Frosted glass on scroll)
  const headerEl = document.getElementById('app-header');
  window.addEventListener('scroll', () => {
    if (headerEl) {
      headerEl.classList.toggle('scrolled', window.scrollY > 40);
    }
  }, { passive: true });

  // Keyboard navigation for Hero Carousel (Desktop)
  window.addEventListener('keydown', e => {
    if (state.currentTab !== 'home') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (heroCarouselState.items.length < 2) return;
    if (e.key === 'ArrowRight') {
      goToHeroSlide((heroCarouselState.currentIndex + 1) % heroCarouselState.items.length);
    } else if (e.key === 'ArrowLeft') {
      goToHeroSlide((heroCarouselState.currentIndex - 1 + heroCarouselState.items.length) % heroCarouselState.items.length);
    }
  });

  // Centered Server Funding Announcement Modal (BNB Smart Chain)
  const BNB_WALLET_ADDRESS = '0x1Df63Bbf9fb1b9f1BfabD66C1c37450237454d93';
  const inboxModal = document.getElementById('brave-inbox-modal');
  const btnCloseInbox = document.getElementById('btn-close-inbox-modal');
  const btnContinue = document.getElementById('btn-continue-site');
  const btnCopyWallet = document.getElementById('btn-copy-wallet');
  const walletCardBox = document.getElementById('wallet-card-box');
  const copyWalletText = document.getElementById('copy-wallet-text');
  const headerInboxBtn = document.getElementById('header-inbox-btn');
  const inboxBadge = document.getElementById('inbox-badge');
  let isClosingModal = false;

  function openAnnouncementModal() {
    if (!inboxModal) return;
    isClosingModal = false;
    const card = inboxModal.querySelector('.inbox-modal-card');
    if (card) {
      card.style.removeProperty('--fly-x');
      card.style.removeProperty('--fly-y');
    }
    inboxModal.classList.remove('closing');
    inboxModal.classList.add('active');
    inboxModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeAnnouncementModal() {
    if (!inboxModal || isClosingModal || !inboxModal.classList.contains('active')) return;
    isClosingModal = true;

    // Instant lag-free GPU closing animation
    inboxModal.classList.add('closing');
    inboxModal.setAttribute('aria-hidden', 'true');

    setTimeout(() => {
      inboxModal.classList.remove('active', 'closing');
      document.body.style.overflow = '';
      isClosingModal = false;

      // Gentle pulse on notification bell without layout thrashing
      const bellBtn = document.getElementById('header-inbox-btn');
      if (bellBtn) {
        bellBtn.classList.remove('bell-ring-pulse');
        requestAnimationFrame(() => {
          bellBtn.classList.add('bell-ring-pulse');
          setTimeout(() => bellBtn.classList.remove('bell-ring-pulse'), 450);
        });
      }
    }, 180);
  }

  async function copyBnbWalletAddress() {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(BNB_WALLET_ADDRESS);
      } else {
        const tempInput = document.createElement('textarea');
        tempInput.value = BNB_WALLET_ADDRESS;
        tempInput.style.position = 'fixed';
        tempInput.style.opacity = '0';
        document.body.appendChild(tempInput);
        tempInput.focus();
        tempInput.select();
        document.execCommand('copy');
        document.body.removeChild(tempInput);
      }

      // Visual feedback on buttons and strip
      document.querySelectorAll('#btn-copy-wallet, #wallet-card-box').forEach(el => el.classList.add('copied'));
      document.querySelectorAll('.icon-copy-default').forEach(el => el.style.display = 'none');
      document.querySelectorAll('.icon-copy-check').forEach(el => el.style.display = 'block');
      if (copyWalletText) copyWalletText.textContent = 'Copied';

      showToast('BNB Smart Chain address copied');

      setTimeout(() => {
        document.querySelectorAll('#btn-copy-wallet, #wallet-card-box').forEach(el => el.classList.remove('copied'));
        document.querySelectorAll('.icon-copy-default').forEach(el => el.style.display = 'block');
        document.querySelectorAll('.icon-copy-check').forEach(el => el.style.display = 'none');
        if (copyWalletText) copyWalletText.textContent = 'Copy address';
      }, 2600);
    } catch (err) {
      showToast('Press and hold address to copy');
    }
  }

  headerInboxBtn?.addEventListener('click', () => {
    openAnnouncementModal();
  });

  btnCloseInbox?.addEventListener('click', closeAnnouncementModal);
  btnContinue?.addEventListener('click', closeAnnouncementModal);
  btnCopyWallet?.addEventListener('click', copyBnbWalletAddress);
  walletCardBox?.addEventListener('click', copyBnbWalletAddress);

  inboxModal?.addEventListener('click', (e) => {
    if (e.target === inboxModal) {
      closeAnnouncementModal();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inboxModal?.classList.contains('active')) {
      closeAnnouncementModal();
    }
    if (e.key === 'Escape' && vegetaChatCard?.classList.contains('open')) {
      toggleVegetaChat(false);
    }
  });

  if (inboxBadge) {
    inboxBadge.style.display = 'block';
  }

  // Show server funding announcement on initial site open
  setTimeout(() => {
    openAnnouncementModal();
  }, 400);

  // ─── Prince Vegeta AI Anime Advisor ──────────────────────────────
  const vegetaToggleBtn = document.getElementById('btn-vegeta-toggle');
  const vegetaChatCard = document.getElementById('vegeta-chat-card');
  const vegetaCloseBtn = document.getElementById('btn-vegeta-close');
  const vegetaClearBtn = document.getElementById('btn-vegeta-clear');
  const vegetaVoiceBtn = document.getElementById('btn-vegeta-voice');
  const vegetaMessagesBox = document.getElementById('vegeta-messages-box');
  const vegetaTypingIndicator = document.getElementById('vegeta-typing-indicator');
  const vegetaChatForm = document.getElementById('vegeta-chat-form');
  const vegetaChatInput = document.getElementById('vegeta-chat-input');

  // ─── Prince Vegeta Voice Engine (Clone + Deep Neural Baritone + Male Fallback) ─
  const VegetaVoice = {
    synth: typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null,
    currentUtterance: null,
    audioEl: typeof Audio !== 'undefined' ? new Audio() : null,
    audioCtx: null,
    gritDryGain: null,
    gritWetGain: null,
    _graphReady: false,
    _blobCache: new Map(),
    _abortCtrl: null,
    _playGen: 0,
    isSpeaking: false,
    enabled: localStorage.getItem('kuro_vegeta_voice_enabled') !== 'false',

    init() {
      if (this.audioEl) {
        this.audioEl.crossOrigin = 'anonymous';
        this.audioEl.preload = 'auto';
      }
      if (this.synth && this.synth.onvoiceschanged !== undefined) {
        this.synth.onvoiceschanged = () => this.getMaleBrowserVoice();
      }
      this.updateVoiceToggleUI();
    },

    getMaleBrowserVoice() {
      if (!this.synth) return null;
      const voices = this.synth.getVoices() || [];
      if (!voices.length) return null;

      // Never pick female OS/browser voices (e.g. "Google US English" on Chrome is female)
      const femaleBlocklist = [
        'female', 'zira', 'samantha', 'victoria', 'karen', 'hazel', 'susan', 'libby', 'sonia',
        'aria', 'jenny', 'michelle', 'monica', 'ana', 'emma', 'ava', 'sara', 'natasha', 'clara',
        'serena', 'tessa', 'fiona', 'moira', 'veena', 'paulina', 'amelie', 'anna', 'ellen',
        'ioana', 'laura', 'melina', 'nora', 'yelda', 'zosia', 'google us english',
        'google uk english female', 'kate', 'allison', 'siri'
      ];
      const maleAllowlist = [
        'google uk english male', 'christopher', 'eric', 'guy', 'andrew', 'brian', 'steffan',
        'david', 'mark', 'daniel', 'george', 'ryan', 'alex', 'fred', 'roger', 'james',
        'thomas', 'liam', 'mitchell', 'connor', 'william', 'male'
      ];

      const isBlocked = (v) => {
        const n = String(v?.name || '').toLowerCase();
        return femaleBlocklist.some(f => n.includes(f));
      };

      const enVoices = voices.filter(v => String(v?.lang || '').toLowerCase().startsWith('en'));
      for (const kw of maleAllowlist) {
        const hit = enVoices.find(v => !isBlocked(v) && String(v.name || '').toLowerCase().includes(kw));
        if (hit) return hit;
      }
      return null;
    },

    _makeGritCurve(amount = 6) {
      const n = 1024;
      const curve = new Float32Array(n);
      const k = amount;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
      }
      return curve;
    },

    ensureAudioGraph(applyGrit = false) {
      if (!this.audioEl) return;
      try {
        if (!this._graphReady) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          this.audioCtx = new AC();
          const src = this.audioCtx.createMediaElementSource(this.audioEl);

          const dry = this.audioCtx.createGain();
          const wet = this.audioCtx.createGain();
          dry.gain.value = applyGrit ? 0 : 1;
          wet.gain.value = applyGrit ? 1 : 0;

          const lowChest = this.audioCtx.createBiquadFilter();
          lowChest.type = 'lowshelf';
          lowChest.frequency.value = 140;
          lowChest.gain.value = 3.5;

          const raspPresence = this.audioCtx.createBiquadFilter();
          raspPresence.type = 'peaking';
          raspPresence.frequency.value = 2350;
          raspPresence.Q.value = 1.2;
          raspPresence.gain.value = 2.8;

          const shaper = this.audioCtx.createWaveShaper();
          shaper.curve = this._makeGritCurve(3.2);
          shaper.oversample = '2x';

          const comp = this.audioCtx.createDynamicsCompressor();
          comp.threshold.value = -16;
          comp.ratio.value = 3.2;

          src.connect(dry);
          dry.connect(this.audioCtx.destination);

          src.connect(lowChest);
          lowChest.connect(raspPresence);
          raspPresence.connect(shaper);
          shaper.connect(comp);
          comp.connect(wet);
          wet.connect(this.audioCtx.destination);

          this.gritDryGain = dry;
          this.gritWetGain = wet;
          this._graphReady = true;
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
        if (this.gritDryGain && this.gritWetGain) {
          this.gritDryGain.gain.value = applyGrit ? 0 : 1;
          this.gritWetGain.gain.value = applyGrit ? 1 : 0;
        }
      } catch (_) {}
    },

    cleanForSpeech(rawText) {
      if (!rawText) return '';
      let text = String(rawText);
      text = text.replace(/^#{1,6}\s+/gm, '');
      text = text.replace(/\*\*(.*?)\*\*/g, '$1');
      text = text.replace(/\*(.*?)\*/g, '$1');
      text = text.replace(/`([^`]+)`/g, '$1');
      text = text.replace(/\[([^\]]+)\]\([^\)]+\)/g, '');
      text = text.replace(/^\s*[-*•>]\s+/gm, '');
      text = text.replace(/★\s*([\d\.]+)(?:\/10)?/g, 'rated $1 out of 10');
      text = text.replace(/⭐\s*`?([\d\.]+)`?/g, 'rated $1');
      text = text.replace(/[\u{1F300}-\u{1FAFF}]/gu, '');
      text = text.replace(/[-─=_]{2,}/g, '');
      text = text.replace(/\n{2,}/g, '. ').replace(/\s+/g, ' ').trim();

      if (text.length > 320) {
        const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
        text = sentences.slice(0, 3).join(' ');
      }
      return text;
    },

    speakBrowserFallback(spoken, gen, onDone) {
      if (gen !== this._playGen) return;
      const maleVoice = this.getMaleBrowserVoice();
      if (!this.synth || !maleVoice) {
        this.isSpeaking = false;
        this.setWaveActive(false);
        if (onDone) onDone();
        return;
      }
      try {
        const utter = new SpeechSynthesisUtterance(spoken);
        utter.voice = maleVoice;
        utter.pitch = 0.72;
        utter.rate = 1.04;
        utter.volume = 1.0;

        this.currentUtterance = utter;
        this.isSpeaking = true;
        this.setWaveActive(true);

        utter.onend = () => {
          this.isSpeaking = false;
          this.currentUtterance = null;
          this.setWaveActive(false);
          if (onDone) onDone();
        };
        utter.onerror = () => {
          this.isSpeaking = false;
          this.currentUtterance = null;
          this.setWaveActive(false);
          if (onDone) onDone();
        };
        this.synth.speak(utter);
      } catch (_) {
        this.isSpeaking = false;
        this.setWaveActive(false);
        if (onDone) onDone();
      }
    },

    async speak(rawText, onDone) {
      if (!this.enabled) {
        if (onDone) onDone();
        return;
      }

      this.stop();
      const myGen = ++this._playGen;
      const spoken = this.cleanForSpeech(rawText);
      if (!spoken) {
        if (onDone) onDone();
        return;
      }

      this.isSpeaking = true;
      this.setWaveActive(true);

      const finish = () => {
        if (myGen !== this._playGen) return;
        this.isSpeaking = false;
        this.currentUtterance = null;
        this.setWaveActive(false);
        if (onDone) onDone();
      };

      try {
        const cacheKey = spoken.toLowerCase();
        let entry = this._blobCache.get(cacheKey);
        if (!entry) {
          this._abortCtrl = new AbortController();
          const fetchTts = (url) => fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: spoken }),
            signal: this._abortCtrl.signal
          });
          let res;
          try {
            res = await fetchTts('/api/ai/vegeta-tts');
            if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
          } catch (netErr) {
            if (netErr?.name === 'AbortError') return;
            res = await fetchTts('http://127.0.0.1:8000/api/ai/vegeta-tts');
          }
          if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
          const engine = (res.headers.get('X-Vegeta-Engine') || 'edge-male').toLowerCase();
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          if (this._blobCache.size >= 24) {
            const oldestKey = this._blobCache.keys().next().value;
            const oldestVal = this._blobCache.get(oldestKey);
            if (oldestVal?.url) URL.revokeObjectURL(oldestVal.url);
            this._blobCache.delete(oldestKey);
          }
          entry = { url, engine };
          this._blobCache.set(cacheKey, entry);
        }

        if (myGen !== this._playGen || !this.audioEl) return;

        const useGrit = entry.engine.startsWith('edge');
        this.ensureAudioGraph(useGrit);
        this.audioEl.src = entry.url;
        this.audioEl.onended = finish;
        this.audioEl.onerror = () => {
          if (myGen !== this._playGen) return;
          this.speakBrowserFallback(spoken, myGen, onDone);
        };
        await this.audioEl.play();
      } catch (err) {
        if (err?.name === 'AbortError' || myGen !== this._playGen) return;
        this.speakBrowserFallback(spoken, myGen, onDone);
      }
    },

    stop() {
      this._playGen++;
      try { this._abortCtrl?.abort(); } catch (_) {}
      this._abortCtrl = null;
      if (this.audioEl) {
        try {
          this.audioEl.onended = null;
          this.audioEl.onerror = null;
          this.audioEl.pause();
          this.audioEl.currentTime = 0;
        } catch (_) {}
      }
      if (this.synth) {
        try { this.synth.cancel(); } catch (_) {}
      }
      this.isSpeaking = false;
      this.currentUtterance = null;
      this.setWaveActive(false);
    },

    toggle() {
      this.enabled = !this.enabled;
      localStorage.setItem('kuro_vegeta_voice_enabled', this.enabled ? 'true' : 'false');
      if (!this.enabled) {
        this.stop();
      }
      this.updateVoiceToggleUI();
      return this.enabled;
    },

    setWaveActive(active) {
      const wave = document.getElementById('vegeta-voice-wave');
      if (wave) {
        wave.style.display = active ? 'inline-flex' : 'none';
        if (active) wave.classList.add('pulse');
        else wave.classList.remove('pulse');
      }
      if (!active) {
        document.querySelectorAll('.vegeta-bubble-speak-btn.speaking').forEach(btn => {
          btn.classList.remove('speaking');
          btn.innerHTML = '<i data-lucide="volume-2"></i> Hear Vegeta';
        });
        refreshIcons();
      }
    },

    updateVoiceToggleUI() {
      if (!vegetaVoiceBtn) return;
      if (this.enabled) {
        vegetaVoiceBtn.classList.add('active');
        vegetaVoiceBtn.title = 'Vegeta Voice: ON (Click to Mute)';
        vegetaVoiceBtn.innerHTML = '<i data-lucide="volume-2"></i>';
      } else {
        vegetaVoiceBtn.classList.remove('active');
        vegetaVoiceBtn.title = 'Vegeta Voice: Muted (Click to Enable)';
        vegetaVoiceBtn.innerHTML = '<i data-lucide="volume-x"></i>';
      }
      refreshIcons();
    }
  };

  VegetaVoice.init();

  vegetaVoiceBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isNowOn = VegetaVoice.toggle();
    showToast(isNowOn ? 'Vegeta Voice: Enabled' : 'Vegeta Voice: Muted');
  });

  function toggleVegetaChat(forceOpen) {
    if (!vegetaChatCard) return;
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !vegetaChatCard.classList.contains('open');
    if (shouldOpen) {
      vegetaChatCard.classList.add('open');
      vegetaChatCard.setAttribute('aria-hidden', 'false');
      setTimeout(() => vegetaChatInput?.focus(), 150);
      if (vegetaConversation.length === 0) {
        syncVegetaChatFromCloud();
      }
    } else {
      VegetaVoice.stop();
      vegetaChatCard.classList.remove('open');
      vegetaChatCard.setAttribute('aria-hidden', 'true');
    }
  }

  vegetaToggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleVegetaChat();
  });

  vegetaCloseBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleVegetaChat(false);
  });

  // Markdown renderer for Vegeta's formatted output with Lucide icons & Action Cards
  function renderVegetaMarkdown(raw) {
    if (!raw) return '';
    let text = raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // Strip stray backticks wrapped around watch links: `[Watch on KuroAnime](#anime/123)`
    text = text.replace(/`(\[[^\]]+\]\((?:#anime\/\d+|https?:\/\/[^\s<>"')]+)\))`/gi, '$1');

    // Headings: ## 1. Anime Title
    text = text.replace(/^##\s*(.*?)$/gm, '<div class="vegeta-rec-header"><span class="rec-hash">##</span> $1</div>');

    // Bold text: **bold**
    text = text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

    // Star rating highlight: ★ [Score]
    text = text.replace(/★\s*([\d\.]+(?:\/10)?(?:\s*\([^\)]+\))?)/g, '<span class="vegeta-star-pill"><i data-lucide="star"></i> $1</span>');

    // Watch Links & Action Cards: [▶ Watch on KuroAnime](#anime/123) or [Watch on KuroAnime](#anime/123?ep=5)
    text = text.replace(/\[([^\]]+)\]\(#anime\/(\d+)(?:\?ep=(\d+))?\)/g, (match, label, animeId, epParam) => {
      const numId = Number(animeId);
      const epNum = epParam ? Number(epParam) : null;
      const savedHist = (state.history || []).find(h => Number(h.anime_id) === numId);
      let resumeLabel;
      if (epNum) {
        resumeLabel = `Play Ep ${epNum}`;
      } else if (savedHist) {
        resumeLabel = `Resume Ep ${savedHist.episode_number}`;
      } else {
        resumeLabel = 'Play Ep 1';
      }
      const dataEpAttr = epNum ? ` data-episode="${epNum}"` : '';
      const cleanLabel = String(label || '').trim();
      const showLabel = cleanLabel && !/^(?:▶\s*)?(?:watch(?:\s+on\s+kuroanime|\s+now)?|stream(?:\s+now)?|play)$/i.test(cleanLabel);
      const labelHtml = showLabel ? `<span class="vegeta-link-title">${cleanLabel}</span>` : '';
      return `
        ${labelHtml}<div class="vegeta-action-card" data-anime-id="${animeId}">
          <button type="button" class="vegeta-action-btn-play" data-anime-id="${animeId}"${dataEpAttr} title="Play on KuroAnime">
            <i data-lucide="play"></i> ${resumeLabel}
          </button>
          <button type="button" class="vegeta-action-btn-detail" data-anime-id="${animeId}" title="Show Details">
            <i data-lucide="info"></i> Details
          </button>
        </div>
      `;
    });

    // Handle quote blocks: > Quote
    text = text.replace(/^>\s*(.*?)$/gm, '<blockquote class="vegeta-blockquote">$1</blockquote>');

    // Clickable external source links: [Source Title](https://...)
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s<>"')]+)\)/gi, (match, label, url) => {
      const safeUrl = url.replace(/"/g, '&quot;');
      return `<a class="vegeta-ext-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // Split paragraphs
    const paragraphs = text.split(/\n{2,}/).map(p => {
      const trimmed = p.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('<div') || trimmed.startsWith('<blockquote')) return trimmed;
      return `<p>${trimmed.replace(/\n/g, '<br/>')}</p>`;
    }).filter(Boolean);

    return paragraphs.join('');
  }

  function appendVegetaMessage(role, content, attachedImg = null, shouldSpeak = true) {
    if (!vegetaMessagesBox) return;
    const row = document.createElement('div');
    row.className = `vegeta-msg-row vegeta-${role}`;

    if (role === 'bot') {
      const avatar = document.createElement('div');
      avatar.className = 'vegeta-msg-avatar';
      avatar.innerHTML = '<img src="/vegeta.gif?v=2" alt="Vegeta" />';
      row.appendChild(avatar);
    }

    const bubble = document.createElement('div');
    bubble.className = 'vegeta-msg-bubble';

    if (role === 'user') {
      if (attachedImg) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'vegeta-user-img-attachment';
        imgWrap.innerHTML = `<img src="${attachedImg}" class="vegeta-bubble-screenshot" alt="Attached screenshot" />`;
        bubble.appendChild(imgWrap);
      }
      if (content) {
        const p = document.createElement('p');
        p.textContent = content;
        bubble.appendChild(p);
      }
    } else {
      bubble.innerHTML = renderVegetaMarkdown(content);

      // Add Replay Voice Speaker in bubble footer
      const footer = document.createElement('div');
      footer.className = 'vegeta-bubble-footer';
      footer.innerHTML = `
        <button type="button" class="vegeta-bubble-speak-btn" title="Hear Prince Vegeta speak">
          <i data-lucide="volume-2"></i> Hear Vegeta
        </button>
      `;
      bubble.appendChild(footer);

      const speakBtn = footer.querySelector('.vegeta-bubble-speak-btn');
      speakBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (VegetaVoice.isSpeaking && speakBtn.classList.contains('speaking')) {
          VegetaVoice.stop();
          speakBtn.classList.remove('speaking');
          speakBtn.innerHTML = '<i data-lucide="volume-2"></i> Hear Vegeta';
          refreshIcons();
        } else {
          document.querySelectorAll('.vegeta-bubble-speak-btn.speaking').forEach(b => {
            b.classList.remove('speaking');
            b.innerHTML = '<i data-lucide="volume-2"></i> Hear Vegeta';
          });
          speakBtn.classList.add('speaking');
          speakBtn.innerHTML = '<i data-lucide="square"></i> Stop';
          refreshIcons();
          VegetaVoice.speak(content, () => {
            speakBtn.classList.remove('speaking');
            speakBtn.innerHTML = '<i data-lucide="volume-2"></i> Hear Vegeta';
            refreshIcons();
          });
        }
      });

      // Wire Action Card buttons
      bubble.querySelectorAll('.vegeta-action-btn-play').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const animeId = Number(btn.getAttribute('data-anime-id'));
          const targetEp = Number(btn.getAttribute('data-episode')) || null;
          if (animeId) {
            VegetaVoice.stop();
            toggleVegetaChat(false);
            showToast(targetEp ? `Launching episode ${targetEp}...` : 'Launching anime playback...');
            openAnimeDetail(animeId, true, 0, targetEp);
          }
        });
      });

      bubble.querySelectorAll('.vegeta-action-btn-detail').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const animeId = Number(btn.getAttribute('data-anime-id'));
          if (animeId) {
            VegetaVoice.stop();
            toggleVegetaChat(false);
            openAnimeDetail(animeId, false);
          }
        });
      });

      // Backward compatibility for legacy watch links
      bubble.querySelectorAll('.vegeta-watch-link').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const animeId = Number(btn.getAttribute('data-anime-id'));
          const targetEp = Number(btn.getAttribute('data-episode')) || null;
          if (animeId) {
            VegetaVoice.stop();
            toggleVegetaChat(false);
            showToast(targetEp ? `Launching episode ${targetEp}...` : 'Launching anime playback...');
            openAnimeDetail(animeId, true, 0, targetEp);
          }
        });
      });
    }

    row.appendChild(bubble);
    vegetaMessagesBox.appendChild(row);
    vegetaMessagesBox.scrollTop = vegetaMessagesBox.scrollHeight;
    refreshIcons();

    // Automatically speak bot replies if Vegeta voice is enabled
    if (role === 'bot' && VegetaVoice.enabled && shouldSpeak) {
      VegetaVoice.speak(content);
    }
  }

  let vegetaAttachedImageBase64 = null;
  let activeAgentActionTimer = null;

  // Screenshot Attachment & Reverse Search Controls
  const vegetaImageInput = document.getElementById('vegeta-image-input');
  const vegetaImageUploadBtn = document.getElementById('btn-vegeta-image-upload');
  const vegetaImagePreviewBar = document.getElementById('vegeta-image-preview-bar');
  const vegetaPreviewImg = document.getElementById('vegeta-preview-img');
  const vegetaRemoveImgBtn = document.getElementById('btn-vegeta-remove-img');

  vegetaImageUploadBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    vegetaImageInput?.click();
  });

  function attachVegetaImageFile(file, toastMsg = '') {
    if (!file || !file.type?.startsWith('image/')) {
      showToast('Please select a valid anime image or screenshot');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const rawDataUrl = ev.target.result;
      const applyPreview = (finalUrl) => {
        vegetaAttachedImageBase64 = finalUrl;
        if (vegetaPreviewImg) vegetaPreviewImg.src = finalUrl;
        if (vegetaImagePreviewBar) vegetaImagePreviewBar.style.display = 'flex';
        if (toastMsg) showToast(toastMsg);
        vegetaChatInput?.focus();
      };
      // Normalize oversized PNG/mobile screenshots to compact 1152px JPEG so uploads never stall
      const img = new Image();
      img.onload = () => {
        const maxDim = 1152;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (w <= maxDim && h <= maxDim && rawDataUrl.length < 480000) {
          applyPreview(rawDataUrl);
          return;
        }
        try {
          const scale = Math.min(1, maxDim / Math.max(w, h, 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          applyPreview(canvas.toDataURL('image/jpeg', 0.88));
        } catch {
          applyPreview(rawDataUrl);
        }
      };
      img.onerror = () => applyPreview(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  }

  vegetaImageInput?.addEventListener('change', () => {
    const file = vegetaImageInput.files?.[0];
    if (file) attachVegetaImageFile(file);
  });

  vegetaRemoveImgBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    vegetaAttachedImageBase64 = null;
    if (vegetaImageInput) vegetaImageInput.value = '';
    if (vegetaImagePreviewBar) vegetaImagePreviewBar.style.display = 'none';
    if (vegetaPreviewImg) vegetaPreviewImg.src = '';
  });

  // Clipboard Paste Support (Ctrl+V screenshot directly into chat)
  function handleVegetaPaste(e) {
    const items = (e.clipboardData || window.clipboardData)?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.indexOf('image') !== -1) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          attachVegetaImageFile(file, 'Screenshot attached from clipboard');
          break;
        }
      }
    }
  }
  vegetaChatCard?.addEventListener('paste', handleVegetaPaste);

  // Drag & Drop Screenshot Support
  vegetaChatCard?.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  vegetaChatCard?.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const files = e.dataTransfer?.files;
    if (files && files[0] && files[0].type.startsWith('image/')) {
      attachVegetaImageFile(files[0], 'Screenshot attached');
    }
  });

  function handleAgenticPlayAction(action) {
    const animeId = Number(action.anime_id);
    if (!animeId) return;
    const epNum = Number(action.episode) || 1;
    const seekTime = Number(action.time) || 0;
    const title = action.title || 'Anime';
    const audio = action.audio || null;

    if (activeAgentActionTimer) {
      clearInterval(activeAgentActionTimer);
      activeAgentActionTimer = null;
    }

    if (audio === 'dub' || audio === 'sub') {
      state.activeAudioType = audio;
    }

    const botRows = vegetaMessagesBox?.querySelectorAll('.vegeta-msg-row.vegeta-bot');
    const lastBotBubble = botRows && botRows.length > 0 ? botRows[botRows.length - 1].querySelector('.vegeta-msg-bubble') : null;

    const executeLaunch = () => {
      if (activeAgentActionTimer) {
        clearInterval(activeAgentActionTimer);
        activeAgentActionTimer = null;
      }
      VegetaVoice.stop();
      toggleVegetaChat(false);
      showToast(`Auto-playing ${title} (Episode ${epNum})...`);
      openAnimeDetail(animeId, true, 0, epNum, seekTime);
    };

    let secondsLeft = 2;
    let isCancelled = false;

    if (lastBotBubble) {
      let actionPill = lastBotBubble.querySelector('.vegeta-agent-action-pill');
      if (!actionPill) {
        actionPill = document.createElement('div');
        actionPill.className = 'vegeta-agent-action-pill';
        const audioLabel = audio === 'dub' ? ' (Dub)' : (audio === 'sub' ? ' (Sub)' : '');
        actionPill.innerHTML = `
          <div class="action-left" title="Auto-launching ${escapeHtmlText(title)} (Ep ${epNum})">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="flex-shrink:0"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            <span class="vegeta-agent-ep-pill">Ep ${epNum}</span>
            <span class="action-text">${escapeHtmlText(title)}${audioLabel}</span>
          </div>
          <div class="vegeta-agent-actions-group">
            <span class="vegeta-countdown-badge" id="vegeta-countdown-badge">${secondsLeft}s</span>
            <button type="button" class="vegeta-agent-playnow-btn">Play Now</button>
            <button type="button" class="vegeta-agent-cancel-btn">Cancel</button>
          </div>
        `;
        lastBotBubble.appendChild(actionPill);
        vegetaMessagesBox.scrollTop = vegetaMessagesBox.scrollHeight;
      }

      const cancelBtn = actionPill.querySelector('.vegeta-agent-cancel-btn');
      const playNowBtn = actionPill.querySelector('.vegeta-agent-playnow-btn');
      const countBadge = actionPill.querySelector('#vegeta-countdown-badge');
      const actionText = actionPill.querySelector('.action-text');

      cancelBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        isCancelled = true;
        if (activeAgentActionTimer) {
          clearInterval(activeAgentActionTimer);
          activeAgentActionTimer = null;
        }
        actionPill.style.animation = 'none';
        actionPill.style.borderColor = 'rgba(255, 255, 255, 0.15)';
        actionPill.style.background = 'rgba(255, 255, 255, 0.05)';
        if (actionText) actionText.innerHTML = `Launch cancelled for <strong>${escapeHtmlText(title)}</strong>`;
        const group = actionPill.querySelector('.vegeta-agent-actions-group');
        if (group) group.style.display = 'none';
        showToast('Auto-launch cancelled');
      });

      playNowBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        executeLaunch();
      });

      activeAgentActionTimer = setInterval(() => {
        if (isCancelled) {
          clearInterval(activeAgentActionTimer);
          activeAgentActionTimer = null;
          return;
        }
        secondsLeft--;
        if (countBadge) countBadge.textContent = `${secondsLeft}s`;
        if (secondsLeft <= 0) {
          clearInterval(activeAgentActionTimer);
          activeAgentActionTimer = null;
          executeLaunch();
        }
      }, 1000);
    } else {
      // Fallback if message bubble isn't mounted: launch after 1s
      activeAgentActionTimer = setTimeout(() => {
        executeLaunch();
      }, 1000);
    }
  }

  async function handleAgenticActions(actionsList) {
    if (!Array.isArray(actionsList) || actionsList.length === 0) return;

    const prevWatchlistCount = (state.watchlist || []).length;
    const singleAddQueue = [];
    for (const a of actionsList) {
      if (a && a.type === 'add_many_to_list' && Array.isArray(a.items)) {
        for (const it of a.items) singleAddQueue.push(it);
      } else if (a && a.type === 'add_to_list') {
        singleAddQueue.push(a);
      }
    }

    if (singleAddQueue.length > 0) {
      const addedItems = [];
      for (const entry of singleAddQueue) {
        const aid = Number(entry.anime_id);
        if (!aid || isWatchlisted(aid)) continue;
        const item = {
          anime_id: aid,
          title: entry.title || 'Anime',
          poster: entry.poster || '',
          type: entry.anime_type || (entry.type && entry.type !== 'add_to_list' ? entry.type : 'TV'),
          anilist_score: entry.anilist_score,
          added_at: Date.now(),
        };
        state.watchlist.unshift(item);
        saveLibraryItemToCloud(item, true);
        syncCardSavedBadges(aid, true);
        addedItems.push(item);
      }
      if (addedItems.length > 0) {
        localStorage.setItem('kuro_watchlist', JSON.stringify(state.watchlist));
        if (getActiveViewId() === 'view-watchlist') renderWatchlist();
        refreshIcons();
        showToast(
          addedItems.length === 1
            ? `Added ${addedItems[0].title} to My List`
            : `Added ${addedItems.length} anime to My List`
        );
        animateBotSaveToLibrary(addedItems, prevWatchlistCount);
      } else {
        showToast(
          singleAddQueue.length === 1
            ? `${singleAddQueue[0].title || 'Anime'} is already in your list`
            : 'Those titles are already in My List'
        );
      }
    }

    for (const a of actionsList) {
      if (!a || !a.type) continue;

      if (a.type === 'add_many_to_list' || a.type === 'add_to_list') {
        continue;
      } else if (a.type === 'remove_from_list') {
        const aid = Number(a.anime_id);
        if (aid) {
          if (isWatchlisted(aid)) {
            toggleWatchlist({ anime_id: aid, title: a.title });
          } else {
            showToast(`${a.title || 'Anime'} was not in your list.`);
          }
        }
      } else if (a.type === 'player') {
        if (a.command === 'next') {
          const nextBtn = document.getElementById('player-next-ep-btn');
          if (nextBtn && !nextBtn.disabled) {
            nextBtn.click();
            showToast('Skipping to next episode...');
          } else if (state.activeEpisodes && state.activeEpisodeIndex < state.activeEpisodes.length - 1) {
            openWatchPlayer(state.activeEpisodeIndex + 1);
          }
        } else if (a.command === 'previous') {
          if (state.activeEpisodes && state.activeEpisodeIndex > 0) {
            openWatchPlayer(state.activeEpisodeIndex - 1);
            showToast('Going back one episode...');
          }
        } else if (a.command === 'dub') {
          const dubBtn = document.getElementById('btn-audio-dub');
          if (dubBtn) dubBtn.click();
          else state.activeAudioType = 'dub';
        } else if (a.command === 'sub') {
          const subBtn = document.getElementById('btn-audio-sub');
          if (subBtn) subBtn.click();
          else state.activeAudioType = 'sub';
        } else if (a.command === 'boost_200' || a.command === 'boost_150' || a.command === 'boost_100') {
          const targetGain = a.command === 'boost_200' ? 2.0 : (a.command === 'boost_150' ? 1.5 : 1.0);
          const boostBtn = document.getElementById('v-boost-btn');
          if (boostBtn) {
            for (let tries = 0; tries < 4; tries++) {
              const curTxt = (boostBtn.textContent || '').trim();
              const wantTxt = targetGain === 2.0 ? '200%' : (targetGain === 1.5 ? '150%' : '100%');
              if (curTxt.includes(wantTxt)) break;
              boostBtn.click();
            }
          }
        } else if (a.command === 'pause') {
          const v = document.getElementById('main-video');
          if (v) {
            if (v.paused) v.play().catch(() => {});
            else v.pause();
          }
        } else if (a.command === 'fullscreen') {
          const fsBtn = document.getElementById('v-fs-btn');
          if (fsBtn) fsBtn.click();
        }
      } else if (a.type === 'navigate') {
        if (a.view === 'home') switchTab('home');
        else if (a.view === 'watchlist') switchTab('watchlist');
        else if (a.view === 'browse') {
          switchTab('browse');
          if (a.genre) {
            state.browseGenre = a.genre;
            const chip = document.querySelector(`.chip-btn[data-genre="${a.genre}"]`);
            if (chip) chip.click();
            else fetchBrowseResults();
          }
        } else if (a.view === 'search') {
          switchTab('search');
          if (a.query) {
            const input = document.getElementById('search-input-field');
            if (input) input.value = a.query;
            performSearch(a.query);
          }
        }
      } else if (a.type === 'open') {
        const aid = Number(a.anime_id);
        if (aid) {
          VegetaVoice.stop();
          toggleVegetaChat(false);
          openAnimeDetail(aid, false);
        }
      } else if (a.type === 'trailer') {
        const aid = Number(a.anime_id);
        if (aid) {
          VegetaVoice.stop();
          toggleVegetaChat(false);
          openAnimeDetail(aid, false);
          setTimeout(() => {
            const trBtn = document.getElementById('detail-trailer-btn');
            if (trBtn) trBtn.click();
          }, 900);
        }
      } else if (a.type === 'scroll') {
        const target = String(a.target || 'down').toLowerCase();
        if (target === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (target === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        else if (target === 'up') window.scrollBy({ top: -Math.round(window.innerHeight * 0.75), behavior: 'smooth' });
        else if (target === 'episodes') {
          (document.getElementById('episodes-grid-list') || document.getElementById('player-episodes-drawer'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (target === 'comments') {
          (document.getElementById('player-discussion-section') || document.getElementById('detail-discussion-section'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else if (target === 'seasons') {
          document.querySelector('.seasons-block, .seasons-track')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          window.scrollBy({ top: Math.round(window.innerHeight * 0.75), behavior: 'smooth' });
        }
      } else if (a.type === 'set_filters') {
        switchTab('browse');
        if (a.genre !== undefined) state.browseGenre = String(a.genre || '');
        if (a.type_filter !== undefined) state.browseType = String(a.type_filter || '');
        if (a.status !== undefined) state.browseStatus = String(a.status || '');
        if (a.audio !== undefined) state.browseAudio = String(a.audio || '');
        if (a.sort !== undefined) state.browseSort = String(a.sort || 'popular');
        state.browsePage = 1;
        state.browseMode = 'browse';
        if (typeof fetchBrowseResults === 'function') fetchBrowseResults();
        showToast('Updated browse filters');
      } else if (a.type === 'switch_server') {
        const list = state.currentStreams?.[state.activeAudioType] || [];
        if (list.length > 0) {
          const want = String(a.server_name || 'auto').toLowerCase();
          let targetIdx = -1;
          if (want === 'auto' || want === 'best' || want === 'healthy') {
            targetIdx = pickBestServerIndex(list, state.failedServerUrls || new Set());
          } else {
            targetIdx = list.findIndex(s => String(s?.server_name || '').toLowerCase().includes(want));
          }
          if (targetIdx !== -1) {
            state.activeServerIndex = targetIdx;
            if (list[targetIdx]?.server_name) state.preferredServerName = list[targetIdx].server_name;
            renderServerChips();
            const curTime = activePlayerInstance?.getCurrentTime?.() || 0;
            loadStreamIntoPlayer(curTime);
            showToast(`Switched server to ${list[targetIdx].server_name || 'backup'}`);
          } else {
            showToast(`Server "${a.server_name}" not available for this episode`);
          }
        }
      } else if (a.type === 'set_quality') {
        const wantQ = String(a.quality || 'auto').toLowerCase().replace('p', '');
        if (activePlayerInstance && typeof activePlayerInstance.applyQuality === 'function') {
          const qualities = activePlayerInstance.streamData?.qualities || [];
          let qIdx = 'auto';
          if (wantQ !== 'auto' && qualities.length) {
            const foundIdx = qualities.findIndex(q => String(q.label || q.height || '').includes(wantQ));
            if (foundIdx !== -1) qIdx = String(foundIdx);
          }
          const curTime = activePlayerInstance.getCurrentTime?.() || 0;
          activePlayerInstance.applyQuality(qIdx, { seekTime: curTime, silent: false });
          showToast(`Video quality set to ${wantQ === 'auto' ? 'Auto' : wantQ + 'p'}`);
        }
      } else if (a.type === 'set_subtitles') {
        if (activePlayerInstance) {
          const enable = Boolean(a.enabled);
          activePlayerInstance.activeSubIndex = enable ? 0 : -1;
          if (!enable) {
            const subLayer = activePlayerInstance.root?.querySelector('#nf-subtitle-layer');
            if (subLayer) subLayer.innerHTML = '';
          }
          showToast(`Subtitles turned ${enable ? 'ON' : 'OFF'}`);
        }
      } else if (a.type === 'seek') {
        if (activePlayerInstance && typeof activePlayerInstance.seekTo === 'function') {
          const cur = activePlayerInstance.getCurrentTime?.() || 0;
          const target = a.delta !== undefined && a.delta !== null
            ? Math.max(0, cur + Number(a.delta || 0))
            : Math.max(0, Number(a.seconds || 0));
          activePlayerInstance.seekTo(target);
          showToast(`Jumped to ${Math.floor(target / 60)}:${String(Math.floor(target % 60)).padStart(2, '0')}`);
        }
      } else if (a.type === 'open_season') {
        const seasons = state.activeAnimeData?.seasons || [];
        let targetSeasonId = Number(a.season_anime_id || 0);
        if (!targetSeasonId && a.season_number && seasons.length) {
          const sIdx = Math.max(0, Math.min(seasons.length - 1, Number(a.season_number) - 1));
          targetSeasonId = Number(seasons[sIdx]?.season_anime_id || 0);
        }
        if (targetSeasonId) {
          toggleVegetaChat(false);
          openAnimeDetail(targetSeasonId, false);
        }
      } else if (a.type === 'set_watchlist_status') {
        const aid = Number(a.anime_id);
        const allowedStatuses = new Set(['watching', 'completed', 'plan_to_watch', 'dropped']);
        const newStatus = allowedStatuses.has(String(a.status || '').toLowerCase())
          ? String(a.status).toLowerCase()
          : null;
        if (aid) {
          let entry = state.watchlist.find(w => Number(w.anime_id) === aid);
          if (!entry) {
            entry = {
              anime_id: aid,
              title: a.title || 'Anime',
              poster: a.poster || '',
              type: a.anime_type || 'TV',
              anilist_score: a.anilist_score,
              status: newStatus || 'plan_to_watch',
              is_favorite: Boolean(a.is_favorite),
              added_at: Date.now(),
            };
            state.watchlist.unshift(entry);
          } else {
            if (newStatus) entry.status = newStatus;
            if (a.is_favorite !== undefined) entry.is_favorite = Boolean(a.is_favorite);
          }
          localStorage.setItem('kuro_watchlist', JSON.stringify(state.watchlist));
          saveLibraryItemToCloud(entry, true);
          syncCardSavedBadges(aid, true);
          if (getActiveViewId() === 'view-watchlist') renderWatchlist();
          showToast(`Updated ${entry.title}${newStatus ? ` → ${newStatus.replace(/_/g, ' ')}` : ''}${a.is_favorite ? ' ★' : ''}`);
        }
      } else if (a.type === 'open_modal') {
        const modal = String(a.modal || '').toLowerCase();
        if (modal === 'share') {
          const btn = document.getElementById('player-share-btn') || document.getElementById('detail-share-btn');
          if (btn) btn.click();
        } else if (modal === 'trailer') {
          document.getElementById('detail-trailer-btn')?.click();
        } else if (modal === 'watchlist') {
          toggleVegetaChat(false);
          switchTab('watchlist');
        } else if (modal === 'settings') {
          document.getElementById('btn-settings')?.click();
        }
      } else if (a.type === 'click_card') {
        const idx = Math.max(1, Number(a.index || 1)) - 1;
        const cards = Array.from(document.querySelectorAll('.anime-card[data-id], .hero-card[data-id]'))
          .filter(el => el.offsetParent !== null);
        const chosen = cards[idx];
        const aid = chosen ? Number(chosen.getAttribute('data-id') || 0) : 0;
        if (aid) {
          toggleVegetaChat(false);
          openAnimeDetail(aid, false);
          showToast(`Opening #${idx + 1} on screen...`);
        } else {
          showToast(`Could not find card #${idx + 1} on this screen`);
        }
      }
      // Small breathing room between chained UI actions so users can watch Vegeta navigate
      if (actionsList.length > 1) {
        await new Promise(r => setTimeout(r, 250));
      }
    }

    const playAct = actionsList.find(a => a && a.type === 'play' && a.anime_id);
    if (playAct) {
      handleAgenticPlayAction(playAct);
    }
  }

  const vegetaConversation = [];
  const initialGreetingHtml = vegetaMessagesBox?.innerHTML || '';

  function resetVegetaMessagesToInitial() {
    if (vegetaMessagesBox && initialGreetingHtml) {
      vegetaMessagesBox.innerHTML = initialGreetingHtml;
      vegetaConversation.length = 0;
    }
  }

  async function syncVegetaChatFromCloud() {
    if (!supabase) return;
    try {
      const cloudChats = await fetchVegetaChatHistoryFromCloud(60);
      if (cloudChats && cloudChats.length > 0) {
        vegetaConversation.length = 0;
        if (vegetaMessagesBox && initialGreetingHtml) {
          vegetaMessagesBox.innerHTML = initialGreetingHtml;
        }
        for (const msg of cloudChats) {
          const role = (msg.role === 'model' || msg.role === 'bot') ? 'bot' : 'user';
          vegetaConversation.push({
            role: role === 'bot' ? 'model' : 'user',
            text: msg.content
          });
          appendVegetaMessage(role, msg.content, msg.image_url, false);
        }
        if (vegetaConversation.length > 24) {
          vegetaConversation.splice(0, vegetaConversation.length - 24);
        }
        if (vegetaMessagesBox) {
          vegetaMessagesBox.scrollTop = vegetaMessagesBox.scrollHeight;
        }
      }
    } catch (err) {
      console.warn('[Supabase sync vegeta chat error]', err);
    }
  }

  async function sendVegetaMessage(promptText) {
    const text = (promptText || vegetaChatInput?.value || '').trim();
    const currentImg = vegetaAttachedImageBase64;
    if (!text && !currentImg) return;

    if (vegetaChatInput) vegetaChatInput.value = '';

    // Clear attachment state
    vegetaAttachedImageBase64 = null;
    if (vegetaImageInput) vegetaImageInput.value = '';
    if (vegetaImagePreviewBar) vegetaImagePreviewBar.style.display = 'none';
    if (vegetaPreviewImg) vegetaPreviewImg.src = '';

    appendVegetaMessage('user', text, currentImg);
    saveVegetaChatMessageToCloud({
      role: 'user',
      content: text || 'Identify this anime screenshot',
      imageUrl: currentImg
    });

    if (vegetaTypingIndicator) {
      vegetaTypingIndicator.style.display = 'flex';
      vegetaMessagesBox.scrollTop = vegetaMessagesBox.scrollHeight;
    }
    KuroDynamicIsland.setVegetaBusy(true);

    localStorage.removeItem('kuro_gemini_api_key');

    // Rich user watch context for Vegeta Advisor
    const currentAnime = state.activeAnimeData ? {
      anime_id: state.activeAnimeData.anime_id,
      title: state.activeAnimeData.title_english || state.activeAnimeData.title,
      current_episode: (state.activeEpisodes && state.activeEpisodes[state.activeEpisodeIndex])
        ? state.activeEpisodes[state.activeEpisodeIndex].episode_number
        : (state.activeEpisodeIndex + 1)
    } : null;

    const continueWatching = (state.history || []).slice(0, 12).map(h => ({
      anime_id: h.anime_id,
      title: h.title,
      episode: h.episode_number,
      progress_sec: Math.round(h.currentTime || 0),
      duration_sec: Math.round(h.duration || 0),
      completed: Boolean(h.completed || (h.duration > 0 && (h.currentTime / h.duration) >= 0.85))
    }));

    const watchHistoryIds = (state.history || []).slice(0, 250).map(h => Number(h.anime_id)).filter(Boolean);
    const completedHistoryIds = (state.history || [])
      .filter(h => h.completed || (h.duration > 0 && (h.currentTime / h.duration) >= 0.85))
      .slice(0, 200)
      .map(h => Number(h.anime_id))
      .filter(Boolean);

    const mySavedList = (state.watchlist || []).slice(0, 120).map(w => ({
      anime_id: w.anime_id,
      title: w.title,
      status: w.status || 'plan_to_watch',
      is_favorite: Boolean(w.is_favorite)
    }));

    const visibleCards = Array.from(document.querySelectorAll('.anime-card[data-id], .hero-card[data-id]'))
      .filter(el => el.offsetParent !== null)
      .slice(0, 12)
      .map((el, i) => ({
        index: i + 1,
        anime_id: Number(el.getAttribute('data-id') || 0),
        title: (el.querySelector('.card-title, .anime-card-title, h3')?.textContent || el.getAttribute('title') || '').trim().slice(0, 60)
      }))
      .filter(c => c.anime_id > 0);

    const activeStreamList = state.currentStreams?.[state.activeAudioType] || [];
    const playerState = activePlayerInstance && !activePlayerInstance.isDestroyed ? {
      paused: Boolean(activePlayerInstance.video?.paused),
      current_time: Math.round(activePlayerInstance.getCurrentTime?.() || 0),
      duration: Math.round(activePlayerInstance.video?.duration || 0),
      audio: state.activeAudioType,
      active_server: activeStreamList[state.activeServerIndex]?.server_name || '',
      available_servers: activeStreamList.map(s => ({
        name: s.server_name || '',
        health: getServerHealthInfo(s.server_name).status
      })),
      subtitles_on: (activePlayerInstance.activeSubIndex ?? -1) >= 0,
      has_next_ep: state.activeEpisodeIndex < (state.activeEpisodes?.length || 0) - 1,
    } : null;

    const detailState = state.activeAnimeData ? {
      anime_id: state.activeAnimeData.anime_id,
      seasons: (state.activeAnimeData.seasons || []).slice(0, 12).map((s, idx) => ({
        index: idx + 1,
        season_anime_id: s.season_anime_id,
        name: s.season_name
      })),
      episode_count: (state.activeEpisodes || []).length,
      in_watchlist: isWatchlisted(state.activeAnimeData.anime_id),
      next_airing: state.activeAnimeData.next_airing || null,
    } : null;

    const pageState = {
      view: getActiveViewId(),
      hash: (location.hash || '').slice(0, 100),
      scroll_y: Math.round(window.scrollY || 0),
      scroll_max: Math.max(0, Math.round(document.documentElement.scrollHeight - window.innerHeight)),
      filters: {
        genre: state.browseGenre || '',
        type: state.browseType || '',
        status: state.browseStatus || '',
        audio: state.browseAudio || '',
        sort: state.browseSort || '',
      },
      visible_cards: visibleCards,
      player: playerState,
      detail: detailState,
    };

    const userContext = {
      current_anime: currentAnime,
      continue_watching: continueWatching,
      watch_history_ids: watchHistoryIds,
      completed_ids: completedHistoryIds,
      my_list: mySavedList,
      library_count: (state.watchlist || []).length,
      current_view: getActiveViewId(),
      page_state: pageState,
    };

    const payload = {
      message: text,
      image: currentImg || '',
      history: vegetaConversation.slice(-12),
      context: userContext
    };
    vegetaConversation.push({ role: 'user', text: text || 'Identify this anime screenshot' });

    try {
      const postChat = async (endpoint) => fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      let res = null;
      const endpoints = ['/api/ai/chat', '/api/ai/chat', 'http://127.0.0.1:8000/api/ai/chat'];
      for (const ep of endpoints) {
        try {
          const attempt = await postChat(ep);
          if (attempt.ok) {
            res = attempt;
            break;
          }
        } catch {
          // Retry next endpoint cleanly
        }
      }

      if (!res || !res.ok) {
        throw new Error(`Server returned ${res ? res.status : 'unreachable'}`);
      }

      const data = await res.json();
      if (vegetaTypingIndicator) vegetaTypingIndicator.style.display = 'none';
      KuroDynamicIsland.setVegetaBusy(false);

      if (data && data.reply) {
        vegetaConversation.push({ role: 'model', text: data.reply });
        if (vegetaConversation.length > 24) vegetaConversation.splice(0, vegetaConversation.length - 24);
        appendVegetaMessage('bot', data.reply);

        const allActions = Array.isArray(data.actions) && data.actions.length > 0
          ? data.actions
          : (data.action ? [data.action] : []);
        saveVegetaChatMessageToCloud({
          role: 'model',
          content: data.reply,
          actions: allActions
        });

        if (allActions.length > 0) {
          handleAgenticActions(allActions);
        }
      } else {
        const fallbackMsg = 'No close match found in this catalog. Try another title or genre.';
        appendVegetaMessage('bot', fallbackMsg);
        saveVegetaChatMessageToCloud({
          role: 'model',
          content: fallbackMsg
        });
      }
    } catch (err) {
      console.error('Vegeta Advisor error:', err);
      if (vegetaTypingIndicator) vegetaTypingIndicator.style.display = 'none';
      KuroDynamicIsland.setVegetaBusy(false);
      appendVegetaMessage('bot', 'A temporary connection error interrupted the lookup. Ask again in a moment.');
    }
  }

  vegetaChatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendVegetaMessage();
  });

  vegetaClearBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    VegetaVoice.stop();
    await clearVegetaChatHistoryFromCloud();
    resetVegetaMessagesToInitial();
    showToast('Vegeta chat history cleared.');
  });

  vegetaMessagesBox?.addEventListener('click', (e) => {
    const chip = e.target.closest('.quick-chip');
    if (chip) {
      const prompt = chip.getAttribute('data-prompt') || chip.textContent.trim();
      sendVegetaMessage(prompt);
    }
  });

  document.addEventListener('click', (e) => {
    const root = document.getElementById('vegeta-ai-root');
    if (root && !root.contains(e.target) && vegetaChatCard?.classList.contains('open')) {
      toggleVegetaChat(false);
    }
  });

  // Dedicated /advisor Page Controls
  document.getElementById('btn-advisor-launch-chat')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleVegetaChat(true);
  });
  document.getElementById('btn-advisor-upload-img')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleVegetaChat(true);
    setTimeout(() => vegetaImageInput?.click(), 180);
  });
  document.querySelectorAll('.advisor-prompt-card').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const prompt = btn.getAttribute('data-prompt') || '';
      toggleVegetaChat(true);
      if (prompt) setTimeout(() => sendVegetaMessage(prompt), 120);
    });
  });


// ─── Visual Settings (Ambient Glow / Motion) ─────────────────────────
function applyVisualSettings() {
  const ambientOn = localStorage.getItem('kuro_setting_ambient') !== 'false';
  const physicsOn = localStorage.getItem('kuro_setting_physics') !== 'false';
  document.body.classList.toggle('kuro-ambient-off', !ambientOn);
  document.body.classList.toggle('kuro-reduced-motion', !physicsOn);
}

// ─── User Profile, Google Sign-In & Settings Modal Controller ───────
function initUserMenuAndSettings() {
  const userBtn = document.getElementById('header-user-btn');
  const userMenuWrap = document.getElementById('user-menu-wrapper');
  const userPopover = document.getElementById('user-dropdown-popover');
  const userStatusDot = document.getElementById('user-status-dot');
  const userDisplayName = document.getElementById('user-display-name');
  const userDisplayStatus = document.getElementById('user-display-status');
  const userAvatarBadge = document.getElementById('user-avatar-badge');
  const googleLoginBtn = document.getElementById('btn-user-google-login');
  const googleLoginLabel = document.getElementById('google-login-label');
  const googleLoginSub = document.getElementById('google-login-sub');

  // Modals
  const settingsModal = document.getElementById('kuro-settings-modal');
  const btnCloseSettings = document.getElementById('btn-close-settings-modal');
  const btnDoneSettings = document.getElementById('btn-done-settings');
  const btnUserSettings = document.getElementById('btn-user-settings');
  const btnClearHistory = document.getElementById('btn-clear-watch-history');

  const googleModal = document.getElementById('kuro-google-auth-modal');
  const btnCloseGoogle = document.getElementById('btn-close-google-auth');
  const btnConfirmGoogle = document.getElementById('btn-google-confirm-signin');
  const btnGoogleAccountSelect = document.getElementById('btn-google-account-select');

  // Load User Auth State
  function renderAuthState() {
    const savedUser = JSON.parse(localStorage.getItem('kuro_user_profile') || 'null');
    if (savedUser && savedUser.email) {
      if (userDisplayName) userDisplayName.textContent = savedUser.name || 'Kuro Member';
      if (userDisplayStatus) userDisplayStatus.textContent = savedUser.email;
      if (userStatusDot) {
        userStatusDot.classList.remove('guest');
      }
      if (userAvatarBadge) {
        if (savedUser.avatar) {
          userAvatarBadge.innerHTML = `<img src="${savedUser.avatar}" alt="${savedUser.name}" class="user-avatar-img" />`;
        } else {
          userAvatarBadge.innerHTML = `<span class="user-avatar-initial">${(savedUser.name || 'K')[0].toUpperCase()}</span>`;
        }
      }
      if (googleLoginLabel) googleLoginLabel.textContent = 'Sign Out';
      if (googleLoginSub) googleLoginSub.textContent = `Logged in as ${savedUser.name || 'Otaku'}`;
      if (googleLoginBtn) {
        googleLoginBtn.classList.add('logged-in');
      }
    } else {
      if (userDisplayName) userDisplayName.textContent = 'Guest';
      if (userDisplayStatus) userDisplayStatus.textContent = 'Local session';
      if (userStatusDot) {
        userStatusDot.classList.add('guest');
      }
      if (userAvatarBadge) {
        userAvatarBadge.innerHTML = '<i data-lucide="user"></i>';
      }
      if (googleLoginLabel) googleLoginLabel.textContent = 'Sign in with Google';
      if (googleLoginSub) googleLoginSub.textContent = 'Sync library and watch history';
      if (googleLoginBtn) {
        googleLoginBtn.classList.remove('logged-in');
      }
    }
    refreshIcons();
    refreshActiveDiscussions();
  }

  // Toggle Dropdown
  userBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = userPopover?.classList.contains('open');
    if (isOpen) {
      userPopover?.classList.remove('open');
      userBtn.setAttribute('aria-expanded', 'false');
      userBtn.classList.remove('active');
    } else {
      userPopover?.classList.add('open');
      userBtn.setAttribute('aria-expanded', 'true');
      userBtn.classList.add('active');
    }
  });

  // Global Click Outside to close Popover
  document.addEventListener('click', (e) => {
    if (userMenuWrap && !userMenuWrap.contains(e.target)) {
      userPopover?.classList.remove('open');
      userBtn?.setAttribute('aria-expanded', 'false');
      userBtn?.classList.remove('active');
    }
  });

  // Helper to apply user state from Supabase Auth
  async function applySupabaseUser(user) {
    if (user && user.email) {
      const profile = {
        name: user.user_metadata?.full_name || user.user_metadata?.name || user.email.split('@')[0] || 'Kuro Member',
        email: user.email,
        avatar: user.user_metadata?.avatar_url || null,
        provider: 'google',
        id: user.id
      };
      localStorage.setItem('kuro_user_profile', JSON.stringify(profile));
      renderAuthState();
      await syncCloudUserData();
      await syncVegetaChatFromCloud();
      return;
    } else {
      localStorage.removeItem('kuro_user_profile');
      resetVegetaMessagesToInitial();
    }
    renderAuthState();
  }

  // Subscribe to live Supabase session and auth state changes
  if (supabase) {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        applySupabaseUser(session.user);
      }
    }).catch(err => console.warn('[Supabase session check]', err));

    supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        applySupabaseUser(session.user);
        if (event === 'SIGNED_IN') {
          showToast(`Signed in as ${session.user.user_metadata?.full_name || session.user.email}`);
        }
      } else if (event === 'SIGNED_OUT') {
        applySupabaseUser(null);
      }
    });
  }

  // Google Login / Logout Flow via Supabase
  googleLoginBtn?.addEventListener('click', async (e) => {
    e.stopPropagation();
    userPopover?.classList.remove('open');
    userBtn?.setAttribute('aria-expanded', 'false');
    userBtn?.classList.remove('active');

    const currentUser = JSON.parse(localStorage.getItem('kuro_user_profile') || 'null');
    if (currentUser) {
      // User is already signed in -> Handle Sign Out
      if (supabase) {
        try { await supabase.auth.signOut(); } catch (err) { console.warn(err); }
      }
      localStorage.removeItem('kuro_user_profile');
      state.watchlist = [];
      state.history = [];
      localStorage.removeItem('kuro_watchlist');
      localStorage.removeItem('kuro_history');
      updateWatchlistBadge();
      renderContinueWatchingRail();
      if (state.currentTab === 'watchlist') renderWatchlist();
      renderAuthState();
      showToast('Signed out. Browsing as guest.');
    } else {
      // Trigger Supabase Google OAuth
      triggerGoogleOAuth();
    }
  });

  async function triggerGoogleOAuth() {
    if (supabase) {
      try {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: window.location.origin
          }
        });
        if (error) {
          console.warn('[Supabase OAuth]', error.message);
          showToast(`Supabase Google Auth: ${error.message}`);
          if (googleModal) {
            googleModal.classList.add('active');
            googleModal.setAttribute('aria-hidden', 'false');
            document.body.style.overflow = 'hidden';
          }
        }
      } catch (err) {
        console.warn('[Supabase OAuth Exception]', err);
        if (googleModal) {
          googleModal.classList.add('active');
          googleModal.setAttribute('aria-hidden', 'false');
          document.body.style.overflow = 'hidden';
        }
      }
    } else {
      if (googleModal) {
        googleModal.classList.add('active');
        googleModal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
      }
    }
  }

  function completeDemoGoogleSignIn() {
    const mockGoogleUser = {
      id: 'google_kuro_otaku',
      name: 'Kuro Otaku',
      email: 'otaku.member@gmail.com',
      avatar: null,
      provider: 'google',
      signedInAt: Date.now()
    };
    localStorage.setItem('kuro_user_profile', JSON.stringify(mockGoogleUser));
    if (googleModal) {
      googleModal.classList.remove('active');
      googleModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
    renderAuthState();
    showToast('Signed in with Google as Kuro Otaku');
  }

  window.kuroSignInWithGoogle = triggerGoogleOAuth;

  btnConfirmGoogle?.addEventListener('click', completeDemoGoogleSignIn);
  btnGoogleAccountSelect?.addEventListener('click', completeDemoGoogleSignIn);

  btnCloseGoogle?.addEventListener('click', () => {
    if (googleModal) {
      googleModal.classList.remove('active');
      googleModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
  });

  googleModal?.addEventListener('click', (e) => {
    if (e.target === googleModal) {
      googleModal.classList.remove('active');
      googleModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
  });

  // Settings Modal Controls
  btnUserSettings?.addEventListener('click', (e) => {
    e.stopPropagation();
    userPopover?.classList.remove('open');
    userBtn?.setAttribute('aria-expanded', 'false');
    userBtn?.classList.remove('active');

    if (settingsModal) {
      syncSettingsUI();
      settingsModal.classList.add('active');
      settingsModal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }
  });

  function closeSettings() {
    if (settingsModal) {
      settingsModal.classList.remove('active');
      settingsModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
  }

  btnCloseSettings?.addEventListener('click', closeSettings);
  btnDoneSettings?.addEventListener('click', () => {
    closeSettings();
    showToast('Preferences saved successfully');
  });

  settingsModal?.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      closeSettings();
    }
  });

  // Synchronize Settings Values & Event Handlers
  const emitSetting = (key, value) => {
    window.dispatchEvent(new CustomEvent('kuro:settings-changed', { detail: { key, value, source: 'settings' } }));
  };

  function syncSettingsUI() {
    const autoplayToggle = document.getElementById('setting-toggle-autoplay');
    const skipToggle = document.getElementById('setting-toggle-skip');
    const ambientToggle = document.getElementById('setting-toggle-ambient');
    const physicsToggle = document.getElementById('setting-toggle-physics');

    if (autoplayToggle) autoplayToggle.checked = localStorage.getItem('kuro_setting_autoplay') !== 'false';
    // Shared key with the in-player "Auto-Skip Intro" checkbox
    if (skipToggle) skipToggle.checked = localStorage.getItem('kuro_auto_skip') === 'true';
    if (ambientToggle) ambientToggle.checked = localStorage.getItem('kuro_setting_ambient') !== 'false';
    if (physicsToggle) physicsToggle.checked = localStorage.getItem('kuro_setting_physics') !== 'false';

    const currentAudio = localStorage.getItem('kuro_preferred_audio') || 'sub';
    document.querySelectorAll('#setting-audio-control .segment-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.audio === currentAudio);
    });

    const currentQuality = localStorage.getItem('kuro_setting_quality') || 'auto';
    document.querySelectorAll('#setting-quality-control .segment-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.quality === currentQuality);
    });

    const currentBoost = parseFloat(localStorage.getItem('kuro_sound_boost') || '1') || 1;
    document.querySelectorAll('#setting-boost-control .segment-btn').forEach(btn => {
      const val = parseFloat(btn.dataset.boost || '1');
      btn.classList.toggle('active', Math.abs(val - currentBoost) < 0.01);
    });
  }

  // Keep the modal in sync when the player itself changes a setting
  window.addEventListener('kuro:settings-changed', (e) => {
    if (e.detail?.source === 'player' && settingsModal?.classList.contains('active')) syncSettingsUI();
  });

  document.getElementById('setting-toggle-autoplay')?.addEventListener('change', (e) => {
    localStorage.setItem('kuro_setting_autoplay', String(e.target.checked));
    emitSetting('autoplay', e.target.checked);
  });

  document.getElementById('setting-toggle-skip')?.addEventListener('change', (e) => {
    localStorage.setItem('kuro_auto_skip', String(e.target.checked));
    emitSetting('autoSkip', e.target.checked);
  });

  document.getElementById('setting-toggle-ambient')?.addEventListener('change', (e) => {
    localStorage.setItem('kuro_setting_ambient', String(e.target.checked));
    applyVisualSettings();
  });

  document.getElementById('setting-toggle-physics')?.addEventListener('change', (e) => {
    localStorage.setItem('kuro_setting_physics', String(e.target.checked));
    applyVisualSettings();
  });

  document.querySelectorAll('#setting-audio-control .segment-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#setting-audio-control .segment-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const audioVal = btn.dataset.audio;
      localStorage.setItem('kuro_preferred_audio', audioVal);

      // If an episode is playing, switch its audio track right away
      const watching = document.getElementById('view-watch')?.classList.contains('active');
      if (watching && state.activeAudioType !== audioVal) {
        document.getElementById(`btn-audio-${audioVal}`)?.click();
      } else {
        state.activeAudioType = audioVal;
        showToast(`Default audio set to ${audioVal.toUpperCase()}`);
      }
    });
  });

  document.querySelectorAll('#setting-quality-control .segment-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#setting-quality-control .segment-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const qVal = btn.dataset.quality;
      localStorage.setItem('kuro_setting_quality', qVal);
      emitSetting('quality', qVal);
      showToast(`Preferred quality set to ${qVal === 'auto' ? 'Auto' : qVal}`);
    });
  });

  document.querySelectorAll('#setting-boost-control .segment-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#setting-boost-control .segment-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const boostVal = Math.max(1, Math.min(2, parseFloat(btn.dataset.boost || '1') || 1));
      localStorage.setItem('kuro_sound_boost', String(boostVal));
      emitSetting('soundBoost', boostVal);
      const pct = Math.round(boostVal * 100);
      showToast(boostVal > 1 ? `Sound Booster set to ${pct}%` : 'Sound Booster off (100%)');
    });
  });

  btnClearHistory?.addEventListener('click', () => {
    // 1. Continue-watching list
    state.history = [];
    localStorage.removeItem('kuro_history');
    deleteWatchHistoryFromCloud();

    // 2. Saved playback positions for every episode (kuro_pos_<anime>_<episode>)
    Object.keys(localStorage)
      .filter(k => k.startsWith('kuro_pos_'))
      .forEach(k => localStorage.removeItem(k));

    // 3. Refresh any visible UI that shows history
    document.querySelectorAll('.continue-card').forEach(card => {
      card.closest('.rail-section')?.remove();
    });
    if (state.currentTab === 'watchlist') renderWatchlist();

    showToast('Watch history cleared');
  });

  // Global Escape Key Listener for Modals & Dropdown
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (googleModal?.classList.contains('active')) {
        googleModal.classList.remove('active');
        document.body.style.overflow = '';
      } else if (settingsModal?.classList.contains('active')) {
        closeSettings();
      } else if (userPopover?.classList.contains('open')) {
        userPopover.classList.remove('open');
        userBtn?.setAttribute('aria-expanded', 'false');
        userBtn?.classList.remove('active');
      }
    }
  });

  // Initialize display
  renderAuthState();
}

// ─── Share & Sync Watch History and Library (Google Auth Gated) ──────
function initSyncModal() {
  const modalBackdrop = document.getElementById('kuro-sync-share-modal');
  const btnClose = document.getElementById('btn-close-sync-modal');
  const btnOpenHeader = document.getElementById('btn-user-sync-share');
  const btnOpenCollection = document.getElementById('btn-open-sync-modal');

  const authGate = document.getElementById('sync-auth-gate');
  const authContent = document.getElementById('sync-auth-content');
  const btnAuthTrigger = document.getElementById('btn-sync-auth-trigger');

  const tabShare = document.getElementById('tab-btn-share-pane');
  const tabImport = document.getElementById('tab-btn-import-pane');
  const panelShare = document.getElementById('panel-sync-share');
  const panelImport = document.getElementById('panel-sync-import');

  const statLib = document.getElementById('sync-stat-lib-count');
  const statHist = document.getElementById('sync-stat-hist-count');
  const btnGenerate = document.getElementById('btn-trigger-generate-code');
  const btnGenerateLabel = document.getElementById('btn-generate-code-label');
  const codeSection = document.getElementById('sync-code-section');
  const codeTokenText = document.getElementById('sync-code-token-text');
  const linkInput = document.getElementById('sync-link-input');
  const btnCopyCode = document.getElementById('btn-copy-sync-code');
  const btnCopyCodeLabel = document.getElementById('btn-copy-code-label');
  const btnCopyLink = document.getElementById('btn-copy-sync-link');

  const inputCode = document.getElementById('input-sync-code');
  const btnLookup = document.getElementById('btn-trigger-lookup-code');
  const previewCard = document.getElementById('sync-preview-container');
  const previewAuthor = document.getElementById('sync-preview-author');
  const previewDetails = document.getElementById('sync-preview-details');
  const previewSampleGrid = document.getElementById('sync-preview-sample-grid');
  const btnImportConfirm = document.getElementById('btn-trigger-import-confirm');

  let activePreviewShare = null;

  function openModal(defaultTab = 'share', prefillCode = '') {
    const user = getGoogleAuthenticatedUser();
    if (!user) {
      if (authGate) authGate.style.display = 'block';
      if (authContent) authContent.style.display = 'none';
    } else {
      if (authGate) authGate.style.display = 'none';
      if (authContent) authContent.style.display = 'block';
      if (statLib) statLib.textContent = String(state.watchlist.length || 0);
      if (statHist) statHist.textContent = String(state.history.length || 0);
    }

    if (defaultTab === 'import') {
      switchSyncTab('import');
      if (prefillCode && inputCode) {
        inputCode.value = prefillCode.toUpperCase();
        triggerLookup(prefillCode);
      }
    } else {
      switchSyncTab('share');
    }

    modalBackdrop?.classList.add('open');
    modalBackdrop?.setAttribute('aria-hidden', 'false');
    refreshIcons();
  }

  function closeModal() {
    modalBackdrop?.classList.remove('open');
    modalBackdrop?.setAttribute('aria-hidden', 'true');
  }

  function switchSyncTab(tab) {
    if (tab === 'import') {
      tabShare?.classList.remove('active');
      tabShare?.setAttribute('aria-selected', 'false');
      tabImport?.classList.add('active');
      tabImport?.setAttribute('aria-selected', 'true');
      if (panelShare) panelShare.style.display = 'none';
      if (panelImport) panelImport.style.display = 'block';
      setTimeout(() => inputCode?.focus(), 100);
    } else {
      tabImport?.classList.remove('active');
      tabImport?.setAttribute('aria-selected', 'false');
      tabShare?.classList.add('active');
      tabShare?.setAttribute('aria-selected', 'true');
      if (panelImport) panelImport.style.display = 'none';
      if (panelShare) panelShare.style.display = 'block';
    }
  }

  // Trigger Google Login if Guest
  btnAuthTrigger?.addEventListener('click', () => {
    closeModal();
    document.getElementById('btn-user-google-login')?.click();
  });

  // Open triggers
  btnOpenCollection?.addEventListener('click', () => openModal('share'));
  btnOpenHeader?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('user-dropdown-popover')?.classList.remove('open');
    openModal('share');
  });

  // Close triggers
  btnClose?.addEventListener('click', closeModal);
  modalBackdrop?.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalBackdrop?.classList.contains('open')) {
      closeModal();
    }
  });

  // Tab switching
  tabShare?.addEventListener('click', () => switchSyncTab('share'));
  tabImport?.addEventListener('click', () => switchSyncTab('import'));

  // Generate Code Handler
  btnGenerate?.addEventListener('click', async () => {
    const user = getGoogleAuthenticatedUser();
    if (!user) {
      showToast('Please sign in with Google to generate a share code');
      openModal('share');
      return;
    }

    if (btnGenerateLabel) btnGenerateLabel.textContent = 'Generating Secure Code...';
    btnGenerate.disabled = true;

    try {
      const res = await generateSyncShareCode(state.watchlist, state.history);
      if (!res.ok) {
        showToast(res.error === 'auth_required' ? 'Please sign in with Google to generate a code' : (res.error || 'Could not generate code'));
        return;
      }

      if (codeTokenText) codeTokenText.textContent = res.code;
      const shareUrl = `https://kuroanime-flax.vercel.app/sync?code=${encodeURIComponent(res.code)}`;
      if (linkInput) linkInput.value = shareUrl;
      if (codeSection) {
        codeSection.style.display = 'block';
        codeSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }

      showToast(`Share code ${res.code} generated`);
    } catch (e) {
      console.error('[Sync Generation Error]', e);
      showToast('Failed to generate sync code');
    } finally {
      if (btnGenerateLabel) btnGenerateLabel.textContent = 'Generate New Sync Code';
      btnGenerate.disabled = false;
      refreshIcons();
    }
  });

  // Copy Code
  btnCopyCode?.addEventListener('click', async () => {
    const code = codeTokenText?.textContent?.trim();
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (ok) {
      if (btnCopyCodeLabel) btnCopyCodeLabel.textContent = 'Copied';
      showToast(`Code ${code} copied to clipboard`);
      setTimeout(() => {
        if (btnCopyCodeLabel) btnCopyCodeLabel.textContent = 'Copy';
      }, 2000);
    } else {
      showToast('Could not copy to clipboard');
    }
  });

  // Copy Link
  btnCopyLink?.addEventListener('click', async () => {
    const url = linkInput?.value?.trim();
    if (!url) return;
    const ok = await copyTextToClipboard(url);
    if (ok) {
      btnCopyLink.textContent = 'Copied';
      showToast('Direct sync link copied to clipboard');
      setTimeout(() => {
        btnCopyLink.textContent = 'Copy Link';
      }, 2000);
    } else {
      showToast('Could not copy link');
    }
  });

  // Lookup Code Handler
  async function triggerLookup(overrideCode = '') {
    const rawVal = overrideCode || inputCode?.value || '';
    const code = normalizeShareCode(rawVal);
    if (inputCode && code) {
      inputCode.value = code;
    }
    if (!code || code === 'KURO-') {
      showToast('Please enter a share code (e.g. KURO-VD8NHB)');
      return;
    }

    if (btnLookup) {
      btnLookup.disabled = true;
      btnLookup.textContent = 'Searching...';
    }

    try {
      const res = await lookupSyncShareCode(code);
      if (!res.ok || !res.share) {
        showToast(res.error || 'Share code not found');
        if (previewCard) previewCard.style.display = 'none';
        return;
      }

      activePreviewShare = res.share;
      const share = res.share;

      if (previewAuthor) previewAuthor.textContent = `${share.user_name}'s Collection`;
      if (previewDetails) {
        previewDetails.textContent = `${share.library_count || 0} anime in library · ${share.history_count || 0} episodes watched`;
      }

      // Preview poster thumbnails
      if (previewSampleGrid) {
        const samples = (share.library_data || []).slice(0, 5);
        if (samples.length > 0) {
          previewSampleGrid.innerHTML = samples.map(item => `
            <img
              src="${item.poster || item.anime_poster || '/favicon.svg'}"
              alt="${item.title || 'Anime'}"
              class="sync-sample-poster"
              onerror="this.onerror=null;this.src='/favicon.svg';"
            />
          `).join('');
        } else {
          previewSampleGrid.innerHTML = '<span style="font-size:0.75rem;color:var(--color-text-muted)">Ready to sync anime records</span>';
        }
      }

      if (previewCard) previewCard.style.display = 'block';
      refreshIcons();
    } catch (e) {
      showToast('Error looking up sync code');
    } finally {
      if (btnLookup) {
        btnLookup.disabled = false;
        btnLookup.textContent = 'Find';
      }
    }
  }

  btnLookup?.addEventListener('click', () => triggerLookup());
  inputCode?.addEventListener('input', () => {
    if (inputCode) {
      inputCode.value = inputCode.value.toUpperCase();
    }
  });
  inputCode?.addEventListener('paste', () => {
    setTimeout(() => {
      if (inputCode) {
        inputCode.value = normalizeShareCode(inputCode.value);
      }
    }, 10);
  });
  inputCode?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerLookup();
    }
  });

  // Confirm Import Handler
  btnImportConfirm?.addEventListener('click', async () => {
    if (!activePreviewShare) return;
    const user = getGoogleAuthenticatedUser();
    if (!user) {
      showToast('Please sign in with Google to sync to your account');
      openModal('import');
      return;
    }

    btnImportConfirm.disabled = true;
    btnImportConfirm.innerHTML = '<span>Syncing Cloud Records...</span>';

    try {
      const res = await importSyncShare(activePreviewShare);
      if (!res.ok) {
        showToast(res.error || 'Failed to sync library');
        return;
      }

      // Merge into local state.watchlist without duplicates
      const incomingLib = activePreviewShare.library_data || [];
      for (const item of incomingLib) {
        const aId = Number(item.anime_id);
        if (aId && !state.watchlist.some(w => Number(w.anime_id) === aId)) {
          state.watchlist.unshift({
            anime_id: aId,
            title: item.title || item.anime_title || 'Anime',
            poster: item.poster || item.anime_poster || '',
            type: item.type || item.anime_type || 'TV',
            anilist_score: item.anilist_score,
            added_at: Date.now()
          });
        }
      }

      // Merge into local state.history
      const incomingHist = activePreviewShare.history_data || [];
      for (const entry of incomingHist) {
        const aId = Number(entry.anime_id);
        if (aId) {
          const existingIdx = state.history.findIndex(h => Number(h.anime_id) === aId);
          if (existingIdx === -1) {
            state.history.unshift({
              anime_id: aId,
              title: entry.title || entry.anime_title || 'Anime',
              poster: entry.poster || entry.anime_poster || '',
              episode_id: entry.episode_id || '',
              episode_number: Number(entry.episode_number) || 1,
              episode_title: entry.episode_title || '',
              progress_seconds: Number(entry.progress_seconds) || 0,
              duration_seconds: Number(entry.duration_seconds) || 0,
              completed: Boolean(entry.completed),
              timestamp: Date.now()
            });
          }
        }
      }

      localStorage.setItem('kuro_watchlist', JSON.stringify(state.watchlist));
      localStorage.setItem('kuro_history', JSON.stringify(state.history));
      updateWatchlistBadge();
      renderWatchlist();

      showToast(`Synced ${res.libraryCount} anime from ${res.authorName}`);
      closeModal();
    } catch (e) {
      showToast('Sync error occurred');
    } finally {
      btnImportConfirm.disabled = false;
      btnImportConfirm.innerHTML = '<i data-lucide="download"></i><span>Sync to My Account</span>';
      refreshIcons();
    }
  });

  return { openModal, closeModal };
}

let syncModalInstance = null;

// ─── Initial URL Route Dispatcher ────────────────────────────────────
function handleInitialRoute() {
  const path = window.location.pathname;
  if (
    /^\/anime\/[^/?#]+/.test(path) ||
    /^\/watch\/[^/?#]+/.test(path) ||
    /^\/genre\/[^/?#]+/.test(path) ||
    ['/dubbed', '/airing', '/advisor', '/browse', '/search', '/watchlist', '/sync'].includes(path)
  ) {
    isHandlingPopState = true;
    try {
      parseUrlTargetAndDispatch(path);
    } finally {
      isHandlingPopState = false;
    }
  } else {
    initHome();
  }
}

  // Init App
  document.getElementById('kuro-ssr-seo')?.remove();
  initCustomSelects();
  applyVisualSettings();
  initUserMenuAndSettings();
  KuroDynamicIsland.init();
  updateWatchlistBadge();
  syncModalInstance = initSyncModal();
  initShareModalListeners();
  initEpisodeNotificationManager();
  handleInitialRoute();
  refreshIcons();
});

// ─── Lifecycle Background Audio / Video Cutoff & History Flush ───────
function flushActiveWatchHistory() {
  if (getActiveViewId() === 'view-watch' && state.activeAnimeData && state.activeEpisodes[state.activeEpisodeIndex]) {
    const curEp = state.activeEpisodes[state.activeEpisodeIndex];
    const curTime = activePlayerInstance?.video?.currentTime || 0;
    const curDur = activePlayerInstance?.video?.duration || 0;
    saveHistory(state.activeAnimeData, curEp, curTime, curDur, curDur > 0 && curTime >= curDur - 25);
  }
}

window.addEventListener('pagehide', () => {
  flushActiveWatchHistory();
  stopVideoPlayback();
});
window.addEventListener('beforeunload', () => {
  flushActiveWatchHistory();
  stopVideoPlayback();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushActiveWatchHistory();
    if (activePlayerInstance?.video && !activePlayerInstance.video.paused) {
      try { activePlayerInstance.video.pause(); } catch (e) {}
    }
  }
});
