// JavaScript · first access · Windows/Chromium · Node/Playwright
// A small in-memory database stands in for Supabase, so what the wizard saves is what the screens read back.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-first-access-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'first-access-fixture-key';
const address = 'http://127.0.0.1:4177';
const uid = '11111111-1111-4111-8111-111111111111';

// Columns of the real tables. Like the real server, this one refuses any other.
const columns = {
  companies: ['id', 'name', 'slug', 'created_by', 'created_at', 'updated_at', 'legal_name', 'tax_id', 'email', 'phone', 'logo_url'],
  financial_accounts: ['id', 'company_id', 'name', 'kind', 'opening_balance', 'active', 'created_at'],
};
const refuse = (status, code, message) => ({status, data: {code, message, details: null, hint: null}});

/** `startingAccounts` is what the database creates along with a company. */
function createDatabase(startingAccounts) {
  const companies = [], accounts = [];
  const tables = {companies, financial_accounts: accounts};
  const functions = {
    accept_my_company_invitations: () => 0,
    create_company_with_owner({company_name}) {
      const id = randomUUID();
      companies.push({id, name: company_name.trim(), slug: id, created_by: uid, created_at: new Date().toISOString(), logo_url: null});
      for (const account of startingAccounts) accounts.push({id: randomUUID(), company_id: id, active: true, ...account});
      return id;
    },
    get_ai_operational_context: ({p_company_id}) => ({
      accounts: accounts.filter(a => a.company_id === p_company_id && a.active).map(a => ({...a, realized_net: 0, estimated_balance: a.opening_balance})),
    }),
    get_financial_planning_context: () => ({budgets: [], goals: []}),
  };

  /** `ignored`: the rows are out of reach, and the server changes none without complaining. */
  function answer(request, ignored) {
    const url = new URL(request.url());
    const name = url.pathname.split('/').pop();
    const body = request.postDataJSON();
    if (url.pathname.includes('/rpc/')) return {status: 200, data: functions[name]?.(body) ?? []};
    if (name === 'company_members') return {status: 200, data: companies.map(company => ({role: 'owner', created_at: company.created_at, company}))};
    const rows = tables[name];
    if (!rows) return {status: 200, data: []};

    const selected = url.searchParams.get('select')?.split(',');
    const unknown = [...selected ?? [], ...Object.keys(body ?? {})].find(column => !columns[name].includes(column));
    if (unknown) return refuse(400, 'PGRST204', `Could not find the '${unknown}' column of '${name}' in the schema cache`);
    const filters = [...url.searchParams].filter(([, value]) => value.startsWith('eq.'));
    let result = ignored ? [] : rows.filter(row => filters.every(([column, value]) => String(row[column]) === value.slice(3)));
    if (request.method() === 'POST') {
      if (rows.some(row => row.id === body.id)) return refuse(409, '23505', 'duplicate key value violates unique constraint');
      result = [{id: randomUUID(), active: true, ...body}];
      rows.push(...result);
    }
    if (request.method() === 'PATCH') for (const row of result) Object.assign(row, body);
    if (!selected) return {status: 204};
    result = result.slice(0, url.searchParams.get('limit') ?? undefined).map(row => Object.fromEntries(selected.map(column => [column, row[column]])));
    if (!request.headers().accept.includes('vnd.pgrst.object')) return {status: 200, data: result};
    return result.length === 1 ? {status: 200, data: result[0]} : refuse(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
  }
  return {companies, accounts, answer};
}

const starter = {name: 'Caixa', kind: 'cash', opening_balance: 0};
const typed = {company: 'Padaria Aurora', account: 'Banco da Praça', kind: 'savings', kindLabel: 'Poupança', balance: '1.234,56', value: 1234.56};
const retyped = {company: 'Padaria Aurora Centro', account: 'Carteira do balcão', kind: 'wallet', kindLabel: 'Carteira', balance: '-87,30', value: -87.3};
const money = value => new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'}).format(value);
// Intl separates "R$" with a non-breaking space and the screens use the true minus sign.
const plain = text => text.replace(/\s/g, ' ').replace('−', '-');
const asTyped = ({account, kind, value}) => [{name: account, kind, opening_balance: value}];
const saved = db => db.accounts.map(({name, kind, opening_balance}) => ({name, kind, opening_balance}));
const wizardRequest = /companies|company_members|financial_accounts|create_company_with_owner/;

// The built app opens many times faster than the development server, and it is what people run.
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
let server, browser;
const blockedHosts = [];

async function type(page, values) {
  await page.getByLabel('Nome no Valora').fill(values.company);
  await page.getByRole('button', {name: 'Continuar', exact: true}).click();
  await page.getByLabel('Nome da conta').fill(values.account);
  await page.getByLabel('Tipo').selectOption(values.kind);
  await page.getByLabel('Saldo inicial').fill(values.balance);
  await page.getByRole('button', {name: 'Revisar', exact: true}).click();
}

/**
 * One first access, from the empty wizard to the screens. `failure` makes one request go wrong, once:
 * "refused" before anything is saved, "lost" when it was saved and only the answer did not arrive,
 * "ignored" when no row was changed.
 */
async function firstAccess({name, startingAccounts = [starter], failure, expected}) {
  const db = createDatabase(startingAccounts);
  const requests = [], pageErrors = [];
  let entered = false;
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce'});
  try {
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname !== 'valora-ui-test.invalid') { blockedHosts.push(url.hostname); return route.abort(); }
      const target = `${request.method()} ${url.pathname.replace('/rest/v1/', '')}`;
      let mode;
      if (entered && wizardRequest.test(target)) {
        const step = `${target} (${requests.filter(r => r.startsWith(target + ' ')).length + 1})`;
        requests.push(step);
        if (failure?.step === step) mode = failure.mode;
      }
      if (mode === 'refused') return route.fulfill({status: 500, json: {message: 'Falha simulada'}});
      const {status, data} = db.answer(request, mode === 'ignored');
      if (mode === 'lost') return route.abort('connectionreset');
      return route.fulfill(data === undefined ? {status} : {status, json: data});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {provider: 'email'}, user_metadata: {full_name: 'Usuário de validação'}, created_at: '2026-01-01T00:00:00Z'}}));
    }, uid);
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await type(page, typed);

    const nav = page.getByRole('navigation', {name: 'Navegação principal'});
    const alert = page.getByRole('alert');
    const enter = page.getByRole('button', {name: 'Entrar no Valora', exact: true});
    entered = true;
    // An impatient double click must not count as two.
    await enter.dblclick();
    await nav.or(alert).first().waitFor();
    const retried = await alert.isVisible();
    if (retried) {
      for (let i = 0; i < 2; i++) await page.getByRole('button', {name: 'Voltar', exact: true}).click();
      await type(page, retyped);
      await enter.click();
      await nav.waitFor();
    }
    entered = false;

    // What counts is what was typed last, saved once, and shown.
    const last = retried ? retyped : typed;
    const accounts = expected ?? asTyped(last);
    assert.deepEqual({companies: db.companies.map(company => company.name), accounts: saved(db)}, {companies: [last.company], accounts});
    await page.getByRole('heading', {name: last.company, exact: true}).waitFor();
    const balance = page.getByRole('region', {name: 'Indicadores principais'}).locator('.metric', {hasText: 'Saldo atual'}).locator('.metric-value');
    assert.equal(plain(await balance.innerText()), plain(money(accounts.reduce((sum, account) => sum + account.opening_balance, 0))));
    if (!failure) {
      assert.deepEqual(pageErrors, []);
      if (name) await page.screenshot({path: path.join(artifacts, `${name}-home.png`)});
      await nav.getByRole('button', {name: 'Contas e caixas', exact: true}).click();
      const rows = page.locator('.account-card');
      await rows.first().waitFor();
      assert.equal(await rows.count(), accounts.length);
      if (!expected) assert(plain(await rows.innerText()).includes(plain(money(last.value))) && (await rows.innerText()).includes(last.kindLabel));
      if (name) await page.screenshot({path: path.join(artifacts, `${name}-accounts.png`)});
    }
    return {requests, retried};
  } finally {
    await context.close();
  }
}

