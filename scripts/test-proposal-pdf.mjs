// JavaScript · the proposal as a PDF: the file, the words and where they fall · Windows/Node · existing Vite
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readPix, readQr} from './qr-reader.mjs';
const {runnerImport} = await import('vite');
const load = async name => (await runnerImport(fileURLToPath(new URL(`../src/lib/${name}.ts`, import.meta.url)), {configFile: false, logLevel: 'error'})).module;
const [{PAGE, printable, textWidth, wrapText}, {addsUp, proposalFileName, proposalPdf}, {namedTaxId}, {pixCode}] = await Promise.all(['pdf', 'proposalPdf', 'taxId', 'pix'].map(load));

let checks = 0;
const same = (...sides) => { assert.deepEqual(...sides); checks += 1; };
const right = (...sides) => { assert.ok(...sides); checks += 1; };
const windows1252 = new TextDecoder('windows-1252');

/** Reads the file as its table of contents says, and nothing else: a wrong place or length stops here. */
function read(file) {
  const raw = Buffer.from(file).toString('latin1');
  assert.match(raw, /^%PDF-1\.7\n%[\x80-\xff]{4}\n/);
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(raw)[1]);
  const [, count] = /^xref\n0 (\d+)\n0000000000 65535 f \n/.exec(raw.slice(table)) ?? assert.fail('no table of contents');
  const entries = raw.slice(table).split('\n').slice(3, 2 + Number(count));
  const objects = [null, ...entries.map((entry, index) => {
    assert.match(entry, /^\d{10} 00000 n $/);
    const body = raw.slice(Number(entry.slice(0, 10)));
    assert.ok(body.startsWith(`${index + 1} 0 obj\n`), `object ${index + 1} is where the table says`);
    const stream = /^[^\n]*\n(<<[^\n]*\/Length (\d+) >>)\nstream\n/.exec(body);
    if (!stream) return {head: body.slice(body.indexOf('\n') + 1, body.indexOf('\nendobj\n'))};
    const end = stream[0].length + Number(stream[2]);
    assert.ok(body.startsWith('\nendstream\nendobj\n', end), `length of object ${index + 1}`);
    return {head: stream[1], stream: body.slice(stream[0].length, end)};
  })];
  const [, size, root, info] = /trailer\n<< \/Size (\d+) \/Root (\d+) 0 R \/Info (\d+) 0 R >>/.exec(raw);
  assert.equal(size, count);
  assert.match(objects[root].head, /\/Type \/Catalog/);
  const unicode = key => Buffer.from(new RegExp(`/${key} <FEFF([0-9A-F]*)>`).exec(objects[info].head)[1], 'hex').swap16().toString('utf16le');
  const kids = /\/Kids \[(.*?)\]/.exec(objects[2].head)[1].match(/\d+(?= 0 R)/g);
  const pages = kids.map(id => {
    const drawn = objects[/\/Contents (\d+)/.exec(objects[id].head)[1]].stream.split('\n');
    const texts = [], lines = [], pictures = [], codes = [];
    for (const one of drawn) {
      const text = /^BT \/(F[12]) ([\d.]+) Tf (?:[\d.]+ ){3}rg ([\d.-]+) ([\d.-]+) Td \((.*)\) Tj ET$/s.exec(one);
      const line = /^(?:[\d.]+ ){3}RG [\d.]+ w ([\d.]+) ([\d.]+) m ([\d.]+) \2 l S$/.exec(one);
      const picture = /^q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im1 Do Q$/.exec(one);
      const squares = /^q 0 0 0 rg ([\d.]+) 0 0 \1 ([\d.]+) ([\d.]+) cm ((?:\d+ -\d+ \d+ 1 re )+)f Q$/.exec(one);
      assert.ok(text || line || picture || squares, `unknown drawing: ${one}`);
      if (text) {
        const said = windows1252.decode(Buffer.from(text[5].replace(/\\([\\()])/g, '$1'), 'latin1'));
        assert.ok(!/(^|[^\\])(\\\\)*[()]/.test(text[5]), `loose parenthesis: ${text[5]}`);
        const [size, x, y] = [2, 3, 4].map(at => Number(text[at]));
        texts.push({said, size, x, y: PAGE.height - y, end: x + textWidth(said, size, text[1] === 'F2' ? 'bold' : 'regular')});
      }
      if (line) lines.push({from: Number(line[1]), to: Number(line[3]), y: PAGE.height - Number(line[2])});
      if (picture) pictures.push(picture.slice(1).map(Number));
      if (squares) {
        const rows = [...squares[4].matchAll(/(\d+) -(\d+) (\d+) 1 re/g)].map(row => row.slice(1).map(Number));
        const count = Math.max(...rows.map(([, y]) => y)), drawn = Array.from({length: count}, () => Array(count).fill(0));
        for (const [x, y, length] of rows) for (let at = 0; at < length; at++) drawn[y - 1][x + at]++;
        const side = Number(squares[1]), [x, y] = [Number(squares[2]), PAGE.height - Number(squares[3])];
        codes.push({said: readQr(drawn), x, y, end: x + side * count, foot: y + side * count, quiet: side * 4});
      }
    }
    return {texts, lines, pictures, codes};
  });
  return {pages, objects, title: unicode('Title'), author: unicode('Author'), said: pages.flatMap(({texts}) => texts.map(({said}) => said))};
}

