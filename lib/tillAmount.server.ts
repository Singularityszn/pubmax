import "server-only";

// A day can mix different pack sizes, invoice quantities and recorded stock
// units. Keep exact fractions until the final stock or penny allocation.
export class TillAmount {
  private readonly units: bigint;
  private readonly scale: bigint;

  constructor(units: number | bigint, scale: number | bigint = 1) {
    const numerator = BigInt(units);
    const denominator = BigInt(scale);
    if (numerator < 0 || denominator <= 0) throw new Error("Invalid till amount");
    let a = numerator, b = denominator;
    while (b) [a, b] = [b, a % b];
    this.units = numerator / a;
    this.scale = denominator / a;
  }

  plus(other: TillAmount) {
    return new TillAmount(this.units * other.scale + other.units * this.scale, this.scale * other.scale);
  }

  times(count: number | TillAmount) {
    return typeof count === "number"
      ? new TillAmount(this.units * BigInt(count), this.scale)
      : new TillAmount(this.units * count.units, this.scale * count.scale);
  }

  get key() { return `${this.units}/${this.scale}`; }
  get positive() { return this.units > 0; }
  get whole() { return Number(this.units / this.scale); }
  get rounded() { return Number((this.units + this.scale / BigInt(2)) / this.scale); }

  compareRemainder(other: TillAmount) {
    return Number((this.units % this.scale) * other.scale - (other.units % other.scale) * this.scale);
  }

  get label() { return Number((Number(this.units) / Number(this.scale)).toPrecision(7)); }
}

export const ZERO = new TillAmount(0);
export const MICRO_PER_PACK = 10_000_000;
