/**
 * Fixed-timestep accumulator.
 *
 * The simulation must advance in constant increments or contacts, stacking and
 * fracture thresholds stop being reproducible and start depending on the frame
 * rate. Rendering interpolates between the last two physics states, so a 60 Hz
 * simulation still looks smooth on a 144 Hz display.
 */
export class Clock {
  /** Seconds per simulation step. */
  readonly fixedDelta: number;
  /** Upper bound on catch-up work after a stall, in seconds. */
  private readonly maxFrameTime: number;

  private accumulator = 0;
  private lastTime = 0;
  private started = false;

  /** Fraction (0..1) between the previous and current physics state. */
  alpha = 0;
  /** Wall-clock seconds elapsed in the last frame, after clamping. */
  frameDelta = 0;
  /** Simulated seconds since the world was created (ignores pauses). */
  elapsed = 0;
  /** Simulation steps taken since the world was created. */
  ticks = 0;
  /**
   * Steps that were owed and never run, because the machine could not keep up.
   *
   * Worth surfacing rather than hiding: when this grows, simulated time is
   * running slower than the clock on the wall, and every intuition about how
   * fast something fell is quietly wrong.
   */
  dropped = 0;

  constructor(hz = 60, maxFrameTime = 0.25) {
    this.fixedDelta = 1 / hz;
    this.maxFrameTime = maxFrameTime;
  }

  /**
   * Feeds wall-clock time in and returns how many fixed steps to run.
   * `timeScale` slows down or speeds up simulated time without changing the
   * step size, so slow motion is exact rather than approximated.
   */
  advance(now: number, timeScale: number): number {
    if (!this.started) {
      this.started = true;
      this.lastTime = now;
      return 0;
    }
    const raw = (now - this.lastTime) / 1000;
    this.lastTime = now;
    this.frameDelta = Math.min(raw, this.maxFrameTime);

    this.accumulator += this.frameDelta * timeScale;
    let steps = 0;
    while (this.accumulator >= this.fixedDelta) {
      this.accumulator -= this.fixedDelta;
      steps++;
      // Never spiral: if we cannot keep up, drop the backlog rather than
      // freezing the tab trying to simulate it.
      if (steps >= 6) {
        this.dropped += Math.floor(this.accumulator / this.fixedDelta);
        this.accumulator = 0;
        break;
      }
    }
    this.elapsed += steps * this.fixedDelta;
    this.ticks += steps;
    this.alpha = this.accumulator / this.fixedDelta;
    return steps;
  }

  reset(): void {
    this.accumulator = 0;
    this.started = false;
    this.elapsed = 0;
    this.ticks = 0;
    this.dropped = 0;
    this.alpha = 0;
  }
}
