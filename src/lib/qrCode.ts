// TypeScript · lib/qrCode.ts · a QR Code from a text, written by hand · no interface here
//
// Only what the Pix needs: bytes, correction level M (it is still read with 15% of it stained) and versions 1 to 15, up
// to 412 characters. The rules are the ones of ISO/IEC 18004.

/** `true` is a dark square. The light border of four squares around it is of who draws. */
export type Squares = boolean[][];

export const QUIET = 4;

/** By version, from 1 on: the bytes of correction of each block, and how many blocks. */
const CORRECTION = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];

const sizeOf = (version: number) => version * 4 + 17;

/** Where the small squares of alignment have their center, in both directions. */
function alignments(version: number) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((sizeOf(version) - 13) / (count * 2 - 2)) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, index) => sizeOf(version) - 7 - (count - 2 - index) * step)];
}

/** What is left for the text and its correction, in bytes. */
function bytesOf(version: number) {
  const marks = alignments(version).length;
  let squares = (16 * version + 128) * version + 64;
  if (marks) squares -= (25 * marks - 10) * marks - 55;
  if (version >= 7) squares -= 36;
  return Math.floor(squares / 8);
}

const textBytesOf = (version: number) => bytesOf(version) - CORRECTION[version - 1] * BLOCKS[version - 1];

/** The product of two bytes, in the arithmetic of the correction. */
function times(left: number, right: number) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) product = (product << 1) ^ ((product >>> 7) * 0x11d) ^ (((right >>> bit) & 1) * left);
  return product;
}

function correctionOf(bytes: number[], count: number) {
  const divisor = Array.from({ length: count }, (_, index) => Number(index === count - 1));
  for (let step = 0, root = 1; step < count; step += 1, root = times(root, 2)) {
    for (let index = 0; index < count; index += 1) divisor[index] = times(divisor[index], root) ^ (divisor[index + 1] ?? 0);
  }
  const rest: number[] = Array(count).fill(0);
  for (const byte of bytes) {
    const factor = byte ^ rest.shift()!;
    rest.push(0);
    divisor.forEach((one, index) => { rest[index] ^= times(one, factor); });
  }
  return rest;
}

/** The text and its correction, in the order they are drawn. */
function codewords(text: Uint8Array, version: number) {
  const room = textBytesOf(version);
  const bits: number[] = [];
  const add = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) bits.push((value >>> bit) & 1);
  };
  add(0b0100, 4); // bytes
  add(text.length, version < 10 ? 8 : 16);
  text.forEach((byte) => add(byte, 8));
  add(0, Math.min(4, room * 8 - bits.length));
  add(0, (8 - (bits.length % 8)) % 8);
  for (let filler = 0xec; bits.length < room * 8; filler ^= 0xec ^ 0x11) add(filler, 8);
  const bytes = Array.from({ length: room }, (_, index) => bits.slice(index * 8, index * 8 + 8).reduce((byte, bit) => byte * 2 + bit, 0));

  // The first blocks have one byte less than the last ones.
  const count = BLOCKS[version - 1];
  const short = Math.floor(room / count);
  const shorts = count - (room % count);
  const blocks = Array.from({ length: count }, (_, index) => {
    const start = index * short + Math.max(0, index - shorts);
    return bytes.slice(start, start + short + Number(index >= shorts));
  });
  const corrections = blocks.map((block) => correctionOf(block, CORRECTION[version - 1]));
  const interleaved = (parts: number[][], length: number) =>
    Array.from({ length }, (_, at) => parts.flatMap((part) => (at < part.length ? [part[at]] : []))).flat();
  return [...interleaved(blocks, short + 1), ...interleaved(corrections, CORRECTION[version - 1])];
}

const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard it is to read: long runs, blocks of one color, what looks like a corner, too much of one color. */
function difficulty(squares: Squares) {
  const size = squares.length;
  let sum = 0;
  const lines = [...squares, ...squares.map((_, x) => squares.map((row) => row[x]))];
  for (const line of lines) {
    let run = 0;
    line.forEach((dark, at) => {
      run = dark === line[at - 1] ? run + 1 : 1;
      if (run === 5) sum += 3;
      else if (run > 5) sum += 1;
    });
    const written = line.map(Number).join("");
    for (const corner of ["10111010000", "00001011101"]) {
      for (let at = written.indexOf(corner); at >= 0; at = written.indexOf(corner, at + 1)) sum += 40;
    }
  }
  let darks = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dark = squares[y][x];
      darks += Number(dark);
      if (x && y && dark === squares[y][x - 1] && dark === squares[y - 1][x] && dark === squares[y - 1][x - 1]) sum += 3;
    }
  }
  return sum + Math.floor(Math.abs((darks * 100) / (size * size) - 50) / 5) * 10;
}

