// JavaScript · the Pix keys, the code that charges, its QR Code and the message with it · Windows/Node · existing Vite
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readPix, readQr} from './qr-reader.mjs';
const {runnerImport} = await import('vite');
const load = async name => (await runnerImport(fileURLToPath(new URL(`../src/lib/${name}.ts`, import.meta.url)), {configFile: false, logLevel: 'error'})).module;
const [{namedPixKey, pixCode, pixKeyFrom, pixKindOf, writtenPixKey}, {qrCode, runs}, {chargeMessage, whatsAppLink, whatsAppNumber, writtenWhatsApp}] = await Promise.all(['pix', 'qrCode', 'whatsapp'].map(load));

let checks = 0;
const same = (...sides) => { assert.deepEqual(...sides); checks += 1; };

// 1. Each kind of key, as people type it, becomes what the bank knows.
const random = '123e4567-e12b-12d1-a456-426655440000';
for (const [kind, typed, key, written] of [
  ['cpf', ' 529.982.247-25 ', '52998224725', '529.982.247-25'],
  ['cnpj', '11.222.333/0001-81', '11222333000181', '11.222.333/0001-81'],
  ['cnpj', '12.abc.345/01de-35', '12ABC34501DE35', '12.ABC.345/01DE-35'], // the example of the Receita Federal for the CNPJ with letters
  ['phone', '(11) 98765-4321', '+5511987654321', '(11) 98765-4321'],
  ['phone', '+55 11 98765 4321', '+5511987654321', '(11) 98765-4321'],
  ['phone', '5511987654321', '+5511987654321', '(11) 98765-4321'],
  ['phone', '011 98765-4321', '+5511987654321', '(11) 98765-4321'],
  ['phone', '55 98765-4321', '+5555987654321', '(55) 98765-4321'], // 55 is an area too
  ['email', ' Financeiro+Pix@Empresa.com.br ', 'financeiro+pix@empresa.com.br', 'financeiro+pix@empresa.com.br'],
  ['random', random.toUpperCase(), random, random],
  ['random', random.replaceAll('-', ''), random, random],
]) {
  same([pixKeyFrom(kind, typed), pixKindOf(key), writtenPixKey(key)], [key, kind, written], typed);
  same(pixKeyFrom(kind, written), key); // what the form shows can be saved again
}
for (const [kind, ...wrong] of [
  ['cpf', '', '529.982.247-26', '111.111.111-11', '5299822472', '11222333000181', '52998224725 1'],
  ['cnpj', '11.222.333/0001-82', '00.000.000/0000-00', '52998224725', '12ABC34501DE36', '1122233300018A'],
  ['phone', '(11) 8765-4321', '(01) 98765-4321', '98765-4321', '+1 11 98765-4321', 'a@b.co', '(11) 98765-43210', '52998224725'],
  ['email', 'empresa.com.br', 'a@empresa', 'a b@empresa.com', 'joão@empresa.com', `${'a'.repeat(67)}@empresa.com`, 'a@b@c.com'],
  ['random', '123e4567-e12b-12d1-a456-42665544000', 'g23e4567-e12b-12d1-a456-426655440000', '52998224725'],
]) for (const typed of wrong) same(pixKeyFrom(kind, typed), null, `${kind}: ${typed}`);
same([namedPixKey('+5511987654321'), namedPixKey('11222333000181')], ['Celular (11) 98765-4321', 'CNPJ 11.222.333/0001-81']);

