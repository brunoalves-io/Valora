// JavaScript · what is created when the answer of the server is lost, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createApi, createDatabase } from './local-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-create-once-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'create-once-fixture-key';
const port = 4184, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const ana = '11111111-1111-4111-8111-111111111111';
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

/** The module of the app, with what it imports from the one of the amounts. */
async function load(...names) {
  const code = (await Promise.all(names.map(name => fs.readFile(path.join(root, 'src/lib', `${name}.ts`), 'utf8')))).join('\n').replace(/^import .*$/gm, '');
  const {outputText} = ts.transpileModule(code, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}});
  return import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
}

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names);
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, user = ana) => (await as(user, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email) values ($1, 'ana@example.invalid')`, [ana]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  await act(`update financial_accounts set name = 'Banco' where company_id = $1`, [company_id]);
  const [{day: today}] = await query('select current_date::text as day');

  // 1. The parts of something are the ones that the database made, for every end of month and every division of the cents.
  const {installmentRows, firstCardDueDate} = await load('money', 'installments');
  const [{id: card}] = await act(`insert into credit_cards (company_id, name, closing_day, due_day) values ($1, 'Azul', 25, 5) returning id`, [company_id]);
  const columns = `description, amount::float8 as amount, status, type, due_date::text as due_date, installment_number, installment_total, credit_card_id, paid_at`;
  const made = async group => query(`select ${columns} from transactions where installment_group_id = $1 order by installment_number`, [group]);
  const written = rows => rows.map(({description, amount, status, type, due_date, installment_number, installment_total, credit_card_id = null}) =>
    ({description, amount, status, type, due_date, installment_number, installment_total, credit_card_id, paid_at: null}));
  for (const [total, count, first] of [[100, 3, '2027-01-31'], [0.05, 3, '2028-01-30'], [1234.56, 120, '2026-12-31'], [1.01, 2, '2027-08-31'], [999999.99, 7, '2027-02-28']]) {
    const [{id}] = await act(`select create_installment_series($1, 'income', 'Obra', $2, $3, $4) as id`, [company_id, total, first, count]);
    assert.deepEqual(written(installmentRows('x', {company_id, type: 'income', description: 'Obra'}, total, count, first)), await made(id), `${total} em ${count}`);
  }
  let days = 0;
  for (const [closing_day, due_day] of [[25, 5], [5, 25], [28, 28], [1, 1], [10, 9]]) {
    await act('update credit_cards set closing_day = $2, due_day = $3 where id = $1', [card, closing_day, due_day]);
    for (const purchase of ['2026-12-31', '2027-01-01', '2027-01-10', '2027-01-25', '2027-01-26', '2028-02-29', '2027-11-28', '2027-12-05', '2027-12-29']) {
      for (const count of [1, 3]) {
        const [{id}] = await act(`select create_card_purchase($1, $2, 'Pneu', 100, $3, $4) as id`, [company_id, card, purchase, count]);
        const common = {company_id, type: 'expense', description: 'Pneu', credit_card_id: card};
        assert.deepEqual(written(installmentRows('x', common, 100, count, firstCardDueDate(purchase, {closing_day, due_day}))), await made(id), `${purchase} ${closing_day}/${due_day}`);
        days++;
      }
    }
  }
  await query('delete from transactions');
  await act('update credit_cards set closing_day = 25, due_day = 5 where id = $1', [card]);
  passed(`parcelas e compras no cartão: iguais às que o banco fazia (${days} compras)`);

  const id = async (sql, ...values) => (await act(`${sql} returning id`, [company_id, ...values]))[0].id;
  await id(`insert into categories (company_id, name, type) values ($1, 'Mercadoria', 'expense')`);
  await id(`insert into business_partners (company_id, name, kind) values ($1, 'Loja', 'customer')`);
  await id(`insert into transaction_tags (company_id, name) values ($1, 'Obra')`);

  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const answer = await createApi(database, unknown);
  const now = (await query('select now() as now'))[0].now;
  const files = new Set();
  /** One window of the app, with its own way of losing answers. */
  async function newWindow() {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'UTC'});
    await context.clock.setFixedTime(now);
    const own = {broken: () => undefined};
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const name = pathname.split('/').pop();
      const headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
      const reply = async () => {
        if (pathname.includes('/storage/')) {
          if (request.method() === 'OPTIONS') return {status: 200, headers};
          if (request.method() === 'DELETE') return request.postDataJSON().prefixes.forEach(place => [...files].filter(file => decodeURIComponent(file).endsWith(place)).forEach(file => files.delete(file))), {status: 200, headers, json: []};
          if (files.has(pathname)) return {status: 400, headers, json: {statusCode: '409', error: 'Duplicate', message: 'The resource already exists'}};
          return files.add(pathname), {status: 200, headers, json: {Id: name, Key: name}};
        }
        if (name === 'valora-ai') return {status: 200, headers, json: {draft: {type: 'expense', description: 'Internet', amount: 90, due_date: today, status: 'paid', account_id: null, category_id: null, cost_center_id: null, partner_id: null, tag_ids: (await query('select id from transaction_tags')).map(tag => tag.id), confidence: 'high', summary: '', warnings: []}}};
        return answer(request, ana);
      };
      const given = await own.broken({method: request.method(), name: pathname.includes('/storage/') ? 'storage' : name}, reply) ?? await reply();
      await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(user => {
      const payload = {sub: user, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id: user, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-02T12:00:00Z'}}));
    }, ana);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await page.getByRole('heading', {level: 1}).first().waitFor();
    return Object.assign(own, {page, form: page.locator('form.form-panel'), open: async name => {
      await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: new RegExp(`^${name}(,|$)`)}).click();
      await page.getByRole('heading', {level: 1, name}).waitFor();
      await page.locator('.loading-state').first().waitFor({state: 'detached'});
    }});
  }
  /** It is saved and the answer is lost; `offline`, and nothing after it is answered either. */
  const lose = (table, offline) => {
    let gone = false;
    return async ({method, name}, reply) => {
      if (gone) return 'lost';
      if (method === 'POST' && name === table) { gone = offline; await reply(); return 'lost'; }
    };
  };
  const count = async (table, where) => (await query(`select count(*)::int as n from ${table} where ${where}`))[0].n;
  const unsure = /nada é registrado duas vezes/, earlier = 'A tentativa anterior já tinha sido salva';

  // 2. The same five misfortunes in every form that creates.
  const screens = [
    {menu: 'Lançamentos', open: /Novo lançamento/, table: 'transactions', name: 'Descrição', fill: form => form.getByLabel('Valor').fill('10')},
    {menu: 'Lançamentos', open: /Novo lançamento/, table: 'transactions', name: 'Descrição', rows: 3, what: 'parcelado', fill: async form => { await form.getByLabel('Valor').fill('100'); await form.getByLabel('Parcelas').fill('3'); }},
    {menu: 'Contas a pagar', open: /Nova conta a pagar/, table: 'transactions', name: 'Descrição', fill: form => form.getByLabel('Valor').fill('10')},
    {menu: 'Contas a receber', open: /Nova conta a receber/, table: 'transactions', name: 'Descrição', fill: form => form.getByLabel('Valor').fill('10')},
    {menu: 'Cartões', open: /Nova compra/, table: 'transactions', name: 'Descrição', rows: 2, what: 'compra', unseen: true, fill: async form => { await form.getByLabel('Valor total').fill('10'); await form.getByLabel('Parcelas').fill('2'); }},
    {menu: 'Cartões', open: /Novo cartão/, table: 'credit_cards', column: 'name', name: 'Nome', fill: form => form.getByLabel(/^Limite/).fill('100')},
    {menu: 'Recorrências', open: /Nova recorrência/, table: 'recurring_rules', name: 'Descrição', fill: form => form.getByLabel('Valor').fill('10')},
    {menu: 'Contas e caixas', open: /Nova conta/, table: 'financial_accounts', column: 'name', name: 'Nome'},
    {menu: 'Clientes', open: /Novo cliente/, table: 'business_partners', column: 'name', name: /^Nome/},
    {menu: 'Fornecedores', open: /Novo fornecedor/, table: 'business_partners', column: 'name', name: /^Nome/},
    {menu: 'Categorias', open: /Nova categoria/, table: 'categories', column: 'name', name: 'Nome'},
    {menu: 'Centros de custo', open: /Novo centro/, table: 'cost_centers', column: 'name', name: 'Nome'},
    {menu: 'Propostas', open: /Nova proposta/, table: 'proposals', column: 'title', name: 'Título', proposal: true, fill: async form => {
      await form.getByLabel('Descrição do item 1').fill('Serviço'); await form.getByLabel('Valor unitário do item 1').fill('50'); await form.getByLabel(/^Cliente/).selectOption({label: 'Loja'}); }},
  ];
  async function tryScreen(win, {menu, open, table, column = 'description', name, rows = 1, what = '', fill, unseen, proposal}) {
    const {page, form} = win, title = `${menu}${what && ` (${what})`}`;
    const label = ending => `${title.replace(/[()]/g, '')} ${ending}`;
    const saved = ending => count(table, `${column} like '${label(ending)}%'`);
    const start = async ending => {
      await page.getByRole('button', {name: open}).first().click();
      assert.equal(await form.getByLabel(name).first().inputValue(), '', 'o formulário abre vazio');
      await form.getByLabel(name).first().fill(label(ending));
      await fill?.(form);
    };
    const save = () => form.locator('.form-actions .primary').click();
    const closed = async () => { await form.waitFor({state: 'detached'}); await page.locator('[aria-busy="true"]').waitFor({state: 'detached'}); };
    const step = async (what, run) => { try { await run(); } catch (error) { throw new Error(`${title}: ${what}\n${error.message}\n${await page.locator('main').innerText().catch(() => '')}`.slice(0, 2500)); } finally { win.broken = () => undefined; } };
    await win.open(menu);
    await step('a resposta se perde, e a internet volta logo', async () => {
      await start('um');
      win.broken = lose(table);
      await save(); await closed();
      win.broken = () => undefined;
      assert.equal(await saved('um'), rows);
      if (!unseen) await page.getByText(label('um')).first().waitFor();
    });
    await step('sem internet depois de salvar, e tenta de novo', async () => {
      await start('dois');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      await save(); await form.locator('.notice, [role="alert"]').first().waitFor();
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      assert.equal(await form.getByText('incompleta').count(), 0, 'não afirma o que não sabe');
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await save(); await closed();
      assert.equal(await saved('dois'), rows);
      if (proposal) assert.equal(await count('proposal_items', `proposal_id in (select id from proposals where title like '%dois')`), 1);
    });
    await step('sem internet antes de salvar', async () => {
      await start('três');
      win.broken = () => 'lost';
      await save(); await form.locator('.notice, [role="alert"]').first().waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await save(); await closed();
      assert.equal(await saved('três'), rows);
    });
    await step('muda os dados antes de tentar de novo', async () => {
      await start('quatro');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      // Here the list is read again behind the refusal: long enough without internet for that to be given up too.
      if (table === 'recurring_rules') await page.waitForTimeout(9000);
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await form.getByLabel(name).first().fill(label('quatro mudado'));
      await save(); await closed();
      assert.equal(await saved('quatro'), rows);
      // An incomplete proposal is made again, with what is in the form.
      if (proposal) assert.equal(await saved('quatro mudado'), 1);
      else {
        await page.getByText(earlier).waitFor();
        await page.waitForTimeout(400);
        assert.equal(await page.getByText(earlier).count(), 1, 'o aviso continua na tela');
      }
    });
    await step('fecha sem saber, e o próximo é outro', async () => {
      await start('cinco');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      // Refused then for another reason, which says nothing about the first try.
      win.broken = ({method, name}) => method !== 'GET' && name === table ? {status: 500, headers: {'access-control-allow-origin': '*'}, json: {code: '57014', message: 'canceling statement due to statement timeout'}} : undefined;
      await save(); await form.getByText(unsure).waitFor({state: 'detached'});
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await form.getByRole('button', {name: 'Cancelar'}).click();
      await page.getByText(proposal ? 'já está na lista, mas pode estar incompleta' : 'já estava salvo').waitFor();
      if (!unseen) await page.getByText(label('cinco')).first().waitFor();
      if (table === 'recurring_rules') assert.ok(await count('transactions', `description = '${label('cinco')}'`) > 0, 'os lançamentos dela também');
      await start('seis'); await save(); await closed();
      await start('seis outra vez'); await save(); await closed();
      assert.deepEqual([await saved('cinco'), await saved('seis')], [rows, 2 * rows]);
    });
    if (what) await step('muda só os centavos antes de tentar de novo', async () => {
      const total = form.getByLabel(/^Valor/).first();
      await start('sete'); await total.fill('100,10'); await form.getByLabel('Parcelas').fill('12');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await total.fill('100,15');
      await save(); await closed();
      await page.getByText(earlier).waitFor();
      assert.equal(await saved('sete'), 12);
    });
    if (/^Contas a (pagar|receber)/.test(menu)) await step('corrige depois de salvar sem resposta, e fecha', async () => {
      await start('oito');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await form.getByLabel(name).first().fill(label('corrigido'));
      await form.getByRole('button', {name: 'Cancelar'}).click();
      await page.getByText('com os dados daquela vez').waitFor();
      await page.getByRole('button', {name: open}).first().click();
      assert.equal(await form.getByLabel(name).first().inputValue(), label('corrigido'), 'o que foi corrigido continua no formulário');
      await save(); await closed();
      assert.deepEqual([await saved('oito'), await saved('corrigido')], [1, 1]);
    });
    if (proposal) await step('só a resposta dos itens se perde', async () => {
      await start('nove');
      win.broken = lose('proposal_items', true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await form.getByRole('button', {name: 'Cancelar'}).click();
      await page.getByText('já está na lista, mas pode estar incompleta').waitFor();
      await page.getByRole('row').filter({hasText: label('nove')}).filter({hasText: '50,00'}).waitFor();
    });
    const addItem = async ending => {
      await page.getByRole('row').filter({hasText: label(ending)}).getByRole('button', {name: /^Editar/}).click();
      await form.getByRole('button', {name: /Adicionar item/}).click();
      await form.getByLabel('Descrição do item 2').fill('Peça'); await form.getByLabel('Valor unitário do item 2').fill('30');
    };
    if (proposal) await step('desiste da alteração salva em parte', async () => {
      await addItem('um');
      win.broken = lose('proposal_items', true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await form.getByRole('button', {name: 'Cancelar'}).click();
      await page.getByText('Parte da alteração da proposta').waitFor();
      await page.getByRole('row').filter({hasText: label('um')}).filter({hasText: '80,00'}).waitFor();
    });
    if (proposal) await step('item novo de uma proposta que já existe', async () => {
      await addItem('dois');
      await form.getByLabel(name).first().fill(label('editada'));
      win.broken = lose('proposal_items', true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      await save(); await closed();
      assert.deepEqual(await query(`select description, total::float8 as total from proposal_items join proposals on proposals.id = proposal_id where title = '${label('editada')}' order by description`), [{description: 'Peça', total: 80}, {description: 'Serviço', total: 80}]);
    });
    passed(title);
  }

  // 3. What does not have the form of the others.
  async function tryPlanning(win) {
    const {page, form} = win;
    await win.open('Planejamento');
    for (const [open, table, amount, choose] of [
      [/Novo orçamento/, 'financial_budgets', 'Limite do mês', () => form.locator('select').nth(1).selectOption({label: 'Mercadoria'})],
      [/Nova meta/, 'financial_goals', 'Valor', () => undefined],
    ]) {
      const save = () => form.locator('.form-actions .primary').click();
      await page.getByRole('button', {name: open}).first().click();
      await choose(); await form.getByLabel(amount).fill('100');
      win.broken = lose(table, true);
      await save(); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
      await form.getByLabel(amount).fill('150');
      await save(); await page.getByText(/salv[oa] em R\$\s150,00/).waitFor();
      assert.deepEqual(await query(`select amount::float8 as amount from ${table}`), [{amount: 150}]);
      // Created on another computer meanwhile: it is not saved over without the person knowing.
      await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
      if (await form.count()) await form.getByRole('button', {name: 'Cancelar'}).click();
      await query(`delete from ${table}`);
      await win.open('Lançamentos'); await win.open('Planejamento');
      await page.getByRole('button', {name: open}).first().click();
      await choose(); await form.getByLabel(amount).fill('80');
      await query(table === 'financial_goals'
        ? `insert into financial_goals (company_id, period_start, kind, amount, created_by) values ('${company_id}', date_trunc('month', current_date), 'revenue', 70, '${ana}')`
        : `insert into financial_budgets (company_id, period_start, scope, category_id, amount, created_by) select '${company_id}', date_trunc('month', current_date), 'category', id, 70, '${ana}' from categories where name = 'Mercadoria'`);
      await save(); await form.getByText('Isto já tinha sido criado em outro lugar').waitFor();
      assert.deepEqual(await query(`select amount::float8 as amount from ${table}`), [{amount: 70}]);
      await save(); await page.getByText(/salv[oa] em R\$\s80,00/).waitFor();
      assert.deepEqual(await query(`select amount::float8 as amount from ${table}`), [{amount: 80}]);
      if (await form.count()) await form.getByRole('button', {name: 'Cancelar'}).click();
    }
    passed('Planejamento: orçamento e meta');

    // The form stays open for the next one: a try without an answer is not saved over by another one.
    await query('delete from financial_budgets');
    await win.open('Lançamentos'); await win.open('Planejamento');
    await page.getByRole('button', {name: /Novo orçamento/}).first().click();
    const save = async (category, amount) => {
      await form.locator('select').nth(1).selectOption({label: category}); await form.getByLabel('Limite do mês').fill(amount);
      await form.locator('.form-actions .primary').click();
    };
    const done = amount => page.getByText(`salvo em R$\u00a0${amount},00`).waitFor();
    const lost = async (category, amount) => {
      win.broken = lose('financial_budgets', true);
      await save(category, amount); await form.getByText(unsure).waitFor();
      win.broken = () => undefined;
    };
    await lost('Mercadoria', '100');
    await save('Marketing', '200'); await done('200');
    await page.getByText('já estava salvo').waitFor();
    await lost('Fornecedores', '300');
    await save('Marketing', '250'); await done('250');
    await page.getByText('já estava salvo').waitFor();
    await save('Administrativo', '400'); await done('400');
    assert.deepEqual((await query('select name, amount::int as amount from financial_budgets join categories on categories.id = category_id order by name')).map(row => `${row.name} ${row.amount}`),
      ['Administrativo 400', 'Fornecedores 300', 'Marketing 250', 'Mercadoria 100']);
    passed('Planejamento: um orçamento não toma o lugar de outro');
  }

  async function tryDialogs(win) {
    const {page} = win, dialog = page.getByRole('dialog');
    /** A window empties its form right after it opens: nobody types that soon, but this does. */
    const opened = async () => { await dialog.waitFor(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => setTimeout(done, 100)))); };
    await win.open('Lançamentos');
    const ready = async () => {
      await page.getByRole('button', {name: 'Criar com IA'}).click();
      await opened();
      await dialog.getByLabel('O que aconteceu?').fill('Internet de 90 reais');
      await dialog.getByRole('button', {name: 'Preparar lançamento'}).click();
      await dialog.getByRole('button', {name: 'Criar lançamento'}).waitFor();
    };
    const create = () => dialog.getByRole('button', {name: 'Criar lançamento'}).click();
    const kept = async () => [await count('transactions', `description = 'Internet' and paid_at is not null`), await count('transaction_tag_links', 'true')];
    await ready();
    win.broken = lose('transactions', true);
    await create(); await dialog.getByText(unsure).waitFor();
    win.broken = () => undefined;
    await create(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual(await kept(), [1, 1]);
    await ready();
    win.broken = async ({name}) => name === 'transaction_tag_links' ? 'lost' : undefined;
    await create(); await dialog.waitFor({state: 'detached'});
    win.broken = () => undefined;
    await page.getByText('nem todas as tags foram salvas').waitFor();
    assert.deepEqual(await kept(), [2, 1]);
    await ready();
    win.broken = lose('transactions', true);
    await create(); await dialog.getByText(unsure).waitFor();
    win.broken = () => undefined;
    await dialog.getByRole('button', {name: 'Cancelar'}).click();
    await page.getByText('já estava salvo').waitFor();
    assert.deepEqual(await kept(), [3, 2]);
    await ready();
    win.broken = lose('transactions', true);
    await create(); await dialog.getByText(unsure).waitFor();
    win.broken = () => undefined;
    await dialog.getByLabel('Valor').fill('95');
    await create(); await dialog.waitFor({state: 'detached'});
    await page.getByText(earlier).waitFor();
    assert.deepEqual(await kept(), [4, 3]);
    passed('Criar com IA: uma vez só, com as tags');

    await page.getByRole('row').filter({hasText: 'Internet'}).first().getByRole('button', {name: /^Mais opções/}).click();
    await page.getByRole('menuitem', {name: 'Tags e anexos'}).click();
    // From the disk, as the person chooses it: it says when it was last changed.
    const send = name => dialog.locator('input[type="file"]').setInputFiles(path.join(artifacts, name));
    await dialog.getByRole('button', {name: /arquivo/i}).first().waitFor();
    for (const [name, lost] of [['recibo.pdf', 'transaction_attachments'], ['nota.pdf', 'storage']]) {
      await fs.writeFile(path.join(artifacts, name), Buffer.alloc(2048));
      win.broken = lose(lost, true);
      await send(name);
      await dialog.getByText(/Verifique sua internet/).waitFor();
      if (lost === 'transaction_attachments') {
        // Refused then for another reason, the file of the row that is already there stays.
        win.broken = ({method, name}) => method === 'POST' && name === lost ? {status: 500, headers: {'access-control-allow-origin': '*'}, json: {code: '57014', message: 'canceling statement due to statement timeout'}} : undefined;
        await send(name);
        await dialog.getByText('não foi enviado').waitFor();
        assert.equal(files.size, 1);
      }
      win.broken = () => undefined;
      await send(name);
      await dialog.getByRole('button', {name: `Mais opções de ${name}`}).or(dialog.getByText(name, {exact: true})).first().waitFor();
      await dialog.getByText(/Verifique sua internet|não foi enviado/).waitFor({state: 'detached'});
      assert.equal(await count('transaction_attachments', `file_name = '${name}'`), 1);
    }
    const paths = (await query('select file_path from transaction_attachments')).map(row => row.file_path);
    assert.deepEqual([files.size, paths.every(place => [...files].some(file => decodeURIComponent(file).endsWith(place)))], [2, true]);
    await page.keyboard.press('Escape');
    passed('Anexos: o arquivo não se perde nem se repete');

    await win.open('Conciliação bancária');
    await page.getByRole('button', {name: /^Regras/}).first().click();
    await opened();
    const rule = async text => { await dialog.getByLabel('Padrão da descrição').fill(text); await dialog.getByRole('button', {name: 'Criar regra'}).click(); };
    win.broken = lose('bank_categorization_rules', true);
    await rule('claro internet');
    await dialog.getByText(unsure).waitFor();
    win.broken = () => undefined;
    await dialog.getByRole('button', {name: 'Criar regra'}).click();
    await dialog.getByText('claro internet').first().waitFor();
    assert.equal(await dialog.getByText('Já existe uma regra').count(), 0);
    await rule('claro internet');
    await dialog.getByText('Já existe uma regra').waitFor();
    assert.equal(await count('bank_categorization_rules', 'true'), 1);
    win.broken = lose('bank_categorization_rules', true);
    await rule('posto da esquina');
    await dialog.getByText(unsure).waitFor();
    await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
    await page.getByText('pode já ter sido salvo').waitFor();
    win.broken = () => undefined;
    await page.getByRole('button', {name: /^Regras/}).first().click();
    await opened();
    await rule('posto da esquina');
    await dialog.getByText('Já existe uma regra').waitFor();
    await dialog.getByText('posto da esquina').first().waitFor();
    assert.equal(await count('bank_categorization_rules', 'true'), 2);
    passed('Regras de categorização');
  }

  async function tryCompany(win) {
    const {page} = win;
    const name = page.getByLabel('Nome da nova empresa');
    const start = async text => {
      await page.getByRole('button', {name: /^Empresa ativa/}).click();
      await page.getByRole('button', {name: /^Nova empresa/}).click();
      await name.fill(text);
    };
    await start('Filial');
    win.broken = lose('create_company_with_owner', true);
    await name.press('Enter');
    await page.locator('#company-create-error').getByText(unsure).waitFor();
    // Off to check the internet, in another window: what was typed is still there.
    await name.evaluate(field => field.dispatchEvent(new FocusEvent('focusout', {bubbles: true})));
    assert.equal(await name.inputValue(), 'Filial');
    win.broken = () => undefined;
    await name.fill('Filial Norte');
    await name.press('Enter');
    await page.getByRole('button', {name: /^Empresa ativa.*Filial Norte/}).waitFor();
    assert.deepEqual((await query('select name from companies order by created_at')).map(item => item.name), ['Oficina de teste', 'Filial Norte']);
    await start('Filial Sul');
    win.broken = lose('create_company_with_owner');
    await name.press('Enter');
    await page.getByRole('button', {name: /^Empresa ativa.*Filial Sul/}).waitFor();
    assert.equal(await count('companies', 'true'), 3);
    passed('Nova empresa');

    const names = async () => (await query('select name from companies order by created_at')).map(item => item.name).slice(3);
    const active = text => page.getByRole('button', {name: new RegExp(`^Empresa ativa.*${text}`)}).waitFor();
    const lost = async (text, broken) => {
      await start(text); win.broken = broken; await name.press('Enter');
      await page.locator('#company-create-error').getByText(unsure).waitFor();
    };
    // Given up, it is in the list, and the next one is another: neither takes the name of the other.
    await lost('Loja Um', lose('create_company_with_owner', true));
    win.broken = () => undefined;
    await page.getByRole('button', {name: 'Cancelar'}).click();
    await page.getByRole('button', {name: /Loja Um/}).waitFor();
    await page.keyboard.press('Escape');
    await start('Loja Dois'); await name.press('Enter'); await active('Loja Dois');
    assert.deepEqual(await names(), ['Loja Um', 'Loja Dois']);
    // Given up without internet, and asked for again later: it is that one.
    await lost('Loja Três', lose('create_company_with_owner', true));
    await page.getByRole('button', {name: 'Cancelar'}).click();
    await page.keyboard.press('Escape');
    // The list is asked for again by itself: with it, the person would be asking for another one with the same name.
    win.broken = ({name}) => name === 'company_members' ? 'lost' : undefined;
    await start('Loja Três'); await name.press('Enter'); await active('Loja Três');
    // What another computer created meanwhile is not taken for a try that did not arrive.
    await act(`select create_company_with_owner('Loja Quatro')`);
    await lost('Loja Cinco', ({name}) => name === 'create_company_with_owner' ? 'lost' : undefined);
    win.broken = () => undefined;
    await name.press('Enter'); await active('Loja Cinco');
    // Created and answered, and then the list cannot be read.
    let gone = false;
    win.broken = async ({name}, reply) => { if (gone) return 'lost'; if (name === 'create_company_with_owner') { gone = true; return reply(); } };
    await start('Loja Seis'); await name.press('Enter'); await active('Loja Seis');
    win.broken = () => undefined;
    assert.deepEqual(await names(), ['Loja Um', 'Loja Dois', 'Loja Três', 'Loja Quatro', 'Loja Cinco', 'Loja Seis']);
    passed('Nova empresa: nenhuma troca de nome nem se repete');
  }

  // Three windows at a time, each with its own screens.
  const only = process.argv[2];
  const work = [...screens.map(screen => win => tryScreen(win, screen)), tryPlanning, tryDialogs, tryCompany].filter((_, index) => !only || String(index) === only);
  assert.ok(work.length, `Não há tela ${only}: use de 0 a ${screens.length + 2}`);
  const failures = [];
  await Promise.all(Array.from({length: Math.min(3, work.length)}, async () => {
    while (work.length) {
      const run = work.shift(), win = await newWindow();
      await run(win).catch(error => failures.push(error.message));
      await win.page.context().close();
    }
  }));
  if (failures.length) throw new Error(failures.join('\n\n=====\n'));

  assert.deepEqual({outside, unknown, pageErrors}, {outside: [], unknown: [], pageErrors: []});
  console.log(JSON.stringify({status: 'passed', results}, null, 2));
} catch (error) {
  console.log(JSON.stringify({status: 'failed', results, unknown: [...new Set(unknown)], pageErrors}, null, 2));
  console.log(error.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
  await fs.rm(artifacts, {recursive: true, force: true}).catch(() => {});
}