export function qrCode(text: string): Squares {
  const bytes = new TextEncoder().encode(text);
  const version = CORRECTION.findIndex((_, index) => 4 + (index < 9 ? 8 : 16) + bytes.length * 8 <= textBytesOf(index + 1) * 8) + 1;
  if (!version) throw new Error("QR Code: the text is too long");

  const size = sizeOf(version);
  const squares: Squares = Array.from({ length: size }, () => Array(size).fill(false));
  /** What is not of the text: the mask does not touch it. */
  const fixed: Squares = Array.from({ length: size }, () => Array(size).fill(false));
  const put = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    squares[y][x] = dark;
    fixed[y][x] = true;
  };
  /** Square rings around a center: the ones at these distances are light. */
  const rings = (centerX: number, centerY: number, reach: number, light: number[]) => {
    for (let y = -reach; y <= reach; y += 1) {
      for (let x = -reach; x <= reach; x += 1) put(centerX + x, centerY + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))));
    }
  };

  for (let at = 0; at < size; at += 1) {
    put(6, at, at % 2 === 0);
    put(at, 6, at % 2 === 0);
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) rings(x, y, 4, [2, 4]);
  const centers = alignments(version);
  for (const x of centers) {
    for (const y of centers) {
      const corner = (x === 6 && y === 6) || (x === 6 && y === size - 7) || (x === size - 7 && y === 6);
      if (!corner) rings(x, y, 2, [1]);
    }
  }
  if (version >= 7) {
    let rest = version;
    for (let step = 0; step < 12; step += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const written = (version << 12) | rest;
    for (let bit = 0; bit < 18; bit += 1) {
      const [far, near] = [size - 11 + (bit % 3), Math.floor(bit / 3)];
      put(far, near, Boolean((written >>> bit) & 1));
      put(near, far, Boolean((written >>> bit) & 1));
    }
  }
  /** Which level and which mask, twice. */
  const format = (mask: number) => {
    let rest = mask; // the level M is 00
    for (let step = 0; step < 10; step += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const written = ((mask << 10) | rest) ^ 0x5412;
    for (let bit = 0; bit < 15; bit += 1) {
      const dark = Boolean((written >>> bit) & 1);
      if (bit < 6) put(8, bit, dark);
      else if (bit < 8) put(8, bit + 1, dark);
      else if (bit === 8) put(7, 8, dark);
      else put(14 - bit, 8, dark);
      if (bit < 8) put(size - 1 - bit, 8, dark);
      else put(8, size - 15 + bit, dark);
    }
    put(8, size - 8, true);
  };
  format(0);

  // From the right to the left in columns of two, up and down.
  const words = codewords(bytes, version);
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const up = ((right + 1) & 2) === 0;
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (fixed[y][x]) continue;
        squares[y][x] = Boolean(((words[at >>> 3] ?? 0) >>> (7 - (at & 7))) & 1);
        at += 1;
      }
    }
  }

  const flip = (mask: number) => {
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (!fixed[y][x] && MASKS[mask](x, y)) squares[y][x] = !squares[y][x];
  };
  let [best, least] = [0, Infinity];
  MASKS.forEach((_, mask) => {
    flip(mask);
    format(mask);
    const found = difficulty(squares);
    if (found < least) [best, least] = [mask, found];
    flip(mask);
  });
  flip(best);
  format(best);
  return squares;
}

/** Each run of dark squares of a row, for who draws them: where it starts and how long it is. */
export function runs(squares: Squares) {
  return squares.flatMap((row, y) => {
    const found: Array<{ x: number; y: number; length: number }> = [];
    row.forEach((dark, x) => {
      if (!dark) return;
      if (row[x - 1]) found.at(-1)!.length += 1;
      else found.push({ x, y, length: 1 });
    });
    return found;
  });
}
