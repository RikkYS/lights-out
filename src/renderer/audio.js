// Plays the looping sleep sound of a scene and fades it in and out.
(function () {
  'use strict';
  const LO = (window.LO = window.LO || {});

  const LOUDEST = 0.8; // gain at 100 %; the default 50 % is a quiet background
  const FADE_IN = 1.2; // seconds (time constant)
  const FADE_OUT = 0.2;
  // Preparing a loop takes a moment: wait until the screen has finished moving.
  const START_DELAY_MS = 800;

  /** `load(scene)` resolves with the bytes of that scene's recording. */
  function createAmbient(load) {
    let ctx = null;
    let current = null; // { scene, timer, source, gain }
    let cached = null; // { scene, buffer }, so replaying is instant
    let level = 0.5; // the volume slider, 0 to 1

    async function prepare(scene) {
      if (cached && cached.scene === scene) return cached.buffer;
      const sound = LO.sounds.SOUNDS[scene];
      let channels;
      let rate;
      if (sound.file) {
        const bytes = await load(scene);
        if (!bytes) throw new Error('No recording for ' + scene);
        // A copy: decoding takes over the memory it is given.
        const decoded = await ctx.decodeAudioData(new Uint8Array(bytes).buffer);
        rate = decoded.sampleRate;
        channels = LO.sounds.makeLoop(
          Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)), rate, sound);
      } else {
        rate = LO.sounds.SYNTH_RATE;
        channels = LO.sounds.makeLoop(await LO.synth[sound.synth](rate, sound.seconds), rate, sound);
      }
      const buffer = ctx.createBuffer(channels.length, channels[0].length, rate);
      channels.forEach((data, i) => buffer.copyToChannel(data, i));
      cached = { scene, buffer };
      return buffer;
    }

    async function begin(entry) {
      const buffer = await prepare(entry.scene);
      if (current !== entry) return; // cancelled or changed meanwhile
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.value = LO.sounds.SOUNDS[entry.scene].speed || 1;
      source.connect(gain);
      source.start();
      gain.gain.setTargetAtTime(LOUDEST * level, ctx.currentTime, FADE_IN);
      Object.assign(entry, { source, gain });
    }

    function stop() {
      if (!current) return;
      const old = current;
      current = null;
      clearTimeout(old.timer);
      if (!old.source) { // stopped before it began
        ctx.suspend();
        return;
      }
      old.gain.gain.cancelScheduledValues(ctx.currentTime);
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, FADE_OUT);
      setTimeout(() => {
        old.source.stop();
        old.gain.disconnect();
        // Release the audio device when nothing is playing.
        if (!current) ctx.suspend();
      }, 900);
    }

    /** Play the loop for `scene`, or silence when it is null. */
    function play(scene) {
      if ((current && current.scene) === scene || (!current && !scene)) return;
      stop();
      if (!scene) return;
      try {
        if (!ctx) ctx = new AudioContext();
        ctx.resume();
      } catch (e) {
        unavailable(e);
        return;
      }
      const entry = { scene };
      current = entry;
      entry.timer = setTimeout(() => begin(entry).catch(unavailable), START_DELAY_MS);
    }

    function unavailable(e) {
      console.warn('Ambient sound unavailable: ' + e.message);
    }

    /** Volume from 0 to 1; a playing loop follows it smoothly. */
    function setVolume(value) {
      const next = Math.min(1, Math.max(0, Number(value) || 0));
      if (next === level) return;
      level = next;
      if (current && current.gain) current.gain.gain.setTargetAtTime(LOUDEST * level, ctx.currentTime, 0.05);
    }

    return { play, setVolume, volume: () => level, playing: () => (current ? current.scene : null) };
  }

  LO.createAmbient = createAmbient;
})();
