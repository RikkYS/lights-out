// Sounds made by the app itself, rendered offline with Web Audio.
// Aurora: a gentle arctic wind with a soft, slowly swelling chord underneath.
// Everything is seeded, so the sound is the same every time.
(function () {
  'use strict';
  const LO = (window.LO = window.LO || {});

  /** Repeatable random numbers. */
  function random(seed) {
    let s = seed;
    return () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
  }

  /**
   * [left, right] Float32Arrays of `seconds` of the Aurora sound at `rate`.
   * The sound swells slowly, so it is cut into a loop with a long crossfade
   * (see SOUNDS.aurora in shared/sounds.js).
   */
  async function aurora(rate, seconds) {
    const ctx = new OfflineAudioContext(2, Math.floor(rate * seconds), rate);
    const rnd = random(7);

    // Pink noise: softer than white, like air.
    const noise = () => {
      const buffer = ctx.createBuffer(1, Math.floor(rate * (seconds + 1)), rate);
      const d = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = rnd() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029591;
        b1 = 0.985 * b1 + w * 0.032534;
        b2 = 0.95 * b2 + w * 0.048056;
        d[i] = (b0 + b1 + b2 + w * 0.05) * 2.2;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      return source;
    };
    // Drift an AudioParam slowly between lo and hi.
    const wander = (param, lo, hi, every, ease) => {
      for (let t = 0; t < seconds; t += every * (0.6 + rnd() * 0.8)) param.setTargetAtTime(lo + (hi - lo) * rnd(), t, ease);
    };

    // Wind: two airy bands, left and right, with slow shallow gusts and a
    // very faint whistle, all kept warm by a gentle low-pass.
    const warm = ctx.createBiquadFilter();
    warm.type = 'lowpass'; warm.frequency.value = 900; warm.Q.value = 0.4;
    warm.connect(ctx.destination);
    const WIND = 0.85;
    for (const pan of [-0.5, 0.5]) {
      const air = noise();
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass'; band.Q.value = 0.6; band.frequency.value = 300;
      wander(band.frequency, 200, 420, 6, 3);
      const gust = ctx.createGain();
      gust.gain.value = 0.45 * WIND;
      wander(gust.gain, 0.4 * WIND, 0.52 * WIND, 7, 3.5);
      const side = ctx.createStereoPanner();
      side.pan.value = pan;
      air.connect(band).connect(gust).connect(side).connect(warm);
      air.start();

      const hiss = noise();
      const whistle = ctx.createBiquadFilter();
      whistle.type = 'bandpass'; whistle.Q.value = 10; whistle.frequency.value = 800;
      wander(whistle.frequency, 700, 950, 8, 4);
      const faint = ctx.createGain();
      faint.gain.value = 0;
      wander(faint.gain, 0, 0.025 * WIND, 8, 4);
      hiss.connect(whistle).connect(faint).connect(side);
      hiss.start();
    }

    // Chord: D major 9 in soft sines, each note swelling on its own slow cycle.
    const chord = ctx.createGain();
    chord.gain.value = 0.6;
    const round = ctx.createBiquadFilter();
    round.type = 'lowpass'; round.frequency.value = 800; round.Q.value = 0.2;
    round.connect(chord).connect(ctx.destination);
    [73.42, 146.83, 220.0, 329.63, 369.99].forEach((f, i) => {
      const voice = ctx.createGain();
      voice.gain.value = 0;
      const base = i === 0 ? 0.45 : 0.2;
      for (let t = 0; t < seconds; t += 9 + i * 1.5) voice.gain.setTargetAtTime(base * (0.75 + 0.25 * rnd()), t + i * 1.1, 5);
      const side = ctx.createStereoPanner();
      side.pan.value = (i % 2 ? 1 : -1) * (0.15 + 0.08 * i);
      voice.connect(side).connect(round);
      // A quieter, barely detuned twin: warmth without a wah-wah beat.
      for (const [cents, volume] of [[0, 1], [2.5, 0.35]]) {
        const tone = ctx.createOscillator();
        tone.type = 'sine'; tone.frequency.value = f; tone.detune.value = cents;
        const g = ctx.createGain();
        g.gain.value = volume;
        tone.connect(g).connect(voice);
        tone.start();
      }
    });

    const rendered = await ctx.startRendering();
    return [rendered.getChannelData(0), rendered.getChannelData(1)];
  }

  LO.synth = { aurora };
})();