// 2. The code, by the example of the manual of the Banco Central (2.6.3), which has no amount. With one, only it and the end change.
const example = `00020126580014br.gov.bcb.pix0136${random}5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D`;
const code = (more = {}) => pixCode({key: random, name: 'Fulano de Tal', city: 'BRASILIA', cents: 123456, ...more});
same(code().slice(0, -4), example.replace('5802BR', '54071234.565802BR').slice(0, -4));
readPix(code());
const checksum = text => { let sum = 0xffff; for (const char of text) { sum ^= char.charCodeAt(0) << 8; for (let bit = 0; bit < 8; bit++) sum = ((sum << 1) ^ (sum & 0x8000 ? 0x1021 : 0)) & 0xffff; } return sum.toString(16).toUpperCase().padStart(4, '0'); };
same([checksum(example.slice(0, -4)), checksum(code().slice(0, -4))], ['1D3D', code().slice(-4)]);
for (const [cents, amount] of [[1, '0.01'], [10, '0.10'], [100, '1.00'], [1999, '19.99'], [999999999999, '9999999999.99']]) same(readPix(code({cents})).amount, amount);
same(readPix(code({name: 'Confecções São João & Irmãos Ltda.', city: 'São José do Rio Preto', key: '11222333000181', cents: 5})), {key: '11222333000181', amount: '0.05', name: 'Confeccoes Sao Joao & Irm', city: 'Sao Jose do Rio'});
same(readPix(code({name: '日本 😀', city: null})), {key: random, amount: '1234.56', name: 'Recebedor', city: 'Brasil'});
same(readPix(code({name: 'Loja — “A”\n\tFilial', city: ' '})), {key: random, amount: '1234.56', name: 'Loja A Filial', city: 'Brasil'});

// 3. What a camera reads is what was written, in every size there is, and the longest code of all fits.
const longest = code({key: `${'a'.repeat(65)}@empresa.com`, name: 'Nome de empresa bem comprido', city: 'Cidade bem comprida', cents: 999999999999});
for (const text of [example, code(), longest, 'ação', 'x']) same(readQr(qrCode(text)), text);
const sizes = new Set();
for (let length = 1; length <= 412; length += 1) {
  const text = Array.from({length}, (_, at) => String.fromCharCode(33 + (at * 31 + length * 7) % 90)).join('');
  const squares = qrCode(text);
  sizes.add(squares.length);
  assert.equal(readQr(squares), text, `${length} characters`);
}
same([...sizes], Array.from({length: 15}, (_, version) => 21 + version * 4));
assert.throws(() => qrCode('x'.repeat(413)));
// The same squares as another generator (qrcode-terminal, of npm) made of this text.
same(createHash('sha256').update(qrCode(example).map(row => row.map(Number).join('')).join('')).digest('hex'), '17c7a52a52781358b6047153c8187bba316aaf63e0b07ae4ab98b714b5e74c66');
// Drawn by rows, no square is missing or drawn twice.
{
  const squares = qrCode(example), drawn = squares.map(row => row.map(() => 0));
  for (const {x, y, length} of runs(squares)) for (let at = 0; at < length; at += 1) drawn[y][x + at] += 1;
  same(drawn, squares.map(row => row.map(Number)));
}

