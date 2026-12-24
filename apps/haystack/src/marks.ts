// A set of places in a list, a bit for each (NS-786). The specs of a real adopter name 35,000 inputs 2.2 million times: as lists of numbers those took
// longer to read than everything else a lookup did, and going through them again for each spec was most of the rest.

export class Marks {
  private constructor(readonly words: Uint32Array<ArrayBuffer>) {}
  static none = (size: number) => new Marks(new Uint32Array((size + 31) >> 5));
  static of(places: number[], size: number): Marks {
    const m = Marks.none(size);
    for (const p of places) m.add(p);
    return m;
  }
  /** As `toString` wrote it. */
  static read(text: string, size: number): Marks {
    const m = Marks.none(size);
    const bytes = Buffer.from(text, "base64");
    if (bytes.length !== m.words.byteLength) throw new Error(`${bytes.length} bytes of marks for ${size} places`);
    new Uint8Array(m.words.buffer).set(bytes);
    return m;
  }
  toString = () => Buffer.from(this.words.buffer).toString("base64");
  add(place: number): void {
    this.words[place >> 5]! |= 1 << (place & 31);
  }
  has = (place: number): boolean => (this.words[place >> 5]! & (1 << (place & 31))) !== 0;
  /** Each place marked, in order. */
  each(f: (place: number) => void): void {
    for (let w = 0; w < this.words.length; w++) for (let bits = this.words[w]!; bits; bits &= bits - 1) f((w << 5) + 31 - Math.clz32(bits & -bits));
  }
  places(): number[] {
    const out: number[] = [];
    this.each((p) => void out.push(p));
    return out;
  }
  /** Those marked in this one and in the other. */
  and(other: Marks): Marks {
    const words = new Uint32Array(this.words.length);
    for (let i = 0; i < words.length; i++) words[i] = this.words[i]! & other.words[i]!;
    return new Marks(words);
  }
  /** Those marked here and not in the other. */
  less(other: Marks): Marks {
    const words = new Uint32Array(this.words.length);
    for (let i = 0; i < words.length; i++) words[i] = this.words[i]! & ~other.words[i]!;
    return new Marks(words);
  }
  /** Marks all the other marks. */
  join(other: Marks): this {
    for (let i = 0; i < this.words.length; i++) this.words[i]! |= other.words[i]!;
    return this;
  }
}