/** Nothing leaves the paper, falls on something else or goes over the foot of the page. */
function tidy({pages}, what) {
  pages.forEach(({texts, lines, codes}, index) => {
    const foot = texts.slice(-2);
    assert.match(foot[1].said, new RegExp(`^Página ${index + 1} de ${pages.length}$`), what);
    for (const text of texts) {
      assert.ok(text.x >= 47.9 && text.end <= PAGE.width - 47.9, `${what}: outside the margins: ${JSON.stringify(text)}`);
      assert.ok(foot.includes(text) || (text.y > 48 && text.y <= PAGE.height - 72), `${what}: too high or too low: ${JSON.stringify(text)}`);
    }
    for (const [at, one] of texts.entries()) for (const other of texts.slice(at + 1)) {
      const apart = one.end < other.x || other.end < one.x || Math.abs(one.y - other.y) >= Math.max(one.size, other.size) * 0.95;
      assert.ok(apart, `${what}: one over the other: ${one.said} / ${other.said}`);
    }
    // Around a QR Code there are four squares of white, or it is not read.
    for (const {x, y, end, foot: under, quiet} of codes) {
      assert.ok(x >= 47.9 && y >= 47.9 && under <= PAGE.height - 72, `${what}: QR Code outside the margins`);
      for (const text of texts) assert.ok(text.end < x - quiet || text.x > end + quiet || text.y < y - quiet || text.y - text.size * 0.75 > under + quiet, `${what}: too near the QR Code: ${text.said}`);
      for (const line of lines) assert.ok(line.to < x || line.from > end || line.y < y - quiet || line.y > under + quiet, `${what}: a line in the QR Code`);
    }
    for (const {from, to, y} of lines) for (const text of texts) {
      assert.ok(text.end < from || text.x > to || y > text.y + 1 || y < text.y - text.size * 0.7, `${what}: a line over ${text.said}`);
    }
  });
  checks += 1;
}

const company = {name: 'Oficina Exemplo', legal_name: 'Oficina Exemplo Ltda.', tax_id: '11222333000181', phone: '(11) 4000-0000', whatsapp: '(11) 90000-0000', email: 'contato@example.com', website: 'example.com',
  address_street: 'Rua das Acácias', address_number: '123', address_complement: null, address_district: 'Centro', address_city: 'São Paulo', address_state: 'SP', postal_code: '01000-000'};
const customer = {name: 'João & Cia.', document: '529.982.247-25', email: null, phone: '(11) 91234-5678', city: 'Guarulhos'};
const make = (items, more = {}, rest = {}) => {
  const subtotal = Math.round(items.reduce((sum, {quantity, unit_price}) => sum + Math.round(quantity * 1000) * Math.round(unit_price * 100), 0) / 1000) / 100;
  const discount = more.discount ?? 0;
  return {company, customer, items, proposal: {proposal_number: 12, title: 'Reforma da cozinha', issue_date: '2026-12-24', valid_until: '2027-01-08', notes: null, subtotal, discount, total: Math.round((subtotal - discount) * 100) / 100, ...more}, ...rest};
};
const open = data => { const made = proposalPdf(data); return {...read(made.file), lost: made.lost}; };
const spaces = text => text.replaceAll('\u00a0', ' ');

