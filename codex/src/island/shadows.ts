// With the whole complex in view a person is a few pixels tall, and the shadows of everything
// are drawn again this often at most while someone walks. Closer up it is every frame.
const PACE = 1000 / 15;

// Decides in which frames the shadow map is drawn again. Turning the camera changes no shadow,
// so those frames reuse the map; a change of the scene or a step of someone redraws it.
export class ShadowUpdates {
  private stale = true;
  private moved = false;
  private drawn = -Infinity;
  // Something that casts a shadow was added, removed, reshaped or lit from elsewhere.
  change(): void {
    this.stale = true;
  }
  // Someone took a step.
  step(): void {
    this.moved = true;
  }
  // A step whose shadow has not been drawn yet. Frames go on until it has.
  get pending(): boolean {
    return this.moved;
  }
  // Whether the frame drawn at `now` (milliseconds) has to draw the shadow map first.
  due(now: number, wholeInView: boolean): boolean {
    if (!this.stale && !(this.moved && now - this.drawn >= (wholeInView ? PACE : 0))) return false;
    this.stale = this.moved = false;
    this.drawn = now;
    return true;
  }
}
