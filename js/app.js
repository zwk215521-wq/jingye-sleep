/* 静夜 · 应用逻辑 */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const META = Object.fromEntries(SOUND_META.map((m) => [m.id, m]));

  /* ---------- 状态持久化（容错保护） ---------- */
  const KEY = 'jingye-state-v1';
  let savedRaw = {};
  try { savedRaw = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { savedRaw = {}; }
  const state = Object.assign({
    mix: {}, master: 0.7, userPresets: [], fadeLen: 10,
    breath: { pattern: '478', dur: 3, tone: true, vib: false }, guideVoice: true,
    voice: { id: 'yunxi', speed: 'normal', warm: true },
  }, savedRaw);
  state.mix = state.mix && typeof state.mix === 'object' ? state.mix : {};
  state.userPresets = Array.isArray(state.userPresets) ? state.userPresets : [];
  state.breath = Object.assign({ pattern: '478', dur: 3, tone: true, vib: false }, state.breath);
  state.voice = Object.assign({ id: 'yunxi', speed: 'normal', warm: true }, state.voice);
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { } };
  let paused = true; // 打开时不自动播放（浏览器也不允许）

  /* ---------- 防息屏锁（熄灯/调息/入梦时防止手机锁屏中断） ---------- */
  let wakeLock = null;
  function needWakeLock() {
    const dimOpen = !$('#dimLayer').classList.contains('hidden');
    return dimOpen || breathOn || gPlaying;
  }
  async function syncWakeLock() {
    if (!('wakeLock' in navigator)) return;
    const want = needWakeLock() && !document.hidden;
    if (want && !wakeLock) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } catch (e) { /* 省电模式或权限拒绝时静默跳过 */ }
    } else if (!want && wakeLock) {
      try { await wakeLock.release(); } catch (e) { }
      wakeLock = null;
    }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncWakeLock(); });

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /* ---------- 问候语 ---------- */
  (function greet() {
    const h = new Date().getHours();
    const g = h < 5 ? '星河已沉，万籁俱寂，且随夜色安眠' : h < 11 ? '晨光微熹，昨夜可曾好梦' : h < 14 ? '浮生半日闲，闭目小憩片刻'
      : h < 18 ? '午后微风，暂歇片刻听听雨' : h < 21 ? '暮色四合，卸下一日尘嚣' : '月色入户，愿今夜安然入梦';
    $('#greeting').textContent = g;
  })();

  /* ---------- 星空背景 ---------- */
  (function stars() {
    const cv = $('#stars'), c = cv.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W, H, list = [], meteor = null, last = 0;
    function resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = innerWidth; H = innerHeight;
      cv.width = W * dpr; cv.height = H * dpr; c.setTransform(dpr, 0, 0, dpr, 0, 0);
      list = Array.from({ length: Math.round(W * H / 9000) }, () => ({
        x: Math.random() * W, y: Math.random() * H * 0.9, r: Math.random() * 1.2 + 0.2,
        p: Math.random() * Math.PI * 2, s: Math.random() * 0.8 + 0.2,
      }));
    }
    function draw(ts) {
      requestAnimationFrame(draw);
      if (document.hidden || !$('#dimLayer').classList.contains('hidden')) return;
      if (ts - last < 50) return; // ~20fps 足够，省电
      last = ts;
      c.clearRect(0, 0, W, H);
      const t = ts / 1000;
      for (const s of list) {
        const a = reduce ? 0.6 : 0.35 + 0.45 * Math.sin(t * s.s + s.p);
        c.globalAlpha = Math.max(0.05, a);
        c.fillStyle = '#dfe6ff';
        c.beginPath(); c.arc(s.x, s.y, s.r, 0, 7); c.fill();
      }
      if (!reduce) {
        if (!meteor && Math.random() < 0.002) meteor = { x: Math.random() * W, y: Math.random() * H * 0.4, l: 0 };
        if (meteor) {
          meteor.l += 0.025;
          const len = 90, x = meteor.x + meteor.l * 300, y = meteor.y + meteor.l * 140;
          const g = c.createLinearGradient(x, y, x - len, y - len * 0.47);
          g.addColorStop(0, 'rgba(255,255,255,.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          c.globalAlpha = 1 - meteor.l; c.strokeStyle = g; c.lineWidth = 1.2;
          c.beginPath(); c.moveTo(x, y); c.lineTo(x - len, y - len * 0.47); c.stroke();
          if (meteor.l >= 1) meteor = null;
        }
      }
      c.globalAlpha = 1;
    }
    addEventListener('resize', resize);
    resize();
    requestAnimationFrame(draw);
  })();

  /* ---------- 导航 ---------- */
  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
    $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + b.dataset.page));
    scrollTo({ top: 0 });
  }));

  /* ---------- 声音网格 ---------- */
  const grid = $('#soundGrid');
  grid.innerHTML = SOUND_META.map((m) => `
    <div class="sound" data-id="${m.id}" role="button" tabindex="0" aria-pressed="false">
      <div class="wave"><i></i><i></i><i></i></div>
      <div class="emo">${m.emo}</div>
      <div class="name">${m.name}</div>
      <div class="desc">${m.desc}</div>
      <input type="range" min="1" max="100" value="60" aria-label="${m.name}音量" />
    </div>`).join('');

  grid.querySelectorAll('.sound').forEach((el) => {
    const id = el.dataset.id, range = el.querySelector('input');
    const toggle = () => {
      if (state.mix[id] != null) {
        delete state.mix[id];
        SleepAudio.stop(id);
      } else {
        state.mix[id] = range.value / 100;
        if (paused) resumeAll(); else SleepAudio.start(id, state.mix[id]);
      }
      save(); render();
    };
    el.addEventListener('click', (e) => { if (e.target !== range) toggle(); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') toggle(); });
    range.addEventListener('click', (e) => e.stopPropagation());
    range.addEventListener('input', () => {
      state.mix[id] = range.value / 100;
      range.style.setProperty('--p', range.value + '%');
      if (!paused) SleepAudio.setVol(id, state.mix[id]);
      renderPresets();
    });
    range.addEventListener('change', save);
  });

  function resumeAll() {
    SleepAudio.init();
    SleepAudio.setMaster(state.master);
    paused = false;
    for (const [id, v] of Object.entries(state.mix)) SleepAudio.start(id, v);
    syncMedia();
  }
  function pauseAll() {
    paused = true;
    SleepAudio.ids.forEach((id) => SleepAudio.stop(id));
    syncMedia();
  }
  function togglePlay() {
    if (!Object.keys(state.mix).length) { applyMix(BUILTIN_PRESETS[0].mix); return; }
    paused ? resumeAll() : pauseAll();
    render();
  }
  function applyMix(mix) {
    SleepAudio.ids.forEach((id) => { if (!(id in mix)) SleepAudio.stop(id); });
    state.mix = { ...mix };
    save();
    resumeAll();
    render();
  }

  function render() {
    const ids = Object.keys(state.mix);
    grid.querySelectorAll('.sound').forEach((el) => {
      const id = el.dataset.id, on = state.mix[id] != null;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on);
      if (on) {
        const inp = el.querySelector('input');
        const v = Math.round(state.mix[id] * 100);
        inp.value = v;
        inp.style.setProperty('--p', v + '%');
      }
    });
    grid.classList.toggle('paused', paused);
    const playing = !paused && ids.length > 0;
    $('#btnPlayAll').textContent = playing ? '❚❚' : '▶';
    $('#nowPlaying').textContent = !ids.length ? '尚未起音 · 轻触 ▶ 听一场雨' :
      (playing ? '正在聆听：' : '暂歇：') + ids.map((i) => META[i].name).join(' · ');
    renderPresets();
  }

  /* ---------- 场景 ---------- */
  const sameMix = (a, b) => {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b);
  };
  function renderPresets() {
    const all = [...BUILTIN_PRESETS.map((p) => ({ ...p, user: false })), ...state.userPresets.map((p, i) => ({ ...p, user: true, idx: i }))];
    $('#presets').innerHTML = all.map((p, i) => `
      <button class="preset ${sameMix(p.mix, state.mix) ? 'active' : ''}" data-i="${i}">
        ${p.user ? `<span class="del" data-del="${p.idx}" title="移除">×</span>` : ''}
        <b>${p.user ? '✦ ' : (p.emo ? p.emo + ' ' : '')}${escapeHtml(p.name)}</b><span>${escapeHtml(p.tip)}</span>
      </button>`).join('');
    $('#presets').onclick = (e) => {
      const del = e.target.closest('[data-del]');
      if (del) {
        state.userPresets.splice(+del.dataset.del, 1); save(); renderPresets(); toast('已拂去此景');
        return;
      }
      const b = e.target.closest('.preset');
      if (b) applyMix(all[+b.dataset.i].mix);
    };
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /* ---------- 留存场景弹窗 ---------- */
  const presetSheet = $('#presetSheet');
  const presetInput = $('#presetNameInput');
  function closePresetSheet() { presetSheet.classList.add('hidden'); }
  function confirmSavePreset() {
    const ids = Object.keys(state.mix);
    if (!ids.length) { closePresetSheet(); return; }
    const name = (presetInput.value || '').trim().slice(0, 12) || '枕月听雨';
    state.userPresets.push({ name, tip: ids.map((i) => META[i].name).join(' · '), mix: { ...state.mix } });
    save(); renderPresets(); closePresetSheet();
    toast(`已将「${name}」留存于夜色场景`);
  }
  $('#btnSavePreset').addEventListener('click', () => {
    const ids = Object.keys(state.mix);
    if (!ids.length) return toast('先择几缕声响，再留存此刻吧');
    $('#presetPreview').textContent = '当前混音：' + ids.map((i) => META[i].name).join(' · ');
    presetInput.value = '';
    presetSheet.classList.remove('hidden');
    setTimeout(() => presetInput.focus(), 80);
  });
  $('#btnPresetCancel').addEventListener('click', closePresetSheet);
  $('#btnPresetConfirm').addEventListener('click', confirmSavePreset);
  presetSheet.addEventListener('click', (e) => { if (e.target === presetSheet) closePresetSheet(); });
  presetInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmSavePreset(); });
  $('#btnClearAll').addEventListener('click', () => {
    SleepAudio.ids.forEach((id) => SleepAudio.stop(id));
    state.mix = {}; paused = true; save(); render(); syncMedia();
  });

  /* ---------- 播放条 ---------- */
  $('#btnPlayAll').addEventListener('click', togglePlay);
  const mv = $('#masterVol');
  mv.value = Math.round(state.master * 100);
  mv.style.setProperty('--p', mv.value + '%');
  mv.addEventListener('input', () => {
    state.master = mv.value / 100;
    mv.style.setProperty('--p', mv.value + '%');
    SleepAudio.setMaster(state.master);
  });
  mv.addEventListener('change', save);

  // 系统媒体控制（锁屏 / 耳机按键）
  function syncMedia() {
    if (!('mediaSession' in navigator)) return;
    const ids = Object.keys(state.mix);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: ids.map((i) => META[i].name).join(' · ') || '静夜',
      artist: '静夜 · 助眠', album: '实时天籁',
    });
    navigator.mediaSession.playbackState = paused ? 'paused' : 'playing';
  }
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => { if (paused) togglePlay(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (!paused) togglePlay(); });
  }

  /* ---------- 睡眠定时 ---------- */
  let timerEnd = 0, timerId = null;
  const sheet = $('#timerSheet');
  $('#fadeLen').value = state.fadeLen;
  $('#btnTimer').addEventListener('click', () => sheet.classList.remove('hidden'));
  $('#btnTimerClose').addEventListener('click', () => sheet.classList.add('hidden'));
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.classList.add('hidden'); });
  $('#fadeLen').addEventListener('change', (e) => { state.fadeLen = +e.target.value; save(); });
  $('#timerChips').addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (c) { setTimer(+c.dataset.min); sheet.classList.add('hidden'); }
  });
  $('#btnTimerCustom').addEventListener('click', () => {
    const m = +$('#timerCustom').value;
    if (m > 0) { setTimer(m); sheet.classList.add('hidden'); } else toast('请填入想伴眠的分钟数');
  });
  $('#btnTimerCancel').addEventListener('click', () => { cancelTimer(); toast('已取消安眠定时'); sheet.classList.add('hidden'); });

  function setTimer(min) {
    cancelTimer(true);
    timerEnd = Date.now() + min * 60000;
    if (paused && Object.keys(state.mix).length) { resumeAll(); render(); }
    timerId = setInterval(tickTimer, 1000);
    tickTimer();
    $$('#timerChips .chip').forEach((c) => c.classList.toggle('active', +c.dataset.min === min));
    toast(`${min} 分钟后悄然息声，尾声 ${Math.min(state.fadeLen, min)} 分钟渐隐`);
  }
  function cancelTimer(silent) {
    clearInterval(timerId); timerId = null; timerEnd = 0;
    SleepAudio.resetFade();
    $('#timerLabel').textContent = '定时';
    $('#btnTimer').classList.remove('on');
    $$('#timerChips .chip').forEach((c) => c.classList.remove('active'));
  }
  const fmt = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000)), h = (s / 3600) | 0, m = ((s % 3600) / 60) | 0, ss = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
  };
  function tickTimer() {
    const rem = timerEnd - Date.now();
    $('#timerLabel').textContent = fmt(rem);
    $('#btnTimer').classList.add('on');
    const fadeMs = state.fadeLen * 60000;
    if (rem <= fadeMs) SleepAudio.setFade(Math.pow(Math.max(0, rem) / fadeMs, 2));
    if (rem <= 0) {
      clearInterval(timerId); timerId = null;
      pauseAll(); stopBreath(); guideStop(); render();
      setTimeout(() => cancelTimer(), 2500);
      toast('晚安，好梦 🌙');
    }
  }

  /* ---------- 暗屏模式 ---------- */
  const dim = $('#dimLayer');
  function updateDim() {
    const d = new Date();
    $('#dimClock').textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    $('#dimSub').textContent = timerEnd ? '尚余 ' + fmt(timerEnd - Date.now()) : (paused ? '' : '声息犹伴');
  }
  let dimId;
  function openDim() { dim.classList.remove('hidden'); updateDim(); dimId = setInterval(updateDim, 1000); syncWakeLock(); }
  function closeDim() { dim.classList.add('hidden'); clearInterval(dimId); syncWakeLock(); }
  $('#btnDim').addEventListener('click', openDim);
  dim.addEventListener('click', closeDim);

  /* ---------- 呼吸引导 ---------- */
  const B = state.breath;
  const core = $('#breathCore');
  let breathOn = false, breathTimers = [], breathStart = 0, rounds = 0;
  $('#breathPatterns').innerHTML = BREATH_PATTERNS.map((p) =>
    `<button class="bp" data-id="${p.id}"><b>${p.name}</b><span>${p.sub}</span></button>`).join('');
  const curPattern = () => BREATH_PATTERNS.find((p) => p.id === B.pattern) || BREATH_PATTERNS[0];
  function renderBreath() {
    $$('.bp').forEach((b) => b.classList.toggle('active', b.dataset.id === B.pattern));
    $('#breathDesc').textContent = curPattern().desc;
  }
  $('#breathPatterns').addEventListener('click', (e) => {
    const b = e.target.closest('.bp');
    if (!b) return;
    B.pattern = b.dataset.id; save(); renderBreath();
    if (breathOn) { stopBreath(); startBreath(); }
  });
  $('#breathDuration').value = B.dur;
  $('#breathDuration').addEventListener('change', (e) => { B.dur = +e.target.value; save(); });
  $('#breathTone').checked = B.tone;
  $('#breathTone').addEventListener('change', (e) => { B.tone = e.target.checked; save(); });
  $('#breathVibrate').checked = B.vib;
  $('#breathVibrate').addEventListener('change', (e) => { B.vib = e.target.checked; save(); });
  $('#btnBreath').addEventListener('click', () => (breathOn ? stopBreath() : startBreath()));

  const later = (fn, ms) => breathTimers.push(setTimeout(fn, ms));
  function startBreath() {
    if (B.tone) SleepAudio.init();
    breathOn = true; rounds = 0; breathStart = Date.now();
    syncWakeLock();
    $('#btnBreath').textContent = '收息';
    $('#breathPhase').textContent = '静心';
    $('#breathCount').textContent = '3';
    later(() => ($('#breathCount').textContent = '2'), 1000);
    later(() => ($('#breathCount').textContent = '1'), 2000);
    later(() => runPhase(0), 3000);
  }
  function runPhase(i) {
    if (!breathOn) return;
    const p = curPattern();
    if (i === 0) {
      const limit = B.dur * 60000;
      if (rounds > 0 && limit && Date.now() - breathStart >= limit) return finishBreath();
      rounds++;
      $('#breathProgress').textContent = `第 ${rounds} 轮`;
    }
    const [kind, sec] = p.phases[i];
    $('#breathPhase').textContent = PHASE_TEXT[kind];
    core.style.transitionDuration = sec + 's';
    if (kind === 'in') core.style.transform = 'scale(1)';
    if (kind === 'out') core.style.transform = 'scale(.45)';
    if (B.tone) SleepAudio.tone(kind === 'hold2' ? 'hold' : kind, sec);
    if (B.vib && navigator.vibrate) navigator.vibrate(kind === 'in' ? 60 : kind === 'out' ? [40, 60, 40] : 20);
    let left = Math.ceil(sec);
    $('#breathCount').textContent = left;
    for (let k = 1; k < Math.ceil(sec); k++) later(() => { if (breathOn) $('#breathCount').textContent = --left; }, k * 1000);
    later(() => runPhase((i + 1) % p.phases.length), sec * 1000);
  }
  function finishBreath() {
    stopBreath();
    $('#breathPhase').textContent = '安然';
    $('#breathProgress').textContent = `已行 ${rounds} 轮，呼吸渐匀，愿今夜好梦`;
  }
  function stopBreath() {
    breathOn = false;
    syncWakeLock();
    breathTimers.forEach(clearTimeout); breathTimers = [];
    $('#btnBreath').textContent = '起息';
    $('#breathPhase').textContent = '静心';
    $('#breathCount').textContent = '';
    core.style.transitionDuration = '1.5s';
    core.style.transform = 'scale(.45)';
  }
  renderBreath();

  /* ---------- 人声引擎与选择（优先静态离线高品质人声包，兜底本地服务/系统语音） ---------- */
  const hasSysTTS = 'speechSynthesis' in window;
  const SPEED_LABEL = { slow: '更慢语速', normal: '舒缓语速', fast: '正常语速' };
  const CLIP_RATE = { slow: 0.92, normal: 1.0, fast: 1.08 };
  const SYS_RATE = { slow: 0.72, normal: 0.84, fast: 0.98 };
  const voiceAudio = new Audio();
  voiceAudio.preload = 'auto';

  let packMode = false;   // 静态高品质音频包（GitHub Pages & 手机离线均可用）
  let neuralMode = false; // 本地 Python server.py 实时合成
  let voiceList = [];
  let sysVoices = [];
  let voiceReqSeq = 0;
  let voiceSpeaking = false;
  let previewingId = null;
  let loadingVoiceId = null;
  let gUtter = null;
  const packBuffers = new Map(); // voiceId -> Promise<AudioBuffer>

  const voiceSheet = $('#voiceSheet');
  const V = state.voice;
  const normTxt = (s) => String(s || '').replace(/……/g, '，').replace(/\s+/g, '');

  function curVoiceMeta() {
    return voiceList.find((v) => v.id === V.id) || voiceList[0] || {
      id: V.id, name: '云希', tag: '深夜播客', desc: '',
    };
  }
  function updateVoiceUI() {
    const m = curVoiceMeta();
    const label = m.tag ? `${m.name} · ${m.tag}` : m.name;
    $('#curVoiceName').textContent = label;
    $('#playerVoiceName').textContent = m.name;
    const hiq = packMode || neuralMode;
    const modeTxt = packMode ? '高质感人声' : (neuralMode ? '自然人声' : '系统语音');
    const warmTxt = hiq ? (V.warm ? ' · 柔声已开' : ' · 原声') : '';
    $('#curVoiceSub').textContent = `${modeTxt} · ${SPEED_LABEL[V.speed] || '舒缓语速'}${warmTxt}`;
    $('#btnQuickPreview').textContent = loadingVoiceId ? '载入中…' : (previewingId ? '止声' : '轻试一语');
    $('#btnQuickPreview').classList.toggle('playing', !!(previewingId || loadingVoiceId));

    $$('#voiceSpeedSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.speed === V.speed));
    $('#voiceWarm').checked = V.warm;
    $('#voiceWarm').closest('.switch').classList.toggle('hidden', !hiq);

    $('#voiceGrid').innerHTML = voiceList.map((v) => {
      const on = v.id === m.id;
      const pv = previewingId === v.id;
      const ld = loadingVoiceId === v.id;
      const status = ld ? '◌ 正在载入声线…' : (pv ? '❚❚ 正在轻吟…' : '▶ 轻触择用并试听');
      return `
        <button class="vcard ${on ? 'active' : ''} ${pv || ld ? 'previewing' : ''}" data-vid="${escapeHtml(v.id)}">
          <div class="vcard-top"><b>${escapeHtml(v.name)}</b><span class="vtag">${escapeHtml(v.tag || '中文')}</span></div>
          <p>${escapeHtml(v.desc || '')}</p>
          <span class="vplay">${status}</span>
        </button>`;
    }).join('');
  }

  function loadSystemVoices() {
    if (!hasSysTTS) return;
    const all = speechSynthesis.getVoices();
    const zh = all.filter((v) => /zh|cmn|yue/i.test(v.lang) || /Chinese|中文|Xiaoxiao|Huihui|Kangkang|Yaoyao|Ting-Ting/i.test(v.name));
    sysVoices = zh;
    if (!packMode && !neuralMode) {
      voiceList = zh.map((v) => ({
        id: v.name,
        name: v.name.replace(/^Microsoft\s+/i, '').replace(/\s*Online.*$/i, '').replace(/\s*-\s*Chinese.*$/i, ''),
        tag: /Natural|Online/i.test(v.name) ? '自然语音' : '系统自带',
        desc: v.lang,
      }));
      if (voiceList.length && !voiceList.some((v) => v.id === V.id)) {
        const best = voiceList.find((v) => /Xiaoxiao|Natural/i.test(v.id)) || voiceList[0];
        V.id = best.id;
      }
      $('#voiceSheetSub').textContent = voiceList.length
        ? '当前使用设备自带声线'
        : '当前浏览器未检测到中文声线';
      updateVoiceUI();
    }
  }
  if (hasSysTTS) { loadSystemVoices(); speechSynthesis.onvoiceschanged = loadSystemVoices; }

  // 优先加载静态离线高品质人声包（线上 GitHub Pages / 手机离线均可直接使用）
  fetch('voices/manifest.json?v=7').then((r) => (r.ok ? r.json() : null)).then((pack) => {
    if (pack && Array.isArray(pack.voices) && pack.voices.length) {
      packMode = true;
      voiceList = pack.voices;
      if (!voiceList.some((v) => v.id === V.id)) V.id = voiceList[0].id;
      $('#voiceSheetSub').textContent = '已内置高质感离线人声（含深夜播客男声与温柔女声），手机断网亦可聆听';
      updateVoiceUI();
      return;
    }
    tryLocalNeural();
  }).catch(() => tryLocalNeural());

  function tryLocalNeural() {
    const isStaticHost = /\.github\.io$|\.pages\.dev$|\.vercel\.app$|\.netlify\.app$/i.test(location.hostname);
    if (!isStaticHost && location.protocol.startsWith('http')) {
      fetch('api/voices').then((r) => (r.ok ? r.json() : null)).then((data) => {
        if (data && data.neural && Array.isArray(data.voices) && data.voices.length) {
          neuralMode = true;
          voiceList = data.voices;
          if (!voiceList.some((v) => v.id === V.id)) V.id = voiceList[0].id;
          $('#voiceSheetSub').textContent = '轻触卡片即可试听，已臻选七种温润自然人声';
          updateVoiceUI();
        } else {
          loadSystemVoices();
        }
      }).catch(() => loadSystemVoices());
    } else {
      loadSystemVoices();
    }
  }

  function loadPackBuffer(voiceMeta) {
    if (packBuffers.has(voiceMeta.id)) return packBuffers.get(voiceMeta.id);
    const p = fetch(voiceMeta.file)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then((buf) => SleepAudio.decodeAudio(buf))
      .catch((err) => { packBuffers.delete(voiceMeta.id); throw err; });
    packBuffers.set(voiceMeta.id, p);
    return p;
  }

  function findPackClip(voiceMeta, text) {
    if (!voiceMeta || !voiceMeta.clips) return null;
    const k = normTxt(text);
    if (voiceMeta.clips[k]) return voiceMeta.clips[k];
    // 兼容认知洗牌带引导前缀的情况，匹配后半段小景词
    const parts = String(text).split('……');
    if (parts.length > 1) {
      const k2 = normTxt(parts[parts.length - 1]);
      if (voiceMeta.clips[k2]) return voiceMeta.clips[k2];
    }
    return null;
  }

  function ttsUrl(text, voiceId = V.id) {
    const clean = text.replace(/……/g, '，');
    return `api/tts?text=${encodeURIComponent(clean)}&voice=${encodeURIComponent(voiceId)}&speed=${encodeURIComponent(V.speed)}`;
  }
  const prefetched = new Set();
  function prefetchVoice(text) {
    if (packMode) {
      const m = curVoiceMeta();
      if (m && m.file) loadPackBuffer(m).catch(() => { });
      return;
    }
    if (!neuralMode || !state.guideVoice || !text) return;
    const u = ttsUrl(text);
    if (prefetched.has(u)) return;
    prefetched.add(u);
    fetch(u).catch(() => prefetched.delete(u));
  }

  function stopVoice() {
    voiceReqSeq++;
    voiceSpeaking = false;
    previewingId = null;
    loadingVoiceId = null;
    SleepAudio.stopClip();
    voiceAudio.onended = null;
    voiceAudio.onerror = null;
    try { voiceAudio.pause(); voiceAudio.currentTime = 0; } catch (e) { }
    if (hasSysTTS) speechSynthesis.cancel();
    gUtter = null;
    updateVoiceUI();
  }

  function speakSystem(text, seq, onDone) {
    if (!hasSysTTS) { voiceSpeaking = false; onDone && onDone(); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/……/g, '，'));
    gUtter = u;
    u.lang = 'zh-CN';
    u.rate = SYS_RATE[V.speed] || 0.84;
    u.pitch = 0.95;
    u.volume = 0.9;
    const match = sysVoices.find((v) => v.name === V.id)
      || sysVoices.find((v) => /Xiaoxiao|Natural|Online/i.test(v.name))
      || sysVoices[0];
    if (match) u.voice = match;
    u.onend = u.onerror = () => {
      if (seq !== voiceReqSeq) return;
      gUtter = null;
      voiceSpeaking = false;
      SleepAudio.setDuck(false);
      onDone && onDone();
    };
    voiceSpeaking = true;
    SleepAudio.setDuck(true);
    speechSynthesis.speak(u);
  }

  function speak(text, opts = {}) {
    const { force = false, voiceId = V.id, onDone } = opts;
    if (!force && !state.guideVoice) { onDone && onDone(); return; }
    const seq = ++voiceReqSeq;
    SleepAudio.stopClip();
    voiceAudio.onended = null;
    voiceAudio.onerror = null;
    try { voiceAudio.pause(); } catch (e) { }
    if (hasSysTTS) speechSynthesis.cancel();

    if (packMode) {
      const meta = voiceList.find((v) => v.id === voiceId) || voiceList[0];
      const clip = findPackClip(meta, text);
      if (meta && clip) {
        voiceSpeaking = true;
        if (!packBuffers.has(meta.id)) { loadingVoiceId = meta.id; updateVoiceUI(); }
        Promise.all([SleepAudio.ready(), loadPackBuffer(meta)]).then(([, audioBuf]) => {
          if (seq !== voiceReqSeq) return;
          if (loadingVoiceId === meta.id) { loadingVoiceId = null; updateVoiceUI(); }
          SleepAudio.playClip(audioBuf, clip[0], clip[1], {
            rate: CLIP_RATE[V.speed] || 1.0,
            warm: V.warm,
            onDone: () => {
              if (seq !== voiceReqSeq) return;
              voiceSpeaking = false;
              onDone && onDone();
            },
          });
        }).catch(() => {
          if (seq !== voiceReqSeq) return;
          loadingVoiceId = null; updateVoiceUI();
          speakSystem(text, seq, onDone);
        });
        return;
      }
    }

    if (neuralMode) {
      voiceSpeaking = true;
      voiceAudio.src = ttsUrl(text, voiceId);
      voiceAudio.onended = () => {
        if (seq !== voiceReqSeq) return;
        voiceSpeaking = false;
        SleepAudio.setDuck(false);
        onDone && onDone();
      };
      voiceAudio.onerror = () => {
        if (seq !== voiceReqSeq) return;
        SleepAudio.setDuck(false);
        speakSystem(text, seq, onDone);
      };
      SleepAudio.ready().then(() => {
        if (seq !== voiceReqSeq) return;
        SleepAudio.attachVoice(voiceAudio, V.warm);
        SleepAudio.setDuck(true);
        return voiceAudio.play();
      }).catch(() => {
        if (seq !== voiceReqSeq) return;
        SleepAudio.setDuck(false);
        speakSystem(text, seq, onDone);
      });
    } else {
      speakSystem(text, seq, onDone);
    }
  }

  function previewVoice(voiceId) {
    if (previewingId === voiceId) { stopVoice(); return; }
    stopVoice();
    previewingId = voiceId;
    updateVoiceUI();
    const sample = /HK/i.test(voiceId)
      ? '夜深啦，合埋双眼，随微风慢慢放松落嚟，愿你今夜好梦。'
      : '月色渐深，合上双眼，随微风慢慢放松下来，愿你今夜好梦。';
    speak(sample, {
      force: true,
      voiceId,
      onDone: () => { previewingId = null; updateVoiceUI(); },
    });
  }

  let resumeGuideAfterVoice = false;
  function openVoiceSheet() {
    if (gPlaying) {
      resumeGuideAfterVoice = true;
      guidePause();
    } else {
      resumeGuideAfterVoice = false;
    }
    updateVoiceUI();
    voiceSheet.classList.remove('hidden');
  }
  function closeVoiceSheet() {
    if (previewingId) stopVoice();
    voiceSheet.classList.add('hidden');
    if (resumeGuideAfterVoice && guide) {
      resumeGuideAfterVoice = false;
      guidePlay();
    }
  }
  $('#voiceBar').addEventListener('click', (e) => {
    if (e.target.closest('#btnQuickPreview')) return;
    openVoiceSheet();
  });
  $('#voiceBar').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openVoiceSheet(); }
  });
  $('#btnQuickPreview').addEventListener('click', (e) => {
    e.stopPropagation();
    previewVoice(curVoiceMeta().id);
  });
  $('#btnOpenVoice').addEventListener('click', openVoiceSheet);
  $('#btnVoiceClose').addEventListener('click', closeVoiceSheet);
  voiceSheet.addEventListener('click', (e) => { if (e.target === voiceSheet) closeVoiceSheet(); });

  $('#voiceGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.vcard');
    if (!card) return;
    const vid = card.dataset.vid;
    V.id = vid;
    save();
    previewVoice(vid);
  });
  $('#voiceSpeedSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn');
    if (!b) return;
    V.speed = b.dataset.speed;
    save();
    updateVoiceUI();
    previewVoice(curVoiceMeta().id);
  });
  $('#voiceWarm').addEventListener('change', (e) => {
    V.warm = e.target.checked;
    SleepAudio.setVoiceWarm(V.warm);
    save();
    updateVoiceUI();
  });

  /* ---------- 冥想引导 ---------- */
  $('#guideList').innerHTML = GUIDES.map((g) => `
    <button class="guide-card" data-id="${g.id}">
      <span class="emo">${g.emo}</span>
      <div><b>${g.name}</b><p>${g.intro}</p></div>
      <span class="dur">${g.dur}</span>
    </button>`).join('');
  let guide = null, gIdx = 0, gPlaying = false, gTimer = null, gTimeUp = false;
  const voiceToggle = $('#guideVoice');
  voiceToggle.checked = state.guideVoice;
  voiceToggle.addEventListener('change', () => {
    state.guideVoice = voiceToggle.checked; save();
    if (!voiceToggle.checked) stopVoice();
  });

  function shuffleSteps() {
    const pool = packMode ? SHUFFLE_WORDS.slice(0, 28) : SHUFFLE_WORDS;
    const words = [...pool].sort(() => Math.random() - 0.5);
    return [['轻合双眼。接下来我会轻念一连串互不相干的小景，任由它们在脑海微光中浮现，模糊些亦无妨。', 10],
      ['先浮现第一幅……' + words[0], 12],
      ...words.slice(1).map((w) => [SHUFFLE_LEADS[(Math.random() * SHUFFLE_LEADS.length) | 0] + '……' + w, 12])];
  }

  $('#guideList').addEventListener('click', (e) => {
    const c = e.target.closest('.guide-card');
    if (!c) return;
    stopVoice();
    const g = GUIDES.find((x) => x.id === c.dataset.id);
    guide = { ...g, steps: g.dynamic ? shuffleSteps() : g.steps };
    gIdx = 0;
    $('#voiceBar').classList.add('hidden');
    $('#guideList').classList.add('hidden');
    $('#guidePlayer').classList.remove('hidden');
    $('#guideTitle').textContent = g.name;
    showStep(false);
    guidePlay();
  });
  $('#btnGuideBack').addEventListener('click', () => {
    guideStop();
    $('#guidePlayer').classList.add('hidden');
    $('#voiceBar').classList.remove('hidden');
    $('#guideList').classList.remove('hidden');
  });
  $('#btnGuidePlay').addEventListener('click', () => (gPlaying ? guidePause() : guidePlay()));
  $('#btnGuidePrev').addEventListener('click', () => { if (gIdx > 0) { gIdx--; restartStep(); } });
  $('#btnGuideNext').addEventListener('click', () => { if (gIdx < guide.steps.length - 1) { gIdx++; restartStep(); } else guideEnd(); });

  function showStep(fade = true) {
    const el = $('#guideStep');
    const set = () => {
      el.textContent = guide.steps[gIdx][0];
      el.classList.remove('fading');
      $('#guideBarFill').style.width = guide.dynamic ? '100%' : ((gIdx + 1) / guide.steps.length * 100) + '%';
    };
    if (fade) { el.classList.add('fading'); setTimeout(set, 600); } else set();
  }
  function runStep() {
    clearTimeout(gTimer);
    gTimeUp = false;
    speak(guide.steps[gIdx][0], {
      onDone: () => { if (gTimeUp && gPlaying) setTimeout(nextStep, 1500); },
    });
    if (gIdx + 1 < guide.steps.length) prefetchVoice(guide.steps[gIdx + 1][0]);
    gTimer = setTimeout(() => {
      gTimeUp = true;
      if (!voiceSpeaking) nextStep();
    }, guide.steps[gIdx][1] * 1000);
  }
  function nextStep() {
    if (!gPlaying) return;
    if (gIdx >= guide.steps.length - 1) return guideEnd();
    gIdx++;
    showStep();
    setTimeout(runStep, 600);
  }
  function restartStep() { showStep(); if (gPlaying) setTimeout(runStep, 600); else stopVoice(); }
  function guidePlay() { gPlaying = true; syncWakeLock(); $('#btnGuidePlay').textContent = '❚❚'; runStep(); }
  function guidePause() {
    gPlaying = false; syncWakeLock(); clearTimeout(gTimer);
    stopVoice();
    $('#btnGuidePlay').textContent = '▶';
  }
  function guideStop() { if (guide) guidePause(); }
  function guideEnd() {
    guidePause();
    const bye = '今夜就到这里。不必起身，愿你随夜色安眠。晚安。';
    $('#guideStep').textContent = bye;
    speak(bye);
  }

  /* ---------- 快捷键 ---------- */
  addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    if (e.key === 'd' || e.key === 'D') dim.classList.contains('hidden') ? openDim() : closeDim();
    if (e.key === 'Escape') { closeDim(); sheet.classList.add('hidden'); closeVoiceSheet(); closePresetSheet(); }
  });

  render();

  /* ---------- PWA 离线与自动更新 ---------- */
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swReloading) return;
      swReloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.update().catch(() => { });
    }).catch(() => { });
  }
})();
