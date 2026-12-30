// JavaScript · reads a QR Code from its squares, as a camera does after it found them · Node · for the tests
// It does not use src/lib/qrCode.ts: with the same mistake on both sides, a wrong code would pass. Bytes and level M only.
import assert from 'node:assert/strict';

const MASKS = [
  (i, j) => (i + j) % 2, i => i % 2, (_, j) => j % 3, (i, j) => (i + j) % 3, (i, j) => ((i >> 1) + Math.floor(j / 3)) % 2,
  (i, j) => (i * j) % 2 + (i * j) % 3, (i, j) => ((i * j) % 2 + (i * j) % 3) % 2, (i, j) => ((i * j) % 3 + (i + j) % 2) % 2,
];
// ISO/IEC 18004, tables E.1 and 9, level M, versions 1 to 15: centers, then [blocks, bytes of text in each] of each group and the correction.
const CENTERS = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]];
const GROUPS = [
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]],
  [26, [4, 43], [1, 44]], [30, [1, 50], [4, 51]], [22, [6, 36], [2, 37]], [22, [8, 37], [1, 38]], [24, [4, 40], [5, 41]], [24, [5, 41], [5, 42]],
];
const POWERS = [1];
for (let at = 1; at < 255; at++) POWERS.push(POWERS.at(-1) * 2 ^ (POWERS.at(-1) > 127 ? 0x11d : 0));
const times = (a, b) => a && b ? POWERS[(POWERS.indexOf(a) + POWERS.indexOf(b)) % 255] : 0;

/** `squares[row][column]`, truthy when dark, without the light border. */
export function readQr(squares) {
  const size = squares.length, version = (size - 17) / 4, dark = (i, j) => squares[i][j] ? 1 : 0;
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 15 && squares.every(row => row.length === size), `size ${size}`);
  const known = squares.map(row => row.map(() => false));
  const expect = (top, left, drawing) => drawing.forEach((row, i) => [...row].forEach((one, j) => {
    if (top + i < 0 || left + j < 0 || top + i >= size || left + j >= size) return;
    known[top + i][left + j] = true;
    assert.equal(dark(top + i, left + j), Number(one), `square ${top + i}, ${left + j}`);
  }));
  const corner = ['000000000', '011111110', '010000010', '010111010', '010111010', '010111010', '010000010', '011111110', '000000000'];
  for (const [i, j] of [[-1, -1], [-1, size - 8], [size - 8, -1]]) expect(i, j, corner);
  const centers = CENTERS[version - 1], last = centers.at(-1);
  for (const i of centers) for (const j of centers) if (![`6,6`, `6,${last}`, `${last},6`].includes(`${i},${j}`)) expect(i - 2, j - 2, ['11111', '10001', '10101', '10001', '11111']);
  for (let at = 8; at < size - 8; at++) { expect(6, at, [String((at + 1) % 2)]); expect(at, 6, [String((at + 1) % 2)]); }
  expect(size - 8, 8, ['1']);

  const bits = places => places.reduce((all, [i, j]) => { known[i][j] = true; return all * 2 + dark(i, j); }, 0);
  const around = [...Array(6).keys()].map(j => [8, j]).concat([[8, 7], [8, 8], [7, 8]], [5, 4, 3, 2, 1, 0].map(i => [i, 8]));
  const apart = [...Array(7).keys()].map(at => [size - 1 - at, 8]).concat([...Array(8).keys()].map(at => [8, size - 8 + at]));
  const format = bits(around);
  assert.equal(bits(apart), format, 'both copies of the format');
  const plain = format ^ 0b101010000010010;
  const remainder = (value, divisor, length) => { for (let bit = 17; bit >= length; bit--) if (value >> bit & 1) value ^= divisor << (bit - length); return value; };
  assert.equal(remainder(plain, 0b10100110111, 10), 0, 'format');
  assert.equal(plain >> 13, 0, 'level M');
  if (version >= 7) {
    const places = [...Array(18).keys()].map(at => [5 - Math.floor(at / 3), size - 9 - at % 3]);
    const written = bits(places);
    assert.equal(bits(places.map(([i, j]) => [j, i])), written, 'both copies of the version');
    assert.equal(written >> 12, version);
    assert.equal(remainder(written, 0b1111100100101, 12), 0, 'version');
  }

  const mask = MASKS[plain >> 10 & 7], read = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) for (const j of [right, right - 1]) {
      const i = up ? size - 1 - step : step;
      if (!known[i][j]) read.push(dark(i, j) ^ (mask(i, j) === 0 ? 1 : 0));
    }
  }
  const [correction, ...groups] = GROUPS[version - 1];
  const lengths = groups.flatMap(([count, length]) => Array(count).fill(length)), blocks = lengths.map(() => []);
  const words = Array.from({length: read.length >> 3}, (_, at) => parseInt(read.slice(at * 8, at * 8 + 8).join(''), 2));
  assert.equal(words.length, lengths.reduce((sum, length) => sum + length + correction, 0), 'bytes');
  let next = 0;
  for (let at = 0; at < Math.max(...lengths); at++) lengths.forEach((length, block) => { if (at < length) blocks[block].push(words[next++]); });
  for (let at = 0; at < correction; at++) blocks.forEach(block => block.push(words[next++]));
  for (const block of blocks) for (let power = 0; power < correction; power++) {
    assert.equal(block.reduce((sum, word) => times(sum, POWERS[power]) ^ word, 0), 0, 'correction');
  }
  const stream = blocks.flatMap((block, at) => block.slice(0, lengths[at])).map(word => word.toString(2).padStart(8, '0')).join('');
  assert.equal(stream.slice(0, 4), '0100', 'bytes');
  const counted = version < 10 ? 8 : 16, length = parseInt(stream.slice(4, 4 + counted), 2), start = 4 + counted;
  assert.match(stream.slice(start + length * 8, start + length * 8 + 4), /^0*$/);
  return new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from({length}, (_, at) => parseInt(stream.slice(start + at * 8, start + at * 8 + 8), 2)));
}

/** What the bank reads in a "copia e cola": its fields, with the inner ones of the Pix. The last four characters close it. */
export function readPix(code) {
  let sum = 0xffff;
  for (const char of Buffer.from(code.slice(0, -4))) for (let bit = 7; bit >= 0; bit--) sum = (sum << 1 & 0xffff) ^ ((sum >> 15 ^ char >> bit & 1) ? 0x1021 : 0);
  assert.equal(code.slice(-8), `6304${sum.toString(16).toUpperCase().padStart(4, '0')}`, 'the end of the code');
  const fields = text => {
    const found = {}, ids = [];
    for (let at = 0; at < text.length;) {
      const [, id, length] = /^(\d\d)(\d\d)/.exec(text.slice(at)) ?? assert.fail(`field at ${at} of ${text}`);
      ids.push(id);
      found[id] = text.slice(at + 4, at += 4 + Number(length));
      assert.equal(found[id].length, Number(length));
    }
    return [found, ids];
  };
  const [all, order] = fields(code), [account] = fields(all['26']);
  assert.deepEqual(order, ['00', '26', '52', '53', '54', '58', '59', '60', '62', '63']);
  assert.deepEqual([all['00'], account['00'], all['52'], all['53'], all['58'], fields(all['62'])[0]], ['01', 'br.gov.bcb.pix', '0000', '986', 'BR', {'05': '***'}]);
  assert.ok(all['26'].length <= 99 && all['59'].length <= 25 && all['60'].length <= 15 && /^[\x20-\x7e]+$/.test(code));
  return {key: account['01'], amount: all['54'], name: all['59'], city: all['60']};
}
