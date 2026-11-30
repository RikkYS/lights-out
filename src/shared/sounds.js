// The sleep sound of each scene. Three are real recordings (src/audio, credits
// in CREDITS.md); the Aurora sound is made by the app (renderer/synth.js).
// Everything becomes a loop that repeats without a click. Pure: no DOM, no files.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).sounds = factory();
})(globalThis, function () {
  'use strict';

  const CROSSFADE = 0.5; // seconds, where pieces are joined (unless a sound sets its own)
  const CEILING = 0.8;
  const SYNTH_RATE = 22050; // sample rate of the sounds the app makes itself

  // parts = the stretches of the recording that are used, in seconds.
  // level = target loudness (RMS) of the finished loop.
  // speed = playback speed (below 1 is slower and a little deeper).
  // synth = made by renderer/synth.js, `seconds` long, then cut like a recording.
  const SOUNDS = {
    moon: {
      // The two long silences of the recording are left out.
      name: 'Night crickets', file: 'moon.ogg', parts: [[0.3, 6.9], [16, 22.8], [31.3, 38.9]], level: 0.025,
      credit: 'DrTrumpet, CC BY-SA 4.0'
    },
    // Slowed to 75 %: the purr is calmer and a little deeper.
    cat: { name: 'Cat purring', file: 'cat.ogg', parts: [[1.5, 49.5]], speed: 0.75, level: 0.1, credit: 'Peter Hull, CC BY-SA 4.0' },
    // Gentle wind and a soft chord. It swells slowly, so the loop is joined
    // with a long crossfade.
    aurora: { name: 'Arctic wind', synth: 'aurora', seconds: 48, parts: [[2, 46]], crossfade: 4, level: 0.08, credit: '' },
    rain: { name: 'Soft rain', file: 'rain.ogg', parts: [[5, 81]], level: 0.05, credit: 'cori, public domain' }
  };

  /** Bring a loop to its loudness, rounding off any sharp peaks. */
  function finish(channels, level) {
    const centred = channels.map((data) => {
      let mean = 0;
      for (const v of data) mean += v / data.length;
      return data.map((v) => v - mean);
    });
    let sum = 0;
    for (const data of centred) for (const v of data) sum += v * v;
    const k = level / (Math.sqrt(sum / (centred.length * centred[0].length)) || 1);
    return centred.map((data) => data.map((v) => CEILING * Math.tanh(v * k / CEILING)));
  }

  /** Append `next` to `first`, blending the last and first `n` samples. */
  function join(first, next, n) {
    const out = new Float32Array(first.length + next.length - n);
    out.set(first);
    const start = first.length - n;
    for (let i = 0; i < next.length; i++) {
      if (i < n) {
        const x = (i + 0.5) / n;
        out[start + i] = first[start + i] * Math.cos(x * Math.PI / 2) + next[i] * Math.sin(x * Math.PI / 2);
      } else out[start + i] = next[i];
    }
    return out;
  }

  /**
   * Cut the wanted parts out of a decoded recording and make them loop: the
   * end is blended into the beginning, so the restart cannot be heard.
   */
  function makeLoop(channels, rate, sound) {
    const fade = Math.floor((sound.crossfade || CROSSFADE) * rate);
    const looped = channels.map((data) => {
      const pieces = sound.parts
        .map(([from, to]) => data.subarray(Math.floor(from * rate), Math.min(data.length, Math.floor(to * rate))))
        .filter((piece) => piece.length > fade * 2);
      if (!pieces.length) throw new Error('Recording is too short');
      const whole = pieces.slice(1).reduce((all, piece) => join(all, piece, fade), Float32Array.from(pieces[0]));
      // Move the first `fade` samples to the end, blended over the last ones.
      return join(whole.subarray(fade), whole.subarray(0, fade), fade);
    });
    return finish(looped, sound.level);
  }

  return { SOUNDS, CROSSFADE, SYNTH_RATE, makeLoop };
});
