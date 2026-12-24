/**
 * netdev.be Unified Estate Analytics Loader (nd-analytics.js v3.2)
 * -----------------------------------------------------------------------------
 * Primary Property: "netdev.be - GA4"
 * Section Rollup  : "netdev-rollup"
 *
 * Hybrid Multi-Stream + Two-Section Rollup Architecture:
 *   A. Two-Section Executive Rollup:
 *      - "netdev"  Section -> G-4XW5WFHVZT (Personal brand, blog, showcases, public apps)
 *      - "labs"    Section -> G-VMWPB248HQ (Cloud Run / demo apps on *.netdev.be)
 *
 *   B. Live Web Data Streams:
 *      1. 4459211697  | http://netdev.be - GA4 | https://netdev.be        | G-YQNYQKCE0D
 *      2. 15342627077 | Big bike counter       | https://fb.netdev.be     | G-PB2Q34BJ5G
 *      3. 15342651731 | beyond netdev          | https://beyond.netdev.be | G-F8KE9SGHF2
 *      4. 15849872283 | MyTotum                | https://totum.netdev.be  | G-D8ZGD0LCXZ
 *      5. 15849921596 | Aether Flow designer   | https://flow.netdev.be   | G-LJ8W0KHLCF
 *      6. 15849962877 | Barogroove             | https://bg.netdev.be     | G-EY37DYP623
 *      7. 15849967791 | Cloud Labs             | https://aether.netdev.be | G-8DZBPTGD3F
 *      8. 15849975708 | Web3 blog              | https://web3.netdev.be   | G-NM072RB1WB + G-2D66L4N90C
 *
 * Security & Privacy Guarantees (Belgian DPA / GDPR / SecureCoder Compliant):
 *   - Basic Consent Mode v2: Zero requests to Google until user clicks Accept
 *     (shared across all *.netdev.be subdomains via 180-day .netdev.be cookie).
 *   - Host Allow-List: Suppresses *.web.app, *.firebaseapp.com, *.github.io, localhost.
 *   - Self-Exclusion: Visit ?nd_internal=1 once per browser to set 400-day internal flag.
 *   - DebugView: Visit ?nd_debug=1 to enable GA4 DebugView mode.
 *   - DOM Safety: Built exclusively with document.createElement & textContent (zero innerHTML).
 *   - Zero PII: Strict allow-list on event names & param keys; values sanitized to [a-z0-9_./:-].
 *   - Trilingual Cookie Banner: EN / FR / NL live-syncable via window.ndSetLang(lang).
 *   - TODO(security): gtag.js cannot use SRI because Google serves it dynamically per ID;
 *     mitigated by strict CSP script-src pinning to https://*.googletagmanager.com.
 */