// 1. What it says, in the order it is read.
{
  const file = open(make([{description: 'Armário (2 portas) \\ MDF', quantity: '2.000', unit_price: '3450.50'}, {description: 'Bancada “São Gabriel”, 10 €/m²', quantity: 2.75, unit_price: 640}], {discount: 500, notes: 'Prazo: 30 dias.\r\nMateriais inclusos.'}));
  same(file.said.map(spaces), [
    'Proposta 0012', 'Emitida em 24/12/2026', 'Válida até 08/01/2027', 'Oficina Exemplo', 'Oficina Exemplo Ltda.', 'CNPJ 11.222.333/0001-81', 'Rua das Acácias, 123', 'Centro, São Paulo - SP, CEP 01000-000',
    '(11) 4000-0000 · WhatsApp (11) 90000-0000', 'contato@example.com · example.com', 'Reforma da cozinha', 'Cliente', 'João & Cia.', 'CPF 529.982.247-25 · Guarulhos', '(11) 91234-5678',
    'Descrição', 'Quantidade', 'Valor unitário', 'Total', 'Armário (2 portas) \\ MDF', '2', 'R$ 3.450,50', 'R$ 6.901,00', 'Bancada “São Gabriel”, 10 €/m²', '2,75', 'R$ 640,00', 'R$ 1.760,00',
    'Subtotal', 'R$ 8.661,00', 'Desconto', '–R$ 500,00', 'Total', 'R$ 8.161,00', 'Observações', 'Prazo: 30 dias.', 'Materiais inclusos.', 'Proposta 0012 · Oficina Exemplo', 'Página 1 de 1',
  ]);
  same([file.title, file.author, file.lost], ['Proposta 0012 - Reforma da cozinha', 'Oficina Exemplo', false]);
  tidy(file, 'the plain one');
}

// 2. What is not there does not leave a label, a comma or an empty line behind.
{
  const bare = open(make([{description: 'Serviço', quantity: 1, unit_price: 100}], {valid_until: null, notes: '  '}, {
    company: {name: 'Ana', legal_name: 'ANA', whatsapp: '  ', address_city: 'Olinda', address_complement: ' '}, customer: {name: 'Beto', document: ' ', email: '', phone: null, city: null},
  }));
  same(bare.said.map(spaces), ['Proposta 0012', 'Emitida em 24/12/2026', 'Ana', 'Olinda', 'Reforma da cozinha', 'Cliente', 'Beto', 'Descrição', 'Quantidade', 'Valor unitário', 'Total', 'Serviço', '1', 'R$ 100,00', 'R$ 100,00', 'Total', 'R$ 100,00', 'Proposta 0012 · Ana', 'Página 1 de 1']);
  tidy(bare, 'the bare one');
  const one = {description: 'Serviço', quantity: 1, unit_price: 100};
  const phones = (phone, whatsapp) => open(make([one], {}, {company: {name: 'Ana', phone, whatsapp}})).said[4];
  same([phones('(11) 90000-0000', '+55 11 90000-0000'), phones(null, '11900000000'), phones('4000', '4001')], ['(11) 90000-0000 (telefone e WhatsApp)', 'WhatsApp 11900000000', '4000 · WhatsApp 4001']);
  same(['52998224725', '11.222.333/0001-81', '12.ABC.345/01DE-35 '].map(namedTaxId), ['CPF 529.982.247-25', 'CNPJ 11.222.333/0001-81', 'CPF/CNPJ 12.ABC.345/01DE-35']);
}

// 3. Of any size: every item is there once, in order, and nothing is cut or covered.
const wordy = 'serviço de instalação com material e acabamento incluídos ';
for (const count of [1, 2, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 40, 90, 300]) {
  for (const [shape, length] of [['short', () => 0], ['mixed', index => index % 5], ['long', index => 6 + (index % 3)]]) {
    for (const [notes, discount] of [[null, 0], ['Uma linha.', 10], [`${'Condição geral. '.repeat(30)}\n`.repeat(12), 0]]) {
      const items = Array.from({length: count}, (_, index) => ({description: `N${index + 1}. ${wordy.repeat(length(index))}fim`, quantity: index + 1, unit_price: 100}));
      const file = open(make(items, {notes, discount}));
      const what = `${count} ${shape} items, notes of ${notes?.length ?? 0}`;
      tidy(file, what);
      const words = file.said.join(' ');
      same(words.match(/N\d+\./g), items.map((_, index) => `N${index + 1}.`), what);
      same(words.match(/\bfim\b/g).length, count, what);
      same([words.match(/Subtotal/g)?.length ?? 0, words.match(/Condição geral\./g)?.length ?? 0], [discount ? 1 : 0, notes?.startsWith('Condição') ? 360 : 0], what);
      for (const {texts} of file.pages) if (texts.some(({said}) => /^N\d+\./.test(said))) right(texts.some(({said}) => said === 'Quantidade'), `${what}: a page of items without the names of the columns`);
    }
  }
}

