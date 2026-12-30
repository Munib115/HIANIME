/**
 * KuroAnime Netflix-Style Glassmorphic Video Player Engine
 * ========================================================
 * - 100% Ad-Free Direct HLS Streaming (via hls.js & FastAPI Resolver/Proxy)
 * - Multi-Quality Selector (Auto, 1080p FHD, 720p HD, 360p SD)
 * - Custom Multi-Language WebVTT Subtitles Renderer with Size Controls
 * - Netflix Skip Intro / Skip Outro & Auto-Next Episode Countdown
 * - Built-In Multi-Quality Episode Downloader with Live Progress Bar
 * - Mobile-First Touch Gestures (Double-tap seek, Auto-hide controls, Landscape lock)
 */
import Hls from 'hls.js';

const _RESOLVE_CACHE_TTL_MS = 10 * 60 * 1000;
const _clientResolveCache = new Map();
const _inflightResolves = new Map();
const _audioGraphByVideo = new WeakMap();

function _normalizeSoundBoost(val) {
  const num = parseFloat(val);
  if (!Number.isFinite(num) || num <= 1) return 1;
  return Math.min(2, Math.round(num * 20) / 20);
}

function _resolveStreamProxyBase(apiBase) {
  if (typeof window !== 'undefined') {
    const host = (window.location.hostname || '').toLowerCase();
    if (host.endsWith('.vercel.app') || host === 'localhost' || host === '127.0.0.1') {
      return '/api';
    }
  }
  return apiBase || '/api';
}

function _toAbsApiBase(apiBase) {
  const base = _resolveStreamProxyBase(apiBase);
  if (base.startsWith('http://') || base.startsWith('https://')) return base.replace(/\/$/, '');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}${base.startsWith('/') ? '' : '/'}${base}`.replace(/\/$/, '');
}

async function _fetchResolvePayload(apiBase, embedUrl, { signal, bypassCache = false } = {}) {
  if (!embedUrl || embedUrl.includes('flixcloud.cc')) return null;
  const now = Date.now();
  if (!bypassCache) {
    const cached = _clientResolveCache.get(embedUrl);
    if (cached && (now - cached.ts) < _RESOLVE_CACHE_TTL_MS) {
      return cached.data;
    }
    if (_inflightResolves.has(embedUrl)) {
      return await _inflightResolves.get(embedUrl);
    }
  } else {
    _clientResolveCache.delete(embedUrl);
  }

  const reqPromise = (async () => {
    const res = await fetch(`${apiBase}/player/resolve?url=${encodeURIComponent(embedUrl)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok || !data.master_url) {
      throw new Error('Invalid stream payload');
    }
    if (_clientResolveCache.size >= 25) {
      const oldestKey = _clientResolveCache.keys().next().value;
      if (oldestKey) _clientResolveCache.delete(oldestKey);
    }
    _clientResolveCache.set(embedUrl, { ts: Date.now(), data });
    return data;
  })();

  if (!bypassCache) {
    _inflightResolves.set(embedUrl, reqPromise);
  }
  try {
    return await reqPromise;
  } finally {
    _inflightResolves.delete(embedUrl);
  }
}

export function prefetchStreamResolve(apiBase, embedUrl) {
  if (!embedUrl || embedUrl.includes('flixcloud.cc')) return;
  const cached = _clientResolveCache.get(embedUrl);
  if (cached && (Date.now() - cached.ts) < _RESOLVE_CACHE_TTL_MS) return;
  _fetchResolvePayload(apiBase, embedUrl).catch(() => {});
}

