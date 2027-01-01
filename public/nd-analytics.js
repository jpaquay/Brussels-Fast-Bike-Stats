/**
 * netdev.be Unified Estate Analytics Loader (nd-analytics.js v4.3 - Basic Consent Mode + LCP-Safe Deferred Boot)
 * -----------------------------------------------------------------------------
 * Account : Netdev.be (5386301)
 * Property: "http://netdev.be - GA4" (properties/351416548)
 * Stream  : 4459211697 | G-YQNYQKCE0D | estate_domain="netdev"
 *
 * Security & Privacy Guarantees (Belgian DPA / GDPR / SecureCoder Compliant):
 *   - Strictly 1 Measurement ID (G-YQNYQKCE0D) per hostname (zero double-counting).
 *   - Public *.netdev.be host allow-list only; suppresses *.web.app, *.firebaseapp.com, localhost.
 *   - Basic Consent Mode v2: Zero requests to Google until user clicks Accept
 *     (shared across all *.netdev.be subdomains via 180-day .netdev.be cookie).
 *   - LCP-Safe Deferred Boot (v4.3): When previously granted, bootGtag() is deferred
 *     until after `load` via requestIdleCallback (1500ms fallback) or immediately on
 *     first user interaction / safeTrack / [data-nd-consent] click.
 *   - Self-Exclusion: visit ?nd_internal=1 once per browser to set 400-day internal flag.
 *   - DebugView: visit ?nd_debug=1 to enable GA4 DebugView mode.
 *   - DOM Safety: Built exclusively with document.createElement & textContent (zero innerHTML).
 *   - Zero PII: Strict allow-list on event names & param keys; values sanitized to [a-z0-9_./:-].
 *   - Trilingual Cookie Banner: EN / FR / NL live-syncable via window.ndSetLang(lang).
 *   - Subdomain Clarity: gtag('set', baseParams) + content_group = canonicalHost +
 *     explicit manual initial page_view.
 */