(function () {
  'use strict';

  var SECTION_STREAM_NETDEV = 'G-4XW5WFHVZT';
  var SECTION_STREAM_LABS = 'G-VMWPB248HQ';
  var PRIMARY_GA4_ROLLUP = 'G-YQNYQKCE0D';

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

  // Live G-XXXXXXXXXX Measurement IDs synced via sync-ga4-streams.mjs
  var STREAM_OVERRIDES = {
    'netdev.be': 'G-YQNYQKCE0D',
    'www.netdev.be': 'G-YQNYQKCE0D',
    'blog.netdev.be': 'G-YQNYQKCE0D',
    'v3.netdev.be': 'G-YQNYQKCE0D',
    'fb.netdev.be': 'G-PB2Q34BJ5G',
    'bike.netdev.be': 'G-PB2Q34BJ5G',
    'beyond.netdev.be': 'G-F8KE9SGHF2',
    'totum.netdev.be': 'G-D8ZGD0LCXZ',
    'flow.netdev.be': 'G-LJ8W0KHLCF',
    'bg.netdev.be': 'G-EY37DYP623',
    'barogroove.netdev.be': 'G-EY37DYP623',
    'agy.netdev.be': 'G-8DZBPTGD3F',
    'aether.netdev.be': 'G-8DZBPTGD3F',
    'cih.netdev.be': 'G-8DZBPTGD3F',
    'ehds.netdev.be': 'G-8DZBPTGD3F',
    'ecdh.netdev.be': 'G-8DZBPTGD3F',
    'raise.netdev.be': 'G-8DZBPTGD3F',
    'ted.netdev.be': 'G-8DZBPTGD3F',
    'tow.netdev.be': 'G-8DZBPTGD3F',
    'aicafe.netdev.be': 'G-8DZBPTGD3F',
    'web3.netdev.be': 'G-NM072RB1WB'
  };

  // Exact mapping of *.netdev.be hosts to the 8 GA4 Web Data Streams + 2 Sections
  var HOST_CATALOG = {
    'netdev.be': {
      section: 'netdev',
      surface: 'apex',
      ga4StreamId: '4459211697',
      ga4StreamLabel: 'netdev-ga4',
      measurementId: 'G-YQNYQKCE0D'
    },
    'www.netdev.be': {
      section: 'netdev',
      surface: 'apex',
      ga4StreamId: '4459211697',
      ga4StreamLabel: 'netdev-ga4',
      measurementId: 'G-YQNYQKCE0D'
    },
    'blog.netdev.be': {
      section: 'netdev',
      surface: 'blog',
      ga4StreamId: '4459211697',
      ga4StreamLabel: 'netdev-ga4',
      measurementId: 'G-YQNYQKCE0D'
    },
    'v3.netdev.be': {
      section: 'netdev',
      surface: 'v3',
      ga4StreamId: '4459211697',
      ga4StreamLabel: 'netdev-ga4',
      measurementId: 'G-YQNYQKCE0D'
    },
    'web3.netdev.be': {
      section: 'netdev',
      surface: 'web3',
      ga4StreamId: '15849975708',
      ga4StreamLabel: 'web3-blog',
      measurementId: 'G-NM072RB1WB'
    },
    'fb.netdev.be': {
      section: 'netdev',
      surface: 'bbbc',
      ga4StreamId: '15342627077',
      ga4StreamLabel: 'big-bike-counter',
      measurementId: 'G-PB2Q34BJ5G'
    },
    'bike.netdev.be': {
      section: 'netdev',
      surface: 'bbbc',
      ga4StreamId: '15342627077',
      ga4StreamLabel: 'big-bike-counter',
      measurementId: 'G-PB2Q34BJ5G'
    },
    'beyond.netdev.be': {
      section: 'netdev',
      surface: 'beyond',
      ga4StreamId: '15342651731',
      ga4StreamLabel: 'beyond-netdev',
      measurementId: 'G-F8KE9SGHF2'
    },
    'bg.netdev.be': {
      section: 'netdev',
      surface: 'barogroove',
      ga4StreamId: '15849962877',
      ga4StreamLabel: 'barogroove',
      measurementId: 'G-EY37DYP623'
    },
    'barogroove.netdev.be': {
      section: 'netdev',
      surface: 'barogroove',
      ga4StreamId: '15849962877',
      ga4StreamLabel: 'barogroove',
      measurementId: 'G-EY37DYP623'
    },
    'totum.netdev.be': {
      section: 'labs',
      surface: 'totum',
      ga4StreamId: '15849872283',
      ga4StreamLabel: 'mytotum',
      measurementId: 'G-D8ZGD0LCXZ'
    },
    'flow.netdev.be': {
      section: 'labs',
      surface: 'flow',
      ga4StreamId: '15849921596',
      ga4StreamLabel: 'aether-flow-designer',
      measurementId: 'G-LJ8W0KHLCF'
    },
    'agy.netdev.be': {
      section: 'labs',
      surface: 'agy',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'aether.netdev.be': {
      section: 'labs',
      surface: 'agy',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'cih.netdev.be': {
      section: 'labs',
      surface: 'cih',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'ehds.netdev.be': {
      section: 'labs',
      surface: 'ehds',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'ecdh.netdev.be': {
      section: 'labs',
      surface: 'ecdh',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'raise.netdev.be': {
      section: 'labs',
      surface: 'raise',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'ted.netdev.be': {
      section: 'labs',
      surface: 'ted',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'tow.netdev.be': {
      section: 'labs',
      surface: 'tow',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    },
    'aicafe.netdev.be': {
      section: 'labs',
      surface: 'aicafe',
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      measurementId: 'G-8DZBPTGD3F'
    }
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
    // fb.netdev.be v3.2 app telemetry events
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
    estate_section: 1,
    site_surface: 1,
    stream_id: 1,
    stream_label: 1,
    page_context: 1,
    // fb.netdev.be v3.2 app telemetry & context params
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

  function cleanVal(val) {
    if (val === undefined || val === null) return '';
    return String(val)
      .toLowerCase()
      .replace(/[^a-z0-9_./:-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 64);
  }

  function normalizeBannerLang(raw) {
    if (typeof raw !== 'string') return 'en';
    var l = raw.trim().toLowerCase();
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

  function validMeasurementId(id) {
    if (!id || typeof id !== 'string') return '';
    var trimmed = id.trim().toUpperCase();
    return /^G-[A-Z0-9]{6,14}$/.test(trimmed) ? trimmed : '';
  }

  function getMetaMeasurementId() {
    try {
      if (window.ND_GA_MEASUREMENT_ID) {
        var wId = validMeasurementId(window.ND_GA_MEASUREMENT_ID);
        if (wId) return wId;
      }
      if (document.querySelector) {
        var m = document.querySelector('meta[name="nd-ga-id"]');
        if (m && m.getAttribute) {
          var mId = validMeasurementId(m.getAttribute('content'));
          if (mId) return mId;
        }
      }
    } catch (_) {}
    return '';
  }

  function buildTargetIds(sectionStreamId, host, defaultMeasurementId) {
    var list = [sectionStreamId, PRIMARY_GA4_ROLLUP];
    var overrideId =
      validMeasurementId(STREAM_OVERRIDES[host]) ||
      validMeasurementId(defaultMeasurementId) ||
      getMetaMeasurementId();
    if (overrideId) list.push(overrideId);
    if (host === 'web3.netdev.be') list.push('G-2D66L4N90C');
    var unique = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && unique.indexOf(list[i]) === -1) {
        unique.push(list[i]);
      }
    }
    return unique;
  }

  function resolveHost(hostname) {
    var h = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!h || (h !== 'netdev.be' && !h.endsWith('.netdev.be'))) {
      return null;
    }
    var entry = HOST_CATALOG[h];
    if (entry) {
      var secStream = entry.section === 'netdev' ? SECTION_STREAM_NETDEV : SECTION_STREAM_LABS;
      return {
        section: entry.section,
        streamId: secStream,
        targetIds: buildTargetIds(secStream, h, entry.measurementId),
        ga4StreamId: entry.ga4StreamId,
        ga4StreamLabel: entry.ga4StreamLabel,
        surface: entry.surface,
        host: h
      };
    }
    if (h.endsWith('.tow.netdev.be')) {
      return {
        section: 'labs',
        streamId: SECTION_STREAM_LABS,
        targetIds: buildTargetIds(SECTION_STREAM_LABS, h, 'G-8DZBPTGD3F'),
        ga4StreamId: '15849967791',
        ga4StreamLabel: 'cloud-labs',
        surface: 'tow',
        host: h
      };
    }
    var sub = h.slice(0, -'.netdev.be'.length);
    return {
      section: 'labs',
      streamId: SECTION_STREAM_LABS,
      targetIds: buildTargetIds(SECTION_STREAM_LABS, h, 'G-8DZBPTGD3F'),
      ga4StreamId: '15849967791',
      ga4StreamLabel: 'cloud-labs',
      surface: cleanVal(sub) || 'spoke',
      host: h
    };
  }

  function resolveContext(info, pathname) {
    var p = String(pathname || '/');
    var s = p.toLowerCase();
    var pageContext = 'page';

    if (info.section === 'labs') {
      pageContext = 'cockpit';
    } else if (info.surface === 'barogroove' || info.surface === 'bbbc') {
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
      /(security|nis2|slsa|pqc|quantum|cyber|waf|iap|codemender|beyond|ecdh)/.test(s) ||
      info.surface === 'beyond' ||
      info.surface === 'ecdh'
        ? 'cloud-security'
        : /(agentic|adk|aether|llm|genai|gemini|alphaevolve|agy|flow|raise|cih|totum|aicafe|\bai-)/.test(s) ||
          info.surface === 'v3' ||
          info.surface === 'agy' ||
          info.surface === 'flow' ||
          info.surface === 'raise' ||
          info.surface === 'cih' ||
          info.surface === 'totum' ||
          info.surface === 'aicafe'
        ? 'agentic-ai'
        : /(gdpr|ai-act|\beu-|ehds|sovereign|policy|presidency|atomium|ted|tow)/.test(s) ||
          info.surface === 'ehds' ||
          info.surface === 'ted' ||
          info.surface === 'tow'
        ? 'eu-policy'
        : /(bike|velo|cycl|bbc|car-free|voiture)/.test(s) || info.surface === 'bbbc'
        ? 'cycling'
        : /(barogroove|music|lastfm|daylist)/.test(s) || info.surface === 'barogroove'
        ? 'music'
        : /^\/blog\/words\//.test(s)
        ? 'personal-words'
        : 'general';

    var subGroup =
      info.section === 'labs'
        ? info.surface
        : info.surface === 'barogroove' || info.surface === 'bbbc' || info.surface === 'v3' || info.surface === 'beyond'
        ? info.surface
        : pageContext;

    return {
      pageContext: pageContext,
      pillar: pillar,
      contentGroup: info.section + '/' + subGroup
    };
  }

  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }

  function setCookie(name, value, days) {
    var maxAge = Math.round(days * 86400);
    document.cookie =
      name +
      '=' +
      encodeURIComponent(value) +
      '; Domain=' +
      COOKIE_DOMAIN +
      '; Path=/; Max-Age=' +
      maxAge +
      '; SameSite=Lax; Secure';
  }

  function purgeGaCookies() {
    var parts = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      var cname = (eq > -1 ? parts[i].slice(0, eq) : parts[i]).trim();
      if (cname === '_ga' || cname.indexOf('_ga_') === 0 || cname === '_gid' || cname === '_gat') {
        document.cookie = cname + '=; Domain=' + COOKIE_DOMAIN + '; Path=/; Max-Age=0; SameSite=Lax; Secure';
        document.cookie = cname + '=; Domain=.' + COOKIE_DOMAIN + '; Path=/; Max-Age=0; SameSite=Lax; Secure';
        document.cookie = cname + '=; Path=/; Max-Age=0; SameSite=Lax; Secure';
      }
    }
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
      window.history.replaceState(null, '', urlObj.pathname + (urlObj.search || '') + (urlObj.hash || ''));
    }
  } catch (_) {}

  var isInternal = getCookie(INTERNAL_COOKIE) === '1';
  var gtagLoaded = false;

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = gtag;

  function buildBaseParams() {
    var p = {
      content_group: ctx.contentGroup,
      estate_section: hostInfo.section,
      site_surface: hostInfo.surface,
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

    gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'granted',
      functionality_storage: 'granted',
      security_storage: 'granted'
    });

    gtag('js', new Date());

    var cfg = buildBaseParams();
    cfg.cookie_domain = COOKIE_DOMAIN;
    cfg.cookie_flags = 'SameSite=Lax;Secure';

    var targets = hostInfo.targetIds;
    for (var i = 0; i < targets.length; i++) {
      gtag('config', targets[i], cfg);
    }

    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(hostInfo.streamId);
    (document.head || document.documentElement).appendChild(s);
  }

  function safeTrack(eventName, rawParams) {
    if (!gtagLoaded || getCookie(CONSENT_COOKIE) !== 'granted') return;
    var ename = cleanVal(eventName);
    if (!ALLOWED_EVENTS[ename]) return;

    var clean = buildBaseParams();
    if (rawParams && typeof rawParams === 'object') {
      var isSearchFilter =
        ename === 'map_filter_change' && cleanVal(rawParams.filter_type) === 'search';
      var keys = Object.keys(rawParams);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (ALLOWED_PARAMS[k]) {
          if (isSearchFilter && k === 'filter_value') {
            var rawFilter = String(rawParams[k] === undefined || rawParams[k] === null ? '' : rawParams[k])
              .trim()
              .toLowerCase();
            clean[k] = rawFilter === '' || rawFilter === 'cleared' ? 'cleared' : 'active';
          } else {
            var v = cleanVal(rawParams[k]);
            if (v) clean[k] = v;
          }
        }
      }
    }
    gtag('event', ename, clean);
  }

  window.ndTrack = safeTrack;

  window.ndSetContext = function (obj) {
    if (!obj || typeof obj !== 'object') return;
    if (obj.ui_lang !== undefined) {
      var ul = cleanVal(obj.ui_lang);
      if (ul) runtimeContext.ui_lang = ul;
    }
    if (obj.ui_theme !== undefined) {
      var ut = cleanVal(obj.ui_theme);
      if (ut) runtimeContext.ui_theme = ut;
    }
    if (obj.tab_name !== undefined) {
      var tn = cleanVal(obj.tab_name);
      if (tn) runtimeContext.tab_name = tn;
    }
  };

  var bannerEl = null;
  var bannerMsgEl = null;
  var bannerDeclineBtn = null;
  var bannerAcceptBtn = null;

  function applyBannerCopy() {
    if (!bannerEl) return;
    var copy = BANNER_COPY[currentLang] || BANNER_COPY.en;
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
    var copy = BANNER_COPY[currentLang] || BANNER_COPY.en;

    var bar = document.createElement('div');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', copy.ariaLabel);
    bar.setAttribute('data-nd-banner', '1');
    bar.style.cssText =
      'position:fixed;bottom:16px;right:16px;left:16px;max-width:520px;margin:0 auto;z-index:2147483647;' +
      'background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:12px;padding:14px 16px;' +
      'box-shadow:0 12px 32px rgba(0,0,0,0.45);font:13px/1.45 system-ui,-apple-system,sans-serif;' +
      'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;';

    var msg = document.createElement('span');
    msg.style.cssText = 'flex:1 1 260px;color:#e2e8f0;';
    msg.textContent = copy.message;

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-shrink:0;';

    var btnBase =
      'cursor:pointer;border-radius:8px;padding:7px 14px;font:600 12px/1 system-ui,-apple-system,sans-serif;border:1px solid #475569;';

    var declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.setAttribute('data-nd-action', 'decline');
    declineBtn.style.cssText = btnBase + 'background:#1e293b;color:#f8fafc;';
    declineBtn.textContent = copy.decline;

    var acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.setAttribute('data-nd-action', 'accept');
    acceptBtn.style.cssText = btnBase + 'background:#1e293b;color:#f8fafc;';
    acceptBtn.textContent = copy.accept;

    declineBtn.addEventListener('click', function () {
      setCookie(CONSENT_COOKIE, 'denied', 180);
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
      bootGtag();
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
      var href = link.getAttribute('href') || '';

      if (/^mailto:/i.test(href)) {
        safeTrack('contact_intent', { method: 'email' });
        return;
      }

      try {
        var dest = new URL(href, window.location.href);
        var dh = dest.hostname.toLowerCase();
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
    if (readCompleted || ctx.pageContext !== 'writing') return;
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
      pv.page_path = nextPath;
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