// The number of the customer: a free field, so only what is surely a number opens a conversation.
for (const [typed, number, written] of [
  ['(11) 98765-4321', '5511987654321', '(11) 98765-4321'],
  ['+55 (11) 98765-4321', '5511987654321', '(11) 98765-4321'],
  ['0055 11 98765 4321', '5511987654321', '(11) 98765-4321'],
  ['011 98765.4321', '5511987654321', '(11) 98765-4321'],
  ['55 98765-4321', '5555987654321', '(55) 98765-4321'], // 55 is an area too
  ['55 3222-1111', '555532221111', '(55) 3222-1111'],
  ['55 11 3222-1111', '551132221111', '(11) 3222-1111'], // a company answers in a fixed line
  ['(0xx11) 3222-1111', '551132221111', '(11) 3222-1111'],
  ['(11) - 98765-4321', '5511987654321', '(11) 98765-4321'],
  ['(11) 9 - 8765-4321', '5511987654321', '(11) 98765-4321'],
  ['11 987 654 321', '5511987654321', '(11) 98765-4321'],
  ['11 9 8765-4321', '5511987654321', '(11) 98765-4321'],
  ['5511987654321', '5511987654321', '(11) 98765-4321'],
  ['11987654321', '5511987654321', '(11) 98765-4321'],
  ['Tel.: (11) 98765-4321 - João', '5511987654321', '(11) 98765-4321'],
  ['\u202a+55 11 98765\u20114321\u202c', '5511987654321', '(11) 98765-4321'], // as other programs copy it
  ['+55 (0) 11 98765-4321', '5511987654321', '(11) 98765-4321'],
  ['Tel: +351 912 345 678', '351912345678', '+351912345678'],
  ['+44 (0)20 7946 0958', '442079460958', '+442079460958'],
  ['+351 912 345 678', '351912345678', '+351912345678'],
  ['+1 (919) 555-1234', '19195551234', '+19195551234'],
  ['00351 912 345 678', '351912345678', '+351912345678'],
]) same([whatsAppNumber(typed), writtenWhatsApp(number)], [number, written], typed);
for (const typed of [null, undefined, '', '—', '98765-4321', '3222-1111', '0800 123 4567', '(10) 98765-4321', '(11) 1234-5678', '(11) 98765-4321 / (11) 3222-1111', '(11) 3222-1111 ramal 23', '+11 98765-4321', '+34 912 345 678', '+55 98765-4321', '+0 123 456 789', '11.222.333/0001-81',
  // Digits that are not of the number would make the one of somebody else.
  '3222-1111 ramal 23', '3222-1111/12', '98765-4321 r 2', '(55) 3222-1111 ramal 23', '(55) 98765-4321 r 1', '3222-1111 (11)', '8765-4321 (11)', '+351 912 345 678 ramal 3', '+55 11 3222-1111 / 22',
  '(11) 98765-432', '(11) 9876-4321', '1198765432', '(00) 98765-4321', '(00) 3222-1111', 'Tel: +51 987 654 321', '\u202a+34 912 345 678', '011.322.211-11', '119.876.543-21',
  '5532-3111/3112', '5532-3111 / 3112', '5532-3111 - 3112', '5581-3400 e 3401', '5531-3400 r 2210', '5532-3111, 3112', '3222-1111 23', '9876-5432 10',
  '00 98765-4321', '0098765-4321', '( 00 ) 98765-4321', '00 3222-1111', '+47 8765-4321', '+65 8765-4321', '+11 98765-432', '0011 8765-4321',
  '11 8765-4321', '1987654321', '551987654321', '+551987654321', '+1 919 555-1234 - 22', '+351 912 345 678 (23)', '+5 11 98765-4321', '+61 467 3593', '55854208 - 3112', `${'+ '.repeat(5000)}1`]) {
  same(whatsAppNumber(typed), null, String(typed));
}

// The message: what, how much, until when; and no code, that goes alone after it.
const bill = {company: ' Oficina São João ', description: 'Mensalidade & “extras” 100% #1', amount: 'R$\u00a01.234,56', dueDate: '2026-12-10'};
const pay = 'Para pagar com Pix, copie o código da próxima mensagem e cole em “Pix copia e cola”, no aplicativo do seu banco.';
same(chargeMessage({...bill, today: '2026-12-10'}), `Olá! Esta é uma mensagem de Oficina São João.\n\nSegue a cobrança de “Mensalidade & “extras” 100% #1”.\nValor: *R$ 1.234,56*\nVencimento: 10/12/2026\n\n${pay}`);
same(chargeMessage({...bill, today: '2026-12-11'}), `Olá! Esta é uma mensagem de Oficina São João.\n\nLembramos que “Mensalidade & “extras” 100% #1” venceu em 10/12/2026 e ainda está em aberto.\nValor: *R$ 1.234,56*\n\n${pay}\n\nSe já pagou, desconsidere esta mensagem.`);
const message = chargeMessage({...bill, today: '2026-12-10'});
for (const number of ['5511987654321', null]) {
  const link = new URL(whatsAppLink(number, message));
  same([link.origin, link.pathname, link.searchParams.get('text'), /^[\x21-\x7e]+$/.test(whatsAppLink(number, message))], ['https://wa.me', `/${number ?? ''}`, message, true]);
}

console.log(JSON.stringify({ok: true, checks}));