(function () {
  'use strict';

  var MEASUREMENT_ID = 'G-YQNYQKCE0D';
  var GA4_STREAM_ID = '4459211697';
  var GA4_STREAM_LABEL = 'netdev-ga4';

  var COOKIE_DOMAIN = 'netdev.be';
  var CONSENT_COOKIE = 'nd_consent';
  var INTERNAL_COOKIE = 'nd_internal';
  var LANG_STORAGE_KEY = 'fb-bxl-lang';

  var BANNER_COPY = {
    en: {
      ariaLabel: 'Cookie consent',
      message:
        'Analytics cookies help measure what resonates across *.netdev.be (zero ads, zero cross-site tracking).',
      decline: 'Decline',
      accept: 'Accept'
    },
    fr: {
      ariaLabel: 'Consentement aux cookies',
      message:
        'Les cookies analytiques mesurent la fréquentation sur *.netdev.be (zéro publicité, zéro suivi inter-sites).',
      decline: 'Refuser',
      accept: 'Accepter'
    },
    nl: {
      ariaLabel: 'Cookievoorkeuren',
      message:
        'Analytische cookies meten het gebruik op *.netdev.be (geen advertenties, geen cross-site tracking).',
      decline: 'Weigeren',
      accept: 'Accepteren'
    }
  };

  var HOST_CATALOG = {
    'netdev.be':                  { section: 'netdev', surface: 'apex' },
    'www.netdev.be':              { section: 'netdev', surface: 'apex' },
    'blog.netdev.be':             { section: 'netdev', surface: 'blog' },
    'v3.netdev.be':               { section: 'netdev', surface: 'v3' },
    'web3.netdev.be':             { section: 'netdev', surface: 'web3' },
    'fb.netdev.be':               { section: 'netdev', surface: 'bbbc' },
    'bike.netdev.be':             { section: 'netdev', surface: 'bbbc' },
    'beyond.netdev.be':           { section: 'netdev', surface: 'beyond' },
    'bg.netdev.be':               { section: 'netdev', surface: 'barogroove' },
    'barogroove.netdev.be':       { section: 'netdev', surface: 'barogroove' },
    'quiz.netdev.be':             { section: 'netdev', surface: 'sheetquiz' },
    '24dec.quizz.netdev.be':      { section: 'netdev', surface: 'sheetquiz' },
    'host.24dec.quizz.netdev.be': { section: 'netdev', surface: 'sheetquiz' },
    'shelfbox.netdev.be':         { section: 'netdev', surface: 'shelfbox' }
  };

  var ALLOWED_EVENTS = {
    // Estate-wide events
    contact_intent: 1,
    showcase_open: 1,
    lab_run: 1,
    cta_click: 1,
    blog_read_complete: 1,
    station_open: 1,
    ai_ask: 1,
    login: 1,
    spotify_connect: 1,
    playlist_generate: 1,
    module_deploy: 1,
    blueprint_estimate: 1,
    tender_qualify: 1,
    agent_invoke: 1,
    // fb.netdev.be v3.2+ app telemetry events
    tab_switch: 1,
    language_change: 1,
    theme_change: 1,
    stream_toggle: 1,
    station_history_range: 1,
    station_duel: 1,
    map_layer_change: 1,
    map_filter_change: 1,
    analytics_interact: 1,
    data_export: 1,
    weather_refresh: 1,
    voice_session: 1,
    consent_choice: 1
  };

  var ALLOWED_PARAMS = {
    // Estate-wide params
    method: 1,
    showcase: 1,
    target_section: 1,
    lab_id: 1,
    cta_id: 1,
    station_id: 1,
    content_pillar: 1,
    estate_domain: 1,
    estate_section: 1,
    site_surface: 1,
    site_host: 1,
    stream_id: 1,
    stream_label: 1,
    page_context: 1,
    // fb.netdev.be v3.2+ app telemetry & context params
    ui_lang: 1,
    ui_theme: 1,
    tab_name: 1,
    previous_tab: 1,
    previous_lang: 1,
    stream_state: 1,
    corridor_id: 1,
    source_surface: 1,
    date_range: 1,
    compare_station_id: 1,
    action: 1,
    map_layer: 1,
    filter_type: 1,
    filter_value: 1,
    export_format: 1,
    weather_source: 1,
    rideability_tier: 1,
    chat_mode: 1,
    prompt_type: 1,
    capture_mode: 1,
    consent_state: 1
  };

  var hasOwn = Object.prototype.hasOwnProperty;
  var EMAIL_PII_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i;
  var ENCODED_EMAIL_PII_RE =
    /(?:[a-z0-9._+-]|%(?:25)*(?:2b|2d|2e|5f))+(?:@|%(?:25)*40)(?:(?:[a-z0-9-]|%(?:25)*2d)+(?:\.|%(?:25)*2e))+[a-z]{2,}/i;
  var JWT_PII_RE = /(?:^|[^a-z0-9])eyj[a-z0-9_-]{8,}(?:\.|%(?:25)*2e)[a-z0-9_-]{8,}/i;
  var TOKEN_PII_RE =
    /(?:^|[^a-z0-9])(?:AIza[0-9a-z_-]{35,}|ya29\.[0-9a-z._-]{10,}|GOCSPX-[0-9a-z_-]{20,}|gh[pousr]_[0-9a-z]{20,}|github_pat_[0-9a-z_]{20,}|glpat-[0-9a-z_-]{20,}|dop_v1_[0-9a-f]{32,}|pypi-[0-9a-z_-]{32,}|SG\.[0-9a-z_-]{16,}\.[0-9a-z_-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:xox[baprsfe]|xapp)-[0-9a-z-]{10,}|npm_[0-9a-z]{30,}|hf_[0-9a-z]{30,}|sk-(?:proj-|ant-)?[0-9a-z_-]{20,}|(?:sk|rk)_(?:live|test)_[0-9a-z]{16,}|whsec_[0-9a-z]{20,}|shp(?:at|ca|pa|ss)_[0-9a-f]{32,}|re_[0-9a-z_]{20,}|(?:bearer|basic)(?:\s|\+|%(?:25)*20)+[0-9a-z._~+/=-]{8,})/i;
  var IPV4_PII_RE = /(?:^|[^a-z0-9.])(?:\d{1,3}\.){3}\d{1,3}(?=$|[^a-z0-9.])/;
  var IPV6_PII_RE =
    /(?:^|[^a-z0-9:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}|(?:[0-9a-f]{1,4}:){1,7}:|::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?=$|[^a-z0-9:])/i;
  var IPV6_LABEL_PREFIX_RE = /(^|[^a-z0-9])[0-9a-f]*[g-z_.-][a-z0-9_.-]*:(?!\/)/gi;
  var ENCODED_IPV6_PII_RE = /(?:(?:[0-9a-f]{1,4})?%(?:25)*3a){2,}[0-9a-f]{0,4}/i;
  var INVISIBLE_CHARS_RE = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g;
  var VALID_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

  function safeGetOwn(obj, key) {
    if (!obj || typeof obj !== 'object') return { ok: false };
    try {
      if (!hasOwn.call(obj, key)) return { ok: false };
      return { ok: true, value: obj[key] };
    } catch (_) {
      return { ok: false };
    }
  }

  function matchesIpv6Pii(val) {
    if (IPV6_PII_RE.test(val)) return true;
    if (val.indexOf(':') !== -1) {
      var stripped = val.replace(IPV6_LABEL_PREFIX_RE, '$1 ');
      if (stripped !== val && IPV6_PII_RE.test(stripped)) return true;
    }
    return false;
  }

  function matchesRawPiiPatterns(val) {
    return (
      EMAIL_PII_RE.test(val) ||
      ENCODED_EMAIL_PII_RE.test(val) ||
      JWT_PII_RE.test(val) ||
      TOKEN_PII_RE.test(val) ||
      IPV4_PII_RE.test(val) ||
      matchesIpv6Pii(val) ||
      ENCODED_IPV6_PII_RE.test(val)
    );
  }

  function safeDecodePercentSequences(value) {
    return value.replace(/(?:%[0-9a-f]{2})+/gi, function (seq) {
      try {
        return decodeURIComponent(seq);
      } catch (_e) {
        return seq.replace(/%[0-9a-f]{2}/gi, function (byte) {
          try {
            return decodeURIComponent(byte);
          } catch (_eb) {
            return byte;
          }
        });
      }
    });
  }

  function matchesRawPii(val) {
    if (matchesRawPiiPatterns(val)) return true;
    var stripped = val.replace(INVISIBLE_CHARS_RE, '');
    return stripped !== val && matchesRawPiiPatterns(stripped);
  }

  function isLikelyPii(val) {
    if (typeof val !== 'string' || !val) return false;
    var current = val;
    for (var pass = 0; pass < 5; pass++) {
      if (matchesRawPii(current)) return true;
      if (current.indexOf('%') === -1) return false;
      var decoded;
      try {
        decoded = decodeURIComponent(current);
      } catch (_) {
        decoded = safeDecodePercentSequences(current);
      }
      if (decoded === current) return false;
      current = decoded;
    }
    if (matchesRawPii(current)) return true;
    // Fail closed if the string still decodes further after 5 passes (deeply nested encoding evasion).
    if (current.indexOf('%') !== -1) {
      var extra;
      try {
        extra = decodeURIComponent(current);
      } catch (_) {
        extra = safeDecodePercentSequences(current);
      }
      if (extra !== current) return true;
    }
    return false;
  }

  function cleanVal(val) {
    if (val === undefined || val === null) return '';
    if (typeof val === 'number' && !isFinite(val)) return '';
    if (typeof val === 'object' || typeof val === 'function' || typeof val === 'symbol') return '';
    var str = String(val).replace(INVISIBLE_CHARS_RE, '');
    if (str.trim().length === 0) return '';
    return str
      .toLowerCase()
      .replace(/[^a-z0-9_./:-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 64);
  }

  function sanitizePagePath(pathname) {
    var raw = typeof pathname === 'string' ? pathname : '/';
    var cleaned = raw.replace(INVISIBLE_CHARS_RE, '').trim();
    var cutIdx = cleaned.search(/[?#]/);
    if (cutIdx !== -1) cleaned = cleaned.slice(0, cutIdx);
    if (!cleaned) return '/';
    cleaned = '/' + cleaned.replace(/^\/+/, '');
    var segments = cleaned.split('/');
    for (var i = 1; i < segments.length; i++) {
      var seg = segments[i];
      if (!seg) continue;
      if (isLikelyPii(seg)) {
        segments[i] = '[redacted]';
      }
    }
    return segments.join('/').slice(0, 200);
  }

  function cleanSafeParamVal(val) {
    if (typeof val === 'string' && isLikelyPii(val)) return '';
    return cleanVal(val);
  }

  function normalizeBannerLang(raw) {
    if (typeof raw !== 'string') return 'en';
    var l = raw.replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase();
    if (l === 'fr' || l.indexOf('fr-') === 0) return 'fr';
    if (l === 'nl' || l.indexOf('nl-') === 0) return 'nl';
    return 'en';
  }

  function detectInitialLang() {
    try {
      var u = new URL(window.location.href);
      var qLang = u.searchParams.get('lang');
      if (qLang) return normalizeBannerLang(qLang);
    } catch (_) {}
    try {
      if (window.localStorage) {
        var stored = window.localStorage.getItem(LANG_STORAGE_KEY);
        if (stored) return normalizeBannerLang(stored);
      }
    } catch (_) {}
    try {
      if (document.documentElement && document.documentElement.lang) {
        return normalizeBannerLang(document.documentElement.lang);
      }
    } catch (_) {}
    return 'en';
  }

  function resolveHost(hostname) {
    var h = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!h || h.charAt(0) === '.' || !VALID_HOSTNAME_RE.test(h) || (h !== 'netdev.be' && !h.endsWith('.netdev.be'))) {
      return null;
    }
    var canonicalHost = h.indexOf('www.') === 0 ? h.slice(4) : h;
    var entry = hasOwn.call(HOST_CATALOG, h) ? HOST_CATALOG[h] : null;
    var surface = entry
      ? entry.surface
      : cleanVal(canonicalHost.slice(0, -'.netdev.be'.length)) || 'spoke';
    return {
      section: entry ? entry.section : 'netdev',
      surface: surface,
      canonicalHost: canonicalHost,
      measurementId: MEASUREMENT_ID,
      ga4StreamId: GA4_STREAM_ID,
      ga4StreamLabel: GA4_STREAM_LABEL,
      host: h
    };
  }

  function resolveContext(info, pathname) {
    var p = String(pathname || '/');
    var s = p.toLowerCase();
    var pageContext = 'page';

    if (info.surface === 'barogroove' || info.surface === 'bbbc' || info.surface === 'sheetquiz' || info.surface === 'shelfbox') {
      pageContext = 'app';
    } else if (info.surface === 'v3' || info.surface === 'beyond') {
      pageContext = 'showcase';
    } else if (info.surface === 'blog' || /^\/blog(\/|$)/.test(s) || /^\/\d{4}-\d{2}-\d{2}-/.test(s)) {
      pageContext = 'writing';
    } else if (/^\/(about|aboutme)(\/|$)/.test(s)) {
      pageContext = 'portfolio';
    } else if (/^\/garage(\/|$)/.test(s)) {
      pageContext = 'labs';
    } else if (/^\/(tags|categories|search)(\/|$)/.test(s)) {
      pageContext = 'discovery';
    } else if (/netdev\.html$/.test(s) || /^\/web3\//.test(s)) {
      pageContext = 'legacy';
    } else if (/^\/(index\.html)?$/.test(s)) {
      pageContext = 'home';
    }

    var pillar =
      /(security|nis2|slsa|pqc|quantum|cyber|waf|codemender|beyond)/.test(s) || info.surface === 'beyond'
        ? 'cloud-security'
        : /(agentic|adk|aether|llm|genai|gemini|alphaevolve|\bai-)/.test(s) || info.surface === 'v3'
        ? 'agentic-ai'
        : /(gdpr|ai-act|\beu-|sovereign|policy|presidency|atomium)/.test(s)
        ? 'eu-policy'
        : /(bike|velo|cycl|bbc|car-free|voiture)/.test(s) || info.surface === 'bbbc'
        ? 'cycling'
        : /(barogroove|music|lastfm|daylist)/.test(s) || info.surface === 'barogroove'
        ? 'music'
        : /^\/blog\/words\//.test(s)
        ? 'personal-words'
        : 'general';

    return {
      pageContext: pageContext,
      pillar: pillar,
      contentGroup: info.canonicalHost
    };
  }

  function getCookie(name) {
    try {
      var raw = document.cookie;
      if (!raw || typeof raw !== 'string') return null;
      var parts = raw.split(';');
      var firstMatch = null;
      for (var i = 0; i < parts.length; i++) {
        var seg = parts[i].trim();
        if (!seg) continue;
        var eq = seg.indexOf('=');
        if (eq === -1) continue;
        var key = seg.slice(0, eq).trim();
        if (key !== name) continue;
        var rawVal = seg.slice(eq + 1);
        var val;
        try {
          val = decodeURIComponent(rawVal).trim();
        } catch (_e) {
          val = rawVal.trim();
        }
        if (firstMatch === null) firstMatch = val;
        if (name === CONSENT_COOKIE && val === 'denied') return 'denied';
      }
      return firstMatch;
    } catch (_) {
      return null;
    }
  }

  function setCookie(name, value, days) {
    try {
      var maxAge = Math.max(0, Math.round(days * 86400));
      document.cookie =
        name +
        '=' +
        encodeURIComponent(value) +
        '; Domain=' +
        COOKIE_DOMAIN +
        '; Path=/; Max-Age=' +
        maxAge +
        '; SameSite=Lax; Secure';
    } catch (_) {}
  }

  function purgeGaCookies() {
    try {
      var parts = document.cookie ? document.cookie.split(';') : [];
      for (var i = 0; i < parts.length; i++) {
        var eq = parts[i].indexOf('=');
        var cname = (eq > -1 ? parts[i].slice(0, eq) : parts[i]).trim();
        if (
          cname === '_ga' ||
          cname.indexOf('_ga_') === 0 ||
          cname === '_gid' ||
          cname === '_gat' ||
          cname.indexOf('_gat_') === 0 ||
          cname.indexOf('_gac_') === 0 ||
          cname.indexOf('_gcl_') === 0
        ) {
          document.cookie = cname + '=; Domain=' + COOKIE_DOMAIN + '; Path=/; Max-Age=0; SameSite=Lax; Secure';
          document.cookie = cname + '=; Domain=.' + COOKIE_DOMAIN + '; Path=/; Max-Age=0; SameSite=Lax; Secure';
          document.cookie = cname + '=; Path=/; Max-Age=0; SameSite=Lax; Secure';
        }
      }
    } catch (_) {}
  }

  var hostInfo = resolveHost(window.location.hostname);
  if (!hostInfo) {
    window.ndTrack = function () {};
    window.ndSetContext = function () {};
    window.ndSetLang = function () {};
    return;
  }

  var ctx = resolveContext(hostInfo, window.location.pathname);
  var currentLang = detectInitialLang();
  var runtimeContext = {
    ui_lang: currentLang
  };
  var debugMode = false;

  try {
    var urlObj = new URL(window.location.href);
    var changedUrl = false;
    if (urlObj.searchParams.has('nd_internal')) {
      var iv = urlObj.searchParams.get('nd_internal');
      if (iv === '1') setCookie(INTERNAL_COOKIE, '1', 400);
      else if (iv === '0') setCookie(INTERNAL_COOKIE, '', -1);
      urlObj.searchParams.delete('nd_internal');
      changedUrl = true;
    }
    if (urlObj.searchParams.get('nd_debug') === '1') {
      debugMode = true;
    }
    if (changedUrl && window.history && window.history.replaceState) {
      var safeReplacePath = urlObj.pathname.replace(/[\x00-\x1f\x7f]+/g, '').replace(/^[/\\]+/, '/');
      window.history.replaceState(null, '', safeReplacePath + (urlObj.search || '') + (urlObj.hash || ''));
    }
  } catch (_) {}

  var isInternal = getCookie(INTERNAL_COOKIE) === '1';
  var gtagLoaded = false;
  var bootScheduled = false;
  var idleTimerId = null;
  var idleHandleId = null;
  var interactionEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll'];

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = gtag;

  function cleanupBootTriggers() {
    if (idleTimerId !== null) {
      clearTimeout(idleTimerId);
      idleTimerId = null;
    }
    if (idleHandleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(idleHandleId);
      idleHandleId = null;
    }
    if (window.removeEventListener) {
      window.removeEventListener('load', scheduleIdleBootAfterLoad);
      for (var i = 0; i < interactionEvents.length; i++) {
        window.removeEventListener(interactionEvents[i], onFirstInteraction, true);
      }
    }
    bootScheduled = false;
  }

  function buildBaseParams() {
    var p = {
      content_group: ctx.contentGroup,
      estate_domain: 'netdev',
      estate_section: hostInfo.section,
      site_surface: hostInfo.surface,
      site_host: hostInfo.canonicalHost,
      stream_id: hostInfo.ga4StreamId,
      stream_label: hostInfo.ga4StreamLabel,
      page_context: ctx.pageContext,
      content_pillar: ctx.pillar
    };
    if (runtimeContext.ui_lang) p.ui_lang = runtimeContext.ui_lang;
    if (runtimeContext.ui_theme) p.ui_theme = runtimeContext.ui_theme;
    if (runtimeContext.tab_name) p.tab_name = runtimeContext.tab_name;
    if (isInternal) p.traffic_type = 'internal';
    if (debugMode) p.debug_mode = true;
    return p;
  }

  function bootGtag() {
    if (gtagLoaded) return;
    gtagLoaded = true;
    cleanupBootTriggers();

    gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'granted',
      functionality_storage: 'granted',
      security_storage: 'granted'
    });

    gtag('js', new Date());

    var baseParams = buildBaseParams();
    gtag('set', baseParams);

    var cfg = {
      send_page_view: false,
      cookie_domain: COOKIE_DOMAIN,
      cookie_flags: 'SameSite=Lax;Secure'
    };
    if (isInternal) cfg.traffic_type = 'internal';
    if (debugMode) cfg.debug_mode = true;

    gtag('config', hostInfo.measurementId, cfg);

    var initialPv = buildBaseParams();
    initialPv.page_path = sanitizePagePath(window.location.pathname);
    gtag('event', 'page_view', initialPv);

    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(hostInfo.measurementId);
    (document.head || document.documentElement).appendChild(s);
  }

  function onFirstInteraction() {
    if (getCookie(CONSENT_COOKIE) !== 'granted') {
      cleanupBootTriggers();
      return;
    }
    bootGtag();
  }

  function scheduleIdleBootAfterLoad() {
    if (gtagLoaded) return;
    if (getCookie(CONSENT_COOKIE) !== 'granted') {
      cleanupBootTriggers();
      return;
    }
    idleTimerId = setTimeout(function () {
      if (getCookie(CONSENT_COOKIE) === 'granted') bootGtag();
    }, 1500);
    if (typeof window.requestIdleCallback === 'function') {
      idleHandleId = window.requestIdleCallback(
        function () {
          if (getCookie(CONSENT_COOKIE) === 'granted') bootGtag();
        },
        { timeout: 1500 }
      );
    }
  }

  function scheduleBoot() {
    if (gtagLoaded || bootScheduled || getCookie(CONSENT_COOKIE) !== 'granted') return;
    bootScheduled = true;

    if (window.addEventListener) {
      for (var i = 0; i < interactionEvents.length; i++) {
        window.addEventListener(interactionEvents[i], onFirstInteraction, { passive: true, capture: true, once: true });
      }
    }

    if (document.readyState === 'complete') {
      scheduleIdleBootAfterLoad();
    } else if (window.addEventListener) {
      window.addEventListener('load', scheduleIdleBootAfterLoad, { once: true });
    } else {
      scheduleIdleBootAfterLoad();
    }
  }

  function safeTrack(eventName, rawParams) {
    if (getCookie(CONSENT_COOKIE) !== 'granted') return;
    var ename = cleanVal(eventName);
    if (!hasOwn.call(ALLOWED_EVENTS, ename)) return;
    if (!gtagLoaded) bootGtag();

    var clean = buildBaseParams();
    if (rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)) {
      var keys = [];
      try {
        keys = Object.keys(rawParams);
      } catch (_) {
        keys = [];
      }
      var filterTypeEntry = safeGetOwn(rawParams, 'filter_type');
      var ownFilterType = filterTypeEntry.ok ? filterTypeEntry.value : undefined;
      var rawFilterType =
        typeof ownFilterType === 'string'
          ? ownFilterType.replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase()
          : cleanVal(ownFilterType);
      var isSearchFilter =
        ename === 'map_filter_change' && rawFilterType === 'search';
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (!hasOwn.call(ALLOWED_PARAMS, k)) continue;
        if (isSearchFilter && k === 'filter_type') {
          clean[k] = 'search';
          continue;
        }
        var entry = k === 'filter_type' ? filterTypeEntry : safeGetOwn(rawParams, k);
        if (!entry.ok) continue;
        if (isSearchFilter && k === 'filter_value') {
          var rawSearch = entry.value;
          var rawFilter =
            rawSearch === undefined ||
            rawSearch === null ||
            (typeof rawSearch === 'number' && !isFinite(rawSearch)) ||
            typeof rawSearch === 'object' ||
            typeof rawSearch === 'function' ||
            typeof rawSearch === 'symbol'
              ? ''
              : String(rawSearch).replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase();
          clean[k] = rawFilter === '' || rawFilter === 'cleared' ? 'cleared' : 'active';
        } else {
          var v = cleanSafeParamVal(entry.value);
          if (v) clean[k] = v;
        }
      }
    }
    gtag('event', ename, clean);
  }

  window.ndTrack = safeTrack;

  window.ndSetContext = function (obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    var ulEntry = safeGetOwn(obj, 'ui_lang');
    if (ulEntry.ok && ulEntry.value !== undefined) {
      var ul = cleanSafeParamVal(ulEntry.value);
      if (ul) runtimeContext.ui_lang = ul;
    }
    var utEntry = safeGetOwn(obj, 'ui_theme');
    if (utEntry.ok && utEntry.value !== undefined) {
      var ut = cleanSafeParamVal(utEntry.value);
      if (ut) runtimeContext.ui_theme = ut;
    }
    var tnEntry = safeGetOwn(obj, 'tab_name');
    if (tnEntry.ok && tnEntry.value !== undefined) {
      var tn = cleanSafeParamVal(tnEntry.value);
      if (tn) runtimeContext.tab_name = tn;
    }
  };

  var bannerEl = null;
  var bannerMsgEl = null;
  var bannerDeclineBtn = null;
  var bannerAcceptBtn = null;

  function applyBannerCopy() {
    if (!bannerEl) return;
    var copy = hasOwn.call(BANNER_COPY, currentLang) ? BANNER_COPY[currentLang] : BANNER_COPY.en;
    bannerEl.setAttribute('aria-label', copy.ariaLabel);
    if (bannerMsgEl) bannerMsgEl.textContent = copy.message;
    if (bannerDeclineBtn) bannerDeclineBtn.textContent = copy.decline;
    if (bannerAcceptBtn) bannerAcceptBtn.textContent = copy.accept;
  }

  window.ndSetLang = function (lang) {
    currentLang = normalizeBannerLang(lang);
    runtimeContext.ui_lang = currentLang;
    applyBannerCopy();
  };

  function hideBanner() {
    if (bannerEl && bannerEl.parentNode) {
      bannerEl.parentNode.removeChild(bannerEl);
    }
    bannerEl = null;
    bannerMsgEl = null;
    bannerDeclineBtn = null;
    bannerAcceptBtn = null;
  }

  function showBanner() {
    if (bannerEl || !document.body) return;
    var copy = hasOwn.call(BANNER_COPY, currentLang) ? BANNER_COPY[currentLang] : BANNER_COPY.en;

    var bar = document.createElement('div');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', copy.ariaLabel);
    bar.setAttribute('data-nd-banner', '1');
    bar.style.cssText =
      'position:fixed;bottom:12px;right:12px;left:12px;max-width:480px;margin:0 auto;z-index:2147483647;' +
      'background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:12px;padding:12px 14px;' +
      'box-shadow:0 12px 32px rgba(0,0,0,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;' +
      'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;';

    var msg = document.createElement('span');
    msg.style.cssText = 'flex:1 1 240px;color:#e2e8f0;';
    msg.textContent = copy.message;

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-shrink:0;';

    var btnBase =
      'cursor:pointer;border-radius:8px;padding:7px 14px;min-height:28px;font:600 12px/1 system-ui,-apple-system,sans-serif;border:1px solid #475569;outline:none;';

    function attachFocusRing(btn) {
      btn.addEventListener('focus', function () {
        btn.style.outline = '2px solid #10b981';
        btn.style.outlineOffset = '2px';
      });
      btn.addEventListener('blur', function () {
        btn.style.outline = 'none';
      });
    }

    var declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.setAttribute('data-nd-action', 'decline');
    declineBtn.style.cssText = btnBase + 'background:#1e293b;color:#f8fafc;';
    declineBtn.textContent = copy.decline;
    attachFocusRing(declineBtn);

    var acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.setAttribute('data-nd-action', 'accept');
    acceptBtn.style.cssText = btnBase + 'background:#047857;border-color:#059669;color:#ffffff;';
    acceptBtn.textContent = copy.accept;
    attachFocusRing(acceptBtn);

    declineBtn.addEventListener('click', function () {
      setCookie(CONSENT_COOKIE, 'denied', 180);
      cleanupBootTriggers();
      if (gtagLoaded) {
        gtag('consent', 'update', { analytics_storage: 'denied' });
      }
      purgeGaCookies();
      hideBanner();
    });

    acceptBtn.addEventListener('click', function () {
      setCookie(CONSENT_COOKIE, 'granted', 180);
      hideBanner();
      bootGtag();
      safeTrack('consent_choice', { consent_state: 'granted', ui_lang: currentLang });
    });

    actions.appendChild(declineBtn);
    actions.appendChild(acceptBtn);
    bar.appendChild(msg);
    bar.appendChild(actions);
    document.body.appendChild(bar);
    bannerEl = bar;
    bannerMsgEl = msg;
    bannerDeclineBtn = declineBtn;
    bannerAcceptBtn = acceptBtn;
  }

  function initConsent() {
    var stored = getCookie(CONSENT_COOKIE);
    if (stored === 'granted') {
      scheduleBoot();
    } else if (stored !== 'denied') {
      if (document.body) {
        showBanner();
      } else {
        document.addEventListener('DOMContentLoaded', showBanner, { once: true });
      }
    }
  }

  document.addEventListener(
    'click',
    function (e) {
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;

      var consentTrigger = target.closest('[data-nd-consent]');
      if (consentTrigger) {
        e.preventDefault();
        cleanupBootTriggers();
        setCookie(CONSENT_COOKIE, 'denied', 180);
        if (gtagLoaded) {
          gtag('consent', 'update', { analytics_storage: 'denied' });
        }
        purgeGaCookies();
        showBanner();
        return;
      }

      var evEl = target.closest('[data-nd-event]');
      if (evEl) {
        var evName = evEl.getAttribute('data-nd-event');
        var params = {};
        if (evEl.hasAttribute('data-nd-lab-id')) params.lab_id = evEl.getAttribute('data-nd-lab-id');
        if (evEl.hasAttribute('data-nd-cta-id')) params.cta_id = evEl.getAttribute('data-nd-cta-id');
        if (evEl.hasAttribute('data-nd-method')) params.method = evEl.getAttribute('data-nd-method');
        safeTrack(evName, params);
      }

      var link = target.closest('a[href]');
      if (!link) return;
      var href = String(link.getAttribute('href') || '').replace(INVISIBLE_CHARS_RE, '').trim();

      if (/^mailto:/i.test(href)) {
        safeTrack('contact_intent', { method: 'email' });
        return;
      }

      try {
        var dest = new URL(href, window.location.href);
        if (dest.protocol !== 'https:' && dest.protocol !== 'http:') return;
        if (dest.username || dest.password) return;
        var authority = '';
        var prefixMatch = /^(?:https?:[/\\]*|[/\\]{2,})/i.exec(href);
        if (prefixMatch) {
          var rest = href.slice(prefixMatch[0].length);
          var authEnd = rest.search(/[/?#\\]/);
          authority = authEnd === -1 ? rest : rest.slice(0, authEnd);
        }
        if (authority.indexOf('@') !== -1) return;
        var dh = dest.hostname.toLowerCase().replace(/\.$/, '');
        if ((dh === 'linkedin.com' || dh.endsWith('.linkedin.com')) && /\/in\//i.test(dest.pathname)) {
          safeTrack('contact_intent', { method: 'linkedin' });
          return;
        }
        if (dh === 'github.com' && /^\/jpaquay(\/|$)/i.test(dest.pathname)) {
          safeTrack('contact_intent', { method: 'github' });
          return;
        }
        var destInfo = resolveHost(dh);
        if (destInfo && destInfo.surface !== hostInfo.surface) {
          safeTrack('showcase_open', {
            showcase: destInfo.surface,
            target_section: destInfo.section
          });
        }
      } catch (_) {}
    },
    true
  );

  // Automatic blog_read_complete Key Event: fires once when a reader on a
  // 'writing' article scrolls >= 75% and has engaged for >= 15 seconds.
  var readCompleted = false;
  var pageEnteredAt = Date.now ? Date.now() : 0;
  function checkReadComplete() {
    if (readCompleted || ctx.pageContext !== 'writing' || getCookie(CONSENT_COOKIE) !== 'granted') return;
    var now = Date.now ? Date.now() : 0;
    if (now - pageEnteredAt < 15000) return;
    var docEl = document.documentElement;
    if (!docEl) return;
    var scrollTop = window.pageYOffset || docEl.scrollTop || 0;
    var winH = window.innerHeight || docEl.clientHeight || 0;
    var docH = docEl.scrollHeight || 0;
    if (docH > 0 && (scrollTop + winH) / docH >= 0.75) {
      readCompleted = true;
      safeTrack('blog_read_complete', { content_pillar: ctx.pillar });
    }
  }
  if (window.addEventListener) {
    window.addEventListener('scroll', checkReadComplete, { passive: true });
  }

  // Deduplicated SPA page_view tracking for both pushState and browser popstate
  var lastPageViewPath = window.location.pathname;
  function emitSpaPageView() {
    var nextPath = window.location.pathname;
    if (nextPath === lastPageViewPath) return;
    lastPageViewPath = nextPath;
    ctx = resolveContext(hostInfo, nextPath);
    readCompleted = false;
    pageEnteredAt = Date.now ? Date.now() : 0;
    if (gtagLoaded && getCookie(CONSENT_COOKIE) === 'granted') {
      var pv = buildBaseParams();
      pv.page_path = sanitizePagePath(nextPath);
      gtag('event', 'page_view', pv);
    }
  }

  if (window.history && window.history.pushState) {
    var origPush = window.history.pushState;
    window.history.pushState = function () {
      var ret = origPush.apply(this, arguments);
      emitSpaPageView();
      return ret;
    };
  }
  if (window.addEventListener) {
    window.addEventListener('popstate', emitSpaPageView);
  }

  initConsent();
})();
