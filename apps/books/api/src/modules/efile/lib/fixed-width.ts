export class RecordWriter {
  private readonly chars: string[];

  constructor(
    readonly length: number,
    identifier: string,
  ) {
    this.chars = Array<string>(length).fill(' ');
    this.text(1, identifier.length, identifier);
  }

  private put(start: number, length: number, value: string, name = `position ${start}`): this {
    if (value.length !== length) throw new Error(`${name} needs ${length} characters, not ${value.length}.`);
    if (start < 1 || start + length - 1 > this.length) throw new Error(`${name} is outside the record.`);
    for (let i = 0; i < length; i++) this.chars[start - 1 + i] = value[i];
    return this;
  }

  text(start: number, length: number, value: string | undefined): this {
    const plain = (value ?? '')
      .normalize('NFKD')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    return this.put(start, length, plain.slice(0, length).padEnd(length, ' '));
  }

  exact(start: number, length: number, value: string): this {
    return this.put(start, length, value.padEnd(length, ' '));
  }

  digits(start: number, length: number, value: string, name: string): this {
    if (!/^\d*$/.test(value)) throw new Error(`${name} may only have digits.`);
    return this.put(start, length, value.padEnd(length, ' '), name);
  }

  number(start: number, length: number, value: number, name: string): this {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be zero or more.`);
    return this.put(start, length, String(value).padStart(length, '0'), name);
  }

  toString(): string {
    return this.chars.join('');
  }
}
