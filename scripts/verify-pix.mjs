// JavaScript · the Pix of the company: the key in Configurações, the QR Code in Contas a receber and in the PDF, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, createDatabase } from './local-database.mjs';
import { readPix, readQr } from './qr-reader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-pix-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'pix-fixture-key';
const port = 4187, address = `http://127.0.0.1:${port}`, file = '20261230230000_pix_key.sql';
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const people = {owner: '11111111-1111-4111-8111-111111111111', admin: '22222222-2222-4222-8222-222222222222', member: '33333333-3333-4333-8333-333333333333', viewer: '44444444-4444-4444-8444-444444444444'};
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
const spaces = text => text.replaceAll('\u00a0', ' ');
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names.slice(0, names.indexOf(file)));
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, role = 'owner') => (await as(people[role], tx => tx.query(sql, values))).rows;
  for (const [role, id] of Object.entries(people)) await query('insert into auth.users (id, email) values ($1, $2)', [id, `${role}@example.invalid`]);
  await act(`select create_company_with_owner('Oficina São João')`);
  const [{id: company_id}] = await query('select id from companies');
  for (const role of ['admin', 'member', 'viewer']) await query('insert into company_members (company_id, user_id, role) values ($1, $2, $3)', [company_id, people[role], role]);
  await act(`update companies set tax_id = '11.222.333/0001-81', address_city = 'São Paulo', address_state = 'SP' where id = $1`, [company_id]);
  const [{id: account_id}] = await query('select id from financial_accounts');
  const add = async (table, values) => {
    const data = {company_id, ...values}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const customer_id = await add('business_partners', {name: 'João & Cia.', kind: 'customer'});
  const bill = (description, more) => add('transactions', {type: 'income', description, amount: 1234.56, due_date: '2026-12-10', account_id, ...more});
  const monthly = await bill('Mensalidade de dezembro', {partner_id: customer_id}), visit = await bill('Visita técnica', {amount: 80});
  await bill('Consultoria paga', {status: 'paid', paid_at: '2026-12-10T12:00:00Z'});
  await bill('Aluguel', {type: 'expense'});
  const propose = async (title, more) => {
    const id = await add('proposals', {customer_id, title, issue_date: '2026-12-24', valid_until: '2099-01-08', status: 'sent', ...more});
    await add('proposal_items', {proposal_id: id, description: 'Serviço', quantity: 3, unit_price: 150.5, sort_order: 0});
    return id;
  };
  await propose('Reforma');
  await propose('Vencida', {valid_until: '2026-12-25'});
  await propose('Recusada', {status: 'rejected'});
  await propose('Fechada', {status: 'approved'});

  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  let answer = await createApi(database, unknown), broken = () => undefined;

  async function enter(role) {
    const person = people[role];
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'America/Sao_Paulo', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write']});
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const given = await broken({method: request.method(), name: pathname.split('/').pop()}) ?? await answer(request, person);
      await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'pessoa@example.invalid'}}));
    }, person);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    const go = async (name, seen) => {
      await page.getByRole('button', {name, exact: false}).and(page.locator('nav button, aside button')).first().click();
      await page.getByRole('heading', {level: 1, name: seen}).waitFor();
    };
    return {
      page, dialog: page.getByRole('dialog', {name: 'Cobrar com Pix'}),
      receivables: () => go('Contas a receber', 'Contas a receber'), settings: () => go('Configurações', 'Configurações da empresa'), proposals: () => go('Propostas', 'Propostas'), payables: () => go('Contas a pagar', 'Contas a pagar'),
      charge: description => page.getByRole('button', {name: `Cobrar com Pix: ${description}`}),
    };
  }
  const company = async () => (await query('select * from companies'))[0];
  const {page, dialog, receivables, settings, proposals, payables, charge} = await enter('owner');
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `pix-${name}.png`)}); };
  const saved = async () => { await page.getByRole('button', {name: 'Salvar configurações'}).click(); await page.getByText('Configurações da empresa salvas.').waitFor(); };
  const key = page.getByLabel('Chave Pix'), kind = page.getByLabel('Tipo da chave'), onProposals = page.getByLabel(/Pôr no PDF das propostas/);

  /** What the button of the PDF gives: its words, and what its QR Code says. */
  async function pdf(title) {
    const [given] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: new RegExp(`^PDF de ${title}, #`)}).click()]);
    const raw = (await fs.readFile(await given.path())).toString('latin1');
    if (process.env.VALORA_QA_SHOTS) await given.saveAs(path.join(process.env.VALORA_QA_SHOTS, `pix-${title}.pdf`));
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    const rows = [...raw.matchAll(/(\d+) -(\d+) (\d+) 1 re/g)].map(row => row.slice(1).map(Number));
    if (!rows.length) return assert.ok(!/Pix/.test(raw)), null;
    const drawn = Array.from({length: Math.max(...rows.map(([, y]) => y))}, (_, __, size = Math.max(...rows.map(([, y]) => y))) => Array(size).fill(0));
    for (const [x, y, length] of rows) drawn[y - 1].fill(1, x, x + length);
    const code = readQr(drawn);
    assert.ok(raw.includes(`(${code}) Tj`), 'the code to copy');
    return readPix(code);
  }
  const painter = await (await browser.newContext()).newPage();
  /** What a camera in front of this window reads: from the picture of it, and not from its drawing. */
  async function seen() {
    const picture = (await page.locator('.qr-code').screenshot()).toString('base64');
    const {width, points} = await painter.evaluate(async data => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height}).getContext('2d');
      context.drawImage(image, 0, 0);
      const {data: all} = context.getImageData(0, 0, image.width, image.height);
      return {width: image.width, points: Array.from({length: all.length / 4}, (_, at) => all[at * 4])};
    }, picture);
    for (let version = 1; version <= 15; version++) {
      const size = version * 4 + 17, side = width / (size + 8);
      const squares = Array.from({length: size}, (_, i) => Array.from({length: size}, (_, j) => points[Math.floor((i + 4.5) * side) * width + Math.floor((j + 4.5) * side)] < 128));
      try { return readQr(squares); } catch { /* of another size */ }
    }
    throw new Error('no QR Code in the picture');
  }

  // 1. Before the file is pasted: nothing breaks, and nothing is promised.
  await settings();
  await page.getByLabel('Razão social').fill('Oficina São João Ltda.');
  assert.equal(await key.count(), 0);
  await saved();
  assert.equal((await company()).legal_name, 'Oficina São João Ltda.');
  await receivables();
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('A cobrança por Pix ainda não foi ativada no banco de dados do Valora.').waitFor();
  assert.deepEqual(await dialog.locator('.dialog-actions button').allInnerTexts(), ['Fechar']);
  await page.keyboard.press('Escape');
  await proposals();
  assert.equal(await pdf('Reforma'), null);
  passed('antes do arquivo do banco: Configurações salva, o PDF sai e a cobrança diz que ainda não foi ativada');

  // 2. The file: nothing else changes, it can be pasted again, and only the leader and the administrators write the key.
  const before = await query('select to_jsonb(c) as row, updated_at from companies c'), logs = await query('select count(*) from audit_logs');
  for (let time = 0; time < 2; time++) assert.deepEqual(await migrate([file]), [{resultado: 'Pronto: a empresa pode ter uma chave Pix.'}]);
  assert.deepEqual((await query('select to_jsonb(c) - $1 - $2 as row, updated_at from companies c', ['pix_key', 'pix_on_proposals'])), before);
  assert.deepEqual(await query('select count(*) from audit_logs'), logs);
  answer = await createApi(database, unknown);
  for (const role of Object.keys(people)) {
    const rows = await act(`update companies set pix_key = '52998224725' returning pix_key`, [], role);
    assert.equal(rows.length, ['owner', 'admin'].includes(role) ? 1 : 0, role);
    assert.equal((await act('select pix_key from companies', [], role)).length, 1);
    await query('update companies set pix_key = null');
  }
  const random = '123e4567-e12b-12d1-a456-426655440000';
  for (const good of ['52998224725', '11222333000181', '12ABC34501DE35', '+5511987654321', 'a+b@empresa.com.br', `${'a'.repeat(65)}@empresa.com`, random, null]) await query('update companies set pix_key = $1', [good]);
  for (const bad of ['', ' ', '529.982.247-25', '5511987654321', '+551187654321', 'A@empresa.com', 'a@empresa', `${'a'.repeat(66)}@empresa.com`, random.toUpperCase(), `52998224725\n`, 'a b@c.com', '12abc34501de35']) {
    await assert.rejects(query('update companies set pix_key = $1', [bad]), /companies_pix_key_check/, JSON.stringify(bad));
  }
  passed('arquivo do banco: pode ser colado de novo, não muda nenhum registro, recusa o que não é chave, e só Líder e Administrador a gravam');

  // 3. Without a key, the window says who can register it, and takes there.
  await receivables();
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('Para cobrar por aqui, cadastre a chave Pix da empresa em Configurações.').waitFor();
  await shot('sem-chave');
  await dialog.getByRole('button', {name: 'Abrir Configurações'}).click();
  await page.getByRole('heading', {level: 1, name: 'Configurações da empresa'}).waitFor();
  await kind.waitFor();
  assert.deepEqual([await kind.inputValue(), await key.inputValue(), await onProposals.isDisabled()], ['cnpj', '', true]);

  // 4. The key is looked at before it is saved, and kept as the bank knows it.
  await key.fill('11.222.333/0001-82');
  await page.getByRole('button', {name: 'Salvar configurações'}).click();
  await page.getByText('Confira a chave: ela não é um CNPJ.').waitFor();
  assert.equal(await key.evaluate(field => field === document.activeElement), true);
  await kind.selectOption('phone');
  await key.fill('52998224725');
  await page.getByRole('button', {name: 'Salvar configurações'}).click();
  await page.getByText('Confira a chave: ela não é um celular com DDD.').waitFor();
  assert.equal((await company()).pix_key, null);
  await key.fill('11 98765 4321');
  await saved();
  assert.deepEqual([(await company()).pix_key, await key.inputValue(), await kind.inputValue()], ['+5511987654321', '(11) 98765-4321', 'phone']);
  await kind.selectOption('cnpj');
  await key.fill('11222333000181');
  await key.scrollIntoViewIfNeeded();
  await shot('configuracoes');
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).pix_on_proposals, await key.inputValue()], ['11222333000181', false, '11.222.333/0001-81']);
  // Another computer changes the key: what is saved here without touching it does not put the old one back.
  await act('update companies set pix_key = $1', [random], 'admin');
  await page.getByLabel('Bairro').fill('Centro');
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).address_district], [random, 'Centro']);
  assert.deepEqual([await kind.inputValue(), await key.inputValue()], ['random', random]); // and the screen has it now
  await act(`update companies set pix_key = '11222333000181'`, [], 'admin');
  await onProposals.check();
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).pix_on_proposals, await key.inputValue()], ['11222333000181', true, '11.222.333/0001-81']);
  await act('update companies set pix_on_proposals = false', [], 'admin');
  await kind.selectOption('random');
  await key.fill(random);
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).pix_on_proposals, await onProposals.isChecked()], [random, false, false]);
  // With no key when it was read, the kind alone does not take away the one that came meanwhile.
  await key.fill('');
  await saved();
  await act(`update companies set pix_key = '11222333000181'`, [], 'admin');
  await kind.selectOption('email');
  await saved();
  assert.deepEqual([(await company()).pix_key, await kind.inputValue()], ['11222333000181', 'cnpj']);
  // What is typed while it is being saved stays, and goes the next time.
  const slow = Promise.withResolvers();
  broken = async ({method, name}) => { if (method === 'PATCH' && name === 'companies') await slow.promise; };
  await page.getByLabel('Bairro').fill('Sé');
  await page.getByRole('button', {name: 'Salvar configurações'}).click();
  await page.getByText('Salvando…').waitFor();
  await key.fill('12.ABC.345/01DE-35');
  slow.resolve();
  await page.getByText('Configurações da empresa salvas.').waitFor();
  broken = () => undefined;
  assert.deepEqual([await key.inputValue(), (await company()).pix_key], ['12.ABC.345/01DE-35', '11222333000181']);
  await saved();
  assert.equal((await company()).pix_key, '12ABC34501DE35');
  await key.fill('11222333000181');
  await saved();
  // While it is being saved, the box is marked here and the key is changed in another computer: the next time takes only the box.
  const slower = Promise.withResolvers();
  broken = async ({method, name}) => { if (method === 'PATCH' && name === 'companies') await slower.promise; };
  await page.getByLabel('Bairro').fill('Centro');
  await page.getByRole('button', {name: 'Salvar configurações'}).click();
  await page.getByText('Salvando…').waitFor();
  await onProposals.check();
  await act('update companies set pix_key = $1', [random], 'admin');
  slower.resolve();
  await page.getByText('Configurações da empresa salvas.').waitFor();
  broken = () => undefined;
  assert.deepEqual([await key.inputValue(), await kind.inputValue(), await onProposals.isChecked()], [random, 'random', true]);
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).pix_on_proposals], [random, true]);
  await onProposals.uncheck();
  await saved();
  // The key is saved and only the answer is lost: going back to the one before is sent, and not taken as already there.
  await key.fill('123e4567-e12b-12d1-a456-426655440099');
  broken = async ({method, name}) => { if (method === 'PATCH' && name === 'companies') return await act(`update companies set pix_key = '123e4567-e12b-12d1-a456-426655440099'`, [], 'owner'), 'lost'; };
  await page.getByRole('button', {name: 'Salvar configurações'}).click();
  await page.locator('[role="alert"]').first().waitFor();
  broken = () => undefined;
  await key.fill(random);
  await saved();
  assert.equal((await company()).pix_key, random);
  await kind.selectOption('cnpj');
  await key.fill('11222333000181');
  await saved();
  passed('Configurações: a chave errada é recusada no campo, a certa é guardada como o banco conhece, e salvar outra coisa não desfaz a chave que mudou em outro computador');

  // 5. The bill: what is on the screen is what is copied, in both themes.
  const expected = {key: '11222333000181', amount: '1234.56', name: 'Oficina Sao Joao', city: 'Sao Paulo'};
  await receivables();
  assert.equal(await page.getByRole('button', {name: /^Cobrar com Pix/}).count(), 2); // of the two that are waiting
  await charge('Mensalidade de dezembro').click();
  await dialog.locator('.qr-code').waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Copiar código');
  const code = await dialog.getByLabel('Pix copia e cola').inputValue();
  assert.deepEqual([readPix(code), await seen()], [expected, code]);
  assert.match(spaces(await dialog.innerText()), /“Mensalidade de dezembro”, João & Cia\. · vencimento 10\/12\/2026[\s\S]*R\$ 1\.234,56[\s\S]*CNPJ 11\.222\.333\/0001-81[\s\S]*A baixa não é automática/);
  await shot('cobrar');
  await page.waitForTimeout(800);
  await dialog.getByRole('button', {name: 'Copiar código'}).click();
  await dialog.getByRole('button', {name: 'Código copiado'}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
  await dialog.getByRole('button', {name: 'Copiar código'}).waitFor();
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await dialog.getByRole('button', {name: 'Copiar código'}).click();
  await dialog.getByText('Não foi possível copiar. O código está selecionado: aperte Ctrl+C.').waitFor();
  assert.equal(await dialog.getByLabel('Pix copia e cola').evaluate(field => document.activeElement === field && field.value.slice(field.selectionStart, field.selectionEnd)), code);
  const refusal = await dialog.locator('.notice').evaluate(notice => [notice.getBoundingClientRect().bottom, notice.closest('[role="dialog"]').querySelector('footer').getBoundingClientRect().top]);
  assert.ok(refusal[0] <= refusal[1], `refusal out of sight: ${refusal}`);
  await page.emulateMedia({colorScheme: 'dark'});
  await page.locator('html[data-valora-theme="dark"]').waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[role="dialog"]')).backgroundColor !== 'rgb(255, 255, 255)');
  assert.equal(await seen(), code);
  await shot('cobrar-escuro');
  for (const [name, size] of [['minima', [1000, 680]], ['estreita', [360, 640]]]) {
    await page.setViewportSize({width: size[0], height: size[1]});
    await dialog.locator('.qr-code').scrollIntoViewIfNeeded();
    assert.equal(await seen(), code, name);
    assert.ok(await dialog.evaluate(box => box.scrollWidth <= box.clientWidth), `${name}: cut`);
    await shot(`cobrar-${name}`);
  }
  await page.setViewportSize({width: 1280, height: 800});
  await page.emulateMedia({colorScheme: 'light'});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state: 'detached'});
  assert.equal(await charge('Mensalidade de dezembro').evaluate(button => button === document.activeElement), true);
  await shot('lista');
  assert.ok(await page.evaluate(() => { const box = document.querySelector('.table-scroll'); return box.scrollWidth <= box.clientWidth; }), 'the row does not fit');
  passed('Contas a receber: o QR Code da tela, lido da imagem nos dois temas e em janelas pequenas, é o mesmo código que se copia, com o valor e a chave');

  // 6. It charges what is saved now.
  await act('update transactions set amount = 1000 where id = $1', [monthly], 'admin');
  await charge('Mensalidade de dezembro').click();
  await dialog.locator('.qr-code').waitFor();
  assert.equal(readPix(await seen()).amount, '1000.00');
  await page.keyboard.press('Escape');

  // The message of WhatsApp: to the number that is in the record now, and the code goes alone, copied for the next one.
  await page.evaluate(() => {
    window.opened = []; window.copies = [];
    window.__TAURI_INTERNALS__ = {invoke: async (command, {url}) => { if (window.refuse) throw 'no'; window.opened.push([command, url]); }};
    navigator.clipboard.writeText = async text => { if (window.refuseCopy) throw new Error('no'); window.copies.push(text); };
  });
  const toWhatsApp = dialog.getByRole('button', {name: 'Enviar pelo WhatsApp'});
  const link = async () => { const all = await page.evaluate(() => window.opened.splice(0)); assert.equal(all.length, 1); assert.equal(all[0][0], 'open_external_url'); return new URL(all[0][1]); };
  const inSight = async () => assert.ok(await dialog.locator('.notice').evaluate(notice => notice.getBoundingClientRect().bottom <= notice.closest('[role="dialog"]').querySelector('footer').getBoundingClientRect().top + 1), 'out of sight');
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('Sem telefone no cadastro').waitFor();
  await toWhatsApp.click();
  await dialog.getByText('Escolha o contato e envie a mensagem que já está escrita.').waitFor();
  assert.equal((await link()).pathname, '/');
  await page.keyboard.press('Escape');
  // Changed in another computer after the list was read: the name and the number are of the same customer.
  const [{id: other}] = await act(`insert into business_partners (company_id, name, kind, phone) values ($1, 'Maria Souza', 'customer', '(21) 99888-7766') returning id`, [(await company()).id], 'admin');
  for (const [partner, name, seen] of [[other, 'Maria Souza', '(21) 99888-7766'], [null, null, 'Conta sem cliente']]) {
    await act('update transactions set partner_id = $1 where id = $2', [partner, monthly], 'admin');
    await charge('Mensalidade de dezembro').click();
    await dialog.getByText(seen, {exact: true}).waitFor();
    assert.deepEqual([(await dialog.innerText()).includes('João'), name === null || (await dialog.innerText()).includes(name)], [false, true]);
    await page.keyboard.press('Escape');
  }
  await act('update transactions set partner_id = $1 where id = $2', [customer_id, monthly], 'admin');
  await act(`update business_partners set phone = '(11) 3222-1111 ramal 23' where id = $1`, [customer_id], 'admin');
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('Telefone do cadastro não reconhecido: você escolhe o contato').waitFor();
  await page.keyboard.press('Escape');
  await act(`update business_partners set phone = '(11) 98765-4321' where id = $1`, [customer_id], 'admin');
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('(11) 98765-4321').waitFor();
  await toWhatsApp.dblclick();
  await dialog.getByText('Na mesma conversa, cole o código (Ctrl+V) e envie.').waitFor();
  const {origin, pathname, searchParams} = await link(), text = searchParams.get('text');
  assert.deepEqual([origin, pathname], ['https://wa.me', '/5511987654321']);
  assert.match(text, /^Olá! Esta é uma mensagem de Oficina São João\.\n\nLembramos que “Mensalidade de dezembro” venceu em 10\/12\/2026[\s\S]*Valor: \*R\$ 1\.000,00\*\n/);
  assert.ok(!text.includes('br.gov.bcb.pix'));
  assert.equal(readPix((await page.evaluate(() => window.copies)).at(-1)).amount, '1000.00');
  await inSight();
  await shot('whatsapp');
  for (const [name, size] of [['minima', [1000, 680]], ['estreita', [360, 640]]]) {
    await page.setViewportSize({width: size[0], height: size[1]});
    await page.waitForTimeout(800);
    await toWhatsApp.click();
    await dialog.getByText('Agora, no WhatsApp').waitFor();
    await page.waitForFunction(() => window.opened.length);
    await link();
    await page.waitForTimeout(100);
    await inSight();
    assert.ok(await dialog.evaluate(box => box.scrollWidth <= box.clientWidth), `${name}: cut`);
    await shot(`whatsapp-${name}`);
  }
  await page.setViewportSize({width: 1280, height: 800});
  await page.evaluate(() => { window.refuseCopy = true; });
  await page.waitForTimeout(800);
  await toWhatsApp.click();
  await dialog.getByText('Volte aqui, clique em “Copiar código”, cole na mesma conversa e envie.').waitFor();
  await link();
  await page.evaluate(() => { window.refuse = true; });
  await page.waitForTimeout(800);
  await toWhatsApp.click();
  await dialog.getByText('Não foi possível abrir o WhatsApp no navegador.').waitFor();
  await inSight();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.refuse = window.refuseCopy = false; });
  passed('Enviar pelo WhatsApp: abre uma vez a conversa com o número salvo na hora e a mensagem escrita, deixa o código copiado, e sem telefone, cópia ou navegador diz o que fazer');

  await act(`update transactions set status = 'paid', paid_at = now() where id = $1`, [visit], 'admin');
  await charge('Visita técnica').click();
  await page.getByRole('alert').filter({hasText: '“Visita técnica” não está mais em aberto'}).waitFor();
  assert.deepEqual([await dialog.count(), await page.getByRole('row').filter({hasText: 'Visita técnica'}).count()], [0, 0]);
  broken = ({name}) => name === 'companies' ? 'lost' : undefined;
  await charge('Mensalidade de dezembro').click();
  await dialog.getByText('Não foi possível preparar a cobrança').waitFor();
  broken = () => undefined;
  await dialog.getByRole('button', {name: 'Tentar novamente'}).click();
  await dialog.locator('.qr-code').waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Copiar código');
  await page.keyboard.press('Escape');
  await payables();
  await page.getByRole('row').filter({hasText: 'Aluguel'}).waitFor();
  assert.equal(await page.getByRole('button', {name: /^Cobrar com Pix/}).count(), 0);
  passed('a cobrança usa o valor salvo na hora, avisa quando a conta já foi recebida, tenta de novo sem internet, e não existe em Contas a pagar');

  // 7. In the PDF, only when the company wants it and the proposal can still be paid.
  await proposals();
  assert.equal(await pdf('Reforma'), null);
  await settings();
  await onProposals.check();
  await saved();
  assert.equal((await company()).pix_on_proposals, true);
  await proposals();
  assert.deepEqual(await pdf('Reforma'), {...expected, amount: '451.50'});
  await page.getByRole('button', {name: /^Todas/}).first().click().catch(() => {});
  for (const title of ['Vencida', 'Recusada']) assert.equal(await pdf(title), null, title);
  assert.equal((await pdf('Fechada')).amount, '451.50');
  await page.getByRole('row').filter({hasText: 'Fechada'}).getByRole('button', {name: 'Gerar conta a receber'}).click();
  await page.getByRole('row').filter({hasText: 'Fechada'}).getByText('Conta a receber gerada').waitFor();
  assert.equal(await pdf('Fechada'), null);
  passed('o PDF leva o QR Code com o total só quando a empresa quer, e nunca na proposta vencida, recusada ou que já virou conta a receber');

  // 8. Who does not administer the company charges with the key, and cannot change it.
  for (const role of ['member', 'viewer']) {
    const other = await enter(role);
    await other.settings();
    assert.equal(await other.page.getByLabel('Chave Pix').isDisabled(), true);
    await other.receivables();
    await other.charge('Mensalidade de dezembro').click();
    await other.dialog.locator('.qr-code').waitFor();
    assert.equal(readPix(await other.dialog.getByLabel('Pix copia e cola').inputValue()).key, '11222333000181');
    await other.page.keyboard.press('Escape');
    await query('update companies set pix_key = null, pix_on_proposals = false');
    await other.charge('Mensalidade de dezembro').click();
    await other.dialog.getByText('Peça ao Líder ou a um Administrador para cadastrar em Configurações.').waitFor();
    assert.deepEqual(await other.dialog.locator('.dialog-actions button').allInnerTexts(), ['Fechar']);
    await query(`update companies set pix_key = '11222333000181', pix_on_proposals = true`);
  }
  await settings();
  await key.fill('  ');
  assert.deepEqual([await onProposals.isChecked(), await onProposals.isDisabled()], [false, true]);
  await saved();
  assert.deepEqual([(await company()).pix_key, (await company()).pix_on_proposals], [null, false]);
  passed('Membro e Visualizador cobram com a chave, mas não a mudam; sem chave, a janela diz a quem pedir; apagar a chave também tira o QR Code das propostas');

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
