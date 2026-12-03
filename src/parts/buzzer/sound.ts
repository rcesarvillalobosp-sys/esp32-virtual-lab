/**
 * Sonido de los zumbadores activos con WebAudio: un oscilador de onda cuadrada a 2,3 kHz por
 * instancia, con volumen según el nivel simulado. El contexto de audio solo se crea tras un gesto
 * del usuario (política de reproducción automática de los navegadores).
 */
const FREQ = 2300;

class BuzzerSound {
  private ctx: AudioContext | null = null;
  private voices = new Map<string, { osc: OscillatorNode; gain: GainNode }>();

  private context() {
    if (!this.ctx) {
      if (typeof AudioContext === 'undefined') return null;
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  /** Nivel 0–1 de un zumbador (0 = silencio). */
  set(id: string, level: number) {
    const voice = this.voices.get(id);
    if (level <= 0) {
      if (voice) {
        voice.gain.gain.setTargetAtTime(0, voice.gain.context.currentTime, 0.01);
        const v = voice;
        setTimeout(() => v.osc.stop(), 80);
        this.voices.delete(id);
      }
      return;
    }
    const ctx = this.context();
    if (!ctx) return;
    const vol = 0.04 * Math.min(1, level);
    if (voice) {
      voice.gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.01);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = FREQ;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.01);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    this.voices.set(id, { osc, gain });
  }
}

export const buzzerSound = new BuzzerSound();
