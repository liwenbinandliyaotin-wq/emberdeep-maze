// Emberdeep Maze — tiny procedural sound. No audio files: every cue is a
// short oscillator envelope, created lazily on the first user gesture so
// the browser's autoplay rules are respected. M toggles mute.

export function createAudio() {
  let context = null;
  let muted = false;

  function ensure() {
    if (context || muted) return context;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    context = new AudioCtor();
    return context;
  }

  function tone(freq, seconds, type = 'sine', gain = 0.08, delay = 0, slideTo = null) {
    const ctx = ensure();
    if (!ctx || muted) return;
    if (ctx.state === 'suspended') ctx.resume();
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + seconds);
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(amp).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + seconds + 0.02);
  }

  return {
    unlock() {
      ensure();
    },
    toggleMute() {
      muted = !muted;
      return muted;
    },
    get muted() {
      return muted;
    },
    step() {
      tone(180 + Math.random() * 40, 0.05, 'triangle', 0.015);
    },
    gem() {
      tone(880, 0.12, 'sine', 0.07);
      tone(1318, 0.18, 'sine', 0.06, 0.07);
    },
    key() {
      tone(523, 0.14, 'triangle', 0.09);
      tone(784, 0.14, 'triangle', 0.09, 0.1);
      tone(1046, 0.24, 'triangle', 0.09, 0.2);
    },
    locked() {
      tone(140, 0.16, 'square', 0.04, 0, 90);
    },
    caught() {
      tone(392, 0.3, 'sawtooth', 0.05, 0, 98);
    },
    floorClear() {
      [523, 659, 784, 1046].forEach((freq, i) => tone(freq, 0.22, 'triangle', 0.08, i * 0.11));
    },
    victory() {
      [523, 659, 784, 1046, 784, 1046, 1318].forEach((freq, i) =>
        tone(freq, 0.3, 'triangle', 0.08, i * 0.14),
      );
    },
    click() {
      tone(660, 0.06, 'sine', 0.05);
    },
  };
}
