export class MetronomePlayer {
  private context: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.context) {
      this.context = new Ctor();
    }
    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }
    return this.context;
  }

  public playCountClick(countInBar: number, muted: boolean): void {
    if (muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = countInBar === 1 ? 880 : countInBar === 5 ? 660 : 480;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(countInBar === 1 ? 0.14 : 0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.1);
  }
}
