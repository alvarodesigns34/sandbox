/**
 * A name -> definition table.
 *
 * Every kind of content in the sandbox (materials, shapes, prefabs, tools,
 * phenomena) lives in one of these. Adding content is `registry.add(def)`;
 * no core file needs to change, which is the whole point.
 */
export interface Identified {
  readonly id: string;
}

export class Registry<T extends Identified> {
  private readonly items = new Map<string, T>();

  constructor(private readonly label: string) {}

  add(item: T): T {
    if (this.items.has(item.id)) {
      throw new Error(`${this.label}: duplicate id "${item.id}"`);
    }
    this.items.set(item.id, item);
    return item;
  }

  addAll(items: readonly T[]): void {
    for (const item of items) this.add(item);
  }

  get(id: string): T {
    const item = this.items.get(id);
    if (!item) throw new Error(`${this.label}: unknown id "${id}"`);
    return item;
  }

  find(id: string): T | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): T[] {
    return [...this.items.values()];
  }

  get size(): number {
    return this.items.size;
  }
}
