// JavaScript · the bill of a card imported in Cartões, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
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
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-card-bill-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'card-bill-fixture-key';
const port = 4188, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const people = {owner: '11111111-1111-4111-8111-111111111111', viewer: '44444444-4444-4444-8444-444444444444'};
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
const spaces = text => text.replaceAll('\u00a0', ' ');
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names);
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, role = 'owner') => (await as(people[role], tx => tx.query(sql, values))).rows;
  for (const [role, id] of Object.entries(people)) await query('insert into auth.users (id, email) values ($1, $2)', [id, `${role}@example.invalid`]);
  await act(`select create_company_with_owner('Oficina São João')`);
  const [{id: company_id}] = await query('select id from companies');
  await query('insert into company_members (company_id, user_id, role) values ($1, $2, $3)', [company_id, people.viewer, 'viewer']);
  const add = async (table, values) => {
    const data = {company_id, ...values}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const food = await add('categories', {name: 'Refeições', type: 'expense'}), tools = await add('categories', {name: 'Ferramentas', type: 'expense'});
  await add('categories', {name: 'Vendas de balcão', type: 'income'});
  const visa = await add('credit_cards', {name: 'Visa da oficina', last_four: '1111', credit_limit: 20000, closing_day: 25, due_day: 5});
  const other = await add('credit_cards', {name: 'Azul', last_four: '2222', credit_limit: 9000, closing_day: 10, due_day: 20});
  await add('transactions', {type: 'expense', description: 'Padaria Exemplo', amount: 12, due_date: '2026-08-05', category_id: food, credit_card_id: visa, status: 'cancelled'});
  await add('transactions', {type: 'expense', description: 'Padaria Exemplo', amount: 12, due_date: '2026-08-05', category_id: food});
  await add('transactions', {type: 'expense', description: 'Compra do mercado', amount: 80, due_date: '2026-12-05', credit_card_id: visa});

  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const answer = await createApi(database, unknown);
  let broken = () => undefined;

  async function enter(role) {
    const person = people[role];
    const context = await browser.newContext({viewport: {width: 1280, height: 860}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'America/Sao_Paulo'});
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname, searchParams} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const asked = {method: request.method(), name: pathname.split('/').pop(), query: searchParams};
      const how = await broken(asked);
      // Saved, and only the answer is lost.
      const given = how === 'refused' ? {status: 400, json: {code: '23514', message: 'violates check constraint', details: null, hint: null}} : how === 'offline' ? null : await answer(request, person);
      await (how === 'lost' || how === 'offline' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'pessoa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z'}}));
    }, person);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await page.getByRole('button', {name: 'Cartões', exact: false}).and(page.locator('nav button, aside button')).first().click();
    await page.getByRole('heading', {level: 1, name: 'Cartões'}).waitFor();
    return page;
  }
  const page = await enter('owner');
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `card-bill-${name}.png`)}); };
  const dialog = page.getByRole('dialog', {name: 'Importar fatura'});
  /** With the list scrolled to the end, what was answered is still there. */
  const inSight = async (role, name) => {
    await page.setViewportSize({width: 1280, height: 400});
    await dialog.locator('.dialog-body').evaluate(element => { element.scrollTop = 9999; });
    await page.waitForTimeout(150);
    assert.ok(await dialog.locator(`.notice[role="${role}"]`).first().evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.closest('.dialog-body').scrollTop > 0 && [box.top + 2, box.bottom - 2].every(y => element.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    }), `${name} is out of sight`);
    await shot(name);
    await page.setViewportSize({width: 1280, height: 860});
  };
  const open = async () => { await page.getByRole('button', {name: 'Importar fatura'}).click(); await dialog.waitFor(); };
  const close = async () => { await dialog.getByRole('button', {name: /^(Cancelar|Concluir)$/}).click(); await dialog.waitFor({state: 'hidden'}); };
  const choose = (content, name = 'Nubank_2026-12-05.csv') => dialog.locator('input[type="file"]').setInputFiles({name, mimeType: 'text/csv', buffer: Buffer.from(content)});
  const button = dialog.getByRole('button', {name: /^(Importar|Conferir)/});
  const ready = label => dialog.getByRole('button', {name: label, exact: true}).and(page.locator(':enabled')).waitFor();
  const row = shop => dialog.locator('tbody tr').filter({has: page.getByText(shop, {exact: true})});
  const metric = async label => spaces(await dialog.locator('.metric', {hasText: label}).first().innerText()).split('\n').slice(1).join(' · ');
  const onCard = async (card = visa) => (await query(`select description, amount::float, to_char(due_date, 'YYYY-MM-DD') as due, installment_number as part, installment_total as parts, category_id, status, type from transactions where credit_card_id = $1 and status <> 'cancelled' order by due_date, description`, [card]));

  const nubank = ['date,title,amount', '2026-11-02,Padaria Exemplo,"18,90"', '2026-11-03,Loja do Aço - Parcela 2/4,"100,00"', '2026-11-04,Furadeira & Cia,"250,00"', '2026-11-10,"Estorno de ""Furadeira & Cia""","- 50,00"',
    '2026-11-11,MERCADO*CENTRO,"80,00"', '2026-11-12,Furadeira & Cia,"30,00"', '2026-11-13,Crédito de ajuste,"- 10,00"', '2026-11-20,Pagamento recebido,"- 900,00"'].join('\n');

  // 1. What is not the bill of a card says why, and nothing stays from it.
  await open();
  await dialog.getByLabel('Cartão').selectOption({label: 'Visa da oficina · final 1111'});
  assert.ok(await button.isDisabled());
  await shot('1-empty');
  await choose('Data,Valor,Identificador,Descrição\n01/11/2026,-1.49,a2,Pagamento de fatura\n02/11/2026,-9.00,a3,Transferência enviada pelo Pix', 'NU_1.csv');
  await dialog.getByText(/parece ser o extrato de uma conta.*Importar extrato/).waitFor();
  assert.equal(await dialog.locator('table').count(), 0);
  passed('the statement of an account is refused, with the place where it goes');

  // 2. The review: what is suggested, what waits and what stays out.
  await choose(nubank);
  await ready('Importar 4 compras');
  assert.equal(await dialog.getByLabel('Fatura que vence em').inputValue(), '2026-12-05');
  assert.match(await dialog.locator('.dialog-note').innerText(), /1 linha de pagamento ou saldo ficou de fora/);
  assert.equal(await dialog.getByText(/parece ser o extrato/).count(), 0);
  assert.equal(await row('Padaria Exemplo').getByRole('combobox').inputValue(), food); // the one of before
  assert.deepEqual(await row('Loja do Aço').getByRole('combobox').locator('option').allInnerTexts(), ['Sem categoria', 'Ferramentas', 'Refeições'].concat(await usableOthers()).sort((a, b) => (a === 'Sem categoria' ? -1 : b === 'Sem categoria' ? 1 : a.localeCompare(b, 'pt-BR'))));
  assert.match(await row('Loja do Aço').innerText(), /Parcela 2 de 4\s+As próximas 2 parcelas entram nas faturas seguintes\./);
  assert.match(spaces(await row('Furadeira & Cia').first().innerText()), /Já com o desconto de R\$ 50,00\.[\s\S]*R\$ 200,00/);
  assert.match(spaces(await row('MERCADO*CENTRO').innerText()), /Revisar\s+“Compra do mercado” já está nesta fatura por R\$ 80,00/);
  assert.ok(!(await row('MERCADO*CENTRO').getByRole('checkbox').isChecked()));
  await dialog.getByText('1 estorno sem desconto').waitFor();
  assert.deepEqual([await metric('Selecionadas'), await metric('Nesta fatura'), await metric('Total no arquivo'), await metric('Total no Valora')],
    ['4 · 1 para revisar', 'R$ 348,90 · mais R$ 200,00 nas próximas', 'R$ 418,90', 'R$ 428,90 · R$ 10,00 a mais']);
  await shot('2-review');
  await dialog.getByLabel('Descontar Crédito de ajuste de').selectOption({label: spaces('Descontar de Padaria Exemplo · R$ 18,90')}).catch(async () => dialog.getByLabel('Descontar Crédito de ajuste de').selectOption({index: 1}));
  await dialog.getByText('1 estorno sem desconto').waitFor({state: 'hidden'});
  assert.equal(await metric('Total no Valora'), 'R$ 418,90 · Igual ao arquivo');
  await row('Furadeira & Cia').first().getByRole('combobox').selectOption(tools);
  assert.equal(await row('Furadeira & Cia').last().getByRole('combobox').inputValue(), tools); // the same shop
  await dialog.getByLabel('Selecionar todas').click();
  await ready('Cancelar');
  assert.ok(await button.isDisabled());
  await dialog.getByLabel('Selecionar todas').click();
  assert.ok(!(await row('MERCADO*CENTRO').getByRole('checkbox').isChecked()));
  await shot('3-decided');
  passed('the review suggests categories, takes the refunds from their purchases and holds what may be repeated');

  // 3. Refused, nothing goes in. Saved without an answer, it is found and not repeated.
  const before = await onCard();
  broken = ({method, name}) => (method === 'POST' && name === 'transactions' ? 'refused' : undefined);
  await button.click();
  await dialog.getByText(/^Nenhuma compra entrou\./).waitFor();
  assert.deepEqual(await onCard(), before);
  broken = ({method, name}) => (method === 'POST' && name === 'transactions' ? 'offline' : undefined);
  await button.click();
  await dialog.getByText(/Nenhuma compra entrou\. Verifique sua internet/).waitFor();
  assert.deepEqual(await onCard(), before);
  broken = ({method, name}) => (method === 'POST' && name === 'transactions' ? 'lost' : undefined);
  await button.click();
  await dialog.getByText('4 compras importadas na fatura de 05/12/2026.').waitFor();
  await inSight('status', 'held-success');
  broken = () => undefined;
  await shot('4-done');
  const now = await onCard();
  assert.deepEqual(now.map(({description, amount, due, part, parts, category_id, status, type}) => [description, amount, due, part, parts, category_id, status, type]), [
    ['Compra do mercado', 80, '2026-12-05', null, null, null, 'pending', 'expense'],
    ['Furadeira & Cia', 200, '2026-12-05', 1, 1, tools, 'pending', 'expense'],
    ['Furadeira & Cia', 30, '2026-12-05', 1, 1, tools, 'pending', 'expense'],
    ['Loja do Aço (2/4)', 100, '2026-12-05', 2, 4, null, 'pending', 'expense'],
    ['Padaria Exemplo', 8.9, '2026-12-05', 1, 1, food, 'pending', 'expense'],
    ['Loja do Aço (3/4)', 100, '2027-01-05', 3, 4, null, 'pending', 'expense'],
    ['Loja do Aço (4/4)', 100, '2027-02-05', 4, 4, null, 'pending', 'expense'],
  ].sort((a, b) => a[2].localeCompare(b[2]) || now.findIndex(x => x.description === a[0] && x.amount === a[1] && x.due === a[2]) - now.findIndex(x => x.description === b[0] && x.amount === b[1] && x.due === b[2])));
  await dialog.getByRole('button', {name: 'Concluir'}).click();
  await dialog.waitFor({state: 'hidden'});
  const statement = page.locator('tr', {hasText: '05/12/2026'});
  assert.match(spaces(await statement.innerText()), /5 parcelas[\s\S]*R\$ 418,90/);
  passed('what is refused does not go in, and what was saved without an answer is not repeated');

  // 4. The same file again, and the one of the next month: nothing twice.
  await open();
  await dialog.getByLabel('Cartão').selectOption({label: 'Visa da oficina · final 1111'});
  await choose(nubank);
  await ready('Cancelar');
  await dialog.getByText('Já está nesta fatura').first().waitFor();
  assert.equal(await dialog.getByText('Já está nesta fatura', {exact: true}).count(), 4);
  assert.ok(await button.isDisabled());
  assert.equal(await metric('Total no Valora'), 'R$ 418,90 · Igual ao arquivo');
  await shot('5-again');
  await choose('date,title,amount\n2026-12-03,Loja do Aço - Parcela 3/4,"100,00"\n2026-12-04,Uber,"9,00"\n2026-12-04,Uber,"9,00"', 'Nubank_2027-01-05.csv');
  await ready('Importar 2 compras');
  await button.click();
  await dialog.getByText('2 compras importadas na fatura de 05/01/2027.').waitFor();
  assert.deepEqual((await onCard()).filter(({due}) => due >= '2027').map(({description, due}) => `${due} ${description}`), ['2027-01-05 Loja do Aço (3/4)', '2027-01-05 Uber', '2027-01-05 Uber', '2027-02-05 Loja do Aço (4/4)']);
  passed('the same file and the next bill do not repeat a purchase');

  // 5. The file tells the card. Without the due date, the days of the purchases tell the bill; another one can be chosen.
  await choose('Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)\n12/11/2026;ANA;2222;-;TINTAS SUL;Única;0;0;40,00', 'compras.csv');
  await ready('Importar 1 compra');
  assert.deepEqual([await dialog.getByLabel('Cartão').inputValue(), await dialog.getByLabel('Fatura que vence em').inputValue()], [other, '2026-12-20']);
  await dialog.getByText(/O arquivo não informa o vencimento/).waitFor();
  broken = ({method, name}) => (method === 'GET' && name === 'transactions' ? 'offline' : undefined);
  await dialog.getByLabel('Fatura que vence em').selectOption('2027-01-20');
  await dialog.getByText(/Confira de novo antes de importar/).waitFor({timeout: 40_000});
  broken = () => undefined;
  await button.click();
  await ready('Importar 1 compra');
  assert.equal(await dialog.getByText(/Confira de novo antes de importar/).count(), 0);
  await query('update credit_cards set active = false where id = $1', [other]);
  await button.click();
  await dialog.getByText(/Este cartão está inativo/).waitFor();
  assert.deepEqual(await onCard(other), []);
  await query('update credit_cards set active = true where id = $1', [other]);
  await button.click();
  await dialog.getByText('1 compra importada na fatura de 20/01/2027.').waitFor();
  await close();
  passed('the card and the bill come from the file, and nothing goes in without the check');

  // 6. A bill already paid, and a day that does not match.
  await act('select pay_card_statement($1, $2, (select id from financial_accounts limit 1))', [visa, '2026-12-05']);
  await open();
  await choose('Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)\n12/11/2026;ANA;1111;-;TINTAS SUL;Única;0;0;40,00', 'Fatura_2026-12-14.csv');
  await dialog.getByText('Esta fatura já foi paga no Valora').waitFor();
  await dialog.getByText('Confira o vencimento do cartão').waitFor();
  await page.setViewportSize({width: 390, height: 800});
  await shot('6-narrow');
  assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await page.setViewportSize({width: 1280, height: 860});
  await close();
  passed('a paid bill and another due day are told before the import');

  // 7. What the person decides stays with what it was decided for, and what the file does not tell is said.
  await add('transactions', {type: 'expense', description: 'Mercado', amount: 61, due_date: '2027-02-05', credit_card_id: visa});
  await open();
  const c6 = (...rows) => ['Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)', ...rows].join('\n');
  await choose(c6('02/11/2026;ANA;9999;-;POSTO SUL;Única;0;0;61,00', '03/11/2026;ANA;9999;-;TAXI;Única;0;0;19,00', '04/11/2026;ANA;9999;-;TAXI;Única;0;0;18,00', ';ANA;9999;-;ENCARGOS;Única;0;0;12,50', '05/11/2026;ANA;9999;-;OFICINA;45933;0;0;7,00'), 'compras.csv');
  await dialog.getByLabel('Cartão').selectOption({label: 'Visa da oficina · final 1111'});
  await dialog.getByLabel('Fatura que vence em').selectOption('2027-01-05');
  await ready('Importar 4 compras');
  assert.match(await dialog.locator('.notice', {hasText: 'Confira o cartão'}).innerText(), /final 9999, e o escolhido é o final 1111/);
  assert.match(spaces(await dialog.locator('.notice', {hasText: '1 linha não foi lida'}).innerText()), /“ENCARGOS”, de R\$ 12,50/);
  assert.match(await dialog.locator('.notice', {hasText: '1 parcela não foi lida'}).innerText(), /“OFICINA”: sem o número/);
  await shot('7-notices');
  // The notices never take the room of the list, in a wide window or in a narrow one.
  for (const width of [390, 1280]) {
    await page.setViewportSize({width, height: 860});
    assert.ok(await dialog.locator('.dialog-table').evaluate(element => element.clientHeight >= element.firstElementChild.clientHeight), `${width}`);
  }
  const taxi = row('TAXI');
  await taxi.first().getByRole('combobox').selectOption(food);
  await taxi.first().getByRole('combobox').selectOption(tools);
  assert.deepEqual([await taxi.first().getByRole('combobox').inputValue(), await taxi.last().getByRole('combobox').inputValue()], [tools, tools]);
  await taxi.last().getByRole('combobox').selectOption(food);
  await shot('7b');
  assert.equal(await taxi.first().getByRole('combobox').inputValue(), tools);
  await dialog.getByLabel('Selecionar todas').click();
  await dialog.getByLabel('Selecionar todas').click();
  await dialog.getByLabel('Fatura que vence em').selectOption('2027-02-05');
  await ready('Importar 3 compras');
  assert.ok(!(await row('POSTO SUL').getByRole('checkbox').isChecked())); // the mark was for the other bill
  await shot('7-list');
  await page.setViewportSize({width: 1280, height: 400});
  await dialog.locator('.dialog-body').evaluate(element => { element.scrollTop = 9999; });
  assert.ok(await dialog.evaluate(element => element.querySelector('thead th').getBoundingClientRect().top <= element.querySelector('.dialog-body').getBoundingClientRect().top + 1)); // no row shows above the names
  await page.setViewportSize({width: 1280, height: 860});
  passed('a mark is only for its bill, a corrected category follows, and what was not read is told');

  // 8. No answer, and no internet to check either: what went in is told later.
  let off = false;
  broken = ({method, name}) => {
    if (method === 'POST' && name === 'transactions') return off = true, 'lost';
    return off ? 'offline' : undefined;
  };
  await button.click();
  await dialog.getByText(/A importação foi interrompida, e não foi possível conferir/).waitFor({timeout: 40_000});
  await inSight('alert', 'held-error');
  // First the check: with another file, card or bill, nobody would know what this one did.
  for (const control of [dialog.getByLabel('Cartão'), dialog.getByLabel('Fatura que vence em'), dialog.getByRole('button', {name: 'Trocar arquivo'})]) assert.ok(await control.isDisabled());
  broken = () => undefined;
  await dialog.getByRole('button', {name: 'Conferir de novo'}).click();
  await dialog.getByText('3 compras importadas na fatura de 05/02/2027.').waitFor();
  assert.deepEqual((await onCard()).filter(({due}) => due === '2027-02-05').map(({description, amount}) => `${description} ${amount}`).sort(), ['Loja do Aço (4/4) 100', 'Mercado 61', 'OFICINA 7', 'TAXI 18', 'TAXI 19']);
  await close();
  await page.locator('tr', {hasText: '05/02/2027'}).waitFor();
  passed('after a lost answer and a failed check, the next check tells what went in');

  // 9. The day of the card changes meanwhile: nothing goes in, the month stays and the reason too. The bill is recognised in the other day.
  await open();
  await choose(c6('02/11/2026;ANA;1111;-;TAXI;Única;0;0;19,00', '03/11/2026;ANA;1111;-;TAXI;Única;0;0;18,00', '03/11/2026;ANA;1111;-;OFICINA;Única;0;0;7,00'), 'compras.csv');
  await dialog.getByText('Estas compras já podem estar no Valora').waitFor();
  await dialog.getByLabel('Fatura que vence em').selectOption('2027-01-05');
  await ready('Importar 3 compras');
  await query('update credit_cards set due_day = 8 where id = $1', [visa]);
  await button.click();
  await page.waitForFunction(() => [...document.querySelectorAll('dialog select, [role=dialog] select')].some(one => one.value === '2027-01-08'));
  await ready('Importar 3 compras');
  await dialog.getByText(/O vencimento deste cartão mudou/).waitFor();
  await dialog.getByLabel('Fatura que vence em').selectOption('2027-02-08');
  await ready('Cancelar');
  await dialog.getByText('Já está nesta fatura', {exact: true}).first().waitFor();
  assert.equal(await dialog.getByText('Já está nesta fatura', {exact: true}).count(), 3);
  assert.equal(await metric('Total no Valora'), 'R$ 44,00 · Igual ao arquivo');
  await close();
  passed('a card that changed its day keeps the month, and its bill is still recognised');

  // 10. A refund of what is already there, or that fits in nothing, says what to do.
  await open();
  await choose(c6('02/11/2026;ANA;1111;-;TAXI;Única;0;0;19,00', '03/11/2026;ANA;1111;-;Estorno TAXI;Única;0;0;-4,00', '03/11/2026;ANA;1111;-;Estorno LIVRARIA;Única;0;0;-400,00'), 'Fatura_2027-02-08.csv');
  await dialog.getByText('2 estornos sem desconto').waitFor();
  assert.match(spaces(await dialog.locator('.notice', {hasText: '2 estornos'}).innerText()), /R\$ 404,00 maior do que a do banco\. Para descontar, diminua/);
  assert.match(spaces(await row('Estorno TAXI').innerText()), /Revisar[\s\S]*“TAXI” já está no Valora por R\$ 19,00\. Para descontar, edite o valor dela em Lançamentos/);
  assert.match(await row('Estorno LIVRARIA').innerText(), /Não cabe em nenhuma compra que vai entrar/);
  assert.equal(await dialog.getByLabel(/^Descontar/).count(), 0);
  await shot('8-refunds');
  await close();
  passed('a refund that cannot be taken here says where to do it');

  // 11. Purchases that were going on, typed only with what was left of them: they wait, and nothing goes in twice.
  const typed = async (name, amount, count, months) => {
    for (let index = 0; index < count; index += 1) await add('transactions', {type: 'expense', description: `${name} (${index + 1}/${count})`, amount, due_date: months[index], credit_card_id: other, installment_number: index + 1, installment_total: count});
  };
  const twentieth = Array.from({length: 9}, (_, index) => `2027-${String(index + 4).padStart(2, '0')}-20`);
  await typed('Notebook', 100, 8, twentieth);
  await typed('Sofá', 60, 4, twentieth.slice(1));
  const wasThere = await onCard(other);
  await open();
  await choose(c6('02/02/2027;ANA;2222;-;NOTEBOOK LTDA;3/10;0;0;100,00', '03/03/2027;ANA;2222;-;SOFA SUL;2/6;0;0;60,00', '04/04/2027;ANA;2222;-;PADARIA;Única;0;0;7,00'), 'Fatura_2027-04-20.csv');
  await ready('Importar 1 compra');
  assert.match(spaces(await row('NOTEBOOK LTDA').innerText()), /Revisar[\s\S]*“Notebook \(1\/8\)” já está nesta fatura por R\$ 100,00\. Se for a mesma compra, deixe desmarcada\. Marcada, ela traz também as próximas 7 parcelas\./);
  assert.match(spaces(await row('SOFA SUL').innerText()), /Revisar[\s\S]*“Sofá \(1\/4\)” começa na fatura de 20\/05\/2027 pelo mesmo valor e pode ser o resto desta compra\. Se for, deixe desmarcada e lance só esta parcela em “Nova compra”: R\$ 60,00, em 1 parcela, com a data 11\/03\/2027, para cair nesta fatura\. Marcada, ela traz também as próximas 4 parcelas\./);
  await dialog.getByLabel('Selecionar todas').click();
  await dialog.getByLabel('Selecionar todas').click();
  for (const shop of ['NOTEBOOK LTDA', 'SOFA SUL']) assert.ok(!(await row(shop).getByRole('checkbox').isChecked()), shop);
  assert.match(await metric('Selecionadas'), /^1 · 2 para revisar/);
  await shot('9-going-on');
  await button.click();
  await dialog.getByText('1 compra importada na fatura de 20/04/2027.').waitFor();
  assert.deepEqual((await onCard(other)).filter(({description}) => description !== 'PADARIA'), wasThere);
  await row('SOFA SUL').getByRole('checkbox').check();
  await ready('Importar 1 compra'); // the person says that it is another one
  await close();
  // What the notice says to do works: the installment goes to this bill, and the next import knows it.
  await page.getByRole('button', {name: 'Nova compra'}).click();
  const form = page.locator('form.form-panel');
  await form.getByLabel('Cartão').selectOption(other);
  await form.getByLabel('Descrição').fill('Sofá, parcela de abril');
  await form.getByLabel('Valor total').fill('60,00');
  await form.getByLabel('Data da compra').fill('11/03/2027');
  await form.locator('button[type="submit"], button.primary').last().click();
  await form.waitFor({state: 'hidden'});
  assert.deepEqual((await onCard(other)).filter(({description}) => description.startsWith('Sofá, ')).map(({due, amount}) => [due, amount]), [['2027-04-20', 60]]);
  await open();
  await choose(c6('03/03/2027;ANA;2222;-;SOFA SUL;2/6;0;0;60,00'), 'Fatura_2027-04-20.csv');
  await row('SOFA SUL').waitFor();
  await page.getByText(/já está nesta fatura por/).waitFor();
  assert.match(spaces(await row('SOFA SUL').innerText()), /“Sofá, parcela de abril” já está nesta fatura por R\$ 60,00\. Se for a mesma compra, deixe desmarcada\. “Sofá \(1\/4\)”, que está na fatura de 20\/05\/2027, também pode ser desta compra\./);
  assert.ok(!(await row('SOFA SUL').getByRole('checkbox').isChecked()));
  await shot('10-known');
  await close();
  passed('a purchase typed only with what was left of it waits for the person');

  // 12. Who only sees does not import.
  const seen = await enter('viewer');
  await seen.getByText('Visa da oficina').first().waitFor();
  assert.ok(!(await seen.getByRole('button', {name: 'Importar fatura'}).isVisible()));
  passed('who only sees has no import');

  async function usableOthers() {
    return (await query(`select name from categories where type <> 'income' and active and name not in ('Ferramentas', 'Refeições')`)).map(({name}) => name);
  }
  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  console.log(JSON.stringify({scenarios: results, passed: true}));
} catch (error) {
  console.error(JSON.stringify({passed: results, outside, unknown, pageErrors}));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
  await fs.rm(artifacts, {recursive: true, force: true});
}