function formatTime(sec) {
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

function parseVtt(vttText) {
  if (!vttText) return [];
  const cues = [];
  const blocks = vttText.replace(/\r\n/g, '\n').split(/\n\n+/);
  const timeRegex = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (timeRegex.test(lines[i])) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx === -1) continue;
    const m = lines[timeLineIdx].match(timeRegex);
    if (!m) continue;

    const start =
      (parseInt(m[1] || '0', 10) * 3600) +
      (parseInt(m[2], 10) * 60) +
      parseInt(m[3], 10) +
      parseInt(m[4], 10) / 1000;
    const end =
      (parseInt(m[5] || '0', 10) * 3600) +
      (parseInt(m[6], 10) * 60) +
      parseInt(m[7], 10) +
      parseInt(m[8], 10) / 1000;

    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

export class NetflixPlayer {
  constructor(options) {
    this.container = options.container;
    this.apiBase = options.apiBase || '/api';
    this.embedUrl = options.embedUrl;
    this.animeTitle = options.animeTitle || 'Anime';
    this.animeId = options.animeId;
    this.episodeNumber = options.episodeNumber || 1;
    this.episodeTitle = options.episodeTitle || '';
    this.episodeId = options.episodeId || '';
    this.audioType = options.audioType || 'sub';
    this.hasSub = options.hasSub !== false;
    this.hasDub = Boolean(options.hasDub);
    this.hasNextEp = Boolean(options.hasNextEp);
    this.hasPrevEp = Boolean(options.hasPrevEp);
    this.poster = options.poster || '';
    this.initialTime = Number(options.initialTime || 0);
    this.onShare = options.onShare || null;
    this.onBack = options.onBack || (() => {});
    this.onNextEpisode = options.onNextEpisode || (() => {});
    this.onPrevEpisode = options.onPrevEpisode || (() => {});
    this.onSwitchAudio = options.onSwitchAudio || (() => {});
    this.onPrefetchNext = options.onPrefetchNext || null;
    this.onServerFallback = options.onServerFallback || null;
    this.onStreamHealth = options.onStreamHealth || null;
    this.onToast = options.onToast || (() => {});
    this.onProgress = options.onProgress || null;
    this._resolveStartMs = 0;

    this.hls = null;
    this.video = null;
    this.streamData = null;
    this.cues = [];
    this.activeSubIndex = -1; // -1 = Off
    this.subSize = localStorage.getItem('kuro_sub_size') || 'md'; // sm | md | lg | xl
    this.autoSkip = localStorage.getItem('kuro_auto_skip') === 'true';
    this.playbackSpeed = 1;
    this.userVolume = Math.max(0.1, Math.min(1, parseFloat(localStorage.getItem('kuro_volume') || '1') || 1));
    this.soundBoost = _normalizeSoundBoost(localStorage.getItem('kuro_sound_boost') || '1');
    this.activeQuality = 'auto'; // 'auto' or height number
    this.controlsTimeout = null;
    this.isDestroyed = false;
    this.downloadAbortController = null;
    this.isDownloading = false;
    this.lastTapTime = 0;
    this.lastTapSide = null;
    this._unmuteGestureCleanup = null;
    this._audioGraph = null;
    this._audioInitPromise = null;
    this._pendingBoostCleanup = null;
    this._lastMediaErrorAt = 0;
    this._resolveAbortCtrl = null;
    this._resolveSeq = 0;
    this._activeBlobUrls = [];
    this._stallTimer = null;
    this._stallStartAt = 0;
    this._stallSnapshot = -1;
    this._stallStage = 0;
    this._reattachRetries = 0;
    this._netErrorRetries = 0;
    this._mediaErrorRetries = 0;
    this._prefetchDone = false;
    this._prefetchTimer = null;
    this.resumeKey = `kuro_pos_${this.animeId}_${this.episodeId}`;

    // Live sync with the global Settings modal
    this.settingsHandler = (e) => this.applyExternalSetting(e.detail || {});
    window.addEventListener('kuro:settings-changed', this.settingsHandler);

    this.mount();
  }

  async mount() {
    if (!this.container) return;
    this.renderShell();
    this.bindEvents();
    this.unlockVideoAudio();
    await this.resolveAndPlay();
  }

  unlockVideoAudio() {
    if (!this.video) return;
    try {
      this.clearAutoUnmuteGesture();
      this.video.muted = false;
      this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
      if (this.soundBoost > 1) {
        this._applyAudioBoostGain({ fromGesture: false });
      }
      this.updateVolumeUI();
    } catch (e) {}
  }

  armAutoUnmuteOnGesture() {
    this.clearAutoUnmuteGesture();
    const banner = this.root?.querySelector('#nf-unmute-banner');
    if (banner) banner.style.display = 'inline-flex';
    this.updateVolumeUI();

    const unmuteNow = () => {
      if (this.isDestroyed || !this.video) return;
      try {
        this.video.muted = false;
        this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
        if (this.soundBoost > 1) {
          this._applyAudioBoostGain({ fromGesture: true });
        }
        this.updateVolumeUI();
        if (this.video.paused) {
          this.video.play().catch(() => {});
        }
      } catch (e) {}
      this.clearAutoUnmuteGesture();
    };

    const events = ['pointerdown', 'touchstart', 'click', 'keydown'];
    events.forEach(ev => window.addEventListener(ev, unmuteNow, { once: true, capture: true, passive: true }));
    this._unmuteGestureCleanup = () => {
      events.forEach(ev => window.removeEventListener(ev, unmuteNow, { capture: true }));
      if (banner) banner.style.display = 'none';
    };
  }

  clearAutoUnmuteGesture() {
    if (this._unmuteGestureCleanup) {
      try { this._unmuteGestureCleanup(); } catch (e) {}
      this._unmuteGestureCleanup = null;
    }
    const banner = this.root?.querySelector('#nf-unmute-banner');
    if (banner) banner.style.display = 'none';
  }

  _clearPendingBoostGesture() {
    if (this._pendingBoostCleanup) {
      try { this._pendingBoostCleanup(); } catch {}
      this._pendingBoostCleanup = null;
    }
  }

  _armPendingBoostGesture() {
    if (this._pendingBoostCleanup || this.isDestroyed) return;
    const activateOnGesture = () => {
      this._clearPendingBoostGesture();
      if (!this.isDestroyed && this.soundBoost > 1) {
        this._applyAudioBoostGain({ fromGesture: true });
      }
    };
    const events = ['pointerdown', 'touchstart', 'click', 'keydown'];
    events.forEach(ev => window.addEventListener(ev, activateOnGesture, { once: true, capture: true, passive: true }));
    this._pendingBoostCleanup = () => {
      events.forEach(ev => window.removeEventListener(ev, activateOnGesture, { capture: true }));
    };
  }

  async _ensureAudioBooster({ fromGesture = false } = {}) {
    if (this.isDestroyed || !this.video) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    const existing = this._audioGraph || _audioGraphByVideo.get(this.video);
    if (existing && existing.ctx.state !== 'closed') {
      this._audioGraph = existing;
      if (existing.ctx.state === 'suspended') {
        try { await existing.ctx.resume(); } catch {}
      }
      return existing;
    }

    if (this._audioInitPromise) return this._audioInitPromise;

    this._audioInitPromise = (async () => {
      let ctx = null;
      try {
        ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        // Avoid wiring MediaElementAudioSourceNode into a suspended AudioContext
        // without a user gesture, which would silence native <video> audio.
        if (ctx.state !== 'running' && !fromGesture) {
          try { await ctx.close(); } catch {}
          this._armPendingBoostGesture();
          return null;
        }
        if (this.isDestroyed || !this.video) {
          try { await ctx.close(); } catch {}
          return null;
        }

        const source = ctx.createMediaElementSource(this.video);
        const gain = ctx.createGain();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -8;
        compressor.knee.value = 12;
        compressor.ratio.value = 12;
        compressor.attack.value = 0.002;
        compressor.release.value = 0.16;

        gain.gain.value = 1;
        source.connect(gain);
        gain.connect(compressor);
        compressor.connect(ctx.destination);

        const graph = { ctx, source, gain, compressor };
        _audioGraphByVideo.set(this.video, graph);
        this._audioGraph = graph;
        this._clearPendingBoostGesture();
        return graph;
      } catch {
        if (ctx && ctx.state !== 'closed') {
          try { await ctx.close(); } catch {}
        }
        return null;
      } finally {
        this._audioInitPromise = null;
      }
    })();

    return this._audioInitPromise;
  }

  async _applyAudioBoostGain({ fromGesture = false } = {}) {
    if (this.isDestroyed || !this.video) return;
    if (this.soundBoost <= 1 && !this._audioGraph && !_audioGraphByVideo.get(this.video)) {
      return;
    }
    const graph = await this._ensureAudioBooster({ fromGesture });
    if (!graph || this.isDestroyed || graph.ctx.state === 'closed') return;
    const now = graph.ctx.currentTime;
    graph.gain.gain.setTargetAtTime(this.soundBoost, now, 0.015);
    graph.compressor.threshold.setTargetAtTime(this.soundBoost > 1 ? -8 : 0, now, 0.02);
  }

  _teardownAudioBooster() {
    this._clearPendingBoostGesture();
    if (this._audioGraph) {
      const { ctx, source, gain, compressor } = this._audioGraph;
      this._audioGraph = null;
      try { source.disconnect(); } catch {}
      try { gain.disconnect(); } catch {}
      try { compressor.disconnect(); } catch {}
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    }
  }

  setSoundBoost(val, { fromGesture = false, emit = true, silent = false } = {}) {
    const normalized = _normalizeSoundBoost(val);
    this.soundBoost = normalized;
    if (normalized > 1 && this.video) {
      this.userVolume = 1;
      try {
        this.video.muted = false;
        this.video.volume = 1;
        localStorage.setItem('kuro_volume', '1');
      } catch {}
      this.clearAutoUnmuteGesture();
    }
    try { localStorage.setItem('kuro_sound_boost', String(normalized)); } catch {}
    this.updateVolumeUI();
    this._applyAudioBoostGain({ fromGesture });

    if (emit) {
      window.dispatchEvent(new CustomEvent('kuro:settings-changed', {
        detail: { key: 'soundBoost', value: normalized, source: 'player' }
      }));
    }
    if (!silent) {
      const pct = Math.round(normalized * 100);
      this.onToast(normalized > 1 ? `Sound Booster: ${pct}%` : 'Sound Booster: Off (100%)');
    }
  }

  renderShell() {
    const epLabel = `E${this.episodeNumber}${this.episodeTitle ? ` • ${this.episodeTitle}` : ''}`;
    this.container.innerHTML = `
      <div class="nf-player-root controls-visible" id="nf-player-root" tabindex="0">
        <!-- Ambient Video Canvas -->
        <video
          id="nf-video-el"
          class="nf-video-element"
          playsinline
          webkit-playsinline
          preload="auto"
          crossorigin="anonymous"
          ${this.poster ? `poster="${this.poster}"` : ''}
        ></video>

        <!-- Custom Subtitle Overlay -->
        <div class="nf-subtitle-layer sub-size-${this.subSize}" id="nf-subtitle-layer"></div>

        <!-- Double-Tap Seek Ripple Feedback -->
        <div class="nf-seek-ripple left" id="nf-ripple-left">
          <div class="nf-ripple-icon">-10s</div>
        </div>
        <div class="nf-seek-ripple right" id="nf-ripple-right">
          <div class="nf-ripple-icon">+10s</div>
        </div>

        <!-- Center Loading / Buffering Glass Spinner -->
        <div class="nf-loader-overlay active" id="nf-loader-overlay">
          <div class="nf-spinner-ring"></div>
          <div class="nf-loader-text" id="nf-loader-text">Loading stream...</div>
        </div>

        <!-- Top Bar -->
        <div class="nf-top-bar" id="nf-top-bar">
          <div class="nf-top-left">
            <button type="button" class="nf-glass-icon-btn nf-player-back-btn" id="nf-player-back-btn" title="Back" aria-label="Back">
              <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
            </button>
            <div class="nf-top-titles">
              <span class="nf-top-anime">${this.animeTitle}</span>
              <span class="nf-top-ep">${epLabel}</span>
            </div>
          </div>
          <div class="nf-top-right">
            <div class="nf-audio-pill-group">
              <button type="button" class="nf-audio-pill ${this.audioType === 'sub' ? 'active' : ''}" data-audio="sub" ${!this.hasSub ? 'disabled' : ''}>SUB</button>
              <button type="button" class="nf-audio-pill ${this.audioType === 'dub' ? 'active' : ''}" data-audio="dub" ${!this.hasDub ? 'disabled' : ''}>DUB</button>
            </div>
            <button type="button" class="nf-glass-pill-btn nf-embed-fallback-btn" id="nf-fallback-embed-btn" title="Switch to Embed Server">
              <span>Embed</span>
            </button>
          </div>
        </div>

        <!-- Center Glass Playback Controls -->
        <div class="nf-center-controls" id="nf-center-controls">
          <button type="button" class="nf-center-btn secondary" id="nf-center-rw" aria-label="Rewind 10 seconds">
            <svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
              <path d="M3 3v5h5"/>
            </svg>
            <span class="nf-center-sec">10</span>
          </button>

          <button type="button" class="nf-center-btn primary" id="nf-center-play" aria-label="Play or Pause">
            <svg class="icon-play" viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>
            <svg class="icon-pause" viewBox="0 0 24 24" width="32" height="32" fill="currentColor" style="display:none"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
          </button>

          <button type="button" class="nf-center-btn secondary" id="nf-center-ff" aria-label="Forward 10 seconds">
            <svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" stroke-width="2" fill="none">
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/>
              <path d="M21 3v5h-5"/>
            </svg>
            <span class="nf-center-sec">10</span>
          </button>
        </div>

        <!-- Autoplay Muted Unmute Pill -->
        <button type="button" class="nf-unmute-banner" id="nf-unmute-banner" style="display:none">
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.8" fill="none"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
          <span>Tap to unmute</span>
        </button>

        <!-- Netflix Skip Intro / Skip Outro Floating Button -->
        <button type="button" class="nf-skip-btn" id="nf-skip-btn" style="display:none">
          <span id="nf-skip-label">Skip Intro</span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2.5"/></svg>
        </button>

        <!-- Next Episode Floating Prompt -->
        <button type="button" class="nf-next-ep-prompt" id="nf-next-ep-prompt" style="display:none">
          <span>Next Episode</span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2.5"/></svg>
        </button>

        <!-- Popover Menu: Subtitles (CC) -->
        <div class="nf-popover" id="nf-popover-subs">
          <div class="nf-popover-header">
            <span>Subtitles / CC</span>
            <div class="nf-sub-size-pills">
              <button type="button" class="nf-size-btn ${this.subSize === 'sm' ? 'active' : ''}" data-size="sm">S</button>
              <button type="button" class="nf-size-btn ${this.subSize === 'md' ? 'active' : ''}" data-size="md">M</button>
              <button type="button" class="nf-size-btn ${this.subSize === 'lg' ? 'active' : ''}" data-size="lg">L</button>
              <button type="button" class="nf-size-btn ${this.subSize === 'xl' ? 'active' : ''}" data-size="xl">XL</button>
            </div>
          </div>
          <div class="nf-popover-list" id="nf-subs-list">
            <button type="button" class="nf-popover-item active" data-sub-idx="-1">Off</button>
          </div>
        </div>

        <!-- Popover Menu: Quality, Speed & Sound Booster -->
        <div class="nf-popover nf-popover-settings" id="nf-popover-settings">
          <div class="nf-popover-section">
            <div class="nf-popover-header">
              <span>Video Quality</span>
              <label class="nf-autoskip-toggle">
                <input type="checkbox" id="nf-autoskip-cb" ${this.autoSkip ? 'checked' : ''} />
                <span>Auto-Skip Intro</span>
              </label>
            </div>
            <div class="nf-popover-list" id="nf-quality-list">
              <button type="button" class="nf-popover-item active" data-quality="auto">Auto (1080p HD)</button>
            </div>
          </div>

          <div class="nf-popover-section">
            <div class="nf-popover-header">
              <span>Playback Speed</span>
            </div>
            <div class="nf-speed-pills" id="nf-speed-pills">
              ${[0.5, 0.75, 1, 1.25, 1.5, 2].map(s => `
                <button type="button" class="nf-speed-btn ${s === 1 ? 'active' : ''}" data-speed="${s}">${s}x</button>
              `).join('')}
            </div>
          </div>

          <div class="nf-popover-section">
            <div class="nf-popover-header">
              <span>Sound Booster</span>
              <span class="nf-popover-meta ${this.soundBoost > 1 ? 'active' : ''}" id="nf-boost-status">${Math.round(this.soundBoost * 100)}%</span>
            </div>
            <div class="nf-boost-pills" id="nf-boost-pills">
              ${[{ val: 1, label: '100%' }, { val: 1.5, label: '150%' }, { val: 2, label: '200%' }].map(b => `
                <button type="button" class="nf-boost-btn ${Math.abs(this.soundBoost - b.val) < 0.01 ? 'active' : ''}" data-boost="${b.val}">${b.label}</button>
              `).join('')}
            </div>
          </div>

          <div class="nf-popover-actions">
            <button type="button" class="nf-popover-action-btn" id="nf-pop-share-btn">
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.6" fill="none"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
              <span>Share</span>
            </button>
            <button type="button" class="nf-popover-action-btn" id="nf-pop-download-btn">
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Download</span>
            </button>
          </div>
        </div>

        <!-- In-Player Episode Download Glass Modal -->
        <div class="nf-download-modal" id="nf-download-modal">
          <div class="nf-download-card">
            <div class="nf-download-header">
              <div>
                <div class="nf-download-title">Download Episode ${this.episodeNumber}</div>
                <div class="nf-download-sub">${this.animeTitle} • ${this.audioType.toUpperCase()}</div>
              </div>
              <button type="button" class="nf-modal-close" id="nf-download-close" aria-label="Close download menu">
                <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.8" fill="none"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>

            <div class="nf-download-body" id="nf-download-options">
              <!-- Populated once stream resolves -->
            </div>

            <div class="nf-download-progress-box" id="nf-download-progress-box" style="display:none">
              <div class="nf-dl-status-row">
                <span id="nf-dl-status-label">Downloading 1080p FHD...</span>
                <span id="nf-dl-status-pct">0%</span>
              </div>
              <div class="nf-dl-bar-track">
                <div class="nf-dl-bar-fill" id="nf-dl-bar-fill" style="width:0%"></div>
              </div>
              <div class="nf-dl-meta-row">
                <span id="nf-dl-meta-bytes">0.0 MB downloaded</span>
                <button type="button" class="nf-dl-cancel-btn" id="nf-dl-cancel-btn">Cancel</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Bottom Glass Control Bar -->
        <div class="nf-bottom-bar" id="nf-bottom-bar">
          <!-- Scrubber Timeline -->
          <div class="nf-timeline-container" id="nf-timeline-container">
            <div class="nf-timeline-tooltip" id="nf-timeline-tooltip">0:00</div>
            <div class="nf-timeline-track">
              <div class="nf-timeline-buffered" id="nf-timeline-buffered"></div>
              <div class="nf-timeline-marker" id="nf-timeline-intro-marker" style="display:none"></div>
              <div class="nf-timeline-progress" id="nf-timeline-progress">
                <div class="nf-timeline-thumb"></div>
              </div>
            </div>
          </div>

          <!-- Controls Row -->
          <div class="nf-controls-row">
            <div class="nf-controls-left">
              <button type="button" class="nf-ctrl-btn" id="nf-btn-play" aria-label="Play/Pause">
                <svg class="icon-play" viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                <svg class="icon-pause" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style="display:none"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn nf-hide-mobile" id="nf-btn-rw" title="Rewind 10s" aria-label="Rewind 10 seconds">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn nf-hide-mobile" id="nf-btn-ff" title="Forward 10s" aria-label="Forward 10 seconds">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
              </button>

              <div class="nf-volume-group">
                <button type="button" class="nf-ctrl-btn" id="nf-btn-mute" aria-label="Mute/Unmute">
                  <svg class="icon-vol-high" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                  <svg class="icon-vol-mute" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none" style="display:none"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                </button>
                <input type="range" class="nf-volume-slider nf-hide-mobile" id="nf-volume-slider" min="0" max="2" step="0.05" value="${this.soundBoost > 1 ? this.soundBoost : this.userVolume}" aria-label="Volume" />
              </div>

              <div class="nf-time-display">
                <span id="nf-time-cur">0:00</span>
                <span class="nf-time-sep">/</span>
                <span id="nf-time-dur">0:00</span>
              </div>
            </div>

            <div class="nf-controls-right">
              <button type="button" class="nf-ctrl-btn" id="nf-btn-subs" title="Subtitles (CC)" aria-label="Subtitles">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn" id="nf-btn-settings" title="Settings" aria-label="Player Settings">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn nf-hide-mobile" id="nf-btn-share" title="Share Episode" aria-label="Share">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn nf-hide-mobile" id="nf-btn-download" title="Download Episode" aria-label="Download">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </button>

              ${this.hasNextEp ? `
                <button type="button" class="nf-ctrl-btn" id="nf-btn-next" title="Next Episode" aria-label="Next Episode">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2"/></svg>
                </button>
              ` : ''}

              <button type="button" class="nf-ctrl-btn nf-hide-mobile" id="nf-btn-pip" title="Picture-in-Picture" aria-label="Picture-in-Picture">
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><rect x="2" y="4" width="20" height="15" rx="2"/><rect x="12" y="11" width="8" height="6" rx="1"/></svg>
              </button>

              <button type="button" class="nf-ctrl-btn" id="nf-btn-fs" aria-label="Fullscreen">
                <svg class="icon-fs-enter" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
                <svg class="icon-fs-exit" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="1.6" fill="none" style="display:none"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.root = this.container.querySelector('#nf-player-root');
    this.video = this.container.querySelector('#nf-video-el');
  }

  bindEvents() {
    if (!this.root || !this.video) return;

    const scheduleHideControls = (delay = 4200) => {
      clearTimeout(this.controlsTimeout);
      if (this.video && !this.video.paused) {
        this.controlsTimeout = setTimeout(() => {
          if (!this.isPopoverOpen() && this.video && !this.video.paused) {
            this.root?.classList.remove('controls-visible');
          }
        }, delay);
      }
    };

    const showControls = (delay = 4200) => {
      if (!this.root) return;
      this.root.classList.add('controls-visible');
      scheduleHideControls(delay);
    };

    // Desktop mouse movement shows controls; ignore synthetic mousemove after mobile touch
    this.root.addEventListener('mousemove', () => {
      if (Date.now() - (this._lastTouchTime || 0) < 850) return;
      showControls(3500);
    }, { passive: true });

    // Prevent ghost clicks when a tap was only meant to reveal hidden controls
    this.root.addEventListener('click', (e) => {
      if (Date.now() - (this._justRevealedAt || 0) < 380) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    // Mobile touch handling: single tap toggles controls cleanly; double tap seeks 10s
    this.root.addEventListener('touchstart', (e) => {
      this._lastTouchTime = Date.now();
      const isVisible = this.root.classList.contains('controls-visible') || this.video.paused;

      // If controls are currently hidden, any tap on the player reveals them first
      if (!isVisible) {
        this._justRevealedAt = Date.now();
        showControls(4500);
        return;
      }

      const hitInteractive = e.target.closest(
        'button, input, a, .nf-timeline-container, .nf-popover, .nf-download-card, .nf-top-bar, .nf-bottom-bar'
      );
      if (hitInteractive) {
        showControls(4500);
        return;
      }

      if (this.isPopoverOpen()) {
        this.closeAllPopovers();
        showControls(4500);
        return;
      }

      const now = Date.now();
      const rect = this.root.getBoundingClientRect();
      const touchX = e.touches[0].clientX - rect.left;
      const side = touchX < rect.width * 0.36 ? 'left' : (touchX > rect.width * 0.64 ? 'right' : 'center');

      if (side !== 'center' && now - this.lastTapTime < 300 && this.lastTapSide === side) {
        if (e.cancelable) e.preventDefault();
        if (side === 'left') {
          this.seekRelative(-10);
          this.triggerRipple('left');
        } else {
          this.seekRelative(10);
          this.triggerRipple('right');
        }
        showControls(4500);
        this.lastTapTime = 0;
        return;
      }
      this.lastTapTime = now;
      this.lastTapSide = side;

      // Controls were already visible and user tapped empty video area -> hide controls
      clearTimeout(this.controlsTimeout);
      this.root.classList.remove('controls-visible');
    }, { passive: false });

    // Desktop click on video toggles play/pause; ignore synthetic click after mobile touch
    this.video.addEventListener('click', () => {
      if (Date.now() - (this._lastTouchTime || 0) < 850) return;
      if (this.isPopoverOpen()) {
        this.closeAllPopovers();
        return;
      }
      this.togglePlay();
    });

    // Play / Pause buttons
    const playBtns = [
      this.root.querySelector('#nf-center-play'),
      this.root.querySelector('#nf-btn-play'),
    ];
    playBtns.forEach(btn => btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePlay();
    }));

    // Rewind / Forward 10s
    [this.root.querySelector('#nf-center-rw'), this.root.querySelector('#nf-btn-rw')].forEach(btn => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.seekRelative(-10);
        this.triggerRipple('left');
      });
    });

    [this.root.querySelector('#nf-center-ff'), this.root.querySelector('#nf-btn-ff')].forEach(btn => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.seekRelative(10);
        this.triggerRipple('right');
      });
    });

    // Volume & Mute
    const muteBtn = this.root.querySelector('#nf-btn-mute');
    const volSlider = this.root.querySelector('#nf-volume-slider');
    const unmuteBanner = this.root.querySelector('#nf-unmute-banner');
    unmuteBanner?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.video.muted = false;
      this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
      if (this.soundBoost > 1) {
        this._applyAudioBoostGain({ fromGesture: true });
      }
      this.clearAutoUnmuteGesture();
      this.updateVolumeUI();
    });
    muteBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.video.muted = !this.video.muted;
      if (!this.video.muted) {
        this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
        if (this.soundBoost > 1) {
          this._applyAudioBoostGain({ fromGesture: true });
        }
        this.clearAutoUnmuteGesture();
      }
      this.updateVolumeUI();
    });
    volSlider?.addEventListener('input', (e) => {
      e.stopPropagation();
      const rawVal = Math.max(0, Math.min(2, parseFloat(e.target.value) || 0));
      const prevBoost = this.soundBoost;
      if (rawVal <= 1) {
        this.video.volume = rawVal;
        this.video.muted = rawVal === 0;
        this.soundBoost = 1;
        if (rawVal > 0) {
          this.userVolume = rawVal;
          try { localStorage.setItem('kuro_volume', String(rawVal)); } catch (err) {}
          this.clearAutoUnmuteGesture();
        }
      } else {
        this.userVolume = 1;
        this.soundBoost = _normalizeSoundBoost(rawVal);
        this.video.muted = false;
        this.video.volume = 1;
        try { localStorage.setItem('kuro_volume', '1'); } catch (err) {}
        this.clearAutoUnmuteGesture();
      }

      if (this.soundBoost !== prevBoost) {
        try { localStorage.setItem('kuro_sound_boost', String(this.soundBoost)); } catch (err) {}
        this._applyAudioBoostGain({ fromGesture: true });
        window.dispatchEvent(new CustomEvent('kuro:settings-changed', {
          detail: { key: 'soundBoost', value: this.soundBoost, source: 'player' }
        }));
      }
      this.updateVolumeUI();
    });

    // Video Media Events
    this.video.addEventListener('play', () => {
      this.updatePlayUI();
      if (this.soundBoost > 1 && this._audioGraph?.ctx?.state === 'suspended') {
        this._audioGraph.ctx.resume().catch(() => {});
      }
      showControls();
    });
    this.video.addEventListener('pause', () => {
      this._clearStallWatchdog();
      this.updatePlayUI();
      this.root?.classList.add('controls-visible');
    });
    this.video.addEventListener('waiting', () => {
      this.setLoader(true, 'Buffering stream...');
      this._armStallWatchdog();
    });
    this.video.addEventListener('stalled', () => {
      if (!this.video?.paused) {
        this._armStallWatchdog();
      }
    });
    this.video.addEventListener('playing', () => {
      this._clearStallWatchdog();
      this._netErrorRetries = 0;
      this.setLoader(false);
      // Warm next episode metadata & resolve once current episode streams smoothly
      if (!this._prefetchDone && typeof this.onPrefetchNext === 'function') {
        clearTimeout(this._prefetchTimer);
        this._prefetchTimer = setTimeout(() => {
          if (!this.isDestroyed && this.video && !this.video.paused && !this._prefetchDone) {
            this._prefetchDone = true;
            try { this.onPrefetchNext(); } catch {}
          }
        }, 4000);
      }
    });
    this.video.addEventListener('canplay', () => {
      this._clearStallWatchdog();
      this.setLoader(false);
    });
    this.video.addEventListener('loadedmetadata', () => {
      this.updateTimeUI();
      this.restoreSavedPosition();
      this.renderIntroMarker();
    });
    this.video.addEventListener('timeupdate', () => {
      const cur = this.video?.currentTime || 0;
      if (this._stallTimer && Math.abs(cur - this._stallSnapshot) > 0.2) {
        this._clearStallWatchdog();
        this.setLoader(false);
      }
      this.updateTimeUI();
      this.updateSubtitles();
      this.updateSkipButtons();
      this.saveCurrentPosition();
    });
    this.video.addEventListener('progress', () => {
      this.updateBufferedUI();
    });
    this.video.addEventListener('ended', () => {
      this._clearStallWatchdog();
      const autoplayOn = localStorage.getItem('kuro_setting_autoplay') !== 'false';
      if (this.hasNextEp && autoplayOn) {
        this.onToast('Playing Next Episode...');
        this.onNextEpisode();
      }
    });

    // Timeline Scrubber (Mouse & Touch)
    const timeline = this.root.querySelector('#nf-timeline-container');
    const tooltip = this.root.querySelector('#nf-timeline-tooltip');
    let isScrubbing = false;

    const scrubToEvent = (clientX, commit = false) => {
      if (!timeline || !this.video.duration) return;
      const rect = timeline.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetTime = pct * this.video.duration;
      if (tooltip) {
        tooltip.textContent = formatTime(targetTime);
        tooltip.style.left = `${pct * 100}%`;
      }
      if (commit) {
        this.video.currentTime = targetTime;
        this.updateTimeUI();
      }
    };

    timeline?.addEventListener('mousemove', (e) => {
      scrubToEvent(e.clientX, isScrubbing);
    });
    timeline?.addEventListener('mousedown', (e) => {
      isScrubbing = true;
      scrubToEvent(e.clientX, true);
    });
    window.addEventListener('mouseup', () => {
      isScrubbing = false;
    });
    timeline?.addEventListener('touchstart', (e) => {
      e.stopPropagation();
      isScrubbing = true;
      if (e.touches[0]) scrubToEvent(e.touches[0].clientX, true);
    }, { passive: true });
    timeline?.addEventListener('touchmove', (e) => {
      e.stopPropagation();
      if (e.touches[0]) scrubToEvent(e.touches[0].clientX, true);
    }, { passive: true });
    timeline?.addEventListener('touchend', () => {
      isScrubbing = false;
    });

    // Popover Toggles (CC & Settings)
    const subsBtn = this.root.querySelector('#nf-btn-subs');
    const settingsBtn = this.root.querySelector('#nf-btn-settings');
    const subsPop = this.root.querySelector('#nf-popover-subs');
    const settingsPop = this.root.querySelector('#nf-popover-settings');

    subsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = subsPop?.classList.contains('open');
      this.closeAllPopovers();
      if (!wasOpen) subsPop?.classList.add('open');
    });

    settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = settingsPop?.classList.contains('open');
      this.closeAllPopovers();
      if (!wasOpen) settingsPop?.classList.add('open');
    });

    // Subtitle Size Buttons
    this.root.querySelectorAll('.nf-size-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.subSize = btn.dataset.size;
        localStorage.setItem('kuro_sub_size', this.subSize);
        this.root.querySelectorAll('.nf-size-btn').forEach(b => b.classList.toggle('active', b === btn));
        const subLayer = this.root.querySelector('#nf-subtitle-layer');
        if (subLayer) {
          subLayer.className = `nf-subtitle-layer sub-size-${this.subSize}`;
        }
      });
    });

    // Playback Speed Buttons
    this.root.querySelectorAll('.nf-speed-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const spd = parseFloat(btn.dataset.speed);
        this.playbackSpeed = spd;
        this.video.playbackRate = spd;
        this.root.querySelectorAll('.nf-speed-btn').forEach(b => b.classList.toggle('active', b === btn));
        this.onToast(`Playback speed: ${spd}x`);
      });
    });

    // Sound Booster Preset Buttons (100% / 150% / 200%)
    this.root.querySelectorAll('.nf-boost-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const boost = parseFloat(btn.dataset.boost || '1');
        this.setSoundBoost(boost, { fromGesture: true });
      });
    });

    // Auto-Skip Intro Checkbox
    const autoSkipCb = this.root.querySelector('#nf-autoskip-cb');
    autoSkipCb?.addEventListener('change', (e) => {
      this.autoSkip = e.target.checked;
      localStorage.setItem('kuro_auto_skip', String(this.autoSkip));
      window.dispatchEvent(new CustomEvent('kuro:settings-changed', { detail: { key: 'autoSkip', value: this.autoSkip, source: 'player' } }));
      this.onToast(this.autoSkip ? 'Auto-Skip Intro enabled' : 'Auto-Skip Intro disabled');
    });

    // Skip Intro / Outro Button
    const skipBtn = this.root.querySelector('#nf-skip-btn');
    skipBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = parseFloat(skipBtn.dataset.target || '0');
      if (target > 0) {
        this.video.currentTime = target;
        skipBtn.style.display = 'none';
      }
    });

    // In-Player Back Button
    this.root.querySelector('#nf-player-back-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (isFs) {
        try {
          if (document.exitFullscreen) await document.exitFullscreen();
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
        } catch (err) {}
      }
      this.onBack();
    });

    // Next Episode Buttons (Preserve landscape & fullscreen during user interaction)
    [this.root.querySelector('#nf-btn-next'), this.root.querySelector('#nf-next-ep-prompt')].forEach(btn => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
          const isLandscape = window.matchMedia('(orientation: landscape)').matches || (window.innerWidth > window.innerHeight);
          if ((isFs || isLandscape) && screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(() => {});
          }
        } catch (err) {}
        this.onNextEpisode();
      });
    });

    // Audio Quick Switch Pills inside Player
    this.root.querySelectorAll('.nf-audio-pill').forEach(pill => {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (pill.disabled) return;
        const targetAudio = pill.dataset.audio;
        if (!targetAudio) return;
        this.audioType = targetAudio;
        this.updateAudioUI();
        if (typeof this.onSwitchAudio === 'function') {
          this.onSwitchAudio(targetAudio);
        }
      });
    });

    // Download Modal Triggers
    const dlModal = this.root.querySelector('#nf-download-modal');
    [this.root.querySelector('#nf-btn-download'), this.root.querySelector('#nf-pop-download-btn')].forEach(btn => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllPopovers();
        dlModal?.classList.add('open');
      });
    });
    this.root.querySelector('#nf-download-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      dlModal?.classList.remove('open');
    });
    dlModal?.addEventListener('click', (e) => {
      if (e.target === dlModal) dlModal.classList.remove('open');
    });
    this.root.querySelector('#nf-dl-cancel-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.downloadAbortController) {
        this.downloadAbortController.abort();
      }
    });

    // Share Episode & Timestamp Trigger
    [this.root.querySelector('#nf-btn-share'), this.root.querySelector('#nf-pop-share-btn')].forEach(btn => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeAllPopovers();
        if (typeof this.onShare === 'function') {
          this.onShare({
            currentTime: this.getCurrentTime(),
            duration: this.getDuration(),
            episodeNumber: this.episodeNumber,
            episodeTitle: this.episodeTitle,
          });
        }
      });
    });

    // Fallback to Embed Server Button
    this.root.querySelector('#nf-fallback-embed-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchToIframeFallback();
    });

    // Picture-in-Picture
    this.root.querySelector('#nf-btn-pip')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else if (this.video.requestPictureInPicture) {
          await this.video.requestPictureInPicture();
        }
      } catch (err) {
        this.onToast('Picture-in-Picture not supported on this device');
      }
    });

    // Fullscreen
    this.root.querySelector('#nf-btn-fs')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFullscreen();
    });

    document.addEventListener('fullscreenchange', () => this.updateFullscreenUI());
    document.addEventListener('webkitfullscreenchange', () => this.updateFullscreenUI());

    // Keyboard Shortcuts
    this.keyHandler = (e) => {
      if (this.isDestroyed) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (!document.getElementById('view-watch')?.classList.contains('active')) return;

      if (e.code === 'Space' || e.key === 'k') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        this.seekRelative(10);
        this.triggerRipple('right');
      } else if (e.key === 'ArrowLeft' || e.key === 'j') {
        e.preventDefault();
        this.seekRelative(-10);
        this.triggerRipple('left');
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        this.toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        this.video.muted = !this.video.muted;
        if (!this.video.muted) {
          this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
          if (this.soundBoost > 1) this._applyAudioBoostGain({ fromGesture: true });
        }
        this.updateVolumeUI();
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (document.fullscreenElement || this.root?.contains(document.activeElement))) {
        e.preventDefault();
        const curEff = (this.video.muted || this.video.volume === 0)
          ? 0
          : (this.soundBoost > 1 ? this.soundBoost : this.video.volume);
        const delta = e.key === 'ArrowUp' ? 0.1 : -0.1;
        const nextEff = Math.max(0, Math.min(2, Math.round((curEff + delta) * 20) / 20));
        if (nextEff <= 1) {
          this.video.volume = nextEff;
          this.video.muted = nextEff === 0;
          this.soundBoost = 1;
          if (nextEff > 0) {
            this.userVolume = nextEff;
            try { localStorage.setItem('kuro_volume', String(nextEff)); } catch {}
          }
          try { localStorage.setItem('kuro_sound_boost', '1'); } catch {}
          this._applyAudioBoostGain({ fromGesture: true });
        } else {
          this.setSoundBoost(nextEff, { fromGesture: true, silent: true });
        }
        this.updateVolumeUI();
        this.onToast(`Volume: ${Math.round(nextEff * 100)}%`);
      }
    };
    window.addEventListener('keydown', this.keyHandler);
  }

  isPopoverOpen() {
    if (!this.root) return false;
    return (
      this.root.querySelector('#nf-popover-subs')?.classList.contains('open') ||
      this.root.querySelector('#nf-popover-settings')?.classList.contains('open') ||
      this.root.querySelector('#nf-download-modal')?.classList.contains('open')
    );
  }

  closeAllPopovers() {
    if (!this.root) return;
    this.root.querySelector('#nf-popover-subs')?.classList.remove('open');
    this.root.querySelector('#nf-popover-settings')?.classList.remove('open');
  }

  _createBlobPlaylistUrl(playlistText) {
    if (!playlistText) return null;
    try {
      const absBase = _toAbsApiBase(this.apiBase);
      const normalized = playlistText.replace(
        /\/api\/player\/(segment|hls|vtt)\?url=/g,
        `${absBase}/player/$1?url=`
      );
      const blob = new Blob([normalized], { type: 'application/vnd.apple.mpegurl' });
      const blobUrl = URL.createObjectURL(blob);
      this._activeBlobUrls.push(blobUrl);
      return blobUrl;
    } catch {
      return null;
    }
  }

  _revokeBlobUrls() {
    if (!this._activeBlobUrls?.length) return;
    for (const u of this._activeBlobUrls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    this._activeBlobUrls = [];
  }

  _clearStallWatchdog() {
    if (this._stallTimer) {
      clearInterval(this._stallTimer);
      this._stallTimer = null;
    }
    this._stallStartAt = 0;
    this._stallStage = 0;
  }

  _tryNudgeBufferedHole(kickLoad = false) {
    if (this.isDestroyed || !this.video) return false;
    const cur = this.video.currentTime || 0;
    const buf = this.video.buffered;
    if (buf && buf.length) {
      for (let i = 0; i < buf.length; i++) {
        const start = buf.start(i);
        const end = buf.end(i);
        if (start > cur + 0.04 && start - cur <= 3.0) {
          this.video.currentTime = start + 0.05;
          this.video.play().catch(() => {});
          return true;
        }
        if (cur >= start && cur < end - 0.15) {
          // Inside a buffered range already; ensure playback resumes
          if (this.video.paused === false && this.video.readyState >= 3) {
            this.video.play().catch(() => {});
            return true;
          }
        }
      }
    }
    if (kickLoad && this.hls) {
      try {
        this.hls.startLoad(cur > 0 ? cur : -1);
      } catch {}
    }
    return false;
  }

  _armStallWatchdog() {
    if (this.isDestroyed || !this.video || this.video.paused || this.video.ended) return;
    if (this._stallTimer) return;
    this._stallStartAt = Date.now();
    this._stallSnapshot = this.video.currentTime || 0;
    this._stallStage = 0;

    this._stallTimer = setInterval(() => {
      if (this.isDestroyed || !this.video || this.video.paused || this.video.ended) {
        this._clearStallWatchdog();
        return;
      }
      const cur = this.video.currentTime || 0;
      if (Math.abs(cur - this._stallSnapshot) > 0.25) {
        this._clearStallWatchdog();
        this.setLoader(false);
        return;
      }
      const elapsed = Date.now() - this._stallStartAt;
      if (elapsed >= 3200 && this._stallStage < 1) {
        this._stallStage = 1;
        this.setLoader(true, 'Reconnecting stream...');
        this._tryNudgeBufferedHole(true);
      } else if (elapsed >= 7200 && this._stallStage < 2) {
        this._stallStage = 2;
        if (this.hls) {
          try { this.hls.recoverMediaError(); } catch {}
        }
        if (!this._tryNudgeBufferedHole(true) && cur > 0) {
          try { this.video.currentTime = cur + 0.15; } catch {}
        }
        this.video.play().catch(() => {});
      } else if (elapsed >= 13500 && this._stallStage < 3) {
        this._stallStage = 3;
        this._clearStallWatchdog();
        if (this._reattachRetries < 2) {
          this._reattachRetries += 1;
          this.resolveAndPlay({ seekTime: cur > 1 ? cur : null, bypassCache: true });
        } else {
          this._handleFatalStreamFailure();
        }
      }
    }, 1000);
  }

  async resolveAndPlay({ seekTime = null, bypassCache = false } = {}) {
    if (this.embedUrl && (this.embedUrl.includes('flixcloud.cc') || this.embedUrl.includes('megaplay.buzz'))) {
      this.switchToIframeFallback();
      return;
    }

    if (this._resolveAbortCtrl) {
      try { this._resolveAbortCtrl.abort(); } catch {}
    }
    const ctrl = new AbortController();
    this._resolveAbortCtrl = ctrl;
    const seq = ++this._resolveSeq;
    this._resolveStartMs = performance.now ? performance.now() : Date.now();

    if (!bypassCache && _clientResolveCache.has(this.embedUrl)) {
      this.setLoader(true, 'Starting stream...');
    } else {
      this.setLoader(true, bypassCache ? 'Reconnecting stream...' : 'Loading stream...');
    }

    try {
      const data = await _fetchResolvePayload(this.apiBase, this.embedUrl, {
        signal: ctrl.signal,
        bypassCache,
      });

      if (this.isDestroyed || seq !== this._resolveSeq || !data) return;
      this.streamData = data;

      this.populateQualityMenu(data.qualities || []);
      this.populateSubtitlesMenu(data.subtitles || []);
      this.populateDownloadOptions(data.qualities || []);

      // Honour the "Preferred Quality" setting from the Settings modal
      this.applyQuality(this.getPreferredQualityIdx(), { seekTime, silent: true });
    } catch (err) {
      if (err?.name === 'AbortError' || this.isDestroyed || seq !== this._resolveSeq) return;
      console.warn('[NetflixPlayer] Direct stream resolve failed:', err);
      if (typeof this.onStreamHealth === 'function') {
        try { this.onStreamHealth({ embedUrl: this.embedUrl, ok: false, reason: 'resolve_failed' }); } catch {}
      }
      const curTime = this.getCurrentTime();
      if (!bypassCache && typeof this.onServerFallback === 'function') {
        try {
          const switched = await this.onServerFallback(this.embedUrl, curTime);
          if (switched) return;
        } catch {}
      }
      this.switchToIframeFallback();
    }
  }

  async _handleFatalStreamFailure() {
    if (this.isDestroyed) return;
    if (typeof this.onStreamHealth === 'function') {
      try { this.onStreamHealth({ embedUrl: this.embedUrl, ok: false, reason: 'fatal_error' }); } catch {}
    }
    const curTime = this.getCurrentTime();
    if (typeof this.onServerFallback === 'function') {
      try {
        const switched = await this.onServerFallback(this.embedUrl, curTime);
        if (switched) return;
      } catch {}
    }
    this.switchToIframeFallback();
  }

  attachHlsSource(playlistUrl, seekTime = null, nativeHttpUrl = null, { pinnedHeight = null, isMasterSource = false } = {}) {
    if (this.isDestroyed || !this.video) return;
    this._clearStallWatchdog();
    this.setLoader(true, 'Loading video stream...');

    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    this._attachedMasterForEmbed = isMasterSource ? this.embedUrl : null;

    // Ensure audio is unlocked and unmuted at the start of every stream load
    this.unlockVideoAudio();

    const isDirectMp4 = Boolean(this.streamData?.is_mp4);

    if (!isDirectMp4 && Hls.isSupported()) {
      const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
      const hls = new Hls({
        maxBufferLength: isMobile ? 35 : 50,
        maxMaxBufferLength: isMobile ? 90 : 120,
        backBufferLength: 20,
        maxBufferSize: (isMobile ? 60 : 100) * 1000 * 1000,
        maxBufferHole: 0.8,
        maxFragLookUpTolerance: 0.25,
        nudgeOffset: 0.25,
        nudgeMaxRetry: 10,
        highBufferWatchdogPeriod: 1,
        startFragPrefetch: true,
        progressive: true,
        enableWorker: true,
        lowLatencyMode: false,
        abrEwmaDefaultEstimate: 1400000,
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 4000,
            maxLoadTimeMs: 15000,
            timeoutRetry: { maxNumRetry: 6, retryDelayMs: 100, maxRetryDelayMs: 1000 },
            errorRetry: { maxNumRetry: 6, retryDelayMs: 150, maxRetryDelayMs: 1800 },
          },
        },
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 6000,
            maxLoadTimeMs: 12000,
            timeoutRetry: { maxNumRetry: 3, retryDelayMs: 200, maxRetryDelayMs: 1200 },
            errorRetry: { maxNumRetry: 3, retryDelayMs: 300, maxRetryDelayMs: 1500 },
          },
        },
      });
      this.hls = hls;
      hls.loadSource(playlistUrl);
      hls.attachMedia(this.video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (this.isDestroyed) return;
        if (typeof this.onStreamHealth === 'function') {
          const nowMs = performance.now ? performance.now() : Date.now();
          const loadMs = this._resolveStartMs ? Math.max(0, Math.round(nowMs - this._resolveStartMs)) : 0;
          try { this.onStreamHealth({ embedUrl: this.embedUrl, ok: true, loadMs }); } catch {}
        }
        if (pinnedHeight && Array.isArray(hls.levels) && hls.levels.length > 1) {
          const lvlIdx = hls.levels.findIndex(l => Number(l.height) === Number(pinnedHeight));
          if (lvlIdx !== -1) {
            hls.currentLevel = lvlIdx;
          }
        }
        const targetSeek = (seekTime !== null && seekTime > 0) ? seekTime : (this.initialTime > 0 ? this.initialTime : null);
        if (targetSeek !== null && targetSeek > 0) {
          this.video.currentTime = targetSeek;
          this.initialTime = 0;
          this.updateTimeUI();
          if (typeof this.onToast === 'function' && seekTime === null) {
            this.onToast(`Resumed at ${formatTime(targetSeek)}`);
          }
        } else {
          this.restoreSavedPosition();
        }
        this.video.playbackRate = this.playbackSpeed;
        this.video.muted = false;
        this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
        if (this.soundBoost > 1) {
          this._applyAudioBoostGain({ fromGesture: false });
        }
        this.updateVolumeUI();
        this.video.play().catch(async () => {
          // Modern browser autoplay policy safeguard: retry muted and auto-unmute on first tap/click
          try {
            this.video.muted = true;
            await this.video.play();
            this.updatePlayUI();
            this.armAutoUnmuteOnGesture();
          } catch (mutedErr) {
            this.setLoader(false);
            this.updatePlayUI();
          }
        });
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (this.isDestroyed) return;
        if (!data.fatal) {
          if (
            data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
            data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
          ) {
            this._tryNudgeBufferedHole(false);
          }
          return;
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          this._netErrorRetries += 1;
          if (this._netErrorRetries <= 3) {
            hls.startLoad();
          } else if (this._reattachRetries < 2) {
            this._reattachRetries += 1;
            const cur = this.video?.currentTime || 0;
            this.resolveAndPlay({ seekTime: cur > 1 ? cur : null, bypassCache: true });
          } else {
            this._handleFatalStreamFailure();
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          this._mediaErrorRetries += 1;
          const now = Date.now();
          if (this._lastMediaErrorAt && (now - this._lastMediaErrorAt) < 5000) {
            hls.swapAudioCodec();
          }
          this._lastMediaErrorAt = now;
          if (this._mediaErrorRetries <= 4) {
            hls.recoverMediaError();
          } else {
            this._handleFatalStreamFailure();
          }
        } else {
          this._handleFatalStreamFailure();
        }
      });
    } else if (isDirectMp4 || this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = nativeHttpUrl || playlistUrl;
      this.video.addEventListener('error', () => {
        if (!this.isDestroyed) this._handleFatalStreamFailure();
      }, { once: true });
      this.video.addEventListener('loadedmetadata', () => {
        const targetSeek = (seekTime !== null && seekTime > 0) ? seekTime : (this.initialTime > 0 ? this.initialTime : null);
        if (targetSeek !== null && targetSeek > 0) {
          this.video.currentTime = targetSeek;
          this.initialTime = 0;
          this.updateTimeUI();
          if (typeof this.onToast === 'function' && seekTime === null) {
            this.onToast(`Resumed at ${formatTime(targetSeek)}`);
          }
        } else {
          this.restoreSavedPosition();
        }
        this.video.muted = false;
        this.video.volume = this.soundBoost > 1 ? 1 : (this.userVolume || 1);
        if (this.soundBoost > 1) {
          this._applyAudioBoostGain({ fromGesture: false });
        }
        this.updateVolumeUI();
        this.video.play().catch(async () => {
          try {
            this.video.muted = true;
            await this.video.play();
            this.updatePlayUI();
            this.armAutoUnmuteOnGesture();
          } catch (e) {
            this.setLoader(false);
            this.updatePlayUI();
          }
        });
      }, { once: true });
    } else {
      this.switchToIframeFallback();
    }
  }

  async updateEpisode(options) {
    if (this.isDestroyed) return;

    // Detect if the player is currently in fullscreen or landscape
    const wasFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement || this.video?.webkitDisplayingFullscreen);
    const wasLandscape = window.matchMedia('(orientation: landscape)').matches || 
                         (screen.orientation && screen.orientation.type && screen.orientation.type.includes('landscape')) ||
                         (window.innerWidth > window.innerHeight);

    // Actively maintain landscape orientation lock
    if (wasFs || wasLandscape) {
      try {
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (e) {}
    }

    this.embedUrl = options.embedUrl;
    if (options.animeTitle) {
      this.animeTitle = options.animeTitle;
    }
    if (options.animeId) {
      this.animeId = options.animeId;
    }
    this.episodeNumber = options.episodeNumber || this.episodeNumber;
    this.episodeTitle = options.episodeTitle || '';
    this.episodeId = options.episodeId || '';
    this.hasNextEp = Boolean(options.hasNextEp);
    this.hasPrevEp = Boolean(options.hasPrevEp);
    this.audioType = options.audioType || this.audioType;
    this.hasSub = options.hasSub !== false;
    this.hasDub = Boolean(options.hasDub);
    this.initialTime = options.initialTime > 0 ? Number(options.initialTime) : 0;
    this._prefetchDone = false;
    this._reattachRetries = 0;
    this._netErrorRetries = 0;
    this._mediaErrorRetries = 0;
    clearTimeout(this._prefetchTimer);
    this._clearStallWatchdog();
    this.resumeKey = `kuro_pos_${this.animeId}_${this.episodeId}`;

    // If previously switched to iframe fallback, restore Netflix player shell
    if (!this.root || !this.video) {
      this.renderShell();
      this.bindEvents();
    }

    // Update Top bar UI (both anime title and episode label)
    const epLabel = `E${this.episodeNumber}${this.episodeTitle ? ` • ${this.episodeTitle}` : ''}`;
    const topAnime = this.root?.querySelector('.nf-top-anime');
    if (topAnime && this.animeTitle) topAnime.textContent = this.animeTitle;
    const topEp = this.root?.querySelector('.nf-top-ep');
    if (topEp) topEp.textContent = epLabel;

    // Update Audio Pills in player UI
    this.updateAudioUI();

    // Update Next Episode buttons in player UI
    const nextBtn = this.root?.querySelector('#nf-btn-next');
    if (nextBtn) {
      nextBtn.style.display = this.hasNextEp ? 'inline-flex' : 'none';
    }
    const nextPrompt = this.root?.querySelector('#nf-next-ep-prompt');
    if (nextPrompt) {
      nextPrompt.style.display = 'none';
    }
    const skipBtn = this.root?.querySelector('#nf-skip-btn');
    if (skipBtn) {
      skipBtn.style.display = 'none';
    }

    // Reset Subtitles
    this.cues = [];
    const subLayer = this.root?.querySelector('#nf-subtitle-layer');
    if (subLayer) subLayer.innerHTML = '';

    // Reset scrubber timeline
    const progress = this.root?.querySelector('#nf-timeline-progress');
    if (progress) progress.style.width = '0%';
    const buffered = this.root?.querySelector('#nf-timeline-buffered');
    if (buffered) buffered.style.width = '0%';
    const timeCur = this.root?.querySelector('#nf-time-current');
    if (timeCur) timeCur.textContent = '00:00';
    const timeRem = this.root?.querySelector('#nf-time-remaining');
    if (timeRem) timeRem.textContent = '00:00';

    // Show smooth loading state in-place (without touching DOM structure or exiting fullscreen)
    this.setLoader(true, `Playing Episode ${this.episodeNumber}...`);

    // Reset video time & pause old playback, and ensure audio is unmuted
    if (this.video) {
      try {
        this.video.pause();
        this.video.currentTime = 0;
        this.unlockVideoAudio();
      } catch (e) {}
    }

    this.closeAllPopovers();

    // Re-resolve and play the new stream
    await this.resolveAndPlay();

    // Re-verify fullscreen & landscape state
    if (wasFs) {
      const currentFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement || this.video?.webkitDisplayingFullscreen);
      if (!currentFs && this.root) {
        try {
          if (this.root.requestFullscreen) {
            await this.root.requestFullscreen();
          } else if (this.root.webkitRequestFullscreen) {
            this.root.webkitRequestFullscreen();
          } else if (this.video?.webkitEnterFullscreen) {
            this.video.webkitEnterFullscreen();
          }
        } catch (e) {}
      }
    }

    if (wasFs || wasLandscape) {
      try {
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (e) {}
    }

    this.updateFullscreenUI();
  }

  updateAudioUI() {
    if (!this.root) return;
    const subPill = this.root.querySelector('.nf-audio-pill[data-audio="sub"]');
    const dubPill = this.root.querySelector('.nf-audio-pill[data-audio="dub"]');
    if (subPill) {
      subPill.classList.toggle('active', this.audioType === 'sub');
      subPill.disabled = !this.hasSub;
      subPill.style.opacity = this.hasSub ? '1' : '0.4';
      subPill.style.cursor = this.hasSub ? 'pointer' : 'not-allowed';
    }
    if (dubPill) {
      dubPill.classList.toggle('active', this.audioType === 'dub');
      dubPill.disabled = !this.hasDub;
      dubPill.style.opacity = this.hasDub ? '1' : '0.4';
      dubPill.style.cursor = this.hasDub ? 'pointer' : 'not-allowed';
    }
  }

  populateQualityMenu(qualities) {
    this.qualities = qualities || [];
    const qList = this.root?.querySelector('#nf-quality-list');
    if (!qList) return;

    const topLabel = this.qualities.length ? `${this.qualities[0].height}p` : 'HD';
    this.topQualityLabel = topLabel;

    let html = `<button type="button" class="nf-popover-item active" data-q-idx="auto">Auto (${topLabel})</button>`;
    this.qualities.forEach((q, idx) => {
      html += `<button type="button" class="nf-popover-item" data-q-idx="${idx}">${q.label}</button>`;
    });
    qList.innerHTML = html;

    qList.querySelectorAll('.nf-popover-item').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.applyQuality(btn.dataset.qIdx, { seekTime: this.video?.currentTime || 0 });
        this.closeAllPopovers();
      });
    });
  }

  /** Map the saved "Preferred Quality" (auto | 1080p | 720p) to a quality index. */
  getPreferredQualityIdx() {
    const pref = localStorage.getItem('kuro_setting_quality') || 'auto';
    const list = this.qualities || [];
    if (pref === 'auto' || !list.length) return 'auto';
    const target = parseInt(pref, 10);
    let idx = list.findIndex(q => Number(q.height) === target);
    if (idx === -1) {
      // Closest quality at or below the target, otherwise fall back to Auto
      list.forEach((q, i) => {
        const h = Number(q.height);
        if (h <= target && (idx === -1 || h > Number(list[idx].height))) idx = i;
      });
    }
    return idx === -1 ? 'auto' : String(idx);
  }

  applyQuality(qIdx, { seekTime = null, silent = false } = {}) {
    if (!this.streamData || this.isDestroyed) return;
    const qList = this.root?.querySelector('#nf-quality-list');
    const topLabel = this.topQualityLabel || 'HD';
    const key = String(qIdx);

    qList?.querySelectorAll('.nf-popover-item').forEach(b => {
      b.classList.toggle('active', b.dataset.qIdx === key);
    });

    const proxyBase = _resolveStreamProxyBase(this.apiBase);
    const toAbs = (u) => (u.startsWith('http') ? u : `${proxyBase}${u.replace(/^\/api/, '')}`);
    const masterHasDetachedAudio = Boolean(
      this.streamData.master_playlist && this.streamData.master_playlist.includes('#EXT-X-MEDIA:TYPE=AUDIO')
    );

    if (key === 'auto') {
      this.activeQuality = 'auto';
      if (this.hls && this._attachedMasterForEmbed === this.embedUrl && Array.isArray(this.hls.levels) && this.hls.levels.length > 1) {
        this.hls.currentLevel = -1;
        if (!silent) this.onToast(`Quality: Auto (${topLabel})`);
        return;
      }
      const singleVariant = (!masterHasDetachedAudio && this.qualities && this.qualities.length === 1) ? this.qualities[0] : null;
      const httpUrl = singleVariant?.url ? toAbs(singleVariant.url) : toAbs(this.streamData.master_url);
      const inlineText = singleVariant?.playlist_text || (singleVariant ? '' : this.streamData.master_playlist);
      const targetUrl = (Hls.isSupported() && inlineText) ? (this._createBlobPlaylistUrl(inlineText) || httpUrl) : httpUrl;
      this.attachHlsSource(targetUrl, seekTime, httpUrl, { isMasterSource: !singleVariant });
      if (!silent) this.onToast(`Quality: Auto (${topLabel})`);
      return;
    }

    const chosen = (this.qualities || [])[Number(key)];
    if (!chosen) return;
    this.activeQuality = Number(chosen.height);

    // When detached #EXT-X-MEDIA audio tracks or multi-level master exist, select level on master playlist so audio is never stripped
    if (Hls.isSupported() && (masterHasDetachedAudio || (this.qualities && this.qualities.length > 1))) {
      if (this.hls && this._attachedMasterForEmbed === this.embedUrl && Array.isArray(this.hls.levels) && this.hls.levels.length > 1) {
        const lvlIdx = this.hls.levels.findIndex(l => Number(l.height) === Number(chosen.height));
        if (lvlIdx !== -1) {
          this.hls.currentLevel = lvlIdx;
          if (!silent) this.onToast(`Quality: ${chosen.label}`);
          return;
        }
      }
      const masterHttpUrl = toAbs(this.streamData.master_url);
      const masterTargetUrl = this.streamData.master_playlist
        ? (this._createBlobPlaylistUrl(this.streamData.master_playlist) || masterHttpUrl)
        : masterHttpUrl;
      this.attachHlsSource(masterTargetUrl, seekTime, masterHttpUrl, {
        pinnedHeight: Number(chosen.height),
        isMasterSource: true,
      });
      if (!silent) this.onToast(`Quality: ${chosen.label}`);
      return;
    }

    const chosenHttpUrl = toAbs(chosen.url);
    const targetUrl = (Hls.isSupported() && chosen.playlist_text)
      ? (this._createBlobPlaylistUrl(chosen.playlist_text) || chosenHttpUrl)
      : chosenHttpUrl;
    this.attachHlsSource(targetUrl, seekTime, chosenHttpUrl);
    if (!silent) this.onToast(`Quality: ${chosen.label}`);
  }

  /** Apply a change coming from the global Settings modal while playing. */
  applyExternalSetting({ key, value, source }) {
    if (this.isDestroyed || source === 'player') return;
    if (key === 'autoSkip') {
      this.autoSkip = Boolean(value);
      const cb = this.root?.querySelector('#nf-autoskip-cb');
      if (cb) cb.checked = this.autoSkip;
    } else if (key === 'quality') {
      const idx = this.getPreferredQualityIdx();
      if (this.streamData && String(idx) !== String(this.activeQualityKey())) {
        this.applyQuality(idx, { seekTime: this.video?.currentTime || 0, silent: true });
      }
    } else if (key === 'soundBoost') {
      this.setSoundBoost(value, { fromGesture: true, emit: false, silent: true });
    }
  }

  activeQualityKey() {
    if (this.activeQuality === 'auto') return 'auto';
    const i = (this.qualities || []).findIndex(q => Number(q.height) === Number(this.activeQuality));
    return i === -1 ? 'auto' : String(i);
  }

  populateSubtitlesMenu(subtitles) {
    const sList = this.root?.querySelector('#nf-subs-list');
    const subsBtn = this.root?.querySelector('#nf-btn-subs');
    if (!sList) return;

    // Prioritize English and popular languages at the top
    const sorted = [...subtitles].sort((a, b) => {
      const aEn = a.label.toLowerCase().includes('english') ? -2 : (a.default ? -1 : 0);
      const bEn = b.label.toLowerCase().includes('english') ? -2 : (b.default ? -1 : 0);
      return aEn - bEn || a.label.localeCompare(b.label);
    });
    this.sortedSubtitles = sorted;

    // Default to English for SUB audio, or Off for DUB audio
    let defaultIdx = -1;
    if (this.audioType === 'sub' && sorted.length > 0) {
      defaultIdx = sorted.findIndex(s => s.default) !== -1
        ? sorted.findIndex(s => s.default)
        : sorted.findIndex(s => s.label.toLowerCase().includes('english'));
      if (defaultIdx === -1) defaultIdx = 0;
    }

    let html = `<button type="button" class="nf-popover-item ${defaultIdx === -1 ? 'active' : ''}" data-sub-idx="-1">Off</button>`;
    sorted.forEach((s, idx) => {
      html += `<button type="button" class="nf-popover-item ${idx === defaultIdx ? 'active' : ''}" data-sub-idx="${idx}">${s.label}</button>`;
    });
    sList.innerHTML = html;

    if (defaultIdx >= 0) {
      this.loadSubtitleTrack(defaultIdx);
      subsBtn?.classList.add('is-active');
    } else {
      subsBtn?.classList.remove('is-active');
    }

    sList.querySelectorAll('.nf-popover-item').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        sList.querySelectorAll('.nf-popover-item').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const idx = parseInt(btn.dataset.subIdx, 10);
        if (idx === -1) {
          this.activeSubIndex = -1;
          this.cues = [];
          const subLayer = this.root?.querySelector('#nf-subtitle-layer');
          if (subLayer) subLayer.innerHTML = '';
          subsBtn?.classList.remove('is-active');
          this.onToast('Subtitles: Off');
        } else {
          this.loadSubtitleTrack(idx);
          const chosen = this.sortedSubtitles[idx];
          subsBtn?.classList.add('is-active');
          if (chosen) this.onToast(`Subtitles: ${chosen.label}`);
        }
        this.closeAllPopovers();
      });
    });
  }

  async loadSubtitleTrack(idx) {
    this.activeSubIndex = idx;
    const sub = this.sortedSubtitles?.[idx];
    if (!sub) return;

    try {
      const proxyBase = _resolveStreamProxyBase(this.apiBase);
      const vttUrl = sub.url.startsWith('http')
        ? sub.url
        : `${proxyBase}${sub.url.replace(/^\/api/, '')}`;
      const res = await fetch(vttUrl);
      if (!res.ok) return;
      const text = await res.text();
      if (this.activeSubIndex === idx) {
        this.cues = parseVtt(text);
        this.updateSubtitles();
      }
    } catch (err) {
      console.warn('[NetflixPlayer] Subtitle load failed:', err);
    }
  }

  updateSubtitles() {
    const subLayer = this.root?.querySelector('#nf-subtitle-layer');
    if (!subLayer) return;
    if (this.activeSubIndex === -1 || !this.cues.length || !this.video) {
      subLayer.innerHTML = '';
      return;
    }
    const t = this.video.currentTime;
    const activeCues = this.cues.filter(c => t >= c.start && t <= c.end);
    if (!activeCues.length) {
      subLayer.innerHTML = '';
      return;
    }
    subLayer.innerHTML = activeCues
      .map(c => `<span class="nf-sub-box">${c.text.replace(/\n/g, '<br/>')}</span>`)
      .join('');
  }

  populateDownloadOptions(qualities) {
    const box = this.root?.querySelector('#nf-download-options');
    if (!box) return;

    const list = qualities.length
      ? qualities
      : [{ height: 1080, label: '1080p FHD', raw_url: this.streamData?.raw_master_url }];

    const cleanTitle = this.animeTitle.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');

    box.innerHTML = `
      <div class="nf-dl-list">
        ${list.map((q, idx) => {
          const fileName = `${cleanTitle}_Ep${this.episodeNumber}_${this.audioType.toUpperCase()}_${q.height || 'HD'}p.ts`;
          const directHref = `${this.apiBase}/player/download?url=${encodeURIComponent(q.raw_url)}&filename=${encodeURIComponent(fileName)}`;
          const estSize = q.height >= 1080 ? '~160-240 MB' : (q.height >= 720 ? '~90-140 MB' : '~45-75 MB');
          return `
            <div class="nf-dl-row">
              <div class="nf-dl-info">
                <span class="nf-dl-quality-badge">${q.label}</span>
                <span class="nf-dl-est">${estSize} • MPEG-TS Video</span>
              </div>
              <div class="nf-dl-actions">
                <button type="button" class="nf-dl-start-btn" data-q-idx="${idx}" data-filename="${fileName}">
                  <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.4" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  <span>Turbo Download</span>
                </button>
                <a href="${directHref}" download="${fileName}" class="nf-dl-direct-link" title="Direct Stream Download">
                  Direct
                </a>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    box.querySelectorAll('.nf-dl-start-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const q = list[Number(btn.dataset.qIdx)];
        if (q && q.raw_url) {
          this.startInPlayerDownload(q, btn.dataset.filename);
        }
      });
    });
  }

  async startInPlayerDownload(qualityObj, fileName) {
    if (this.isDownloading) {
      this.onToast('A download is already in progress');
      return;
    }

    const progBox = this.root?.querySelector('#nf-download-progress-box');
    const statusLabel = this.root?.querySelector('#nf-dl-status-label');
    const statusPct = this.root?.querySelector('#nf-dl-status-pct');
    const barFill = this.root?.querySelector('#nf-dl-bar-fill');
    const metaBytes = this.root?.querySelector('#nf-dl-meta-bytes');

    if (progBox) progBox.style.display = 'block';
    if (statusLabel) statusLabel.textContent = `Preparing ${qualityObj.label} segments...`;
    if (statusPct) statusPct.textContent = '0%';
    if (barFill) barFill.style.width = '0%';

    this.isDownloading = true;
    this.downloadAbortController = new AbortController();
    const signal = this.downloadAbortController.signal;

    try {
      const segRes = await fetch(
        `${this.apiBase}/player/playlist-segments?url=${encodeURIComponent(qualityObj.raw_url)}`,
        { signal }
      );
      if (!segRes.ok) throw new Error(`HTTP ${segRes.status}`);
      const segData = await segRes.json();
      const segments = segData.segments || [];
      if (!segments.length) throw new Error('No segments found in playlist');

      const total = segments.length;
      const chunks = new Array(total);
      let completed = 0;
      let totalBytes = 0;
      let cursor = 0;

      const worker = async () => {
        while (cursor < total) {
          if (signal.aborted) throw new Error('Download cancelled');
          const idx = cursor++;
          const proxyBase = _resolveStreamProxyBase(this.apiBase);
          const segUrl = segments[idx].url.startsWith('http')
            ? segments[idx].url
            : `${proxyBase}${segments[idx].url.replace(/^\/api/, '')}`;

          const r = await fetch(segUrl, { signal });
          if (!r.ok) throw new Error(`Segment ${idx} failed`);
          const buf = await r.arrayBuffer();
          chunks[idx] = new Uint8Array(buf);
          completed++;
          totalBytes += buf.byteLength;

          const pct = Math.round((completed / total) * 100);
          if (statusLabel) statusLabel.textContent = `Downloading ${qualityObj.label} (${completed}/${total})...`;
          if (statusPct) statusPct.textContent = `${pct}%`;
          if (barFill) barFill.style.width = `${pct}%`;
          if (metaBytes) metaBytes.textContent = `${(totalBytes / (1024 * 1024)).toFixed(1)} MB downloaded`;
        }
      };

      const concurrency = 6;
      await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));

      if (statusLabel) statusLabel.textContent = `Saving ${fileName}...`;
      const blob = new Blob(chunks, { type: 'video/mp2t' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);

      if (statusLabel) statusLabel.textContent = `Download Complete! (${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`;
      this.onToast(`Downloaded ${fileName}`);
    } catch (err) {
      if (signal.aborted) {
        if (statusLabel) statusLabel.textContent = 'Download cancelled.';
        this.onToast('Download cancelled');
      } else {
        if (statusLabel) statusLabel.textContent = `Download failed: ${err.message}`;
        this.onToast('Download error — try Direct link');
      }
    } finally {
      this.isDownloading = false;
      this.downloadAbortController = null;
    }
  }

  renderIntroMarker() {
    const marker = this.root?.querySelector('#nf-timeline-intro-marker');
    const dur = this.video?.duration || 0;
    const intro = this.streamData?.skip?.intro;
    if (!marker || !dur || !intro || intro.end <= intro.start) {
      if (marker) marker.style.display = 'none';
      return;
    }
    const leftPct = Math.max(0, Math.min(100, (intro.start / dur) * 100));
    const widthPct = Math.max(0.5, Math.min(100 - leftPct, ((intro.end - intro.start) / dur) * 100));
    marker.style.left = `${leftPct}%`;
    marker.style.width = `${widthPct}%`;
    marker.style.display = 'block';
  }

  updateSkipButtons() {
    if (!this.video || !this.root) return;
    const t = this.video.currentTime;
    const dur = this.video.duration || 0;
    const skipBtn = this.root.querySelector('#nf-skip-btn');
    const skipLabel = this.root.querySelector('#nf-skip-label');
    const nextPrompt = this.root.querySelector('#nf-next-ep-prompt');

    const intro = this.streamData?.skip?.intro;
    const outro = this.streamData?.skip?.outro;

    if (intro && intro.end > intro.start && t >= intro.start && t < intro.end - 1) {
      if (this.autoSkip) {
        this.video.currentTime = intro.end;
        this.onToast('Skipped Intro');
        return;
      }
      if (skipBtn && skipLabel) {
        skipLabel.textContent = 'Skip Intro';
        skipBtn.dataset.target = String(intro.end);
        skipBtn.style.display = 'inline-flex';
      }
    } else if (outro && outro.end > outro.start && t >= outro.start && t < outro.end - 1) {
      if (skipBtn && skipLabel) {
        skipLabel.textContent = 'Skip Outro';
        skipBtn.dataset.target = String(outro.end);
        skipBtn.style.display = 'inline-flex';
      }
    } else if (skipBtn) {
      skipBtn.style.display = 'none';
    }

    if (nextPrompt) {
      if (this.hasNextEp && dur > 60 && dur - t <= 20 && dur - t > 0) {
        nextPrompt.style.display = 'inline-flex';
      } else {
        nextPrompt.style.display = 'none';
      }
    }
  }

  restoreSavedPosition() {
    try {
      const saved = parseFloat(localStorage.getItem(this.resumeKey) || '0');
      if (saved > 10 && this.video.duration && saved < this.video.duration - 25) {
        this.video.currentTime = saved;
      }
    } catch (e) {}
  }

  saveCurrentPosition(force = false) {
    if (!this.video || !this.video.duration) return;
    const now = Date.now();
    if (!force && this._lastSave && now - this._lastSave < 4000) return;
    this._lastSave = now;
    try {
      if (this.video.currentTime > 2) {
        localStorage.setItem(this.resumeKey, String(Math.floor(this.video.currentTime)));
        if (typeof this.onProgress === 'function') {
          this.onProgress({
            currentTime: Math.floor(this.video.currentTime),
            duration: Math.floor(this.video.duration),
            completed: this.video.currentTime >= (this.video.duration - 25),
            episodeNumber: this.episodeNumber,
            episodeId: this.episodeId,
            episodeTitle: this.episodeTitle
          });
        }
      }
    } catch (e) {}
  }

  togglePlay() {
    if (!this.video) return;
    if (this.video.paused) {
      this.video.play().catch(() => {});
    } else {
      this.video.pause();
    }
  }

  seekRelative(delta) {
    if (!this.video) return;
    const dur = this.video.duration || 0;
    const next = Math.max(0, Math.min(dur || Infinity, this.video.currentTime + delta));
    this.video.currentTime = next;
    this.updateTimeUI();
  }

  triggerRipple(side) {
    const el = this.root?.querySelector(side === 'left' ? '#nf-ripple-left' : '#nf-ripple-right');
    if (!el) return;
    el.classList.remove('active');
    void el.offsetWidth;
    el.classList.add('active');
    setTimeout(() => el.classList.remove('active'), 550);
  }

  updatePlayUI() {
    if (!this.root || !this.video) return;
    const paused = this.video.paused;
    this.root.classList.toggle('is-paused', paused);
    this.root.querySelectorAll('.icon-play').forEach(el => {
      el.style.display = paused ? 'block' : 'none';
    });
    this.root.querySelectorAll('.icon-pause').forEach(el => {
      el.style.display = paused ? 'none' : 'block';
    });
  }

  updateVolumeUI() {
    if (!this.root || !this.video) return;
    const muted = this.video.muted || this.video.volume === 0;
    const effVol = muted ? 0 : (this.soundBoost > 1 ? this.soundBoost : this.video.volume);
    const pct = Math.round(this.soundBoost * 100);
    const effPct = Math.round(effVol * 100);

    const highIcon = this.root.querySelector('.icon-vol-high');
    const muteIcon = this.root.querySelector('.icon-vol-mute');
    const slider = this.root.querySelector('#nf-volume-slider');
    const boostStatus = this.root.querySelector('#nf-boost-status');

    if (highIcon) highIcon.style.display = muted ? 'none' : 'block';
    if (muteIcon) muteIcon.style.display = muted ? 'block' : 'none';
    if (slider) {
      slider.value = String(effVol);
      slider.title = `Volume: ${effPct}%`;
      slider.setAttribute('aria-valuetext', `${effPct}%`);
    }
    if (boostStatus) {
      boostStatus.textContent = `${pct}%`;
      boostStatus.classList.toggle('active', this.soundBoost > 1);
    }
    this.root.querySelectorAll('.nf-boost-btn').forEach(btn => {
      const val = parseFloat(btn.dataset.boost || '1');
      btn.classList.toggle('active', Math.abs(val - this.soundBoost) < 0.01);
    });
  }

  updateTimeUI() {
    if (!this.root || !this.video) return;
    const cur = this.video.currentTime || 0;
    const dur = this.video.duration || 0;
    const curEl = this.root.querySelector('#nf-time-cur');
    const durEl = this.root.querySelector('#nf-time-dur');
    const progEl = this.root.querySelector('#nf-timeline-progress');

    if (curEl) curEl.textContent = formatTime(cur);
    if (durEl) durEl.textContent = formatTime(dur);
    if (progEl && dur > 0) {
      const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
      progEl.style.width = `${pct}%`;
    }
  }

  updateBufferedUI() {
    if (!this.root || !this.video || !this.video.duration) return;
    const buf = this.video.buffered;
    const bufEl = this.root.querySelector('#nf-timeline-buffered');
    if (bufEl && buf.length > 0) {
      const end = buf.end(buf.length - 1);
      const pct = Math.max(0, Math.min(100, (end / this.video.duration) * 100));
      bufEl.style.width = `${pct}%`;
    }
  }

  setLoader(visible, text = '') {
    const loader = this.root?.querySelector('#nf-loader-overlay');
    const label = this.root?.querySelector('#nf-loader-text');
    if (loader) loader.classList.toggle('active', Boolean(visible));
    if (label && text) label.textContent = text;
  }

  async toggleFullscreen() {
    if (!this.root) return;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    try {
      if (!isFs) {
        if (this.root.requestFullscreen) {
          await this.root.requestFullscreen();
        } else if (this.root.webkitRequestFullscreen) {
          this.root.webkitRequestFullscreen();
        } else if (this.video?.webkitEnterFullscreen) {
          this.video.webkitEnterFullscreen();
        }
        try {
          if (screen.orientation && screen.orientation.lock) {
            await screen.orientation.lock('landscape');
          }
        } catch (e) {}
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
        try {
          if (screen.orientation && screen.orientation.unlock) {
            screen.orientation.unlock();
          }
        } catch (e) {}
      }
    } catch (e) {}
  }

  updateFullscreenUI() {
    if (!this.root) return;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const enterIcon = this.root.querySelector('.icon-fs-enter');
    const exitIcon = this.root.querySelector('.icon-fs-exit');
    if (enterIcon) enterIcon.style.display = isFs ? 'none' : 'block';
    if (exitIcon) exitIcon.style.display = isFs ? 'block' : 'none';
  }

  switchToIframeFallback() {
    if (this.isDestroyed || !this.container) return;
    this._clearStallWatchdog();
    clearTimeout(this._prefetchTimer);
    this._revokeBlobUrls();
    this._teardownAudioBooster();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    this.root = null;
    this.video = null;

    if (this.embedUrl && (this.embedUrl.includes('flixcloud.cc') || this.embedUrl.includes('megaplay.buzz'))) {
      const sep = this.embedUrl.includes('?') ? '&' : '?';
      const flixSrc = this.embedUrl.includes('autoplay=')
        ? this.embedUrl
        : `${this.embedUrl}${sep}autoplay=1&autoPlay=1`;
      this.container.innerHTML = `
        <iframe
          id="main-stream-iframe"
          class="video-iframe"
          src="${flixSrc}"
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowfullscreen
          scrolling="no"
        ></iframe>
      `;
      return;
    }

    if (
      !this.embedUrl ||
      this.embedUrl.includes('onianime.eu/api/anime/proxy') ||
      /\.m3u8(\?|$)/i.test(this.embedUrl) ||
      /\.mp4(\?|$)/i.test(this.embedUrl)
    ) {
      this.container.innerHTML = `
        <div class="empty-state" style="padding: 60px 16px; text-align: center;">
          Stream unavailable on this server.<br/>
          <span style="font-size:0.8rem;color:var(--text-muted)">Please select another stream server above.</span>
        </div>
      `;
      return;
    }

    const cleanSrc = `${this.apiBase}/clean-stream?url=${encodeURIComponent(this.embedUrl)}`;
    this.container.innerHTML = `
      <iframe
        id="main-stream-iframe"
        class="video-iframe"
        src="${cleanSrc}"
        referrerpolicy="no-referrer"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowfullscreen
        scrolling="no"
      ></iframe>
    `;
  }

  getCurrentTime() {
    return this.video && Number.isFinite(this.video.currentTime) ? Math.floor(this.video.currentTime) : 0;
  }

  getDuration() {
    return this.video && Number.isFinite(this.video.duration) ? Math.floor(this.video.duration) : 0;
  }

  seekTo(seconds) {
    if (this.video && Number.isFinite(seconds) && seconds >= 0) {
      this.video.currentTime = seconds;
      this.updateTimeUI();
    }
  }

  destroy() {
    this.clearAutoUnmuteGesture();
    this._teardownAudioBooster();
    this._clearStallWatchdog();
    clearTimeout(this._prefetchTimer);
    if (this._resolveAbortCtrl) {
      try { this._resolveAbortCtrl.abort(); } catch {}
      this._resolveAbortCtrl = null;
    }
    this._revokeBlobUrls();
    if (this.settingsHandler) {
      window.removeEventListener('kuro:settings-changed', this.settingsHandler);
      this.settingsHandler = null;
    }
    this.isDestroyed = true;
    clearTimeout(this.controlsTimeout);
    if (this.downloadAbortController) {
      this.downloadAbortController.abort();
    }
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
    }
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.video) {
      try {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      } catch (e) {}
    }
  }
}