const results = [];
async function check(label, options) {
  try {
    const {requests, retried} = await firstAccess(options);
    results.push({check: label, ok: true, ...(options.failure && {secondAttempt: retried})});
    return requests;
  } catch (error) {
    results.push({check: label, ok: false, problem: error.message});
    return [];
  }
}

try {
  await build(app);
  server = await preview({...app, preview: {host: '127.0.0.1', port: 4177, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const checks = [];
  for (const [label, name, startingAccounts, steps] of [
    ['Caixa vazia', 'starter', [starter], /./],
    // The same requests as above, except for the account.
    ['sem conta', 'none', [], /POST financial_accounts|company_members \(3\)/],
  ]) {
    const requests = await check(`${label}: vale a conta digitada`, {name, startingAccounts});
    for (const step of requests.filter(request => steps.test(request))) {
      // The client repeats a read that got no answer by itself; a write is never repeated.
      const modes = step.startsWith('GET') ? ['refused'] : ['refused', 'lost'];
      if (step.startsWith('PATCH financial_accounts')) modes.push('ignored');
      for (const mode of modes) {
        checks.push([`${label}: ${mode} ${step}`, {startingAccounts, failure: {step, mode}}]);
      }
    }
  }
  for (const [label, startingAccounts] of [
    ['Caixa com saldo', [{...starter, opening_balance: 250}]],
    ['outra conta zerada', [{name: 'Banco existente', kind: 'checking', opening_balance: 0}]],
    ['Caixa vazia e outra conta', [starter, {name: 'Banco existente', kind: 'checking', opening_balance: 10}]],
  ]) checks.push([`${label}: nada muda nas contas`, {startingAccounts, expected: startingAccounts}]);

  await Promise.all(Array.from({length: 4}, async () => {
    for (let next; (next = checks.shift());) await check(...next);
  }));
  const failed = results.filter(result => !result.ok);
  console.log(JSON.stringify({results, blockedHosts, fixtureOnly: true, artifacts}, null, 2));
  assert.deepEqual(blockedHosts, []);
  assert.equal(failed.length, 0, `${failed.length} of ${results.length} checks failed`);
  assert(results.some(result => result.secondAttempt), 'No failure reached the second attempt');
} finally {
  await browser?.close();
  await server?.close();
}