// The rows as they are read add up to the total, whatever the fractions of a cent in them. A row without them is exact.
{
  const cents = text => Number(text.replace(/\D/g, ''));
  const sizes = [[1.5, 33.33], [1.5, 33.33], [0.333, 10], [2, 7.77], [2.755, 19.9], [0.001, 0.01], [12.345, 6.78]];
  for (let count = 1; count <= 60; count++) {
    const items = Array.from({length: count}, (_, index) => sizes[(index * index + count) % sizes.length]).map(([quantity, unit_price], index) => ({description: `N${index}`, quantity, unit_price}));
    const data = make(items, {discount: count % 2 ? 0 : 0.01});
    const texts = open(data).said, rows = items.map((_, index) => cents(texts[texts.indexOf(`N${index}`) + 3]));
    same(rows.reduce((sum, row) => sum + row, 0), Math.round(data.proposal.subtotal * 100), `${count} rows`);
    items.forEach(({quantity, unit_price}, index) => right(Math.abs(rows[index] - quantity * unit_price * 100) < 1 - 1e-6 || Number.isInteger(quantity) && rows[index] === Math.round(quantity * unit_price * 100), `row ${index} of ${count}`));
  }
}

// 4. The extremes: the greatest amounts, a word without spaces, an item taller than a page, a title and names of many lines.
{
  const most = open(make([{description: 'ß'.repeat(4000), quantity: 999999999.999, unit_price: 100.55}, {description: `${wordy.repeat(90)}FIM`, quantity: 1, unit_price: 999999999999.99}], {title: 'Título bem comprido '.repeat(20), notes: 'https://example.com/'.repeat(60), subtotal: 999999999999.99, discount: 111111111111.11, total: 888888888888.88}, {
    company: {...company, name: 'Empresa de nome comprido '.repeat(8), website: 'w'.repeat(300)}, customer: {...customer, name: 'N'.repeat(250), city: 'Cidade '.repeat(40)},
  }));
  tidy(most, 'the extremes');
  right(most.pages.length >= 3);
  const all = most.said.join(' ');
  same([all.match(/ß/g).length, /FIM/.test(all)], [4000, true]);
}

// 5. Letters and symbols. The file has the ones of Windows-1252, and what it cannot say is told.
const said = {
  'ação ÀÉÎÕÜ ç ñ ª º ° ² ½ × ÷ £ € — … • ™ “a” ‘b’': null, 'a\u0301gua': 'água', '−5 ≤ 6 → 7 ≥': '–5 <= 6 -> 7 >=', 'ok ✓ ✅': 'ok • •', 'tab\taqui\u2009e\u3000ali': 'tab aqui e ali',
  'o\u00adculto\u200b\u200d\ufeff': 'oculto', 'ﬁm ① ｗ ō ⅓': 'fim 1 w o 1/3', '1⅝ 2⅓ 1½ 1 ⅝': '1 5/8 2 1/3 1½ 1 5/8', '10⁵ 10¹⁵ 10⁻³ m² x⁴': '10^5 10^15 10^–3 m² x^4',
  '1⁵⁄₁₆ ¹⁵⁄₁₆ 1⁵/₈': '1 5/16 15/16 1 5/8', '⁶⁰Co nota ²⁰ 10²⁰ m³': '60Co nota 20 10^20 m³', '1⁰ andar, 25⁰C, 25⁰ C, n⁰ 12, 1⁰ Cliente': '1º andar, 25°C, 25° C, nº 12, 1º Cliente', 'a\r\nb\rc': 'a\nb\nc',
};
for (const [text, expected] of Object.entries(said)) same(printable(text), {text: expected ?? text, lost: false});
for (const [text, expected] of Object.entries({'Obra 👷🏽‍♂️ ok': 'Obra  ok', 'Łódź': '?ódz', '東京 2': '?? 2', '🇧🇷': ''})) same(printable(text), {text: expected, lost: true});
{
  const file = open(make([{description: 'Obra 👷 pronta', quantity: 1, unit_price: 1}], {title: 'Łódź 👷'}));
  same([file.lost, file.said.includes('Obra pronta'), file.title], [true, true, 'Proposta 0012 - Łódź 👷']);
}
same(wrapText('um dois  três\n\nquatro', textWidth('um dois', 10), 10), ['um dois', 'três', '', 'quatro']);
right(wrapText('a'.repeat(100), 50, 10).every(line => textWidth(line, 10) <= 50));

