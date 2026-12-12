/* 静夜 · 实时合成音频引擎
 * 全部声音由 Web Audio API 实时合成：底噪(白/粉/棕噪) + 滤波 + 随机事件调度
 * 无需任何音频文件，离线可用，随机事件永不重复。
 */
const SleepAudio = (() => {
  let ctx = null;
  let master, duckGain, fadeGain, comp;
  const bufs = {};
  const layers = {}; // id -> { gain, inst, vol }
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  /* ---------- 初始化 ---------- */
  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'playback' });
    master = ctx.createGain();
    master.gain.value = 0.49;
    duckGain = ctx.createGain();
    duckGain.gain.value = 1;
    fadeGain = ctx.createGain();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.02;
    comp.release.value = 0.4;
    master.connect(duckGain).connect(fadeGain).connect(comp);
    comp.connect(ctx.destination);

    bufs.white = makeNoise('white');
    bufs.pink = makeNoise('pink');
    bufs.brown = makeNoise('brown');
    bufs.click = makeClick();
    return ctx;
  }

  function ready() {
    init();
    if (ctx.state === 'suspended') {
      return ctx.resume().catch(() => { });
    }
    return Promise.resolve();
  }

  /* ---------- 噪声缓冲（首尾交叉淡化，无缝循环） ---------- */
  function makeNoise(type, seconds = 10) {
    const sr = ctx.sampleRate;
    const N = sr * seconds, F = Math.floor(sr * 0.5);
    const buf = ctx.createBuffer(2, N, sr);
    for (let ch = 0; ch < 2; ch++) {
      const tmp = new Float32Array(N + F);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < N + F; i++) {
        const w = Math.random() * 2 - 1;
        if (type === 'white') tmp[i] = w * 0.5;
        else if (type === 'pink') { // Paul Kellet 精确粉红噪声
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
          b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
          tmp[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        } else { // 棕噪声（布朗）
          last = (last + 0.02 * w) / 1.02;
          tmp[i] = last * 3.5;
        }
      }
      const d = buf.getChannelData(ch);
      for (let i = 0; i < N; i++) d[i] = tmp[i];
      for (let i = 0; i < F; i++) {
        const k = i / F;
        d[i] = tmp[i] * k + tmp[N + i] * (1 - k);
      }
    }
    return buf;
  }
  function makeClick() {
    const len = Math.floor(ctx.sampleRate * 0.04);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    return buf;
  }

  /* ---------- 小工具 ---------- */
  function noise(type, rate = 1) {
    const s = ctx.createBufferSource();
    s.buffer = bufs[type];
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, rnd(0, bufs[type].duration));
    return s;
  }
  function filt(type, freq, Q = 0.7) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = Q;
    return f;
  }
  function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
  function pan(v) {
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = v; return p; }
    return gain(1);
  }
  function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }

  // 前瞻调度器：每 200ms 安排未来 0.6s 内的事件，事件时间精确到采样
  function scheduler(fn, look = 0.6) {
    let next = ctx.currentTime + 0.05, id = null, alive = true;
    const tick = () => {
      if (!alive) return;
      if (next < ctx.currentTime) next = ctx.currentTime + 0.02; // 后台节流后追帧
      const until = ctx.currentTime + look;
      while (next < until) next += fn(next);
      id = setTimeout(tick, 200);
    };
    tick();
    return () => { alive = false; clearTimeout(id); };
  }
  function stopAll(srcs, stops = []) {
    return () => {
      stops.forEach((s) => s());
      srcs.forEach((s) => { try { s.stop(); } catch (e) { } });
    };
  }
  // 一次性噪声爆点（雨滴、火星）
  function burst(t, out, { f = 3000, type = 'bandpass', Q = 1, peak = 0.1, dur = 0.03, p = 0, rate = 1 }) {
    const s = ctx.createBufferSource();
    s.buffer = bufs.click; s.playbackRate.value = rate;
    const fl = filt(type, f, Q), g = gain(0), pn = pan(p);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(s, fl, g, pn, out);
    s.onended = () => { try { pn.disconnect(); } catch (e) { } };
    s.start(t); s.stop(t + dur + 0.05);
  }

  /* ---------- 声音定义 ---------- */
  const SOUNDS = {
    rain(out) {
      const a = noise('pink'), b = noise('brown');
      chain(a, filt('highpass', 450), filt('lowpass', 7500), gain(0.55), out);
      chain(b, filt('lowpass', 380), gain(0.3), out);
      let intensity = 1;
      const s1 = scheduler((t) => {
        burst(t, out, { f: rnd(1800, 7000), Q: rnd(0.8, 3), peak: rnd(0.015, 0.09) * intensity, dur: rnd(0.015, 0.05), p: rnd(-0.9, 0.9), rate: rnd(0.6, 1.4) });
        return rnd(0.008, 0.06) / intensity;
      });
      const s2 = scheduler(() => { intensity = rnd(0.7, 1.3); return rnd(6, 15); });
      return stopAll([a, b], [s1, s2]);
    },

    thunder(out) {
      const base = noise('brown');
      chain(base, filt('lowpass', 160), gain(0.12), out);
      const st = scheduler((t) => {
        const src = noise('brown', rnd(0.5, 0.9));
        const lp = filt('lowpass', rnd(110, 260), 0.9), g = gain(0), pn = pan(rnd(-0.7, 0.7));
        const up = rnd(0.6, 2), peak = rnd(0.5, 1.1), len = rnd(5, 10);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(peak, t + up);
        // 几次滚动的余波
        let tt = t + up;
        for (let i = 0; i < 3; i++) {
          tt += rnd(0.5, 1.5);
          g.gain.linearRampToValueAtTime(peak * rnd(0.3, 0.8), tt);
        }
        g.gain.setTargetAtTime(0.0001, tt, len / 4);
        chain(src, lp, g, pn, out);
        src.onended = () => { try { pn.disconnect(); } catch (e) { } };
        src.stop(tt + len + 1);
        return rnd(18, 50);
      });
      return stopAll([base], [st]);
    },

    ocean(out) {
      const a = noise('brown'), b = noise('pink');
      const lp = filt('lowpass', 400), ga = gain(0.15);
      const hp = filt('highpass', 1800), gb = gain(0.02);
      chain(a, lp, ga, out);
      chain(b, hp, filt('lowpass', 9000), gb, out);
      const st = scheduler((t) => {
        const len = rnd(7, 13), rise = len * rnd(0.35, 0.5), peak = rnd(0.55, 1);
        lp.frequency.setTargetAtTime(rnd(1000, 2200), t, rise / 3);
        ga.gain.setTargetAtTime(peak, t, rise / 3);
        gb.gain.setTargetAtTime(peak * 0.18, t + rise * 0.8, rise / 3);
        lp.frequency.setTargetAtTime(rnd(250, 400), t + rise, (len - rise) / 3);
        ga.gain.setTargetAtTime(rnd(0.1, 0.2), t + rise, (len - rise) / 3);
        gb.gain.setTargetAtTime(0.015, t + rise + 0.8, (len - rise) / 4);
        return len;
      });
      return stopAll([a, b], [st]);
    },

    wind(out) {
      const a = noise('pink'), b = noise('brown'), c = noise('white');
      const bp = filt('bandpass', 500, 0.9), ga = gain(0.4);
      const wh = filt('bandpass', 1400, 12), gc = gain(0);
      chain(a, bp, ga, out);
      chain(b, filt('lowpass', 220), gain(0.35), out);
      chain(c, wh, gc, pan(rnd(-0.5, 0.5)), out);
      const st = scheduler((t) => {
        const tc = rnd(1, 3);
        bp.frequency.setTargetAtTime(rnd(250, 950), t, tc);
        bp.Q.setTargetAtTime(rnd(0.5, 1.6), t, tc);
        ga.gain.setTargetAtTime(rnd(0.15, 0.85), t, tc);
        wh.frequency.setTargetAtTime(rnd(900, 2000), t, tc);
        gc.gain.setTargetAtTime(Math.random() < 0.3 ? rnd(0.05, 0.18) : 0, t, tc);
        return rnd(2, 5);
      });
      return stopAll([a, b, c], [st]);
    },

    fire(out) {
      const a = noise('brown'), b = noise('pink');
      const ga = gain(0.5);
      chain(a, filt('lowpass', 520), ga, out);
      chain(b, filt('bandpass', 1200, 0.6), gain(0.04), out);
      const s1 = scheduler((t) => {
        ga.gain.setTargetAtTime(rnd(0.35, 0.65), t, 0.4);
        return rnd(0.3, 1);
      });
      const s2 = scheduler((t) => {
        if (Math.random() < 0.12) { // 较大的“噼啪”
          burst(t, out, { f: rnd(500, 1200), Q: 1.2, peak: rnd(0.2, 0.45), dur: rnd(0.04, 0.09), p: rnd(-0.4, 0.4), rate: 0.6 });
        } else {
          burst(t, out, { f: rnd(1500, 5000), type: 'highpass', peak: rnd(0.05, 0.3), dur: rnd(0.004, 0.025), p: rnd(-0.5, 0.5), rate: rnd(1, 2) });
        }
        return Math.random() < 0.25 ? rnd(0.01, 0.05) : rnd(0.08, 0.6);
      });
      return stopAll([a, b], [s1, s2]);
    },

    stream(out) {
      const a = noise('pink'), w = noise('white');
      chain(a, filt('lowpass', 1400), gain(0.35), out);
      const bands = [600, 1300, 2600].map((f, i) => {
        const bp = filt('bandpass', f, 4), g = gain(0.5);
        chain(w, bp, g, pan([-0.5, 0, 0.5][i]), out);
        return { bp, base: f, g };
      });
      const st = scheduler((t) => {
        bands.forEach((b) => {
          b.bp.frequency.setTargetAtTime(b.base * rnd(0.7, 1.5), t, 0.03);
          b.g.gain.setTargetAtTime(rnd(0.2, 0.7), t, 0.05);
        });
        return rnd(0.05, 0.14);
      });
      return stopAll([a, w], [st]);
    },

    crickets(out) {
      const amb = noise('brown');
      chain(amb, filt('lowpass', 300), gain(0.1), out);
      const srcs = [amb], stops = [];
      for (let k = 0; k < 3; k++) {
        const osc = ctx.createOscillator();
        osc.frequency.value = rnd(4300, 5200);
        const g = gain(0), pn = pan(rnd(-0.9, 0.9));
        chain(osc, filt('bandpass', osc.frequency.value, 3), g, pn, out);
        osc.start();
        srcs.push(osc);
        const tempo = rnd(0.55, 1), pulses = 2 + ((Math.random() * 3) | 0), vol = rnd(0.04, 0.1);
        let restUntil = 0;
        stops.push(scheduler((t) => {
          if (t < restUntil) return 0.3;
          if (Math.random() < 0.03) { restUntil = t + rnd(3, 10); return 0.3; }
          for (let p = 0; p < pulses; p++) {
            const s = t + p * 0.035;
            g.gain.setValueAtTime(0, s);
            g.gain.linearRampToValueAtTime(vol, s + 0.006);
            g.gain.linearRampToValueAtTime(0, s + 0.022);
          }
          return tempo * rnd(0.95, 1.05);
        }));
      }
      return stopAll(srcs, stops);
    },

    bowl(out) {
      const roots = [174.6, 196, 220, 261.6, 293.7];
      const parts = [[1, 1, 14], [2.76, 0.45, 9], [5.4, 0.2, 5], [8.93, 0.08, 3]];
      const lp = filt('lowpass', 4000);
      lp.connect(out);
      const st = scheduler((t) => {
        const f0 = pick(roots), amp = rnd(0.12, 0.2);
        parts.forEach(([r, a, dec]) => {
          [0, rnd(0.6, 2)].forEach((det) => {
            const o = ctx.createOscillator();
            o.frequency.value = f0 * r + det;
            const g = gain(0);
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(amp * a * 0.5, t + 0.04);
            g.gain.setTargetAtTime(0.0001, t + 0.04, dec / 4);
            chain(o, g, lp);
            o.onended = () => { try { g.disconnect(); } catch (e) { } };
            o.start(t); o.stop(t + dec + 1);
          });
        });
        return rnd(14, 28);
      });
      return stopAll([], [st]);
    },

    fan(out) {
      const a = noise('pink'), b = noise('brown');
      const o = ctx.createOscillator();
      o.frequency.value = 118;
      const lfo = ctx.createOscillator(), lg = gain(0.04), g = gain(0.5);
      lfo.frequency.value = 0.9;
      lfo.connect(lg).connect(g.gain);
      chain(a, filt('lowpass', 1600), g, out);
      chain(b, filt('lowpass', 300), gain(0.4), out);
      chain(o, gain(0.012), out);
      o.start(); lfo.start();
      return stopAll([a, b, o, lfo]);
    },

    white(out) { const a = noise('white'); chain(a, filt('lowpass', 12000), gain(0.45), out); return stopAll([a]); },
    pink(out) { const a = noise('pink'); chain(a, gain(0.8), out); return stopAll([a]); },
    brown(out) { const a = noise('brown'); chain(a, gain(0.9), out); return stopAll([a]); },
  };

  /* ---------- 图层管理 ---------- */
  function start(id, vol = 0.6) {
    init();
    if (layers[id]) { setVol(id, vol); return; }
    const g = gain(0);
    g.connect(master);
    const stop = SOUNDS[id](g);
    g.gain.setTargetAtTime(vol * vol, ctx.currentTime, 0.6); // 柔和淡入
    layers[id] = { gain: g, stop, vol };
  }
  function stop(id) {
    const L = layers[id];
    if (!L) return;
    delete layers[id];
    L.gain.gain.cancelScheduledValues(ctx.currentTime);
    L.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.35);
    setTimeout(() => { L.stop(); L.gain.disconnect(); }, 2000);
  }
  function setVol(id, vol) {
    const L = layers[id];
    if (!L) return;
    L.vol = vol;
    L.gain.gain.setTargetAtTime(vol * vol, ctx.currentTime, 0.1);
  }
  function setMaster(v) {
    if (!ctx) init();
    master.gain.setTargetAtTime(v * v, ctx.currentTime, 0.1);
    // 总音量拉到 0 时人声同步静音，否则保持清晰基准响度
    if (voiceGainNode) voiceGainNode.gain.setTargetAtTime(v <= 0.005 ? 0 : 1.0, ctx.currentTime, 0.1);
  }
  function setDuck(active) { // 人声轻吟时，背景自然声柔和退让 35%，停顿后缓回
    if (!ctx || !duckGain) return;
    const t = ctx.currentTime;
    duckGain.gain.cancelScheduledValues(t);
    duckGain.gain.setTargetAtTime(active ? 0.65 : 1.0, t, active ? 0.25 : 0.9);
  }
  function setFade(v) { // 0~1，定时渐弱用
    if (!ctx) return;
    fadeGain.gain.setTargetAtTime(Math.max(0, v), ctx.currentTime, 0.5);
  }
  function resetFade() { if (ctx) { fadeGain.gain.cancelScheduledValues(ctx.currentTime); fadeGain.gain.setValueAtTime(1, ctx.currentTime); } }

  /* ---------- 呼吸提示音 ---------- */
  function tone(kind, dur) {
    init();
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = gain(0);
    o.type = 'sine';
    const [f1, f2] = kind === 'in' ? [196, 293.7] : kind === 'out' ? [293.7, 174.6] : [246.9, 246.9];
    o.frequency.setValueAtTime(f1, t);
    o.frequency.linearRampToValueAtTime(f2, t + dur);
    const peak = kind === 'hold' ? 0.03 : 0.07;
    const len = kind === 'hold' ? Math.min(1.2, dur) : dur;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(0.6, len / 3));
    g.gain.setValueAtTime(peak, t + len * 0.7);
    g.gain.linearRampToValueAtTime(0, t + len);
    chain(o, filt('lowpass', 1200), g, comp);
    o.start(t); o.stop(t + len + 0.1);
  }

  /* ---------- 冥想人声温暖柔声滤镜 & 离线片段播放 ---------- */
  let voiceAttached = false, voiceWarmShelf = null, voiceWarmLP = null, voiceGainNode = null, voiceBus = null;
  let warmEnabled = true;
  let activeClipSrc = null, activeClipGain = null;

  function ensureVoiceBus() {
    init();
    if (voiceBus) return voiceBus;
    voiceWarmShelf = ctx.createBiquadFilter();
    voiceWarmShelf.type = 'lowshelf';
    voiceWarmShelf.frequency.value = 240;
    voiceWarmLP = ctx.createBiquadFilter();
    voiceWarmLP.type = 'lowpass';
    voiceWarmLP.Q.value = 0.6;
    voiceGainNode = gain(1.0);
    chain(voiceWarmShelf, voiceWarmLP, voiceGainNode, fadeGain);
    voiceBus = voiceWarmShelf;
    setVoiceWarm(warmEnabled);
    return voiceBus;
  }

  function attachVoice(audioEl, warm = true) {
    warmEnabled = warm;
    const bus = ensureVoiceBus();
    if (voiceAttached) { setVoiceWarm(warm); return; }
    try {
      const src = ctx.createMediaElementSource(audioEl);
      src.connect(bus);
      voiceAttached = true;
    } catch (e) { /* 降级为元素直出 */ }
  }

  function setVoiceWarm(warm) {
    warmEnabled = warm;
    if (!voiceBus || !ctx) return;
    const t = ctx.currentTime;
    // 开启柔声：微微增暖低频、柔和衰减高频齿音，像耳边轻语
    voiceWarmShelf.gain.setTargetAtTime(warm ? 3.2 : 0, t, 0.08);
    voiceWarmLP.frequency.setTargetAtTime(warm ? 4600 : 18000, t, 0.08);
  }

  function decodeAudio(arrayBuf) {
    init();
    return ctx.decodeAudioData(arrayBuf.slice(0));
  }

  function stopClip() {
    if (activeClipSrc) {
      const s = activeClipSrc, g = activeClipGain;
      activeClipSrc = null; activeClipGain = null;
      try {
        if (g && ctx) {
          g.gain.cancelScheduledValues(ctx.currentTime);
          g.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        }
        s.onended = null;
        setTimeout(() => { try { s.stop(); g && g.disconnect(); } catch (e) { } }, 180);
      } catch (e) { }
    }
    setDuck(false);
  }

  function playClip(audioBuf, start, dur, { rate = 1, warm = true, onDone } = {}) {
    stopClip();
    warmEnabled = warm;
    const bus = ensureVoiceBus();
    const s = ctx.createBufferSource();
    s.buffer = audioBuf;
    s.playbackRate.value = rate;
    const g = gain(0);
    const t = ctx.currentTime;
    // W3C Web Audio 规范：start(when, offset, duration) 的 duration 是渲染墙钟时长，必须按 dur / rate 计算
    const playDur = Math.max(0.12, dur / rate);
    const fadeIn = Math.min(0.035, playDur * 0.12);
    const fadeOut = Math.min(0.06, playDur * 0.15);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + fadeIn);
    g.gain.setValueAtTime(1, t + Math.max(fadeIn, playDur - fadeOut));
    g.gain.linearRampToValueAtTime(0, t + playDur);
    s.connect(g).connect(bus);
    activeClipSrc = s;
    activeClipGain = g;
    setDuck(true);
    s.onended = () => {
      if (activeClipSrc === s) { activeClipSrc = null; activeClipGain = null; setDuck(false); }
      try { g.disconnect(); } catch (e) { }
      onDone && onDone();
    };
    s.start(t, start, playDur + 0.01);
    return stopClip;
  }

  return {
    init, ready, start, stop, setVol, setMaster, setDuck, setFade, resetFade, tone,
    attachVoice, setVoiceWarm, decodeAudio, playClip, stopClip,
    isOn: (id) => !!layers[id],
    active: () => Object.keys(layers).map((id) => ({ id, vol: layers[id].vol })),
    ids: Object.keys(SOUNDS),
  };
})();
