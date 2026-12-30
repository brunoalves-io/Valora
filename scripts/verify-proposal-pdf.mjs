// JavaScript · the PDF of a proposal, from the button to the file, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, createDatabase } from './local-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-proposal-pdf-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'proposal-pdf-fixture-key';
const port = 4185, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const ana = '11111111-1111-4111-8111-111111111111', vera = '22222222-2222-4222-8222-222222222222';
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names);
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values) => (await as(ana, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email) values ($1, 'ana@example.invalid'), ($2, 'vera@example.invalid')`, [ana, vera]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  await query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'viewer')`, [company_id, vera]);
  const logoAddress = 'https://valora-ui-test.invalid/storage/v1/object/public/company-branding/logo?v=1';
  await act(`update companies set legal_name = 'Oficina de Teste Ltda.', tax_id = '11.222.333/0001-81', phone = '(11) 4000-0000', address_street = 'Rua das Acácias', address_number = '123', address_city = 'São Paulo', address_state = 'SP', logo_url = $2 where id = $1`, [company_id, logoAddress]);
  const add = async (table, values) => {
    const data = {company_id, ...values}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const customer_id = await add('business_partners', {name: 'João & Cia.', kind: 'customer', document: '52998224725', city: 'Guarulhos', notes: 'Paga sempre atrasado'});
  const propose = async (title, items, more) => {
    const id = await add('proposals', {customer_id, title, issue_date: '2026-12-24', valid_until: '2099-01-08', ...more});
    for (const [index, [description, quantity, unit_price]] of items.entries()) await add('proposal_items', {proposal_id: id, description, quantity, unit_price, sort_order: index});
    return id;
  };
  const kitchen = await propose('Reforma da cozinha', [['Armário (2 portas)', 2, 3450.5], ['Bancada', 2.75, 640]], {status: 'sent', notes: 'Prazo de 30 dias.'});
  await act('update proposals set discount = 500, total = subtotal - 500 where id = $1', [kitchen]);
  await propose('Pintura', [['Parede 👷', 1, 100]], {status: 'approved'});
  await propose('Sem itens', []);
  const gone = await propose('Muro', [['Muro', 1, 100]]);

  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const answer = await createApi(database, unknown);
  let broken = () => undefined, logo;

  /** A window of the app, of this person. */
  async function enter(person) {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'America/Sao_Paulo', acceptDownloads: true});
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const reply = () => pathname.startsWith('/storage/') ? logo() : answer(request, person);
      const given = await broken({method: request.method(), name: pathname.split('/').pop()}, reply) ?? await reply();
      await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'pessoa@example.invalid', app_metadata: {}, user_metadata: {full_name: 'Pessoa de teste'}, created_at: '2026-01-01T00:00:00Z'}}));
    }, person);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    const files = [];
    page.on('download', file => files.push(file));
    await page.goto(address);
    await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: /^Propostas/}).click();
    await page.getByRole('row').filter({hasText: 'Pintura'}).waitFor();
    return {page, context, files, pdf: title => page.getByRole('button', {name: new RegExp(`^PDF de ${title}, #\\d{4}$`)})};
  }

  /** A picture as the storage gives it, painted by the browser: on nothing, or on a color. */
  const painter = await (await browser.newContext()).newPage();
  const paint = async (width, height, color, [x, y, w, h], type = 'image/png') => {
    const data = await painter.evaluate(([width, height, color, area, type]) => {
      const canvas = Object.assign(document.createElement('canvas'), {width, height}), context = canvas.getContext('2d');
      context.fillStyle = color;
      context.fillRect(...area);
      return canvas.toDataURL(type).split(',')[1];
    }, [width, height, color, [x, y, w, h], type]);
    return async () => ({status: 200, contentType: type, headers: {'access-control-allow-origin': '*'}, body: Buffer.from(data, 'base64')});
  };
  const green = await paint(1600, 800, '#0a7a4b', [400, 300, 800, 200]);
  logo = green;

  const {page, files, pdf} = await enter(ana);
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `proposta-${name}.png`)}); };
  const alert = text => page.getByRole('alert').filter({hasText: text}).waitFor();
  const caution = text => page.locator('.notice--warning').filter({hasText: text}).waitFor();
  const quiet = async () => assert.equal(await page.locator('.notice').count(), 0);
  /** What the button gives: the name of the file, its words and its picture. */
  async function take(button, of = page) {
    const [file] = await Promise.all([of.waitForEvent('download'), button.click()]);
    const raw = (await fs.readFile(await file.path())).toString('latin1');
    if (process.env.VALORA_QA_SHOTS) await file.saveAs(path.join(process.env.VALORA_QA_SHOTS, file.suggestedFilename()));
    await of.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    const words = [...raw.matchAll(/ Td \((.*)\) Tj ET$/gm)].map(([, text]) => new TextDecoder('windows-1252').decode(Buffer.from(text.replace(/\\([\\()])/g, '$1'), 'latin1')).replaceAll('\u00a0', ' '));
    const picture = /\/Width (\d+) \/Height (\d+) .*\/Length (\d+) >>\nstream\n/.exec(raw);
    return {name: file.suggestedFilename(), raw, words, size: picture && [Number(picture[1]), Number(picture[2])], jpeg: picture && raw.slice(picture.index + picture[0].length).slice(0, Number(picture[3]))};
  }

  // 1. The whole of it, with the logo without its empty border.
  const first = await take(pdf('Reforma da cozinha'));
  assert.equal(first.name, 'proposta-0001-reforma-da-cozinha.pdf');
  assert.deepEqual(first.words, [
    'Proposta 0001', 'Emitida em 24/12/2026', 'Válida até 08/01/2099', 'Oficina de teste', 'Oficina de Teste Ltda.', 'CNPJ 11.222.333/0001-81', 'Rua das Acácias, 123', 'São Paulo - SP', '(11) 4000-0000',
    'Reforma da cozinha', 'Cliente', 'João & Cia.', 'CPF 529.982.247-25 · Guarulhos', 'Descrição', 'Quantidade', 'Valor unitário', 'Total', 'Armário (2 portas)', '2', 'R$ 3.450,50', 'R$ 6.901,00', 'Bancada', '2,75', 'R$ 640,00', 'R$ 1.760,00',
    'Subtotal', 'R$ 8.661,00', 'Desconto', '–R$ 500,00', 'Total', 'R$ 8.161,00', 'Observações', 'Prazo de 30 dias.', 'Proposta 0001 · Oficina de teste', 'Página 1 de 1',
  ]);
  const [width, height] = first.size;
  assert.ok(Math.abs(width - 805) < 6 && Math.abs(height - 205) < 6, `logo of ${first.size}`);
  const seen = await painter.evaluate(async data => {
    const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
    const canvas = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height}), context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [image.width, image.height, ...context.getImageData(image.width / 2, image.height / 2, 1, 1).data];
  }, Buffer.from(first.jpeg, 'latin1').toString('base64'));
  assert.ok(seen[0] === width && Math.abs(seen[2] - 10) < 6 && Math.abs(seen[3] - 122) < 6 && Math.abs(seen[4] - 75) < 6, `picture: ${seen}`);
  await quiet();
  assert.ok(!first.raw.includes('atrasado'));
  passed('o arquivo tem os dados da empresa, do cliente, os itens, o desconto, o total e a logo, e não a anotação sobre o cliente');

  // 2. What is saved now, and not what the list read before.
  await act(`update proposals set title = 'Reforma da copa', discount = 0, total = subtotal where id = $1`, [kitchen]);
  await act(`update companies set logo_url = null where id = $1`, [company_id]);
  const second = await take(pdf('Reforma da cozinha'));
  assert.deepEqual([second.name, second.words.includes('Reforma da copa'), second.words.includes('Desconto'), second.size], ['proposta-0001-reforma-da-copa.pdf', true, false, null]);
  await quiet();
  await act(`update companies set logo_url = $2 where id = $1`, [company_id, logoAddress]);
  passed('vale o que está salvo na hora, também o que outro computador mudou');

  // 3. The logo that cannot be read, or that would not show, does not stop the file, and the person is told.
  logo = async () => ({status: 404, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: '{}'});
  assert.equal((await take(pdf('Reforma da cozinha'))).size, null);
  await caution('Proposta #0001: o PDF saiu sem a logo da empresa, que não pôde ser lida.');
  logo = await paint(300, 100, '#fff', [10, 10, 200, 50]);
  assert.equal((await take(pdf('Reforma da cozinha'))).size, null);
  await caution('Proposta #0001: o PDF saiu sem a logo da empresa, que é branca');
  await take(pdf('Pintura'));
  await caution('Propostas #0001 e #0002: o PDF saiu sem a logo da empresa, que é branca e não apareceria no papel. Proposta #0002: o PDF não tem emojis');
  await shot('aviso');
  logo = await paint(100, 300, '#123', [0, 0, 100, 300], 'image/webp');
  const third = await take(pdf('Pintura'));
  assert.deepEqual([third.size, third.words.includes('Parede')], [[100, 300], true]);
  logo = green;
  await take(pdf('Reforma da cozinha')); // the other one does not take the warning of the first away
  assert.equal(await page.locator('.notice').innerText(), 'Proposta #0002: o PDF não tem emojis nem letras de outros alfabetos. Confira o texto antes de enviar.');
  passed('sem a logo, ou com um emoji no texto, o arquivo sai e a tela avisa');

  // 4. Nothing that is in part, gone or only typed goes to the customer.
  const before = files.length;
  await pdf('Sem itens').click();
  await alert(/não somam o total dela\..*Confira em Editar e tente de novo\.$/);
  await page.setViewportSize({width: 1280, height: 420}); // the refusal stays in sight, and not the older warning
  await page.getByRole('row').last().scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 2000);
  await page.waitForFunction(() => scrollY > 0 && document.querySelector('.notice--warning').getBoundingClientRect().bottom < 0);
  await page.getByRole('alert').filter({hasText: 'não somam'}).evaluate(notice => { const {top, bottom} = notice.getBoundingClientRect(); if (top < 0 || bottom > innerHeight) throw new Error(`refusal out of sight: ${top} to ${bottom}`); });
  await shot('recusa');
  await page.setViewportSize({width: 1280, height: 800});
  await page.locator('.notice--warning').getByRole('button').click();
  await act('delete from proposals where id = $1', [gone]);
  await pdf('Muro').click();
  await alert('Esta proposta não foi encontrada: ela foi excluída');
  await page.getByRole('row').filter({hasText: 'Muro'}).waitFor({state: 'detached'});
  const row = page.getByRole('row').filter({hasText: 'Reforma da copa'});
  await row.getByRole('button', {name: 'Editar'}).click();
  const form = page.locator('form.form-panel');
  await form.getByLabel('Título').fill('Outra');
  await form.getByText('O cliente lê isto no PDF da proposta.').waitFor();
  await pdf('Reforma da copa').click();
  await alert('Salve ou cancele a edição desta proposta antes de gerar o PDF.');
  await form.getByRole('button', {name: 'Cancelar'}).click();
  for (const [name, how] of [['proposal_items', 'lost'], ['proposals', 'lost'], ['companies', 'lost'], ['business_partners', 'lost']]) {
    broken = ({name: asked}) => asked === name ? how : undefined;
    await pdf('Reforma da copa').click();
    await alert('Não foi possível falar com o servidor.');
    await page.getByRole('button', {name: 'Fechar aviso'}).click();
  }
  broken = () => undefined;
  assert.equal(files.length, before);
  passed('proposta incompleta, excluída, com edição por salvar ou que não pôde ser lida: nenhum arquivo, e a tela diz por quê');

  // 5. Slow, it shows that it is working, in its place, and a second press does not make two files.
  const {promise, resolve} = Promise.withResolvers();
  logo = async () => (await promise, green());
  const places = () => row.locator('.record-actions > button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().x));
  const still = await places();
  await pdf('Reforma da copa').click();
  await page.locator('[aria-busy="true"]').waitFor();
  assert.deepEqual(await places(), still);
  await shot('esperando');
  await page.emulateMedia({forcedColors: 'active'});
  const {word, wheel, ground} = await pdf('Reforma da copa').evaluate(button => {
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), {style: 'color: ButtonFace'}));
    const found = {word: getComputedStyle(button).color, wheel: getComputedStyle(button, '::before').color, ground: getComputedStyle(probe).color};
    probe.remove();
    return found;
  });
  assert.ok(word === ground && wheel !== ground, `contrast theme: ${word}, ${wheel}, ${ground}`);
  await page.emulateMedia({forcedColors: null});
  await page.waitForTimeout(700);
  await pdf('Reforma da copa').click();
  await row.getByRole('button', {name: 'Aprovar'}).click(); // the others go on answering
  await page.getByRole('row').filter({hasText: 'Reforma da copa'}).getByText('Aprovada').waitFor(); // the list was read again
  const [slow] = await Promise.all([page.waitForEvent('download'), resolve()]);
  assert.equal(slow.suggestedFilename(), 'proposta-0001-reforma-da-copa.pdf');
  await page.waitForTimeout(500);
  assert.equal(files.length, before + 1);
  logo = green;
  passed('com o servidor lento, a roda aparece no lugar da palavra, nada muda de lugar e sai um arquivo só');

  // 6. Billed, it can no longer change, but still goes to the customer. In every width the row fits.
  await page.reload();
  await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: /^Propostas/}).click();
  const renamed = page.getByRole('row').filter({hasText: 'Reforma da copa'});
  await renamed.waitFor();
  for (const [name, size] of [['larga', [1536, 860]], ['comum', [1280, 800]], ['minima', [1000, 680]]]) {
    await page.setViewportSize({width: size[0], height: size[1]});
    await shot(name);
    const cut = await page.evaluate(() => { const box = document.querySelector('.table-scroll'); return box.scrollWidth - box.clientWidth; });
    assert.ok(size[0] < 1280 || cut <= 0, `${name}: ${cut} px cut`);
  }
  await page.setViewportSize({width: 1280, height: 800});
  await renamed.getByRole('button', {name: 'Gerar conta a receber'}).click();
  await renamed.getByText('Conta a receber gerada').waitFor();
  assert.deepEqual(await renamed.locator('.record-actions > button').allInnerTexts(), ['PDF']);
  assert.equal((await take(pdf('Reforma da copa'))).name, 'proposta-0001-reforma-da-copa.pdf');
  await query('alter table proposals disable trigger user');
  await query('update proposals set subtotal = subtotal + 1, total = total + 1 where id = $1', [kitchen]);
  await query('alter table proposals enable trigger user');
  await pdf('Reforma da copa').click();
  await alert('Ela já virou conta a receber e não pode mais ser alterada.');
  passed('a proposta que já virou conta a receber também sai em PDF, e a linha cabe na janela');

  // 7. Who only consults the company can take it too, and nothing else.
  const visitor = await enter(vera);
  const buttons = visitor.page.getByRole('row').filter({hasText: 'Pintura'}).getByRole('button');
  assert.deepEqual(await buttons.allInnerTexts().then(async () => (await buttons.evaluateAll(all => all.filter(button => button.checkVisibility()).map(button => button.innerText)))), ['PDF']);
  assert.equal((await take(visitor.pdf('Pintura'), visitor.page)).name, 'proposta-0002-pintura.pdf');
  logo = async () => ({status: 404, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: '{}'});
  await take(visitor.pdf('Pintura'), visitor.page);
  await visitor.page.locator('.notice--warning').filter({hasText: 'Tente de novo ou fale com quem administra a empresa.'}).waitFor();
  await visitor.pdf('Sem itens').click();
  await visitor.page.getByRole('alert').filter({hasText: 'Peça a quem edita as propostas para conferir.'}).waitFor();
  passed('o Visualizador também baixa o PDF, e só isso');

  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  console.log(JSON.stringify({ok: true, results}, null, 2));
} catch (error) {
  console.error(JSON.stringify({results}, null, 2));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
  await fs.rm(artifacts, {recursive: true, force: true});
}