// 6. The logo keeps its shape inside its place, and the file has it as it came.
for (const [width, height] of [[1000, 200], [200, 1000], [40, 40], [1000, 1]]) {
  const jpeg = Uint8Array.from({length: 3000}, (_, index) => index * 7);
  const file = open(make([{description: 'Serviço', quantity: 1, unit_price: 100}], {}, {logo: {jpeg, width, height}}));
  const [[w, h, x, y]] = file.pages[0].pictures;
  right(w <= 170.01 && h <= 52.01 && (Math.abs(w - 170) < 0.01 || Math.abs(h - 52) < 0.01) && Math.abs(w / h / (width / height) - 1) < 0.05, `${width}×${height}: ${w}×${h}`);
  same([x, Math.round(PAGE.height - y - h)], [48, 48]);
  right(file.objects.slice(1).some(({head, stream}) => head.includes(`/Width ${width} /Height ${height}`) && Buffer.from(stream, 'latin1').equals(Buffer.from(jpeg))));
  right(file.pages[0].texts.find(({said}) => said === 'Oficina Exemplo').y > 48 + h);
  tidy(file, 'with a logo');
}

// 7. The Pix that pays the total: the QR Code and the code to copy say the same, and stay together in one page.
for (const [key, named] of [['11222333000181', 'CNPJ 11.222.333/0001-81'], [`${'a'.repeat(65)}@empresa.com`, null], ['123e4567-e12b-12d1-a456-426655440000', null]]) {
  for (let count = 1; count <= 40; count++) {
    const data = make(Array.from({length: count}, (_, index) => ({description: `N${index}`, quantity: 1, unit_price: 100})), {notes: count % 3 ? 'Uma linha.' : null});
    const code = pixCode({key, name: company.name, city: company.address_city, cents: data.proposal.total * 100});
    const file = open({...data, pix: {key, code}}), what = `${count} items and Pix to ${key}`;
    tidy(file, what);
    const at = file.pages.findIndex(({codes}) => codes.length), {codes, texts} = file.pages[at];
    same([codes.length, codes[0].said, at], [1, code, file.pages.length - 1], what);
    right(codes[0].end - codes[0].x > 99 && codes[0].quiet > 4, what);
    same([texts.filter(({said}) => said === code).length, texts.some(({said}) => said === 'Pague com Pix')], [1, true], what);
    same(readPix(code), {key, amount: `${count * 100}.00`, name: 'Oficina Exemplo', city: 'Sao Paulo'});
    const words = texts.map(({said}) => spaces(said)).join(' ');
    right(words.includes(`Valor: ${spaces(data.proposal.total.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'}))}`) && (!named || words.includes(`Chave: ${named}`)), what);
  }
}
same(open(make([{description: 'Serviço', quantity: 1, unit_price: 100}], {}, {pix: null})).said.some(one => /pix/i.test(one)), false);

// 8. A proposal in part does not become a document, and the name of the file says which one it is.
const items = [{quantity: '0.333', unit_price: '10.00'}, {quantity: '0.333', unit_price: '10.00'}, {quantity: '0.333', unit_price: '10.00'}];
same([['9.99', '0', '9.99'], ['9.99', '0.99', '9.00'], ['9.98', '0', '9.98'], ['9.99', '0.99', '9.99']].map(([subtotal, discount, total]) => addsUp({subtotal, discount, total}, items)), [true, true, false, false]);
same(addsUp({subtotal: 0, discount: 0, total: 0}, []), false);
same([[7, 'Reforma: sala/área nº 2'], [12345, '東京'], [1, 'a '.repeat(60)]].map(([proposal_number, title]) => proposalFileName({proposal_number, title})), ['proposta-0007-reforma-sala-area-n-2.pdf', 'proposta-12345.pdf', `proposta-0001-${'a-'.repeat(30).slice(0, -1)}.pdf`]);

console.log(JSON.stringify({checks, passed: true}));
