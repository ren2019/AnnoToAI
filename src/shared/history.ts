import type { Annotation } from './annotations';

export class History {
  private past: Annotation[][] = [];
  private future: Annotation[][] = [];

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  push(current: Annotation[]) {
    this.past.push(current);
    if (this.past.length > 50) this.past.shift();
    this.future = [];
  }

  undo(current: Annotation[]) {
    const previous = this.past.pop();
    if (previous) this.future.push(current);
    return previous;
  }

  redo(current: Annotation[]) {
    const next = this.future.pop();
    if (next) this.past.push(current);
    return next;
  }
}
