/** Keeps the promises of the most recently used keys. */
export class Recent<Key, Value> {
  private readonly entries = new Map<Key, Promise<Value>>();

  constructor(private readonly capacity: number) {}

  get(key: Key, create: () => Promise<Value>): Promise<Value> {
    let value = this.entries.get(key);
    if (value) this.entries.delete(key);
    else {
      value = create();
      const created = value;
      // A failure must not be remembered: the next request tries again.
      created.catch(() => {
        if (this.entries.get(key) === created) this.entries.delete(key);
      });
    }
    this.entries.set(key, value);
    if (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
    return value;
  }

  forget(key: Key): void {
    this.entries.delete(key);
  }
}
