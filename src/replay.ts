import type { TimedEvent } from '../shared/types';

// Rejoue une recherche enregistrée : les vrais délais, raccourcis pour qu'on voie la carte se construire.
export function replayDelay(prev: TimedEvent | null, te: TimedEvent, speed: number): number {
  if (!prev) return 0;
  const dt = Math.max(0, te.t - prev.t);
  const type = te.e.type;
  // Un lien ou un acteur : au moins 350 ms, pour que chaque trait ait le temps de se dessiner.
  if (type === 'claim' || type === 'actor' || type === 'markets') return Math.max(350, Math.min(dt, 1300)) / speed;
  // Un agent qui change d'activité : on voit l'équipe travailler.
  if (type === 'agent' || type === 'done') return Math.min(dt, 500) / speed;
  return Math.min(dt, 60) / speed;
}

export class Replay {
  private i = 0;
  private timer = 0;
  private stopped = false;

  constructor(
    private readonly events: TimedEvent[],
    private readonly apply: (te: TimedEvent) => void,
    private readonly done: () => void,
    private speed = 1,
  ) {}

  start(): void {
    this.step();
  }

  private step(): void {
    if (this.stopped) return;
    if (this.i >= this.events.length) {
      this.stopped = true;
      this.done();
      return;
    }
    const te = this.events[this.i];
    const wait = replayDelay(this.events[this.i - 1] ?? null, te, this.speed);
    this.timer = window.setTimeout(() => {
      this.i++;
      this.apply(te);
      this.step();
    }, wait);
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  get running(): boolean {
    return !this.stopped;
  }

  // Tout afficher d'un coup.
  skip(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    while (this.i < this.events.length) this.apply(this.events[this.i++]);
    this.stopped = true;
    this.done();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.stopped = true;
  }
}
