// JavaScript · regression of Início, the lists and their menus · Windows/Chromium · Node/Playwright
//
// The real app runs against a stand-in for the database, kept in memory. As in the migrations, an alert
// only changes when it is refreshed, the list leaves out the dismissed ones and the context of the panel
// still counts them all. Today is always December 24, 2026. No request leaves this computer.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-dashboard-status-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'dashboard-fixture-key';

const TODAY = '2026-12-24';
const day = offset => new Date(Date.parse(`${TODAY}T12:00:00Z`) + offset * 864e5).toISOString().slice(0, 10);
// Dates and amounts inside a message come as the database writes them: 21/12/2026 and 1,234.50.
const written = date => date.split('-').reverse().join('/');
const amountText = value => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let serial = 0;
const entry = type => (amount, dueIn, extra) => ({
  id: `entry-${++serial}`, description: `${type === 'income' ? 'Venda' : 'Compra'} ${serial}`, type, amount, due_date: day(dueIn),
  status: 'pending', paid_at: null, account_id: 'account', credit_card_id: null, ...extra,
});
const receive = entry('income');
const pay = entry('expense');
const signed = item => (item.type === 'income' ? item.amount : -item.amount);
const total = (items, value = item => item.amount) => items.reduce((sum, item) => sum + value(item), 0);

/** One company of the stand-in. The methods are named after the database functions they stand for. */
class Company {
  constructor(id, { name = 'Empresa Exemplo', role = 'owner', balance = 10000, accounts, entries = [], recurring = [], budgets = [], goals = [], planningAlerts = [], threshold = 0, rules = [], tables = {} }) {
    Object.assign(this, { id, name, role, recurring, budgets, goals, planningAlerts, threshold });
    this.rules = rules.map(rule => ({ company_id: id, id: `rule-${rule.kind}`, enabled: true, days_before: 3, horizon_days: 30, threshold: 0, ...rule }));
    this.accounts = (accounts ?? [{ id: 'account', opening_balance: balance }])
      .map(account => ({ company_id: id, name: 'Conta operacional', kind: 'checking', active: true, ...account }));
    this.entries = entries.map(item => ({ company_id: id, ...item }));
    /** The other lists of the app, by the name of their table. */
    this.tables = Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.map(row => ({ company_id: id, active: true, ...row }))]));
    this.alerts = new Map();
  }

  pending(test = () => true) { return this.entries.filter(item => item.status === 'pending' && test(item)); }

  paid(test = () => true) { return this.entries.filter(item => item.status === 'paid' && test(item)); }

  get balance() { return total(this.accounts.filter(({ active }) => active), account => account.opening_balance) + total(this.paid(), signed); }

  raise(alert) {
    if (this.rules.some(({ kind, enabled }) => kind === alert.kind && !enabled)) return;
    const id = `${this.id}:${alert.kind}:${alert.source_id}`;
    this.alerts.set(id, { id, is_read: false, is_dismissed: false, ...this.alerts.get(id), ...alert, active: true });
  }

  active() {
    const rank = { critical: 1, warning: 2, info: 3 };
    return [...this.alerts.values()].filter(({ active }) => active)
      .sort((a, b) => rank[a.severity] - rank[b.severity] || a.reference_date.localeCompare(b.reference_date));
  }

  materialize_recurring_transactions() {
    this.entries.push(...this.recurring.splice(0).map(item => ({ company_id: this.id, ...item })));
    return 0;
  }

  refresh_company_alerts() {
    for (const alert of this.alerts.values()) alert.active = false;
    for (const item of this.pending(({ due_date }) => due_date <= day(3))) {
      const late = item.due_date < TODAY;
      const [kind, severity, title] = item.credit_card_id
        ? ['card_statement_due', late ? 'critical' : 'warning', `Fatura do cartão ${late ? 'em atraso' : 'próxima do vencimento'}`]
        : [`${item.type}_${late ? 'overdue' : 'due'}`, late ? 'critical' : item.type === 'income' ? 'info' : 'warning',
          `Conta a ${item.type === 'income' ? 'receber' : 'pagar'} ${late ? 'em atraso' : 'próxima do vencimento'}`];
      const message = item.credit_card_id ? `Cartão · ${written(item.due_date)} · total de R$ ${amountText(item.amount)}.` : `${item.description} ${late ? 'venceu' : 'vence'} em ${written(item.due_date)}.`;
      const target_page = item.credit_card_id ? 'cards' : item.type === 'income' ? 'receivables' : 'payables';
      this.raise({ kind, severity, title, message, source_id: item.id, reference_date: item.due_date, amount: item.amount, target_page });
    }
    const projected = this.balance + total(this.pending(({ due_date }) => due_date <= day(30)), signed);
    if (projected < this.threshold) {
      this.raise({ kind: 'cash_projection', severity: projected < 0 ? 'critical' : 'warning', title: 'Projeção de caixa abaixo do limite', message: `Em 30 dias, o saldo projetado é de R$ ${amountText(projected)}. Limite configurado: R$ ${amountText(this.threshold)}.`, source_id: null, reference_date: day(30), amount: projected, target_page: null });
    }
    return 0;
  }

  refresh_financial_planning_alerts() {
    for (const alert of this.planningAlerts) this.raise({ message: 'Acompanhe em Planejamento.', reference_date: day(7), amount: 0, target_page: null, ...alert });
    return 0;
  }

  convert_proposal_to_receivable({ p_proposal_id }) {
    return this.tables.proposals.find(({ id }) => id === p_proposal_id).converted_transaction_id = `bill of ${p_proposal_id}`;
  }

  /** A line that is already reconciled gives its entry back, with the category that came now. */
  reconcile_bank_statement_entry_v3(body) {
    const { bank_reconciliations: done, categories } = this.tables;
    const category_id = body.p_category_id;
    if (category_id && !categories.find(({ id }) => id === category_id)?.active) throw new Error('Category is invalid for this transaction');
    const known = done.find(({ statement_reference }) => statement_reference === body.p_statement_reference);
    if (!known && done.some(({ transaction_id }) => transaction_id === body.p_transaction_id)) throw new Error('Transaction is already reconciled');
    const linked = !known && this.entries.find(({ id }) => id === body.p_transaction_id);
    if (linked && linked.account_id !== body.p_account_id) throw new Error('Transaction must belong to the selected account');
    if (linked && linked.status !== 'paid') throw new Error('Only paid transactions can be reconciled');
    const id = known?.transaction_id ?? body.p_transaction_id ?? `made-${++serial}`;
    if (!this.entries.some(entry => entry.id === id)) {
      this.entries.push({ company_id: this.id, id, description: body.p_statement_description, type: body.p_statement_type, amount: body.p_statement_amount, status: 'paid', due_date: body.p_statement_date, paid_at: `${body.p_statement_date}T12:00:00Z`, account_id: body.p_account_id, category_id: null });
    }
    if (category_id) this.entries.find(entry => entry.id === id).category_id = category_id;
    if (known) return id;
    done.push({
      company_id: this.id, id: `line-${++serial}`, account_id: body.p_account_id, transaction_id: id, statement_reference: body.p_statement_reference, statement_date: body.p_statement_date,
      statement_description: body.p_statement_description, statement_amount: body.p_statement_amount, statement_type: body.p_statement_type, reconciled_at: `${TODAY}T12:00:00Z`, created_at: `${TODAY}T12:00:00Z`,
    });
    return id;
  }

  list_company_alerts({ p_include_dismissed }) { return this.active().filter(alert => p_include_dismissed || !alert.is_dismissed); }

  set_alert_state({ p_alert_id, p_action }) {
    Object.assign(this.alerts.get(p_alert_id), { read: { is_read: true }, unread: { is_read: false }, dismiss: { is_read: true, is_dismissed: true }, restore: { is_dismissed: false } }[p_action]);
  }

  get_financial_planning_context() { return { budgets: this.budgets, goals: this.goals }; }

  get_ai_operational_context() {
    const both = items => ({ receivable: total(items.filter(({ type }) => type === 'income')), payable: total(items.filter(({ type }) => type === 'expense')) });
    const late = both(this.pending(({ due_date }) => due_date < TODAY));
    const month = both(this.paid());
    const result = { income: month.receivable, expense: month.payable, result: month.receivable - month.payable };
    const alerts = this.active();
    return {
      cash: { current_balance: this.balance, realized_net_all_time: result.result },
      accounts: this.accounts.filter(({ active }) => active)
        .map(account => ({ ...account, estimated_balance: account.opening_balance + total(this.paid(({ account_id }) => account_id === account.id), signed) })),
      current_month_realized: result,
      monthly_realized_trend: [{ month: TODAY.slice(0, 7), ...result }],
      pending: both(this.pending()),
      overdue: { receivable_amount: late.receivable, payable_amount: late.payable },
      next_30_days: both(this.pending(({ due_date }) => due_date >= TODAY && due_date <= day(30))),
      upcoming_30_days: this.pending(({ due_date }) => due_date <= day(30)).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 12)
        .map(({ type, description, due_date, amount }) => ({ type, description, due_date, amount, partner: null })),
      // As of the last refresh, dismissed ones included, ten at most and without their kind.
      alerts: {
        active_count: alerts.length, critical_count: alerts.filter(({ severity }) => severity === 'critical').length,
        items: alerts.slice(0, 10).map(({ severity, title, message }) => ({ severity, title, message })),
      },
    };
  }
}

const userId = '11111111-1111-4111-8111-111111111111';
const blockedHosts = [];

/** A window of the app. `open` gives it another set of companies and starts it over. */
async function createWindow(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', reducedMotion: 'reduce' });
  await context.clock.install({ time: new Date(`${TODAY}T10:00:00-03:00`) });
  let companies = [];
  const failing = new Set();
  const denied = new Set();
  const waits = new Map();
  const writes = [];
  const errors = [];

  await context.route(/^https?:\/\/(?!127\.0\.0\.1:4180\/)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== 'valora-ui-test.invalid') { blockedHosts.push(url.hostname); return route.abort(); }

    const method = request.method();
    // A file that is sent has the name of its folder here, as the ones that are removed.
    const stored = url.pathname.startsWith('/storage/');
    const name = url.pathname.split('/').at(stored ? 4 : -1);
    const body = stored ? {} : request.postDataJSON() ?? {};
    // With a "?" at the end, it fails without an answer.
    const silent = () => failing.has(`${method} ${name}?`);
    const fails = () => failing.has(name) || failing.has(`${method} ${name}`) || silent();
    const reply = (data, { status = 200, ...headers } = {}) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(data),
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', ...headers },
    });
    // The code says that the server answered: without one, nobody knows whether it was saved.
    const failure = () => reply({ ...(!silent() && { code: 'XX000' }), message: 'Falha simulada' }, { status: 500 });

    if (url.pathname.includes('/rpc/')) {
      // Asked for by the id of something else, it is of the first company.
      const company = companies.find(({ id, alerts }) => id === body.p_company_id || alerts.has(body.p_alert_id)) ?? companies[0];
      // What reads answers with how things were when it was asked; what writes only does it at the end.
      const reads = /^(get|list)_/.test(name) && company?.[name]?.(body);
      await waits.get(`${name} ${company?.id}`)?.();
      if (failing.has(name)) return failure();
      if (!/^(get|list|refresh|materialize|accept)_/.test(name)) writes.push(name);
      let answer;
      try {
        answer = reads || (company?.[name]?.(body) ?? null);
      } catch ({ message }) {
        return reply({ message }, { status: 400 });
      }
      return reply(answer);
    }
    if (fails()) return failure();
    if (url.pathname.startsWith('/functions/')) return reply(await companies[0][name](body));
    if (url.pathname === '/auth/v1/user') return reply({ id: userId, email: 'teste@example.invalid', user_metadata: { full_name: 'Usuário de validação' } });

    // A row that is changed by its id alone is of the first company.
    const turn = waits.get(`${method} ${name} ${url.searchParams.get('company_id')?.slice(3) ?? companies[0]?.id}`)?.();
    if (method !== 'GET') {
      await turn;
      if (fails()) return failure();
      writes.push(`${method} ${name}`);
    }
    /** What a change answers: the rows, when they were asked for, or only one. */
    const changed = rows => reply(/object/.test(request.headers().accept) ? rows[0] : /representation/.test(request.headers().prefer) ? rows : null);
    if (method === 'POST') {
      if (denied.has(name)) return reply({ code: '42501', message: `new row violates row-level security policy for table "${name}"` }, { status: 403 });
      if (name === 'transaction_tag_links' && companies[0].tables[name]?.some(link => link.tag_id === body.tag_id && link.transaction_id === body.transaction_id)) {
        return reply({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
      }
      const added = [body].flat().map(row => ({ id: `new-${++serial}`, active: true, created_at: `${TODAY}T12:00:00Z`, ...row }));
      const company = companies[0];
      if (!stored) ({ transactions: company.entries, financial_accounts: company.accounts }[name] ?? (company.tables[name] ??= [])).push(...added);
      return stored ? reply({ Id: name, Key: name }) : changed(added);
    }
    const rows = {
      companies: companies.map(({ id, name }) => ({ id, name })),
      company_members: companies.map(({ id, name, role }) => ({ role, created_at: '2026-01-01', company: { id, name, slug: id, created_at: '2026-01-01', logo_url: null } })),
      financial_accounts: companies.flatMap(({ accounts }) => accounts),
      automation_rules: companies.flatMap(({ rules }) => rules),
      transactions: companies.flatMap(({ entries }) => entries),
    }[name] ?? companies.flatMap(({ tables }) => tables[name] ?? []);
    // Taken out of the company, this person finds nothing of it any more.
    const found = rows.filter(row => !companies[0].left && [...url.searchParams].every(([column, condition]) => {
      const [, operator, value] = /^(eq|neq|lte|gte|in)\.(.*)$/.exec(condition) ?? [];
      const own = String(row[column]);
      const among = () => value.slice(1, -1).split(',').some(one => one.replaceAll('"', '') === own);
      return !operator || !(column in row) || { eq: own === value, neq: own !== value, lte: own <= value, gte: own >= value, in: operator === 'in' && among() }[operator];
    }));
    if (method !== 'GET' && denied.has(name)) return changed([]);
    if (method === 'PATCH') { found.forEach(row => Object.assign(row, body)); return changed(found); }
    if (method === 'DELETE') {
      const without = list => list?.filter(row => !found.includes(row));
      for (const company of companies) {
        company.entries = without(company.entries);
        company.accounts = without(company.accounts);
        company.tables[name] = without(company.tables[name]);
      }
      return changed(found);
    }
    // Only these lists: the scenarios about the entries were written for the order they are given in.
    if (companies.some(({ tables }) => tables[name])) {
      for (const [column, way] of (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map(part => part.split('.')).reverse()) {
        found.sort((a, b) => (way === 'desc' ? -1 : 1) * (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0));
      }
    }
    const from = Number(url.searchParams.get('offset') ?? 0);
    const part = structuredClone(found.slice(from, from + Number(url.searchParams.get('limit') ?? 1000)));
    await turn;
    return reply(part, { 'content-range': `${from}-${from + part.length - 1}/${found.length}` });
  });

  await context.addInitScript(({ userId }) => {
    const exp = Date.UTC(2100, 0, 1) / 1000;
    const jwt = [{ alg: 'HS256', typ: 'JWT' }, { sub: userId, role: 'authenticated', exp }].map(part => btoa(JSON.stringify(part))).join('.') + '.fixture';
    localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({
      access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: exp,
      user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Usuário de validação' }, created_at: '2026-01-01T00:00:00Z' },
    }));
    localStorage.setItem('valora.activeCompanyId', 'company-1');
    // Every state the banner goes through, however short: a green that lasts one frame is still a wrong green.
    // And every time a list gives its place to the shape it has while it loads.
    window.seen = [];
    window.reloads = 0;
    new MutationObserver(() => {
      const title = document.querySelector('.executive-status-banner strong')?.textContent;
      if (title && title !== window.seen.at(-1)) window.seen.push(title);
      if (document.querySelector('.loading-state')) window.reloads += 1;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { userId });

  const page = await context.newPage();
  const unanswered = new Set();
  page.on('request', request => unanswered.add(request));
  for (const event of ['requestfinished', 'requestfailed']) page.on(event, request => unanswered.delete(request));
  page.on('pageerror', error => errors.push(error.message));
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });

  /** Waits for the screen to say exactly this, and shows what it said instead when it does not. */
  async function settle(read, expected, what) {
    const until = Date.now() + 10000;
    let now;
    do {
      now = await page.evaluate(read);
      if (JSON.stringify(now) === JSON.stringify(expected)) return;
      await page.waitForTimeout(40);
    } while (Date.now() < until);
    assert.deepEqual(now, expected, what);
  }

  return {
    page,
    form: page.locator('form.form-panel'),
    /** A field of the form, by the beginning of its label. */
    field: label => page.locator('form.form-panel').getByLabel(new RegExp(`^${label}`)).first(),
    /** What fails from now on: a table or a function of the database, or only some of its requests ("GET cost_centers"). */
    failing,
    /** The tables that this person can no longer change: as in the database, that is accepted and changes no row, and a new one is refused. */
    denied,
    /** What was changed since the last time this was read. What is held only counts after `release`. */
    writes: () => writes.splice(0),
    get companies() { return companies; },
    async open(data) {
      companies = [data].flat().map((company, index) => new Company(`company-${index + 1}`, company));
      failing.clear();
      denied.clear();
      waits.clear();
      writes.length = 0;
      await page.clock.resume(); // a scenario may have stopped it
      await page.goto('http://127.0.0.1:4180');
    },
    /**
     * From now on this function of the database, or this request to a table ("PATCH cost_centers"), only answers after
     * `release`. `asked` waits for the first one, and with `spare` new ones stop waiting.
     */
    hold(name, company = companies[0]) {
      const answer = Promise.withResolvers();
      const asked = Promise.withResolvers();
      const spare = () => waits.delete(`${name} ${company.id}`);
      waits.set(`${name} ${company.id}`, () => { asked.resolve(); return answer.promise; });
      return {
        asked: () => Promise.race([asked.promise, page.waitForTimeout(10000).then(() => assert.fail(`Nobody asked for ${name}`))]),
        spare,
        release() { spare(); answer.resolve(); },
      };
    },
    status: (tone, title, text) => settle(() => {
      const banner = document.querySelector('.executive-status-banner');
      return banner && [banner.classList[1], banner.querySelector('strong').textContent, banner.querySelector('p').textContent.replace(/\s/g, ' ')];
    }, [tone, title, text], 'status banner'),
    attention: (...titles) => settle(() => {
      const panel = [...document.querySelectorAll('.panel')].find(node => node.querySelector('h2')?.textContent === 'Atenção agora');
      return panel && [...panel.querySelectorAll('.signal strong')].map(node => node.firstChild.textContent);
    }, titles, 'Atenção agora'),
    unread: count => settle(() => Number(document.querySelector('.nav-alert-badge')?.textContent ?? 0), count, 'unread alerts in the menu'),
    /** The button of the banner, or null when it has none. */
    button: label => settle(() => document.querySelector('.executive-status-action')?.textContent.trim() ?? null, label, 'button of the banner'),
    /** What Alertas says when it has nothing to list, and the button it offers. */
    empty: (text, action = null) => settle(() => {
      const box = document.querySelector('.empty-state');
      return box && [...box.querySelectorAll('strong, p')].map(node => node.textContent).concat(box.querySelector('button')?.textContent ?? null);
    }, ['Nenhum alerta na lista', text, action], 'empty list of alerts'),
    tab: label => settle(() => document.querySelector('.view-tabs [aria-pressed="true"]')?.textContent, label, 'tab of the reports'),
    /** What each row offers: in sight and, after the ⋯, in its menu. */
    offers: rows => settle(() => [...document.querySelectorAll('tr, .file-list > li')].filter(row => row.querySelector('.row-menu')).map(row => {
      const words = nodes => [...nodes].map(node => node.textContent).join(', ');
      const name = row.querySelector('strong, .cell-child > div').firstChild.textContent;
      return `${name}: ${words(row.querySelectorAll('.record-actions > button'))} ⋯ ${words(row.querySelectorAll('[role="menuitem"]'))}`;
    }), rows, 'actions of the rows'),
    /** The ⋯ of a row, by the name of its menu, and an option of the menu that is open. */
    more: name => page.getByRole('button', { name: `Mais opções de ${name}`, exact: true }),
    option: name => page.getByRole('menuitem', { name, exact: true }),
    /** Every row has saved what was asked of it. The list was read again too, except in Recorrências, where that comes after. */
    idle: () => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]')),
    /** The server has answered everything, and nothing else was asked for after that. */
    async answered() {
      for (let still = 0; still < 3; still += 1) {
        if (unanswered.size) still = 0;
        await page.waitForTimeout(20);
      }
    },
    /** The names of the menus on the screen, or in the window in front of it. */
    menus: names => settle(() => {
      const box = [...document.querySelectorAll('[aria-modal="true"]')].at(-1) ?? document;
      return [...box.querySelectorAll('.row-more > button')].map(node => node.getAttribute('aria-label').replace('Mais opções de ', ''));
    }, names, 'names of the menus'),
    /** Whether a list went back to the shape it has while it loads, since the last time this was read. */
    reloaded: () => page.evaluate(() => { const count = window.reloads; window.reloads = 0; return count > 0; }),
    /** Who has the focus: its name, or what it says. */
    focus: name => settle(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent, name, 'focus'),
    /** The row that has the focus as a whole, by its name. */
    onRow: name => settle(() => document.activeElement.matches('tr, li') && document.activeElement.querySelector('strong, .cell-child > div').firstChild.textContent, name, 'row with the focus'),
    /** The messages of error on the screen, from top to bottom. */
    said: (...texts) => settle(() => [...document.querySelectorAll('[role="alert"]')].map(node => (node.querySelector('.notice-copy') ?? node).textContent), texts, 'messages'),
    /** The last message is whole in the window, with nothing over it. */
    inSight: () => page.waitForFunction(() => {
      const box = [...document.querySelectorAll('[role="alert"]')].at(-1)?.getBoundingClientRect();
      return box && [box.top + 2, box.bottom - 2].every(y => document.elementFromPoint(box.left + box.width / 2, y)?.closest('[role="alert"]'));
    }),
    /** What `press` saves is saved, and from then on `list` cannot be read: the screen says so, and saves nothing else. */
    async savedUnread(change, list, press) {
      const saving = this.hold(change);
      writes.length = 0;
      await press();
      await saving.asked();
      failing.add(list);
      saving.release();
      await this.said(UNREAD);
      assert.deepEqual(this.writes(), [change]);
      failing.delete(list);
    },
    edit: name => page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Editar', exact: true }),
    /** Gives these lines of a bank statement to Conciliação, once it takes them: what each one says, and its amount. */
    statement: (...lines) => page.locator('input[type="file"]:enabled').setInputFiles({
      name: 'extrato.csv', mimeType: 'text/csv',
      buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([text, amount]) => `${written(TODAY)};${text};${amount.toFixed(2).replace('.', ',')}`)].join('\n')),
    }),
    metric: (label, value) => page.locator('.metric', { hasText: label }).first().filter({ hasText: value }).waitFor(),
    go: label => nav.getByRole('button', { name: new RegExp(`^${label}(,|$)`) }).click(),
    seen: () => page.evaluate(() => window.seen.splice(0)),
    async close() {
      await context.unrouteAll({ behavior: 'ignoreErrors' });
      await context.close();
      assert.deepEqual(errors, []);
    },
  };
}

const critical = (title, text) => ['critical', title, text];
const warning = (title, text) => ['warning', title, text];
const healthy = text => ['healthy', 'Finanças em ordem', text];
const overdue = 'Há contas em atraso';
const checking = ['neutral', 'Conferindo os alertas', 'Em instantes, o resumo das finanças aparece aqui.'];
const unchecked = ['neutral', 'Não foi possível conferir os alertas', 'Sem eles, não dá para dizer se está tudo em ordem.'];
const lowCash = 'Projeção de caixa abaixo do limite';
const overLimit = { kind: 'goal_risk', severity: 'warning', title: 'Limite mensal de despesas em risco', source_id: 'goal' };
const budget = (name, used, alert_percent = 80) => ({ id: `budget-${name}`, scope: 'category', name, amount: 100, alert_percent, realized: used, pending: 0, committed: used, remaining: 100 - used, usage_ratio: used / 100 });
const cashGoal = balance => ({ id: 'goal-cash', kind: 'cash', amount: 1000, current_value: balance, projected_value: balance, current_ratio: balance / 1000, projected_ratio: balance / 1000, on_track: balance >= 1000 });
// The rows of the other lists, with what each screen needs of them.
const row = (name, more) => ({ id: name, name, ...more });
const center = (name, more) => row(name, { description: null, ...more });
const category = (name, more) => row(name, { type: 'expense', parent_id: null, dre_group: null, ...more });
const card = (name, more) => row(name, { brand: 'Visa', last_four: '1234', credit_limit: 100, closing_day: 25, due_day: 5, default_payment_account_id: null, ...more });
const partner = (kind, name, more) => row(name, { kind, document: null, email: null, phone: null, city: null, notes: null, ...more });
const planned = (kind, more) => ({ id: kind, kind, scope: kind, category_id: null, cost_center_id: null, period_start: `${TODAY.slice(0, 7)}-01`, amount: 100, alert_percent: 80, ...more });
const recurringRule = (description, more) => ({ id: description, description, type: 'expense', amount: 100, frequency: 'monthly', interval_count: 1, start_date: day(-60), next_due_date: day(9), end_date: null, account_id: null, category_id: null, cost_center_id: null, partner_id: null, ...more });
const textRule = (pattern, more) => ({ id: pattern, pattern, match_mode: 'contains', transaction_type: 'expense', category_id: 'Contas', priority: 100, created_at: TODAY, updated_at: TODAY, ...more });
const proposal = (title, status, more) => ({ id: title, title, status, proposal_number: 1, customer_id: 'Ana', issue_date: day(-20), valid_until: day(9), notes: null, subtotal: 100, discount: 0, total: 100, converted_transaction_id: null, ...more });
/** A statement as the banks export it, with the number that they give to each movement. */
const ofx = (...movements) => ({
  name: 'extrato.ofx', mimeType: 'application/x-ofx',
  buffer: Buffer.from(movements.map(([text, amount, number, date = TODAY]) => `<STMTTRN>\n<DTPOSTED>${date.replaceAll('-', '')}\n<TRNAMT>${amount.toFixed(2)}\n<FITID>${number}\n<MEMO>${text}\n</STMTTRN>`).join('\n')),
});
const file = (name, entry, more) => ({ id: name, transaction_id: entry, file_name: name, file_path: name, mime_type: 'application/pdf', file_size: 2048, created_at: `${TODAY}T12:00:00Z`, ...more });
/** The lists with a form: their table, the button that opens it, the field that tells the records apart and what else is required. */
const listForms = {
  'Contas e caixas': ['financial_accounts', 'Nova conta', 'Nome'],
  'Cartões': ['credit_cards', 'Novo cartão', 'Nome', { 'Limite': '100' }],
  'Clientes': ['business_partners', 'Novo cliente', 'Nome'],
  'Categorias': ['categories', 'Nova categoria', 'Nome'],
  'Centros de custo': ['cost_centers', 'Novo centro', 'Nome'],
  'Recorrências': ['recurring_rules', 'Nova recorrência', 'Descrição', { 'Valor': '100' }],
  'Propostas': ['proposals', 'Nova proposta', 'Título', { 'Descrição do item 1': 'Serviço', 'Valor unitário do item 1': '100' }],
  'Lançamentos': ['transactions', 'Novo lançamento', 'Descrição', { 'Valor': '100' }],
  'Planejamento': ['financial_budgets', '', 'Limite do mês'],
};
/** One record of each of these names in every list. */
const inEveryList = (...names) => ({
  accounts: names.map(name => row(name, { opening_balance: 0 })),
  entries: names.map((name, index) => pay(100, index, { id: name, description: name })),
  tables: {
    credit_cards: names.map(name => card(name)), categories: names.map(name => category(name)), cost_centers: names.map(name => center(name)),
    business_partners: names.map(name => partner('both', name)), recurring_rules: names.map(name => recurringRule(name)),
    proposals: names.map(name => ({ ...proposal(name, 'sent'), customer_id: name })), team_invitations: [],
    proposal_items: names.map(name => ({ id: `item of ${name}`, proposal_id: name, description: 'Serviço', quantity: 1, unit_price: 100, sort_order: 0 })),
    financial_budgets: names.map(name => planned('category', { id: name, category_id: name })),
  },
});
/** What a screen says when only the reading that follows a change fails. */
const UNREAD = 'A mudança foi salva, mas não foi possível atualizar a lista. Verifique sua internet e abra esta tela de novo para conferir.';
const NO_ACCESS = 'Nada foi salvo: seu acesso a esta empresa mudou e não permite mais esta alteração. Fale com quem administra a empresa.';
const spending = share => ({ id: 'goal', kind: 'expense', amount: 1000, current_value: 0, projected_value: 1000 * share, current_ratio: 0, projected_ratio: share, on_track: share <= 1 });

/**
 * Presses the first of these buttons, which goes away with its row, and then the same place again: the row that came
 * there only answers after there was time to see it.
 */
async function pressInPlace({ page, writes, answered }, buttons, change) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const { x, y, width, height } = await buttons.first().boundingBox();
  const press = () => page.mouse.click(x + width / 2, y + height / 2);
  const count = await buttons.count();
  writes();
  await press();
  await buttons.nth(count - 1).waitFor({ state: 'detached' });
  await page.clock.runFor(600);
  await press();
  await page.waitForTimeout(100);
  assert.deepEqual([writes(), await buttons.count()], [[change], count - 1]);
  await answered();
  await page.clock.runFor(1000);
  await press();
  await buttons.nth(count - 2).waitFor({ state: 'detached' });
  await page.waitForTimeout(100);
  assert.deepEqual(writes(), [change]);
  await answered();
  await page.clock.runFor(1000);
  await page.clock.resume();
}

/** Types in a date field key by key. In < > there is the name of another key, or the part of the date that is clicked. */
async function typeDate(page, input, text) {
  await input.focus();
  for (const [, name, key] of text.matchAll(/<([\w+]+)>|(.)/g)) {
    const part = { day: 21, month: 48, year: 82 }[name];
    if (part) await input.click({ position: { x: part, y: 20 } });
    else await page.keyboard.press(name ?? key);
  }
}

/** Proposals with one step to take each, and the clock stopped. */
function proposalSteps(app) {
  const { page } = app;
  const step = title => page.getByRole('row').filter({ hasText: title }).locator('.record-actions > button').first();
  return {
    step,
    async list(status, titles = ['Reforma', 'Pintura', 'Jardim'], name = 'Ana') {
      await app.open({ tables: { business_partners: [partner('customer', 'Ana', { name })], proposals: titles.map((title, index) => proposal(title, status, { proposal_number: 9 - index })) } });
      await app.go('Propostas');
      await step('Jardim').waitFor();
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    },
    /** Pressed before there was time to see that it is another step or another proposal: nothing is asked. Then it is time. */
    async tooSoon(press, time = 600) {
      await app.idle();
      await page.clock.runFor(time);
      await press();
      await page.waitForTimeout(100);
      assert.deepEqual(app.writes(), []);
      await page.clock.runFor(150);
      await app.idle();
    },
  };
}

/** Whether a field, or the frame around it, is marked as refused. */
const isRed = field => field.evaluate(node => {
  const frame = node.closest('.input-group') ?? node;
  const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'color: var(--valora-danger)' }));
  const red = getComputedStyle(probe).color;
  probe.remove();
  return getComputedStyle(frame).borderTopColor === red;
});

const scenarios = {
  'nothing wrong: green, with the balance in 30 days': async app => {
    await app.open({ entries: [receive(2000, 10), pay(1000, 12)] });
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 11.000,00.'));
    await app.button('Ver alertas');
    await app.attention('Nenhum alerta prioritário');
  },

  'cash below zero in the middle of the 30 days: the day and the amount, the same as in the reports': async app => {
    await app.open({ balance: 1000, entries: [pay(5000, 5), receive(9000, 20)] });
    await app.status(...critical('O caixa fica negativo em 29/12', 'Menor saldo previsto: −R$ 4.000,00.'));
    await app.metric('Saldo atual', 'R$ 1.000,00');
    await app.metric('Saldo previsto em 30 dias', 'R$ 5.000,00');
    assert(!(await app.seen()).includes('Finanças em ordem'));
    await app.page.getByRole('button', { name: 'Ver projeção' }).click();
    await app.tab('Projeção');
    await app.status('critical', 'Risco de caixa negativo em 29/12/2026', 'Menor saldo previsto: −R$ 4.000,00 em 29/12/2026.');
    await app.metric('Saldo atual', 'R$ 1.000,00');
    await app.go('Início');
    await app.go('Relatórios');
    await app.tab('Fluxo de caixa');
  },

  'an inactive account is left out of the cash, here and in the reports': async app => {
    await app.open({
      accounts: [{ id: 'account', opening_balance: 1000 }, { id: 'old', opening_balance: 800, active: false }],
      entries: [receive(500, -9, { status: 'paid', paid_at: '2026-12-15T15:00:00Z' }), pay(5000, 5), receive(9000, 1, { account_id: 'old' }), pay(200, 6, { account_id: null })],
    });
    await app.status(...critical('O caixa fica negativo em 29/12', 'Menor saldo previsto: −R$ 3.700,00 em 30/12.'));
    await app.metric('Saldo atual', 'R$ 1.500,00');
    await app.page.getByRole('button', { name: 'Abrir projeção completa' }).click();
    await app.tab('Projeção');
    await app.status('critical', 'Risco de caixa negativo em 29/12/2026', 'Menor saldo previsto: −R$ 3.700,00 em 30/12/2026.');
    await app.metric('Saldo atual', 'R$ 1.500,00');
  },

  'each way the cash can fall short is told apart': async app => {
    for (const [data, expected] of [
      [{ balance: -500, entries: [receive(2000, 5)] }, critical('O caixa está negativo hoje', 'Saldo atual: −R$ 500,00.')],
      [{ balance: -500, entries: [pay(300, 5)] }, critical('O caixa está negativo hoje', 'Menor saldo previsto: −R$ 800,00 em 29/12.')],
      [{ balance: -500, entries: [pay(300, 0)] }, critical('O caixa está negativo hoje', 'Menor saldo previsto: −R$ 800,00 com o que vence hoje ou já venceu.')],
      [{ balance: 1000, entries: [pay(3000, 0)] }, critical('O caixa fica negativo com o que vence hoje ou já venceu', 'Menor saldo previsto: −R$ 2.000,00.')],
      [{ balance: 1000, entries: [pay(3000, 0), pay(500, 7)] }, critical('O caixa fica negativo com o que vence hoje ou já venceu', 'Menor saldo previsto: −R$ 2.500,00 em 31/12.')],
      [{ balance: 1000, entries: [pay(3000, -2)] }, critical('O caixa fica negativo com o que vence hoje ou já venceu', 'Menor saldo previsto: −R$ 2.000,00. Também há R$ 3.000,00 a pagar em atraso.')],
      [{ balance: -500, entries: [pay(100, -2), pay(300, 5)] }, critical('O caixa está negativo hoje', 'Menor saldo previsto: −R$ 900,00 em 29/12, já com as contas em atraso. Também há R$ 100,00 a pagar em atraso.')],
      [{ balance: 1000, entries: [pay(5000, 10), receive(9000, -5)] }, critical('Sem receber o que está em atraso, o caixa fica negativo', 'Saldo previsto em 30 dias: −R$ 4.000,00. Também há R$ 9.000,00 a receber em atraso.')],
      [{ balance: 1000, entries: [pay(950, 5), receive(5000, 14)] }, warning('O caixa fica apertado em 29/12', 'Menor saldo previsto: R$ 50,00.')],
      [{ balance: 60, entries: [receive(5000, 14)] }, warning('O caixa está apertado hoje', 'Saldo atual: R$ 60,00.')],
      [{ balance: 1000, entries: [pay(5000, 14)] }, critical('O caixa fica negativo em 07/01/27', 'Menor saldo previsto: −R$ 4.000,00.')],
    ]) {
      await app.open(data);
      await app.status(...expected);
      await app.button('Ver projeção');
      assert(!(await app.seen()).includes('Finanças em ordem'), expected[1]);
    }
  },

  'with more than one problem, the worst has the title and the button, and the others follow': async app => {
    await app.open({ balance: 1000, entries: [pay(5000, 5), pay(200, -3), receive(900, -1)], goals: [spending(1.2)] });
    await app.status(...critical('O caixa fica negativo em 29/12', 'Menor saldo previsto: −R$ 3.300,00, já com as contas em atraso. Também há R$ 200,00 a pagar em atraso, R$ 900,00 a receber em atraso e 1 meta em risco.'));
    await app.button('Ver projeção');
    await app.open({ balance: 1000, entries: [pay(500, -3), pay(450, 5)] });
    await app.status(...critical(overdue, 'R$ 500,00 a pagar. O caixa fica apertado em 29/12.'));
    await app.button('Ver alertas');
    await app.page.getByRole('button', { name: 'Ver alertas' }).click();
    await app.page.getByRole('heading', { name: 'Alertas', level: 1 }).waitFor();
  },

  'what falls due soon is routine and keeps the green': async app => {
    await app.open({ entries: [pay(100, 1), receive(200, 2), pay(300, 3, { credit_card_id: 'card' })] });
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 9.800,00.'));
    await app.attention('Conta a pagar próxima do vencimento', 'Fatura do cartão próxima do vencimento', 'Conta a receber próxima do vencimento');
    await app.unread(3);
  },

  'overdue bill, card statement and money to receive take the green off': async app => {
    await app.open({ entries: [pay(500, -3), pay(700, -2, { credit_card_id: 'card' }), receive(900, -1)] });
    await app.status(...critical(overdue, 'R$ 1.200,00 a pagar e R$ 900,00 a receber.'));
    await app.attention('Conta a pagar em atraso', 'Fatura do cartão em atraso', 'Conta a receber em atraso');
  },

  'a dismissed alert does not show or count': async app => {
    await app.open({ threshold: 50000, entries: [receive(2000, 10)] });
    await app.status(...warning(lowCash, 'Saldo previsto em 23/01/27: R$ 12.000,00.'));
    await app.button('Ver projeção');
    await app.attention(lowCash);
    await app.unread(1);
    await app.go('Alertas');
    await app.page.getByRole('button', { name: 'Dispensar', exact: true }).click();
    await app.empty('Você dispensou 1 alerta, mas o motivo dele continua.', 'Mostrar dispensados');
    await app.seen();
    await app.go('Início');
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    await app.attention('Nenhum alerta prioritário');
    await app.unread(0);
    assert(!(await app.seen()).includes(lowCash));
  },

  'an empty list of alerts never says that all is well: it says what is out of it': async app => {
    const { page } = app;
    const choice = page.getByRole('checkbox', { name: 'Mostrar dispensados' });
    const show = page.getByRole('button', { name: 'Mostrar dispensados' });
    const dismiss = async title => {
      await page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Dispensar', exact: true }).click();
      await page.getByRole('listitem').filter({ hasText: title }).waitFor({ state: 'detached' });
    };
    const nothing = 'Quando uma conta estiver para vencer, atrasar ou o caixa projetado cair demais, o aviso aparece aqui.';

    await app.open({ entries: [pay(350, -5), receive(900, -1)] });
    await app.go('Alertas');
    await dismiss('Conta a pagar em atraso');
    await dismiss('Conta a receber em atraso');
    await app.empty('Você dispensou 2 alertas, mas o motivo deles continua.', 'Mostrar dispensados');
    // They are already here: showing them waits for no answer, and who uses the keyboard goes on from the choice.
    const slow = app.hold('list_company_alerts');
    await show.click();
    await page.getByRole('button', { name: 'Restaurar' }).nth(1).waitFor();
    assert.deepEqual([await choice.isChecked(), await choice.evaluate(node => node === document.activeElement)], [true, true]);
    slow.release();
    await choice.uncheck();
    await app.empty('Você dispensou 2 alertas, mas o motivo deles continua.', 'Mostrar dispensados');
    // Restored, the alert leads to the bill again.
    await show.click();
    await page.getByRole('listitem').filter({ hasText: 'Conta a pagar em atraso' }).getByRole('button', { name: 'Restaurar' }).click();
    await page.getByRole('button', { name: 'Ver contas a pagar' }).click();
    await page.getByRole('heading', { name: 'Contas a pagar', level: 1 }).waitFor();
    await app.go('Alertas');
    await dismiss('Conta a pagar em atraso');
    await app.empty('Você dispensou 2 alertas, mas o motivo deles continua.', 'Mostrar dispensados');
    // What was paid is no longer a reason, dismissed or not.
    app.companies[0].entries[0].status = 'paid';
    await page.getByRole('button', { name: 'Atualizar alertas' }).click();
    await app.empty('Você dispensou 1 alerta, mas o motivo dele continua.', 'Mostrar dispensados');
    app.companies[0].entries[1].status = 'paid';
    await page.getByRole('button', { name: 'Atualizar alertas' }).click();
    await app.empty(nothing);

    await app.open({ entries: [pay(350, -5)], rules: [{ kind: 'expense_overdue', enabled: false }, { kind: 'cash_projection' }] });
    await app.status(...warning(overdue, 'R$ 350,00 a pagar.'));
    await app.button('Ver contas a pagar');
    await app.go('Alertas');
    await app.empty('1 regra está desligada e não gera alertas.');
    await app.open({ entries: [pay(350, -5), pay(50, 1)], rules: [{ kind: 'expense_overdue', enabled: false }, { kind: 'income_due', enabled: false }] });
    await app.go('Alertas');
    await dismiss('Conta a pagar próxima do vencimento');
    await app.empty('Você dispensou 1 alerta, mas o motivo dele continua. 2 regras estão desligadas e não geram alertas.', 'Mostrar dispensados');

    // With nothing registered there is nothing to be in order.
    await app.open({ balance: 0 });
    await app.go('Alertas');
    await app.empty(nothing);
  },

  'dismissing the alert of an overdue bill does not pay it: the amount stays, and the button opens the bills': async app => {
    const dismiss = async title => {
      await app.go('Alertas');
      await app.page.getByRole('button', { name: 'Dispensar', exact: true }).first().click();
      await app.page.getByText(title).waitFor({ state: 'detached' });
      await app.go('Início');
    };
    for (const [bill, title, text, screen] of [
      [pay(500, -3), 'Conta a pagar em atraso', 'R$ 500,00 a pagar.', 'Contas a pagar'],
      [receive(900, -1), 'Conta a receber em atraso', 'R$ 900,00 a receber.', 'Contas a receber'],
    ]) {
      const label = `Ver ${screen.toLowerCase()}`;
      await app.open({ entries: [bill] });
      await app.status(...critical(overdue, text));
      await app.button('Ver alertas');
      await dismiss(title);
      await app.status(...warning(overdue, text));
      await app.attention('Nenhum alerta prioritário');
      await app.button(label);
      await app.page.getByRole('button', { name: label }).click();
      await app.page.getByRole('heading', { name: screen, level: 1 }).waitFor();
      await app.page.getByText(bill.description, { exact: true }).waitFor();
    }

    // With one of the two alerts still there, the list of alerts has something to show.
    const both = 'R$ 500,00 a pagar e R$ 900,00 a receber.';
    await app.open({ entries: [pay(500, -3), receive(900, -1)] });
    await dismiss('Conta a pagar em atraso');
    await app.status(...critical(overdue, both));
    await app.button('Ver alertas');
    await dismiss('Conta a receber em atraso');
    await app.status(...warning(overdue, both));
    await app.button('Ver contas a pagar');

    // A reminder that stays in the list says nothing about the overdue bill.
    await app.open({ entries: [pay(500, -3), pay(100, 1)] });
    await dismiss('Conta a pagar em atraso');
    await app.status(...warning(overdue, 'R$ 500,00 a pagar.'));
    await app.attention('Conta a pagar próxima do vencimento');
    await app.button('Ver contas a pagar');
  },

  'a bill says the same in every list, and only the one that is late has a colour': async app => {
    const paid = extra => ({ ...pay(100, -5, extra), status: 'paid', paid_at: day(-4) + 'T12:00:00Z' });
    await app.open({ entries: [
      pay(500, -3, { description: 'Vencida' }), pay(300, 0, { description: 'Vence hoje' }), pay(200, 5, { description: 'Futura' }),
      paid({ description: 'Quitada' }), receive(400, -2, { description: 'Não recebida' }),
      { ...pay(50, -9, { description: 'Desistida' }), status: 'cancelled' },
    ] });
    const states = async (page, expected, filter) => {
      await app.go(page);
      if (filter) await app.page.getByRole('button', { name: filter, exact: true }).click();
      for (const [name, text, tinted] of expected) {
        const badge = app.page.getByRole('row').filter({ hasText: name }).locator('.badge');
        await badge.waitFor();
        assert.equal(await badge.textContent(), text, `${name} in ${page}`);
        assert.equal(await badge.evaluate(node => getComputedStyle(node).backgroundColor !== 'rgba(0, 0, 0, 0)'), tinted, `Colour of ${name} in ${page}`);
      }
    };
    const bills = [['Vencida', 'Em atraso', true], ['Vence hoje', 'Pendente', false], ['Futura', 'Pendente', false], ['Quitada', 'Pago', false]];
    await states('Contas a pagar', bills, 'Todas');
    await states('Contas a receber', [['Não recebida', 'Em atraso', true]]);
    await states('Lançamentos', [...bills, ['Não recebida', 'Em atraso', true], ['Desistida', 'Cancelado', false]]);
  },

  'the menu of a row, with the mouse and the keyboard, and the focus after each thing': async app => {
    const { page } = app;
    const names = ['Primeira', 'Segunda', 'Terceira'];
    await app.open({ entries: names.map((description, index) => pay(100, index, { description })) });
    await app.go('Lançamentos');
    const label = name => `Mais opções de ${name}, ${written(day(names.indexOf(name)))}`;
    const more = name => page.getByRole('button', { name: label(name), exact: true });
    const menu = page.getByRole('menu'), option = name => menu.getByRole('menuitem', { name, exact: true });
    const dialog = page.locator('[aria-modal="true"]');
    const leave = async name => {
      await page.keyboard.press('Escape');
      await dialog.or(menu).waitFor({ state: 'detached' });
      await app.focus(label(name));
    };

    // With the mouse nothing is chosen beforehand, and the second half of a double click changes nothing.
    await more('Segunda').dblclick({ delay: 150 });
    await option('Excluir').waitFor();
    assert.equal(await menu.evaluate(node => node === document.activeElement), true);
    await more('Primeira').click();
    assert.equal(await menu.count(), 1, 'One click goes from the menu of a row to the menu of another');
    await leave('Primeira');

    await page.keyboard.press('Enter');
    await app.focus('Tags e anexos');
    await page.keyboard.press('ArrowUp');
    await app.focus('Excluir');
    await page.keyboard.press('ArrowDown');
    await app.focus('Tags e anexos');
    await page.keyboard.press('Control+k');
    await dialog.waitFor();
    await leave('Primeira');
    // The menu has the keyboard as soon as it opens: the next key is not lost.
    assert.equal(await page.evaluate(() => { document.activeElement.click(); return document.activeElement.textContent; }), 'Tags e anexos');
    await leave('Primeira');
    await page.keyboard.press('ArrowDown');
    await app.focus('Tags e anexos');
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    await leave('Primeira');
    await more('Primeira').click();
    assert.equal(await menu.evaluate(node => node === document.activeElement), true, 'What the keyboard chose before is not chosen for the mouse');
    await leave('Primeira');

    // The deleted row takes its button away: the next row has the focus then, or the row before.
    for (const [name, neighbour] of [['Segunda', 'Terceira'], ['Terceira', 'Primeira']]) {
      await more(name).click();
      await option('Excluir').click();
      await dialog.getByRole('button', { name: 'Excluir lançamento' }).click();
      await more(name).waitFor({ state: 'detached' });
      await app.onRow(neighbour);
    }
  },

  'every list shows what its rows are for, and keeps the rest in the menu of each one': async app => {
    const { page } = app;
    const off = { active: false }, late = { valid_until: day(-9) };
    const company = {
      accounts: [row('Banco', { opening_balance: 100 }), row('Conta antiga', { opening_balance: 0, ...off })],
      tables: {
        credit_cards: [card('Cartão azul'), card('Cartão velho', off)],
        business_partners: [partner('customer', 'Ana'), partner('customer', 'Bruno', off), partner('supplier', 'Papelaria')],
        categories: [category('Aluguel'), category('Multas', off)],
        cost_centers: [center('Obras'), center('Arquivo', off)],
        recurring_rules: [recurringRule('Internet'), recurringRule('Limpeza', off), recurringRule('Curso', { ...off, end_date: day(5) })],
        financial_budgets: [planned('category', { category_id: 'Aluguel' })],
        financial_goals: [planned('revenue')],
        proposals: [
          ['Rascunho', 'draft'], ['Enviada', 'sent'], ['Aprovada', 'approved'], ['Cobrada', 'approved', { converted_transaction_id: 'entry' }],
          ['Recusada', 'rejected'], ['Vencida', 'sent', late], ['Arquivada', 'expired', late],
        ].map(([title, status, more], index) => proposal(title, status, { proposal_number: 9 - index, ...more })),
      },
    };
    const lists = {
      'Contas e caixas': ['Banco: Extrato, Editar ⋯ Desativar, Excluir', 'Conta antiga: Extrato, Editar ⋯ Reativar, Excluir'],
      'Cartões': ['Cartão azul: Editar ⋯ Desativar, Excluir', 'Cartão velho: Editar ⋯ Reativar, Excluir'],
      'Clientes': ['Ana: Editar ⋯ Desativar, Excluir', 'Bruno: Editar ⋯ Reativar, Excluir'],
      'Fornecedores': ['Papelaria: Editar ⋯ Desativar, Excluir'],
      'Categorias': ['Aluguel: Editar ⋯ Desativar, Excluir', 'Multas: Editar ⋯ Reativar, Excluir'],
      'Centros de custo': ['Obras: Editar ⋯ Desativar, Excluir', 'Arquivo: Editar ⋯ Reativar, Excluir'],
      'Recorrências': ['Internet: Editar ⋯ Pausar, Excluir', 'Curso: Editar ⋯ Excluir', 'Limpeza: Editar ⋯ Reativar, Excluir'],
      'Planejamento': ['Aluguel: Editar ⋯ Excluir', 'Meta de receita: Editar ⋯ Excluir'],
      'Propostas': [
        'Rascunho: Marcar enviada, PDF, Editar ⋯ Excluir', 'Enviada: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir', 'Aprovada: Gerar conta a receber, PDF, Editar ⋯ Excluir', 'Cobrada: PDF ⋯ Excluir',
        'Recusada: PDF, Editar ⋯ Excluir', 'Vencida: PDF, Editar ⋯ Arquivar expirada, Excluir', 'Arquivada: PDF, Editar ⋯ Excluir',
      ],
    };
    for (const role of ['owner', 'viewer']) {
      await app.open({ role, ...company });
      for (const [list, rows] of Object.entries(lists)) {
        await app.go(list);
        if (role === 'owner') await app.offers(rows);
        else {
          await page.getByRole('row', { name: rows.at(-1).split(':')[0] }).waitFor();
          const buttons = await page.locator('tbody').getByRole('button').allTextContents();
          assert.deepEqual(buttons, { 'Contas e caixas': ['Extrato', 'Extrato'], 'Propostas': rows.map(() => 'PDF') }[list] ?? [], `${list}, for who only reads`);
        }
        const sideways = await page.locator('.table-scroll').evaluateAll(tables => tables.some(table => table.scrollWidth > table.clientWidth));
        assert.equal(sideways, false, `${list} scrolls sideways in the window the app opens in`);
      }
    }
  },

  'records with the same name have menus with different names': async app => {
    const { page } = app;
    const pair = (make, name, ...more) => more.map((what, index) => ({ ...make(name, what), id: `${name} ${index}` }));
    await app.open({
      accounts: pair(row, 'Banco', { opening_balance: 0 }, { opening_balance: 0, kind: 'cash' }),
      entries: [pay(100, 5, { id: 'rent', description: 'Aluguel' })],
      tables: {
        credit_cards: pair(card, 'Cartão azul', {}, { last_four: '9876' }, { last_four: null }),
        business_partners: pair((...what) => partner('customer', ...what), 'Ana', { document: '111' }, { phone: '222' }),
        categories: [category('Obras'), category('Vendas'), { ...category('Vendas', { type: 'income' }), id: 'income' }],
        cost_centers: [center('Obras')],
        recurring_rules: pair(recurringRule, 'Internet', { partner_id: 'Ana 0' }, {}),
        financial_budgets: [planned('category', { category_id: 'Obras' }), planned('cost_center', { cost_center_id: 'Obras' })],
        bank_categorization_rules: pair(textRule, 'enel', {}, { transaction_type: 'income' }, { match_mode: 'exact' }),
        transaction_attachments: pair(name => file(name, 'rent'), 'recibo.pdf', {}, {}).map((one, index) => ({ ...one, file_size: 2048 * (index + 1) })),
      },
    });
    const lists = {
      'Contas e caixas': ['Banco, Conta corrente', 'Banco, Caixa'],
      'Cartões': ['Cartão azul, final 1234', 'Cartão azul, final 9876', 'Cartão azul, Visa'],
      'Clientes': ['Ana, 111', 'Ana, 222'],
      'Categorias': ['Obras, Despesa', 'Vendas, Despesa', 'Vendas, Receita'],
      'Recorrências': ['Internet, Ana', 'Internet, R$\u00a0100,00'],
      'Planejamento': ['Obras, Categoria', 'Obras, Centro de custo'],
    };
    for (const [list, names] of Object.entries(lists)) {
      await app.go(list);
      await app.menus(names);
    }
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    await app.menus(['enel, Contém, Despesa', 'enel, Contém, Receita', 'enel, É exatamente, Despesa']);
    await page.keyboard.press('Escape');
    await app.go('Lançamentos');
    await page.getByRole('button', { name: /^Mais opções de Aluguel/ }).click();
    await app.option('Tags e anexos').click();
    await app.menus(['recibo.pdf, 2 KB', 'recibo.pdf, 4 KB']);
    await page.keyboard.press('Escape');
  },

  'turning a record off or deleting it changes only its row, and the focus stays there': async app => {
    const { page, more, option } = app;
    const dialog = page.getByRole('alertdialog');
    const list = () => page.locator('tbody tr').evaluateAll(rows => rows.map(row => `${row.querySelector('strong').textContent} ${row.querySelector('.badge').textContent}`));
    await app.open({ tables: { cost_centers: ['Administrativo', 'Marketing', 'Obras'].map(name => center(name)) } });
    await app.go('Centros de custo');
    await more('Obras').waitFor();
    await app.reloaded();

    // Enter held down opens the menu and stops there: it does not go on to its first option.
    await more('Obras').focus();
    await page.keyboard.down('Enter');
    await app.focus('Desativar');
    for (let press = 0; press < 5; press += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(100);
    await app.focus('Desativar');
    await page.keyboard.press('Escape');
    assert.deepEqual(app.writes(), []);

    // The second half of a double click falls on what the menu was covering: it does nothing there.
    const writing = app.hold('PATCH cost_centers');
    await more('Administrativo').click();
    await option('Desativar').dblclick();
    await page.locator('[aria-label="Mais opções de Administrativo"][aria-busy="true"]').waitFor();
    await app.focus('Mais opções de Administrativo');
    await page.getByRole('menu').waitFor({ state: 'detached' });
    await more('Administrativo').click();
    await page.waitForTimeout(100);
    assert.equal(await page.getByRole('menu').count(), 0, 'The menu does not open while the row is being changed');
    writing.release();
    await app.idle();
    assert.deepEqual(await list(), ['Marketing Ativo', 'Obras Ativo', 'Administrativo Inativo']);
    await app.focus('Mais opções de Administrativo'); // it went to the end of the list, and the focus with it
    assert.deepEqual([app.writes(), await page.locator('form').count(), await page.evaluate(() => String(getSelection()))], [['PATCH cost_centers'], 0, '']);

    app.failing.add('cost_centers');
    await more('Marketing').click();
    await option('Desativar').click();
    await page.getByRole('alert').waitFor();
    assert.deepEqual(await list(), ['Marketing Ativo', 'Obras Ativo', 'Administrativo Inativo']);
    await app.focus('Mais opções de Marketing');
    app.failing.clear();

    // A double click around the question closes it, and does not press what was behind.
    await more('Marketing').click();
    await option('Excluir').click();
    await dialog.waitFor();
    const { x, y } = await page.getByRole('row', { name: /^Obras/ }).getByRole('button', { name: 'Editar' }).boundingBox();
    await page.mouse.dblclick(x + 20, y + 20);
    await dialog.waitFor({ state: 'detached' });
    await page.waitForTimeout(100);
    assert.equal(await page.locator('form').count(), 0);

    // Refused when a search is already open over the question: the search keeps the focus, and the keys that come next.
    const refusing = app.hold('DELETE cost_centers');
    await more('Marketing').click();
    await option('Excluir').click();
    await dialog.getByRole('button', { name: /^Excluir/ }).click();
    await refusing.asked();
    await page.keyboard.press('Control+k');
    const searching = () => document.activeElement.id === 'command-palette-input';
    await page.waitForFunction(searching);
    app.failing.add('cost_centers');
    refusing.release();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(searching), true);
    await page.keyboard.press('Escape');
    await app.focus('Mais opções de Marketing'); // where the question would have left it
    app.failing.clear();

    // The row goes when the database says so, without waiting for the list to be read again.
    app.writes();
    await more('Marketing').click();
    await option('Excluir').dblclick();
    await app.focus('Cancelar');
    assert.deepEqual(app.writes(), []);
    const reading = app.hold('GET cost_centers');
    await dialog.getByRole('button', { name: /^Excluir/ }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await list(), ['Obras Ativo', 'Administrativo Inativo']);
    reading.release();
    // The next row has the focus as a whole: Enter pressed again and again for lack of an answer does nothing to it, and
    // Space does not scroll the page. An outline says so to who uses the keyboard, and only to them.
    const outline = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    await app.onRow('Obras');
    assert.equal(await outline(), 'none');
    await page.evaluate(() => document.activeElement.dispatchEvent(new FocusEvent('blur'))); // to another window and back
    for (let press = 0; press < 3; press += 1) await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    assert.deepEqual([await page.getByRole('menu').count(), app.writes()], [0, ['DELETE cost_centers']]);
    assert.equal(await outline(), 'solid');
    assert.equal(await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))), false);
    await page.keyboard.press('F1');
    await app.focus('Fechar ajuda');
    await page.keyboard.press('Escape');
    await app.onRow('Obras');
    await page.keyboard.press('Tab');
    await app.focus('Editar');
    assert.equal(await page.locator('tr[tabindex]').count(), 0, 'A click on that row does not give it the focus later');

    for (const [name, neighbour] of [['Obras', 'Administrativo'], ['Administrativo']]) {
      await more(name).click();
      await option('Excluir').click();
      await dialog.getByRole('button', { name: /^Excluir/ }).click();
      await more(name).waitFor({ state: 'detached' });
      if (neighbour) await app.onRow(neighbour);
    }
    // With no row left, the page answers: the next Tab goes to its first button.
    await page.getByText('Nenhum centro de custo ainda').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'workspace');
    assert.equal(await app.reloaded(), false, 'The list gave its place to the loading shape');
  },

  'every list keeps its place on the screen while a record is turned off or deleted': async app => {
    const { page, more, option } = app;
    const names = ['Alfa', 'Beta', 'Gama'];
    const dialog = page.getByRole('alertdialog');
    await app.open({
      accounts: names.map(name => row(name, { opening_balance: 0 })),
      tables: {
        credit_cards: names.map(name => card(name)),
        business_partners: ['customer', 'supplier'].flatMap(kind => names.map(name => partner(kind, name, { id: `${kind} ${name}` }))),
        categories: names.map(name => category(name)),
        cost_centers: names.map(name => center(name)),
        recurring_rules: names.map(name => recurringRule(name)),
        proposals: names.map(name => proposal(name, 'sent')),
        financial_budgets: names.map(name => planned('category', { id: name, category_id: name })),
      },
    });
    // Where the rows are kept, what the menu says besides the name, and the option that changes one.
    const lists = {
      'Contas e caixas': ['financial_accounts', ', Conta corrente', 'Desativar'],
      'Cartões': ['credit_cards', ', final 1234', 'Desativar'],
      'Clientes': ['business_partners', '', 'Desativar'],
      'Fornecedores': ['business_partners', '', 'Desativar'],
      'Recorrências': ['recurring_rules', ', R$\u00a0100,00', 'Pausar'],
      'Propostas': ['proposals', ', #0001', 'Rejeitar'],
      'Planejamento': ['financial_budgets', ', Categoria'],
      'Categorias': ['categories', ', Despesa', 'Desativar'],
      'Centros de custo': ['cost_centers', '', 'Desativar'],
    };
    for (const [list, [rows, detail, change]] of Object.entries(lists)) {
      await app.go(list);
      await more(`Gama${detail}`).waitFor();
      await app.reloaded();
      app.writes();
      if (change) {
        await more(`Alfa${detail}`).click();
        await option(change).click();
        await app.idle();
        await app.focus(`Mais opções de Alfa${detail}`);
        assert.deepEqual(app.writes(), [`PATCH ${rows}`], list);
      }
      const before = app.hold(`GET ${rows}`);
      if (change) {
        await more(`Gama${detail}`).click();
        await option(change).click();
        await before.asked();
      }
      // The row goes when the database says so, without waiting for the list to be read again.
      const reading = app.hold(`GET ${rows}`);
      await more(`Beta${detail}`).click();
      await option('Excluir').click();
      // Read only now: the row that was turned off has gone to its new place.
      const shown = await page.locator('.row-more > button').evaluateAll(all => all.map(node => /de (Alfa|Beta|Gama)/.exec(node.ariaLabel)[1]));
      const next = shown[shown.indexOf('Beta') + 1] ?? 'Gama';
      await dialog.getByRole('button', { name: /^Excluir/ }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await more(`Beta${detail}`).count(), 0, `${list}: the deleted row waits for the list`);
      await app.onRow(next);
      await reading.asked();
      reading.release();
      await page.waitForTimeout(100);
      // The list that was being read by then still has it, and does not bring it back.
      before.release();
      await app.idle();
      await page.waitForTimeout(100);
      assert.equal(await more(`Beta${detail}`).count(), 0, `${list}: the deleted row came back`);
      await app.onRow(next);
      assert.equal(await app.reloaded(), false, `${list} gave its place to the loading shape`);
    }
  },

  'a list read before a row was deleted does not bring it back': async app => {
    const { page, more, option } = app;
    const names = ['Alfa', 'Beta', 'Gama'];
    await app.open({ tables: { categories: names.map(name => category(name)), financial_budgets: names.map(name => planned('category', { id: name, category_id: name })), recurring_rules: names.map(name => recurringRule(name)) } });
    // Both lists wait for something else before they are read again.
    for (const [tab, table, detail, meanwhile] of [
      ['Planejamento', 'financial_budgets', ', Categoria', 'refresh_financial_planning_alerts'],
      ['Recorrências', 'recurring_rules', ', R$\u00a0100,00', 'materialize_recurring_transactions'],
    ]) {
      await app.go(tab);
      await app.menus(names.map(name => `${name}${detail}`));
      const erase = async name => {
        await more(`${name}${detail}`).click();
        await option('Excluir').click();
        await page.getByRole('alertdialog').getByRole('button', { name: /^Excluir/ }).click();
        await page.getByRole('alertdialog').waitFor({ state: 'detached' });
      };
      const before = app.hold(`GET ${table}`);
      await erase('Alfa');
      await before.asked();
      before.spare();
      const waiting = app.hold(meanwhile);
      await erase('Beta');
      before.release();
      await page.waitForTimeout(200);
      await app.menus([`Gama${detail}`]);
      waiting.release();
    }
  },

  'a menu goes with its row, and closes when it is out of sight': async app => {
    const { page, more, option } = app;
    const menu = page.getByRole('menu');
    const open = async centers => {
      await app.open({ tables: { cost_centers: centers } });
      await app.go('Centros de custo');
    };
    await open(Array.from({ length: 40 }, (_, index) => center(`Centro ${index + 10}`)));
    await more('Centro 12').focus();
    await page.keyboard.press('Enter');
    await app.focus('Desativar');
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 1200);
    await menu.waitFor({ state: 'detached' });
    await app.focus('Mais opções de Centro 12');
    // From there the arrows move the page, as anywhere else, and nothing opens where it cannot be seen.
    await page.waitForFunction(() => window.place === (window.place = scrollY), null, { polling: 100 }); // the wheel has stopped
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => scrollY > window.place);
    // The first Enter brings the row back, and the next one opens its menu there.
    const inWindow = () => { const { top, bottom } = document.activeElement.getBoundingClientRect(); return top > 0 && bottom < innerHeight; };
    assert.equal(await page.evaluate(inWindow), false);
    await page.keyboard.press('Enter');
    await page.waitForFunction(inWindow);
    assert.equal(await menu.count(), 0);
    await page.keyboard.press('Enter');
    await app.focus('Desativar');
    await page.keyboard.press('Escape');
    assert.deepEqual(app.writes(), []);

    // Another row that is turned on again goes above this one, which is put back in its new place.
    await open([center('Administrativo', { active: false }), center('Marketing'), center('Obras')]);
    const writing = app.hold('PATCH cost_centers');
    await more('Administrativo').click();
    await option('Reativar').click();
    await more('Obras').focus();
    await page.keyboard.press('ArrowDown');
    await app.focus('Desativar');
    await page.keyboard.press('End');
    await app.focus('Excluir');
    writing.release();
    await app.idle();
    await app.menus(['Administrativo', 'Marketing', 'Obras']);
    await app.focus('Excluir');
    assert.equal(await menu.count(), 1);
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await app.idle();
    await app.offers(['Administrativo: Editar ⋯ Desativar, Excluir', 'Marketing: Editar ⋯ Desativar, Excluir', 'Obras: Editar ⋯ Reativar, Excluir']);
    await app.focus('Mais opções de Obras');
    assert.equal(await menu.count(), 0);

    // Turned on meanwhile from another computer, the option that has the focus becomes another one: the menu keeps the keys.
    const again = app.hold('PATCH cost_centers');
    await more('Marketing').click();
    await option('Desativar').click();
    await more('Obras').focus();
    await page.keyboard.press('Enter');
    await app.focus('Reativar');
    app.companies[0].tables.cost_centers.find(({ id }) => id === 'Obras').active = true;
    again.release();
    await app.offers(['Administrativo: Editar ⋯ Desativar, Excluir', 'Obras: Editar ⋯ Desativar, Excluir', 'Marketing: Editar ⋯ Reativar, Excluir']);
    await page.keyboard.press('ArrowDown');
    await app.focus('Desativar');
    assert.equal(await menu.count(), 1);

    // In the smallest window a table may be wider than its panel: with Tab, the whole button comes into sight.
    await page.setViewportSize({ width: 1000, height: 680 });
    await app.open({ tables: { credit_cards: [card('Cartão azul')] } });
    await app.go('Cartões');
    await page.getByRole('button', { name: 'Editar', exact: true }).focus();
    await page.keyboard.press('Tab');
    await app.focus('Mais opções de Cartão azul, final 1234');
    const beyond = () => {
      const [button, panel] = [document.activeElement, document.activeElement.closest('.table-scroll')];
      return panel.scrollWidth === panel.clientWidth ? 'nothing to test' : Math.round(button.getBoundingClientRect().right - panel.getBoundingClientRect().right);
    };
    assert.equal(await page.evaluate(beyond), 0);
    await page.setViewportSize({ width: 1280, height: 800 });
  },

  'the menu of a row in a window closes before the window does': async app => {
    const { page, more, option } = app;
    const windows = count => page.waitForFunction(count => document.querySelectorAll('[aria-modal="true"]').length === count, count);
    await app.open({
      entries: [pay(100, 5, { id: 'rent', description: 'Aluguel' })],
      tables: {
        categories: [category('Contas'), category('Impostos')],
        bank_categorization_rules: [textRule('enel'), textRule('uber')],
        transaction_attachments: [file('contrato.pdf', 'rent'), file('recibo.pdf', 'rent', { created_at: day(-1) })],
      },
    });
    const closes = async name => {
      await more(name).click();
      await page.keyboard.press('Escape');
      await app.focus(`Mais opções de ${name}`);
      await more(name).click();
      await page.mouse.click(4, 400);
      await page.getByRole('menu').waitFor({ state: 'detached' });
      await windows(1);
    };
    const erases = async (name, action, neighbour) => {
      await more(name).click();
      await option(action).click();
      await windows(2);
      await page.keyboard.press('Escape');
      await windows(1);
      await app.focus(`Mais opções de ${name}`);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement.role === 'menuitem');
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await more(name).waitFor({ state: 'detached' });
      await windows(1);
      if (neighbour) await app.onRow(neighbour);
      else assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-modal')), 'true');
    };

    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    await app.offers(['enel: Editar ⋯ Pausar, Excluir', 'uber: Editar ⋯ Pausar, Excluir']);
    await closes('enel, Contém, Despesa');
    const pattern = page.getByRole('textbox', { name: /^Padrão da descrição/ }), suggested = page.getByLabel('Sugerir a categoria');
    await pattern.fill('claro');
    await suggested.selectOption('Impostos');
    await more('enel, Contém, Despesa').click();
    await option('Pausar').dblclick();
    await app.offers(['enel: Editar ⋯ Reativar, Excluir', 'uber: Editar ⋯ Pausar, Excluir']);
    await app.focus('Mais opções de enel, Contém, Despesa');
    await app.idle();
    await erases('enel, Contém, Despesa', 'Excluir', 'uber');
    await erases('uber, Contém, Despesa', 'Excluir');
    assert.deepEqual([await pattern.inputValue(), await suggested.inputValue()], ['claro', 'Impostos'], 'A change in the list does not undo what is being typed');
    await page.keyboard.press('Escape');
    await windows(0);

    await app.go('Lançamentos');
    await page.getByRole('button', { name: /^Mais opções de Aluguel/ }).click();
    await option('Tags e anexos').click();
    await app.offers(['Aluguel: Editar ⋯ Tags e anexos, Marcar como pago, Excluir', 'contrato.pdf: Baixar ⋯ Remover anexo', 'recibo.pdf: Baixar ⋯ Remover anexo']);
    await closes('contrato.pdf, 2 KB');
    await erases('contrato.pdf, 2 KB', 'Remover anexo', 'recibo.pdf');
    await erases('recibo.pdf, 2 KB', 'Remover anexo');
    await page.keyboard.press('Escape');
    await windows(0);
  },

  'a late answer changes nothing in what was opened after it was asked for': async app => {
    const { page, more, option } = app;
    const dialog = page.locator('[aria-modal="true"]');
    await app.open({
      entries: ['Aluguel', 'Luz'].map((description, index) => pay(100, index, { id: description, description })),
      tables: {
        categories: [category('Contas')],
        bank_categorization_rules: ['enel', 'claro', 'uber'].map((pattern, index) => textRule(pattern, { created_at: day(-index), updated_at: day(-index) })),
        transaction_attachments: ['Aluguel', 'Luz'].map(name => file(`${name}.pdf`, name)),
      },
    });
    const categories = app.hold('GET categories');
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    const pattern = page.getByRole('textbox', { name: /^Padrão da descrição/ });
    // The categories arrive with the window already open: one is suggested then, and what is being typed stays.
    await pattern.fill('vivo');
    categories.release();
    await page.waitForFunction(() => document.querySelector('.categorization-rule-form').checkValidity());
    assert.equal(await pattern.inputValue(), 'vivo');
    const edit = name => page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Editar' }).click();
    const pause = async name => {
      await more(`${name}, Contém, Despesa`).click();
      await option('Pausar').click();
    };
    // The last one is paused and stays the last one, although it is the one that changed most recently.
    await pause('uber');
    await app.idle();
    await app.offers(['enel: Editar ⋯ Pausar, Excluir', 'claro: Editar ⋯ Pausar, Excluir', 'uber: Editar ⋯ Reativar, Excluir']);

    // The rule that is paused stays in the form where it was open, and saving it there does not turn it on again.
    await edit('enel');
    let saving = app.hold('PATCH bank_categorization_rules');
    await pause('enel');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await dialog.count(), 1, 'The window waits for what is being saved in it');
    saving.release();
    await app.idle();
    assert.equal(await pattern.inputValue(), 'enel');
    await pattern.fill('enel energia');
    await dialog.getByRole('button', { name: 'Salvar alterações' }).click();
    await app.offers(['enel energia: Editar ⋯ Reativar, Excluir', 'claro: Editar ⋯ Pausar, Excluir', 'uber: Editar ⋯ Reativar, Excluir']);
    assert.equal(await pattern.inputValue(), '');
    // Nor is the form touched if another one took its place there meanwhile.
    await edit('claro');
    saving = app.hold('PATCH bank_categorization_rules');
    await pause('claro');
    await edit('uber');
    saving.release();
    await app.idle();
    assert.equal(await pattern.inputValue(), 'uber');

    // A deleted rule goes at once, and its question with it.
    const reading = app.hold('GET bank_categorization_rules');
    await more('enel energia, Contém, Despesa').click();
    await option('Excluir').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    await app.menus(['claro, Contém, Despesa', 'uber, Contém, Despesa']);
    reading.release();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    // The files of an entry do not show up in the window of the next one.
    await app.go('Lançamentos');
    const entry = name => page.getByRole('button', { name: new RegExp(`^Mais opções de ${name}`) });
    const files = async name => {
      await entry(name).click();
      await option('Tags e anexos').click();
    };
    await entry('Luz').waitFor();
    const slow = app.hold('GET transaction_attachments');
    await files('Aluguel');
    await slow.asked();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    slow.spare();
    await files('Luz');
    await app.menus(['Luz.pdf, 2 KB']);
    slow.release();
    await page.waitForTimeout(200);
    await app.menus(['Luz.pdf, 2 KB']);
    await page.keyboard.press('Escape');
  },

  'a window that opens by itself over a menu gives the focus back to its row': async app => {
    const { page, more } = app;
    await app.open({ tables: { cost_centers: ['Administrativo', 'Marketing', 'Obras'].map(name => center(name)) } });
    // The installed app looks for a new version a moment after it opens. The answer comes with a menu open.
    await page.evaluate(() => { window.__TAURI_INTERNALS__ = { invoke: () => new Promise(answer => { window.newVersion = answer; }) }; });
    await app.go('Centros de custo');
    await more('Marketing').focus();
    await page.keyboard.press('Enter');
    await app.focus('Desativar');
    await page.clock.runFor(3000);
    await page.evaluate(() => window.newVersion({ enabled: true, available: true, version: '9.9.9', currentVersion: '1.0.0' }));
    await page.getByRole('dialog', { name: 'Nova versão disponível' }).waitFor();
    await page.getByRole('menu').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await app.focus('Mais opções de Marketing');
  },

  'a double click on an action of a row is one click, whatever comes under the pointer': async app => {
    const { page } = app;
    const second = async button => {
      await button.scrollIntoViewIfNeeded();
      const { x, y } = await button.boundingBox();
      await page.mouse.move(x + 20, y + 18);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await page.waitForTimeout(100);
    };
    await app.open({ tables: { proposals: [proposal('Reforma', 'approved', { proposal_number: 2 }), proposal('Pintura', 'draft')], business_partners: ['Ana', 'Bruno'].map(name => partner('customer', name)) } });

    // The calendar goes away with the day that is chosen, from over the buttons of the rows below.
    await app.go('Propostas');
    const due = page.getByLabel('Vencimento da conta a receber de Reforma');
    const send = page.getByRole('button', { name: 'Marcar enviada' });
    await due.press('F4');
    await page.locator(`[data-date="${day(5)}"]`).click();
    await second(send);
    assert.deepEqual([await due.inputValue(), app.writes()], [written(day(5)), []]);
    await send.dblclick();
    await app.idle();
    await app.offers(['Reforma: Gerar conta a receber, PDF, Editar ⋯ Excluir', 'Pintura: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir']);
    assert.deepEqual(app.writes(), ['PATCH proposals']);

    // The form opens at the top and the list moves: the second click falls on the button of another row.
    await app.go('Clientes');
    const edit = name => page.getByRole('row', { name: new RegExp(`^${name}`) }).getByRole('button', { name: 'Editar' });
    const editing = () => page.locator('form input').first().inputValue();
    await edit('Ana').click();
    await second(edit('Bruno'));
    assert.equal(await editing(), 'Ana');
    await edit('Bruno').click();
    assert.equal(await editing(), 'Bruno');
  },

  'a step is taken on the proposal the person went to, not on one that came to the pointer': async app => {
    const { page } = app;
    const { step, list, tooSoon } = proposalSteps(app);
    const four = ['Reforma', 'Pintura', 'Jardim', 'Telhado'];
    /** Each approved one asks for a date, and its row takes another line. */
    const approved = count => page.waitForFunction(count => document.querySelectorAll('.record-actions .cell-date').length === count, count);
    const tops = titles => Promise.all(titles.map(title => step(title).evaluate(button => button.getBoundingClientRect().top + scrollY)));
    /** Presses these without waiting for the answers. */
    const press = async titles => {
      const answers = [];
      for (const title of titles) {
        answers.push(app.hold('PATCH proposals'));
        await step(title).click();
        await answers.at(-1).asked();
      }
      return answers;
    };
    /** Its end, where the next step of the same proposal comes too: the date takes the place of the rest. */
    const end = async title => {
      const { x, y, width, height } = await step(title).boundingBox();
      return [x + width - 12, y + height / 2];
    };
    const at = place => page.evaluate(([x, y]) => {
      const button = document.elementFromPoint(x, y).closest('button');
      return `${button.textContent}, ${button.closest('tr').querySelector('strong').textContent}`;
    }, place);

    // The date makes its column wider and the others narrower, and with a longer name every row takes another line: the next
    // step moves a little, and the ones after it by more than their height.
    await list('sent', four, 'Construtora Horizonte');
    const before = await tops(four);
    await step('Reforma').click();
    await approved(1);
    assert.deepEqual((await tops(four)).map((top, index) => top - before[index] < 36), [true, true, false, false]);
    app.writes();
    // The next one counts at once, and so does the keyboard: it presses what has the focus. To the others the pointer may have
    // been on its way before they moved.
    await step('Pintura').click();
    await approved(2);
    await step('Jardim').press('Enter');
    await approved(3);
    assert.deepEqual(app.writes(), ['PATCH proposals', 'PATCH proposals']);
    await tooSoon(() => step('Telhado').click(), 300);
    await step('Telhado').click();
    await approved(4);

    // Several answers one after another add up.
    await list('sent', four);
    for (const [index, answer] of (await press(four.slice(0, 3))).entries()) {
      answer.release();
      await approved(index + 1);
    }
    assert.equal(app.writes().length, 3);
    await tooSoon(() => step('Telhado').click(), 300);
    await step('Telhado').click();
    await approved(4);

    // A pointer that stays where it took a step does not go to another one, even when that one comes a little at a time.
    await list('sent', [...four, 'Piso']);
    const answers = await press(['Reforma', 'Pintura', 'Jardim', 'Piso']);
    const place = await end('Piso');
    for (const [index, answer] of answers.reverse().entries()) {
      await page.clock.runFor(800);
      answer.release();
      await approved(index + 1);
    }
    assert.equal(await at(place), 'Aprovar, Telhado');
    assert.equal(app.writes().length, 4);
    await tooSoon(() => page.mouse.click(place[0] + 6, place[1] + 4));
    await page.mouse.click(...place);
    await approved(5);

    // The next step of the same proposal only waits for its own name to have been there.
    await list('sent');
    const [other, own] = await press(['Reforma', 'Pintura']);
    const still = await end('Pintura');
    own.release();
    await approved(1);
    await page.clock.runFor(650);
    other.release();
    await approved(2);
    await page.clock.runFor(100);
    assert.equal(await at(still), 'Gerar conta a receber, Pintura');
    app.writes();
    await page.mouse.click(...still);
    await app.offers(['Reforma: Gerar conta a receber, PDF, Editar ⋯ Excluir', 'Pintura: PDF ⋯ Excluir', 'Jardim: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir']);
    assert.deepEqual(app.writes(), ['convert_proposal_to_receivable']);
  },

  'one press on a proposal is one step, however long the answer takes': async app => {
    const { page } = app;
    const { step, list, tooSoon } = proposalSteps(app);
    const twoWays = title => async () => {
      await step(title).click();
      await page.keyboard.press('Enter');
    };

    await list('draft');
    await step('Pintura').click();
    await app.focus('Aprovar');
    await step('Jardim').click();
    await app.offers(['Reforma: Marcar enviada, PDF, Editar ⋯ Excluir', 'Pintura: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir', 'Jardim: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir']);
    assert.deepEqual(app.writes(), ['PATCH proposals', 'PATCH proposals']);

    // Pressed again for lack of an answer, and once more just as the next step takes its place. No step waits for the list
    // to be read again.
    const reading = app.hold('GET proposals');
    const saving = app.hold('PATCH proposals');
    await step('Reforma').click();
    await saving.asked();
    await step('Reforma').click();
    saving.release();
    await app.focus('Aprovar'); // the same button, which kept the focus
    assert.deepEqual(app.writes(), ['PATCH proposals']);
    await tooSoon(twoWays('Reforma'));
    await step('Reforma').click();
    await app.focus('Gerar conta a receber');
    assert.deepEqual(app.writes(), ['PATCH proposals']);
    await tooSoon(twoWays('Reforma'));
    await step('Reforma').click();
    const billed = ['Reforma: PDF ⋯ Excluir', 'Pintura: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir', 'Jardim: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir'];
    await app.offers(billed);
    assert.deepEqual(app.writes(), ['convert_proposal_to_receivable']);
    reading.release();
    await page.waitForTimeout(100);
    await app.offers(billed);

    // In a filtered list the proposal leaves, and the next one comes to be under the pointer.
    await list('draft');
    const leaving = app.hold('PATCH proposals');
    await step('Reforma').click();
    await page.getByRole('button', { name: 'Rascunho', exact: true }).click();
    leaving.release();
    await step('Reforma').waitFor({ state: 'detached' });
    assert.deepEqual(app.writes(), ['PATCH proposals']);
    await tooSoon(() => step('Pintura').click());
    await step('Pintura').click();
    await step('Pintura').waitFor({ state: 'detached' });
    assert.deepEqual(app.writes(), ['PATCH proposals']);

    // A refusal is said above the list, which goes down. Another proposal that is saved after it does not take it away.
    await list('draft');
    const other = app.hold('PATCH proposals');
    await step('Reforma').click();
    await other.asked();
    app.failing.add('proposals');
    await step('Pintura').click();
    await page.getByRole('alert').waitFor();
    app.failing.clear();
    other.release();
    await app.offers(['Reforma: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir', 'Pintura: Marcar enviada, PDF, Editar ⋯ Excluir', 'Jardim: Marcar enviada, PDF, Editar ⋯ Excluir']);
    assert.equal(await page.getByRole('alert').count(), 1);
    assert.deepEqual(app.writes(), ['PATCH proposals']);
    await tooSoon(() => step('Pintura').click(), 300);
    // It goes with the answer to the next press, and not before: the rows would move from under the pointer.
    const again = app.hold('PATCH proposals');
    await step('Pintura').click();
    await again.asked();
    assert.equal(await page.getByRole('alert').count(), 1);
    again.release();
    await page.getByRole('alert').waitFor({ state: 'detached' });
    assert.deepEqual(app.writes(), ['PATCH proposals']);
  },

  'the place where an option was chosen does not answer until its result can be seen': async app => {
    const { page, more, option } = app;
    /** A point of this option with a button of that row behind it. */
    const over = async (name, row, action) => {
      const front = await option(name).boundingBox();
      const back = await page.getByRole('row', { name: new RegExp(`^${row}`) }).getByRole('button', { name: action }).boundingBox();
      return [(Math.max(back.x, front.x) + Math.min(back.x + back.width, front.x + front.width)) / 2, (back.y + front.y + front.height) / 2];
    };
    const at = place => page.evaluate(([x, y]) => document.elementFromPoint(x, y).textContent, place);

    await app.open({ tables: { business_partners: [partner('customer', 'Ana')], proposals: ['Reforma', 'Pintura'].map((title, index) => proposal(title, 'sent', { proposal_number: 2 - index })) } });
    await app.go('Propostas');
    await more('Pintura, #0001').waitFor();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const saving = app.hold('PATCH proposals');
    await more('Reforma, #0002').click();
    const place = await over('Rejeitar', 'Pintura', 'Aprovar');
    assert.equal(await at(place), 'Rejeitar');
    await page.mouse.click(...place);
    await saving.asked();
    assert.equal(await at(place), 'Aprovar');
    await page.clock.runFor(5000);
    await page.mouse.click(...place);
    saving.release();
    await app.offers(['Reforma: PDF, Editar ⋯ Excluir', 'Pintura: Aprovar, PDF, Editar ⋯ Rejeitar, Excluir']);
    await page.clock.runFor(600);
    await page.mouse.click(...place);
    await page.waitForTimeout(100);
    assert.deepEqual(app.writes(), ['PATCH proposals']);
    await page.clock.runFor(150);
    await page.mouse.click(...place);
    await app.offers(['Reforma: PDF, Editar ⋯ Excluir', 'Pintura: Gerar conta a receber, PDF, Editar ⋯ Excluir']);

    // With the keyboard that place is the button, which has the focus again: more Enters would open the menu and undo it.
    await app.open({ tables: { cost_centers: ['Marketing', 'Obras'].map(name => center(name)) } });
    await app.go('Centros de custo');
    await more('Obras').focus();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const turning = app.hold('PATCH cost_centers');
    await page.keyboard.press('Enter');
    await app.focus('Desativar');
    await page.keyboard.press('Enter');
    await turning.asked();
    await page.clock.runFor(5000);
    await page.keyboard.press('Enter');
    turning.release();
    await app.offers(['Marketing: Editar ⋯ Desativar, Excluir', 'Obras: Editar ⋯ Reativar, Excluir']);
    await app.idle();
    await page.keyboard.press('Enter');
    await page.clock.runFor(600);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    assert.deepEqual([await page.getByRole('menu').count(), app.writes()], [0, ['PATCH cost_centers']]);
    await page.clock.runFor(150);
    await page.keyboard.press('Enter');
    await app.focus('Reativar');
    // With another key in between, or on another button, it is not the same press any more.
    await page.keyboard.press('Enter');
    await app.offers(['Marketing: Editar ⋯ Desativar, Excluir', 'Obras: Editar ⋯ Desativar, Excluir']);
    await app.idle();
    await page.keyboard.press('ArrowDown');
    await app.focus('Desativar');
    await page.keyboard.press('Enter');
    await app.offers(['Marketing: Editar ⋯ Desativar, Excluir', 'Obras: Editar ⋯ Reativar, Excluir']);
    await more('Marketing').focus();
    await page.keyboard.press('Enter');
    await app.focus('Desativar');

    // With the mouse, the same place is still the same press when the answer brings another row there: the one that was turned
    // off goes to the end of the list. Nor does a wheel touched by accident change it. Another row brought with the wheel does.
    await app.open({ tables: { cost_centers: Array.from({ length: 20 }, (_, index) => center(`Obra ${index + 10}`)) } });
    await app.go('Centros de custo');
    await more('Obra 10').waitFor();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const first = name => page.waitForFunction(name => document.querySelector('tbody strong').textContent === name, name);
    const again = async place => {
      await page.mouse.click(...place);
      await page.waitForTimeout(100);
      assert.equal(await page.locator('form').count(), 0);
    };
    const roll = async distance => {
      const from = await page.evaluate(() => scrollY);
      await page.mouse.wheel(0, distance);
      await page.waitForFunction(place => scrollY === place, from + distance);
    };
    await more('Obra 10').click();
    const sorted = await over('Desativar', 'Obra 11', 'Editar');
    await page.mouse.click(...sorted);
    await first('Obra 11');
    assert.equal(await at(sorted), 'Editar');
    await again(sorted);

    app.hold('PATCH cost_centers');
    await more('Obra 11').click();
    const same = await over('Desativar', 'Obra 12', 'Editar');
    await page.mouse.click(...same);
    assert.equal(await at(same), 'Editar');
    await roll(3);
    await again(same);
    await roll(await page.getByRole('row', { name: /^Obra 12/ }).evaluate(line => Math.round(line.offsetHeight)));
    await page.mouse.click(...same);
    assert.equal(await page.locator('form input').first().inputValue(), 'Obra 13');
  },

  'Enter held down, or one too many, does not answer the window that it opened': async app => {
    const { page } = app;
    await app.open({ tables: { categories: [category('Contas')] } });
    await app.go('Conciliação bancária');
    await app.statement(['ENEL ENERGIA', -150]);
    await page.getByLabel('Categoria de ENEL ENERGIA').selectOption('Contas');
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const create = page.getByRole('button', { name: 'Criar regra' }).first();
    const pattern = page.getByRole('textbox', { name: /^Padrão da descrição/ });
    /** The window has it as soon as it opens, and Enter there saves the rule. */
    const inWindow = async () => {
      await pattern.waitFor();
      await page.clock.runFor(50);
      await page.waitForFunction(() => document.activeElement.hasAttribute('data-autofocus'));
    };
    await create.focus();
    for (let press = 0; press < 5; press += 1) await page.keyboard.down('Enter');
    await inWindow();
    await page.clock.runFor(5000);
    for (let press = 0; press < 5; press += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.press('Escape');
    await pattern.waitFor({ state: 'detached' });

    await create.focus();
    await page.keyboard.press('Enter');
    await inWindow();
    await page.keyboard.press('Enter');
    await page.clock.runFor(600);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    assert.deepEqual([app.writes(), await pattern.count()], [[], 1]);
    await page.clock.runFor(100);
    const words = await pattern.inputValue(); // once it is saved, the field is empty
    await page.keyboard.press('Enter');
    await app.offers([`${words}: Editar ⋯ Pausar, Excluir`]);
    assert.deepEqual(app.writes(), ['POST bank_categorization_rules']);
    await page.keyboard.press('Escape');

    // Typing something first shows that the window was seen: the search takes the first Enter then.
    await page.keyboard.press('Control+k');
    await page.locator('#command-palette-input').waitFor();
    await page.clock.runFor(50);
    await page.keyboard.type('lanç');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Lançamentos', level: 1 }).waitFor();
  },

  'a proposal open in the form and the bill made from it always say the same': async app => {
    const { page, said, form } = app;
    const edit = name => app.edit(name).click();
    const bill = name => page.getByRole('row', { name }).getByRole('button', { name: 'Gerar conta a receber' });
    const save = () => form.getByRole('button', { name: /^Salvar/ });
    const title = form.getByLabel('Título');
    const names = ['Reforma', 'Pintura', 'Jardim', 'Muro'];
    await app.open({ tables: {
      business_partners: [partner('customer', 'Ana')],
      proposals: names.map((name, index) => proposal(name, 'approved', { proposal_number: 9 - index })).with(3, proposal('Muro', 'expired', { valid_until: day(-3) })),
      proposal_items: names.map(name => ({ id: `item of ${name}`, proposal_id: name, description: 'Serviço', quantity: 1, unit_price: 100, sort_order: 0 })),
    } });
    const { tables } = app.companies[0];
    const saved = name => tables.proposals.find(({ title }) => title === name);
    await app.go('Propostas');

    // The bill takes what is saved, and what is typed would be lost after it. With nothing typed, the form closes.
    await edit('Reforma');
    await title.fill('Reforma da loja');
    await page.waitForTimeout(800); // the form moved the rows: a step only answers after it could be seen there
    await bill('Reforma').click();
    await said('Salve ou cancele a edição desta proposta antes de gerar a conta a receber.');
    await title.fill('Reforma');
    await title.press('End');
    const billing = app.hold('convert_proposal_to_receivable');
    await bill('Reforma').click();
    await billing.asked();
    await title.fill('Reforma da loja');
    assert.equal(await save().isDisabled(), true);
    billing.release();
    await form.waitFor({ state: 'detached' });
    await said();
    assert.deepEqual(app.writes(), ['convert_proposal_to_receivable']);

    // Someone else made its bill, or deleted it, after the form was opened.
    await edit('Pintura');
    await title.fill('Pintura nova');
    saved('Pintura').converted_transaction_id = 'bill';
    await save().click();
    await said('Esta proposta já virou conta a receber e não pode mais ser alterada.');
    await app.offers(['Reforma: PDF ⋯ Excluir', 'Pintura: PDF ⋯ Excluir', 'Jardim: Gerar conta a receber, PDF, Editar ⋯ Excluir', 'Muro: PDF, Editar ⋯ Excluir']);
    await edit('Jardim');
    await said();
    tables.proposals = tables.proposals.filter(({ id }) => id !== 'Jardim');
    await save().click();
    await said('Esta proposta foi excluída.');
    await app.offers(['Reforma: PDF ⋯ Excluir', 'Pintura: PDF ⋯ Excluir', 'Muro: PDF, Editar ⋯ Excluir']);
    assert.deepEqual(app.writes(), []);

    // Archived as expired, a new date brings it back. Refused at the last step, it does not get the same item twice, nor
    // keep one that is taken out after that.
    const again = form.getByText('Ao salvar, a proposta volta a ser um rascunho.');
    await edit('Muro');
    await page.waitForFunction(() => document.querySelector('form.form-panel input').value === 'Muro');
    await form.getByLabel('Válida até').fill(day(-1));
    assert.equal(await again.count(), 0);
    await form.getByLabel('Válida até').fill(day(9));
    await again.waitFor();
    for (const [index, name] of ['Portão', 'Tinta'].entries()) {
      await form.getByRole('button', { name: 'Adicionar item' }).click();
      await form.getByLabel(`Descrição do item ${index + 2}`).fill(name);
      await form.getByLabel(`Valor unitário do item ${index + 2}`).fill('1.500');
    }
    app.failing.add('PATCH proposals');
    await save().click();
    await said('Não foi possível atualizar esta proposta.');
    app.failing.clear();
    await form.getByRole('button', { name: 'Remover item 3' }).click();
    await save().click();
    await form.waitFor({ state: 'detached' });
    await app.offers(['Reforma: PDF ⋯ Excluir', 'Pintura: PDF ⋯ Excluir', 'Muro: Marcar enviada, PDF, Editar ⋯ Excluir']);
    const items = tables.proposal_items.filter(({ proposal_id }) => proposal_id === 'Muro');
    assert.deepEqual(items.map(({ description, unit_price, sort_order }) => [description, unit_price, sort_order]), [['Serviço', 100, 0], ['Portão', 1500, 1]]);
    assert.deepEqual(app.writes(), ['PATCH proposal_items', 'POST proposal_items', 'PATCH proposal_items', 'PATCH proposal_items', 'DELETE proposal_items', 'PATCH proposals']);

    // A new one is not left there without its discount.
    await page.getByRole('button', { name: 'Nova proposta' }).click();
    await title.fill('Telhado');
    await form.getByLabel('Descrição do item 1').fill('Telhas');
    await form.getByLabel('Valor unitário do item 1').fill('200');
    await form.getByLabel('Desconto').fill('50');
    app.failing.add('PATCH proposals');
    await save().click();
    await said('Falha simulada');
    assert.deepEqual([app.writes(), saved('Telhado')], [['POST proposals', 'POST proposal_items', 'DELETE proposals'], undefined]);
    app.failing.clear();
    await save().click();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([app.writes(), saved('Telhado').discount], [['POST proposals', 'POST proposal_items', 'PATCH proposals'], 50]);
  },

  'what a list refuses is said in sight, wherever the row is': async app => {
    const { page, more, option, said, inSight, form } = app;
    const names = Array.from({ length: 40 }, (_, index) => `${index + 10}`);
    await app.open({ tables: {
      cost_centers: names.map(name => center(`Centro ${name}`)), categories: [category('Contas')],
      business_partners: names.map(name => partner('customer', `Cliente ${name}`)),
      bank_categorization_rules: names.map((name, index) => textRule(`regra ${name}`, { created_at: day(-index) })),
    } });
    const top = name => more(name).evaluate(button => Math.round(button.getBoundingClientRect().top));
    const refused = async (name, action) => {
      await more(name).scrollIntoViewIfNeeded();
      const place = await top(name);
      await more(name).click();
      await option(action).click();
      await said('Falha simulada');
      await inSight();
      assert.equal(await top(name), place, `${name} moved with the message`);
    };
    await app.go('Centros de custo');
    app.failing.add('PATCH cost_centers');
    await refused('Centro 49', 'Desativar');
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(100);
    await inSight();
    await page.getByRole('button', { name: 'Fechar aviso' }).click();
    await said();

    // With the form open it stays as it is, and says only what it refuses itself.
    await app.edit('Centro 10').click();
    await form.getByLabel('Nome').fill('Administrativo');
    await refused('Centro 49', 'Desativar');
    assert.equal(await form.getByLabel('Nome').inputValue(), 'Administrativo');
    await page.getByRole('button', { name: 'Fechar aviso' }).click();
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.getByRole('alert').waitFor();
    assert.equal(await page.getByRole('alert').count(), 1);
    app.failing.clear();
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.waitFor({ state: 'detached' });
    await said();

    // Under a form that goes on below the window, it covers nothing of it.
    await app.go('Clientes');
    app.failing.add('PATCH business_partners');
    await app.edit('Cliente 10').click();
    await refused('Cliente 49', 'Desativar');
    const save = form.getByRole('button', { name: /^Salvar/ });
    await save.evaluate(button => scrollBy(0, button.getBoundingClientRect().bottom + 16 - innerHeight));
    assert.deepEqual(await form.evaluate(form => [...form.querySelectorAll('input, select, textarea, button')].filter(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return y > 80 && y + height < innerHeight && !document.elementFromPoint(x + width / 2, y + height / 2)?.closest('form');
    }).map(node => node.textContent || node.closest('label')?.textContent)), []);
    assert.ok((await page.locator('.notice--held').boundingBox()).y > (await save.boundingBox()).y);

    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    app.failing.add('PATCH bank_categorization_rules');
    await more('regra 49, Contém, Despesa').scrollIntoViewIfNeeded();
    await more('regra 49, Contém, Despesa').click();
    await option('Pausar').click();
    await said('Não foi possível atualizar esta regra.');
    await inSight();
  },

  'a refusal is in sight in a window and in a page of panels too': async app => {
    const { page, said, inSight } = app;
    const closing = { period_start: '2026-11-01', period_end: '2026-11-30', is_complete_period: true, goals_total: 0, goals_achieved: 0 };
    await app.open({ tables: {
      monthly_financial_closings: [{ ...closing, id: 'november', snapshot: closing, ai_summary: null, revision: 1, closed_at: `${TODAY}T12:00:00Z` }],
      bank_connections: [{ id: 'bank', institution_name: 'Banco', status: 'active', connection_type: 'aggregation' }],
      bank_connection_accounts: Array.from({ length: 12 }, (_, index) => ({ id: `external-${index}`, connection_id: 'bank', name: `Conta ${index + 10}`, account_type: 'bank', number_masked: null, currency_code: 'BRL', balance: 0, local_account_id: null })),
    } });
    const [company] = app.companies;
    Object.assign(company, {
      'valora-ai': () => ({ draft: { type: 'expense', description: 'Luz', amount: 100, due_date: TODAY, status: 'pending', tag_ids: [], warnings: [] } }),
      'open-finance': () => ({ configured: true }),
      get_monthly_close_preview: ({ p_period_start }) => ({ ...closing, period_start: p_period_start }),
    });
    /** Presses what is at the end of the window or of the page, and it is refused. */
    const refused = async (button, text) => {
      await button.scrollIntoViewIfNeeded();
      await button.click();
      await said(text);
      await inSight();
      await page.getByRole('button', { name: 'Fechar aviso' }).click();
      await said();
    };

    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Criar com IA' }).click();
    const draft = page.getByRole('dialog', { name: 'Criar lançamento com IA' });
    await draft.getByRole('textbox').fill('Luz de 100 reais');
    await draft.getByRole('button', { name: 'Preparar lançamento' }).click();
    await draft.getByRole('combobox').last().scrollIntoViewIfNeeded();
    app.failing.add('POST transactions');
    await refused(draft.getByRole('button', { name: 'Criar lançamento' }), 'Falha simulada');
    await draft.getByRole('button', { name: 'Cancelar' }).click();

    await app.go('Conexões bancárias');
    const link = page.getByRole('combobox', { name: 'Conta do Valora para Conta 21' });
    await link.scrollIntoViewIfNeeded();
    app.failing.add('PATCH bank_connection_accounts');
    await link.selectOption('Conta operacional');
    await said('Não foi possível mudar o vínculo de “Conta 21”. Verifique sua internet e tente de novo.');
    await inSight();

    await app.go('Fechamento mensal');
    app.failing.add('valora-ai');
    await refused(page.getByRole('button', { name: 'Gerar resumo' }), 'A Valora IA não conseguiu gerar o resumo deste fechamento. Tente novamente em instantes.');

    // The question goes away with a refusal, which it would cover. Closed, the month shows it or the screen says why not.
    await page.getByRole('button', { name: /^Competência/ }).click();
    await page.getByRole('button', { name: 'outubro de 2026' }).click();
    const close = async () => {
      await page.getByRole('button', { name: 'Fechar mês' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Fechar mês' }).click();
    };
    await page.getByText('Outubro de 2026 pronto para fechar').waitFor();
    app.failing.add('close_monthly_financial_period');
    await close();
    await said('Falha simulada');
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    await inSight();
    app.failing.clear();
    await app.savedUnread('close_monthly_financial_period', 'get_monthly_close_preview', close);
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    company.close_monthly_financial_period = ({ p_period_start }) => {
      const snapshot = { ...closing, period_start: p_period_start, period_end: '2026-10-31' };
      company.tables.monthly_financial_closings.push({ ...snapshot, company_id: company.id, id: 'october', snapshot, ai_summary: null, revision: 1, closed_at: `${TODAY}T12:00:00Z` });
    };
    await app.reloaded();
    await close();
    await page.getByText('Outubro de 2026 fechado').waitFor();
    await app.focus('Atualizar fechamento');
    assert.equal(await app.reloaded(), false);
  },

  'an import that stops halfway repeats nothing when it goes on': async app => {
    const { page, said } = app;
    await app.open({});
    const [company] = app.companies;
    const bought = number => ({ id: `bought-${number}`, company_id: company.id, type: 'expense', description: `Compra ${number}`, amount: number, status: 'paid', due_date: TODAY, account_id: 'account' });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    const press = name => dialog.getByRole('button', { name, exact: true }).click();
    const file = (from, count) => dialog.locator('input[type="file"]').setInputFiles({
      name: 'extrato.csv', mimeType: 'text/csv',
      buffer: Buffer.from(['Data;Descrição;Valor', ...Array.from({ length: count }, (_, index) => `${written(TODAY)};Compra ${from + index};-${from + index},00`)].join('\n')),
    });
    await file(10, 40);
    app.failing.add('POST transactions');
    await dialog.getByRole('row').last().scrollIntoViewIfNeeded();
    await press('Importar 40 lançamentos');
    await said('A importação foi interrompida e nenhum lançamento entrou. Tente novamente.');
    await app.inSight(); // the message waits at the top of the window
    company.entries.push(...[10, 11, 12].map(bought)); // saved, whatever the answer was
    await press('Importar 40 lançamentos');
    await said('A importação foi interrompida. 3 lançamentos já entraram e aparecem como “Já existe nesta conta”.');

    // Without knowing what is there, it does not go on. The list behind it is read again first, and that one does not fail.
    await app.answered();
    company.entries.push(bought(13));
    app.failing.add('GET transactions');
    await press('Importar 37 lançamentos');
    const unknown = 'Não foi possível conferir o que já está nesta conta. Confira de novo antes de importar, para não repetir lançamentos.';
    await said(`A importação foi interrompida. ${unknown}`);
    app.failing.clear();
    app.writes();
    await press('Conferir de novo');
    await said('A importação foi interrompida. 1 lançamento já entrou e aparece como “Já existe nesta conta”.');
    assert.deepEqual(app.writes(), []);
    await press('Importar 36 lançamentos');
    await dialog.getByText('36 lançamentos importados.').waitFor();
    await said();
    assert.deepEqual([app.writes(), company.entries.map(({ amount }) => amount).sort()], [['POST transactions'], Array.from({ length: 40 }, (_, index) => index + 10)]);

    // Another file with the same name and as many rows is another file.
    await file(10, 40);
    await dialog.getByRole('button', { name: 'Importar lançamentos' }).waitFor();
    await file(30, 40);
    await dialog.getByRole('button', { name: 'Importar 20 lançamentos' }).waitFor();
  },

  'a double click on a month chooses the month, and nothing else': async app => {
    const { page, form } = app;
    await app.open({});
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const due = form.getByLabel('Vencimento');
    const calendar = page.getByRole('dialog', { name: /^Calendário/ });
    const { x, y, width, height } = await due.boundingBox();
    await page.mouse.dblclick(x + width - 24, y + height / 2);
    await calendar.getByRole('button', { name: /escolher mês e ano$/ }).dblclick();
    await calendar.getByRole('button', { name: 'fevereiro de 2026' }).dblclick();
    await calendar.getByRole('button', { name: /^fevereiro de 2026, escolher/i }).waitFor();
    assert.equal(await due.inputValue(), written(TODAY));
    await page.locator('[data-date="2026-02-10"]').click();
    assert.equal(await due.inputValue(), '10/02/2026');

    // Here the months cover the form, whose category would take the second press.
    await app.go('Planejamento');
    await page.getByRole('button', { name: 'Novo orçamento' }).first().click();
    const month = page.getByRole('button', { name: /^Período/ });
    await month.dblclick();
    await page.getByRole('button', { name: 'setembro de 2026' }).dblclick();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await month.filter({ hasText: 'Setembro de 2026' }).waitFor();
    assert.equal(await month.evaluate(button => button === document.activeElement), true);
  },

  'what was saved is not said to be refused when the list cannot be read again': async app => {
    const { page, more, option, form } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 })],
      entries: [pay(100, 5, { id: 'light', description: 'Luz', account_id: 'Banco' })],
      tables: {
        credit_cards: [card('Azul')], categories: [category('Aluguel')], cost_centers: [center('Obras')], recurring_rules: [recurringRule('Internet')],
        business_partners: [partner('customer', 'Ana'), partner('supplier', 'Papelaria')], proposals: [proposal('Reforma', 'sent')],
      },
    });
    const lists = {
      'Contas e caixas': ['financial_accounts', 'Banco, Conta corrente', 'Desativar', 'Inativa'],
      'Cartões': ['credit_cards', 'Azul, final 1234', 'Desativar', 'Inativo'],
      'Clientes': ['business_partners', 'Ana', 'Desativar', 'Inativo'],
      'Fornecedores': ['business_partners', 'Papelaria', 'Desativar', 'Inativo'],
      'Categorias': ['categories', 'Aluguel, Despesa', 'Desativar', 'Inativa'],
      'Centros de custo': ['cost_centers', 'Obras', 'Desativar', 'Inativo'],
      'Recorrências': ['recurring_rules', 'Internet, R$\u00a0100,00', 'Pausar', 'Pausada'],
      'Propostas': ['proposals', 'Reforma, #0001', 'Rejeitar', 'Rejeitada'],
    };
    for (const [list, [table, name, change, state]] of Object.entries(lists)) {
      await app.go(list);
      await more(name).waitFor();
      await app.idle();
      app.writes();
      const save = press => app.savedUnread(`PATCH ${table}`, `GET ${table}`, press);
      await more(name).click();
      await save(() => option(change).click());
      await page.getByRole('row', { name: name.split(',')[0] }).getByText(state, { exact: true }).waitFor();
      if (['Recorrências', 'Propostas'].includes(list)) continue;

      // Nor what was saved in the form, which closes: saved again, it would be there twice.
      await page.getByRole('button', { name: 'Editar', exact: true }).click();
      await app.said();
      await save(() => form.getByRole('button', { name: /^Salvar/ }).click());
      assert.equal(await form.count(), 0, list);
    }

    await app.go('Contas a pagar');
    const paid = page.getByRole('button', { name: 'Marcar como pago' });
    await paid.click();
    await app.savedUnread('PATCH transactions', 'GET transactions', () => page.getByRole('dialog').getByRole('button').last().click());
    assert.equal(await paid.count(), 0);
  },

  'a form shows and keeps what is saved, even turned off since then, and offers only what is active to the rest': async app => {
    const { page, form } = app;
    const off = { active: false };
    await app.open({
      accounts: [row('Caixa', { opening_balance: 0 }), row('Banco antigo', { opening_balance: 0, ...off })],
      entries: [pay(100, 5, { id: 'light', description: 'Luz', account_id: 'Banco antigo', category_id: 'Multas', cost_center_id: 'Arquivo', partner_id: 'Papelaria' })],
      tables: {
        categories: [category('Aluguel'), category('Multas', off), category('Juros', { parent_id: 'Multas', dre_group: 'operating_expense' })],
        cost_centers: [center('Obras'), center('Arquivo', off)],
        business_partners: [partner('customer', 'Ana'), partner('customer', 'Bruno', off), partner('supplier', 'Gráfica'), partner('supplier', 'Papelaria', off)],
        credit_cards: [card('Azul', { default_payment_account_id: 'Banco antigo' })],
        proposals: [proposal('Reforma', 'sent', { customer_id: 'Bruno' })],
        proposal_items: [{ id: 'item', proposal_id: 'Reforma', description: 'Serviço', quantity: 1, unit_price: 100, sort_order: 0 }],
        financial_budgets: [planned('category', { category_id: 'Multas' })],
      },
    });
    const { entries, tables } = app.companies[0];
    /** What a field offers, with a mark on the one that it shows. */
    const field = label => form.locator('label').filter({ hasText: new RegExp(`^${label}`) }).locator('select')
      .evaluate(select => [...select.options].map(option => `${option.text}${option.selected ? ' ✓' : ''}`).join(', '));
    const lists = {
      'Lançamentos': ['Luz', () => entries[0], 'Novo lançamento', {
        'Conta': ['Sem conta, Caixa, Banco antigo · inativa ✓', 'Sem conta, Caixa ✓'],
        'Categoria': ['Sem categoria, Aluguel, Juros, Multas · inativa ✓', 'Sem categoria ✓, Aluguel, Juros'],
        'Centro de custo': ['Sem centro de custo, Arquivo · inativo ✓, Obras', 'Sem centro de custo ✓, Obras'],
        'Fornecedor': ['Sem vínculo, Gráfica, Papelaria · inativo ✓', 'Sem vínculo ✓, Gráfica'],
      }],
      'Cartões': ['Azul', () => tables.credit_cards[0], 'Novo cartão', { 'Conta para pagamento': ['Sem conta padrão, Caixa, Banco antigo · inativa ✓', 'Sem conta padrão, Caixa ✓'] }],
      'Categorias': ['Juros', () => tables.categories[2], 'Nova categoria', { 'Categoria principal': ['Nenhuma, Aluguel, Multas · inativa ✓', 'Nenhuma ✓, Aluguel'] }],
      'Propostas': ['Reforma', () => tables.proposals[0], 'Nova proposta', { 'Cliente': ['Selecione, Ana, Bruno · inativo ✓', 'Selecione, Ana ✓'] }],
      'Planejamento': ['Multas', () => tables.financial_budgets[0], 'Novo orçamento', { 'Categoria': ['Selecione, Aluguel, Juros, Multas · inativa ✓', 'Selecione ✓, Aluguel, Juros'] }],
    };
    for (const [list, [name, saved, add, fields]] of Object.entries(lists)) {
      await app.go(list);
      const { updated_at: _, ...before } = saved();
      await app.edit(name).first().click();
      for (const [label, [own]] of Object.entries(fields)) assert.equal(await field(label), own, `${list}, ${label}`);
      await form.getByRole('button', { name: /^Salvar/ }).click();
      await form.waitFor({ state: 'detached' });
      const { updated_at: __, ...after } = saved();
      assert.deepEqual(after, before, list);
      await page.getByRole('button', { name: add }).first().click();
      for (const [label, [, others]] of Object.entries(fields)) assert.equal(await field(label), others, `${list}, ${label}`);
      await form.getByRole('button', { name: 'Cancelar' }).click();
    }
  },

  'the form of a deleted record closes with it, and the others stay open': async app => {
    const { page, more, option, form } = app;
    const names = ['Alfa', 'Beta'];
    await app.open(inEveryList(...names));
    const lists = {
      'Contas e caixas': ', Conta corrente', 'Cartões': ', final 1234', 'Clientes': '', 'Centros de custo': '', 'Propostas': ', #0001', 'Recorrências': ', R$\u00a0100,00',
      'Planejamento': ', Categoria', 'Lançamentos': name => `, ${written(day(names.indexOf(name)))}`, 'Categorias': ', Despesa',
    };
    for (const [list, detail] of Object.entries(lists)) {
      const erase = async name => {
        const label = `${name}${typeof detail === 'function' ? detail(name) : detail}`;
        await more(label).click();
        await option('Excluir').click();
        await page.getByRole('alertdialog').getByRole('button', { name: /^Excluir/ }).click();
        await more(label).waitFor({ state: 'detached' });
        await page.getByRole('alertdialog').waitFor({ state: 'detached' });
      };
      await app.go(list);
      await app.edit('Beta').click();
      await form.waitFor();
      await erase('Alfa');
      assert.equal(await form.count(), 1, `${list}: the form of another record closed`);
      await erase('Beta');
      assert.equal(await form.count(), 0, `${list}: the form of a deleted record stays open`);
    }
  },

  'an entry that is not deleted keeps its files, and files that are left behind are told': async app => {
    const { page, more, option, said } = app;
    await app.open({ entries: [pay(100, 0, { id: 'rent', description: 'Aluguel' })], tables: { transaction_attachments: [file('contrato.pdf', 'rent')] } });
    await app.go('Lançamentos');
    const erase = async () => {
      await more(`Aluguel, ${written(TODAY)}`).click();
      await option('Excluir').click();
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    };
    await page.getByText('1 anexo').waitFor();
    app.failing.add('DELETE transactions');
    await erase();
    await page.getByRole('alert').waitFor();
    assert.deepEqual(app.writes(), []);
    app.failing.clear();
    app.failing.add('DELETE transaction-attachments');
    await erase();
    await said('O lançamento foi excluído, mas não foi possível apagar os arquivos anexados a ele. Eles não aparecem mais no Valora.');
    assert.deepEqual([app.writes(), app.companies[0].entries], [['DELETE transactions'], []]);
  },

  'each file or tag shows up as soon as it is saved, and stays when the next one is refused': async app => {
    const { page, more, option, said } = app;
    await app.open({ entries: [pay(100, 0, { id: 'rent', description: 'Aluguel' })], tables: { transaction_attachments: [], transaction_tags: [{ id: 'works', name: 'obra' }, { id: 'trip', name: 'viagem' }], transaction_tag_links: [] } });
    await app.go('Lançamentos');
    const dialog = page.getByRole('dialog', { name: 'Tags e anexos' });
    const open = async () => {
      await more(`Aluguel, ${written(TODAY)}`).click();
      await option('Tags e anexos').click();
    };
    const send = (...names) => dialog.locator('input[type="file"]').setInputFiles(names.map(name => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(2048) })));
    await open();
    await send('contrato.pdf', 'programa.exe', 'recibo.pdf');
    await said('O arquivo “programa.exe” possui um formato não permitido.');
    await app.menus(['contrato.pdf, 2 KB']);
    assert.deepEqual(app.writes(), ['POST transaction-attachments', 'POST transaction_attachments']);
    // Sent but not saved, it is taken back.
    app.failing.add('POST transaction_attachments');
    await send('recibo.pdf');
    await said('O arquivo “recibo.pdf” não foi enviado. Falha simulada');
    assert.deepEqual(app.writes(), ['POST transaction-attachments', 'DELETE transaction-attachments']);
    app.failing.clear();
    await dialog.getByLabel('Nome da nova tag').pressSequentially('fixas');
    await page.keyboard.press('Enter');
    const tags = () => dialog.locator('.chip').evaluateAll(chips => chips.map(chip => `${chip.textContent}${chip.ariaPressed === 'true' ? ' ✓' : ''}`));
    await dialog.getByText('1 selecionada').waitFor();
    assert.deepEqual([await tags(), app.writes()], [['fixas ✓', 'obra', 'viagem'], ['POST transaction_tags', 'POST transaction_tag_links']]);
    // Pressed twice, it is there once, and nothing is said to be wrong.
    const linking = app.hold('POST transaction_tag_links');
    await dialog.getByRole('button', { name: 'viagem' }).dblclick();
    await linking.asked();
    linking.release();
    await dialog.getByText('2 selecionadas').waitFor();
    await app.idle();
    await said();
    assert.deepEqual(app.writes(), ['POST transaction_tag_links']);
    // The one that someone else put there meanwhile is there, and that is all.
    app.companies[0].tables.transaction_tag_links.push({ id: 'theirs', company_id: app.companies[0].id, transaction_id: 'rent', tag_id: 'works' });
    await dialog.getByRole('button', { name: 'obra' }).click();
    await dialog.getByText('3 selecionadas').waitFor();
    await app.idle();
    await said();
    await page.keyboard.press('Escape');

    // It does not say that there is nothing when it could not see.
    app.failing.add('GET transaction_attachments');
    await open();
    await said('Não foi possível carregar as tags e os anexosFalha simulada Tentar novamente');
    assert.equal(await dialog.getByText(/^Nenhum/).count(), 0);
    app.failing.clear();
    await dialog.getByRole('button', { name: 'Tentar novamente' }).click();
    await app.menus(['contrato.pdf, 2 KB']);
    assert.deepEqual(await tags(), ['fixas ✓', 'obra ✓', 'viagem ✓']);
  },

  'an alert changes in its place, once for each press, and a rule keeps what was typed in it': async app => {
    const { page } = app;
    await app.open({
      entries: ['Luz', 'Gás', 'Água'].map((description, index) => pay(100, index + 1, { description })),
      rules: [{ kind: 'expense_due' }, { kind: 'cash_projection' }],
    });
    const company = app.companies[0];
    const rule = kind => company.rules.find(rule => rule.kind === kind);
    const alert = name => page.getByRole('listitem').filter({ hasText: name });
    await app.go('Alertas');
    await alert('Luz').waitFor();
    await app.reloaded();
    await pressInPlace(app, page.getByRole('button', { name: 'Dispensar', exact: true }), 'set_alert_state');
    await app.savedUnread('set_alert_state', 'list_company_alerts', () => page.getByRole('button', { name: 'Marcar como lido' }).click());
    await alert('Água').getByRole('button', { name: 'Marcar como não lido' }).waitFor();
    assert.equal(await app.reloaded(), false);

    // A number is saved when it is done, within what the rule takes.
    await page.getByRole('button', { name: 'Configurar regras' }).click();
    const [days, least] = [page.getByLabel('Avisar com antecedência de'), page.getByLabel('Limite mínimo')];
    await days.fill('120');
    assert.deepEqual(app.writes(), []);
    await days.press('Enter');
    await page.waitForFunction(() => document.activeElement.value === '90');
    assert.deepEqual([app.writes(), rule('expense_due').days_before], [['PATCH automation_rules'], 90]);
    // The press that calculates the alerts again also ends the typing: they are calculated with it.
    const calculated = [];
    company.refresh_company_alerts = () => calculated.push(rule('cash_projection').threshold);
    const saving = app.hold('PATCH automation_rules');
    await least.fill('1.500,50');
    await page.getByRole('button', { name: 'Aplicar e recalcular' }).click();
    await saving.asked();
    await page.waitForTimeout(100);
    assert.deepEqual(calculated, []);
    saving.release();
    await least.waitFor({ state: 'detached' });
    await app.idle();
    assert.deepEqual([[...new Set(calculated)], app.writes()], [[1500.5], ['PATCH automation_rules']]);
  },

  'the team shows at once what was saved, even when it cannot be read again': async app => {
    const { page } = app;
    const person = (name, role) => ({ user_id: name, full_name: name, email: null, role, joined_at: `${TODAY}T12:00:00Z` });
    await app.open({ tables: { team_invitations: ['um', 'dois', 'tres', 'quatro'].map((id, index) => ({ id, email: `${id}@example.invalid`, role: 'member', status: 'pending', created_at: day(-index) })) } });
    Object.assign(app.companies[0], { list_company_team: () => [person('Ana', 'member'), person('Bia', 'viewer'), person('Caio', 'viewer')] });
    await app.go('Equipe');
    const role = page.getByRole('combobox', { name: 'Papel de Ana' });
    const cancel = page.getByRole('button', { name: 'Cancelar convite' });
    await role.waitFor();
    await app.savedUnread('update_company_member_role', 'list_company_team', () => role.selectOption('admin'));
    assert.equal(await role.inputValue(), 'admin');
    const company = app.companies[0];
    company.cancel_company_invitation = body => {
      company.tables.team_invitations.find(({ id }) => id === body.p_invitation_id).status = 'cancelled';
    };
    await page.getByRole('button', { name: 'Fechar aviso' }).click();
    /** What is done here is seen in the list itself, that stays on the screen while it is read again. */
    const inTheList = async press => {
      const reading = app.hold('list_company_team');
      await press();
      await reading.asked();
      await page.waitForTimeout(50);
      assert.deepEqual([await role.count(), await page.locator('.loading-state').count()], [1, 0]);
      reading.release();
      await app.answered();
    };
    await inTheList(() => role.selectOption('viewer'));
    await inTheList(() => cancel.last().click());
    await pressInPlace(app, cancel, 'cancel_company_invitation');
    await app.savedUnread('cancel_company_invitation', 'list_company_team', () => cancel.click());
    await page.getByText('Não foi possível atualizar os convites.').waitFor();
    assert.equal(await cancel.count(), 0);
    const remove = async name => {
      await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Remover' }).click();
      await page.getByRole('alertdialog').getByRole('button').last().click();
    };
    await app.savedUnread('remove_company_member', 'list_company_team', () => remove('Bia'));
    assert.equal(await page.getByRole('row').filter({ hasText: 'Bia' }).count(), 0);
    await inTheList(() => remove('Caio'));
  },

  'an invitation that the database refuses to change says why, and the list is read again': async app => {
    const { page } = app;
    const person = (name, role) => ({ user_id: name, full_name: name, email: null, role, joined_at: `${TODAY}T12:00:00Z` });
    const waits = (id, role) => ({ id, email: `${id}@example.invalid`, role, status: 'pending', created_at: TODAY });
    await app.open({ role: 'admin', tables: { team_invitations: [waits('ana', 'member'), waits('bia', 'member'), waits('eva', 'viewer')] } });
    const company = app.companies[0], team = [person('Dora', 'owner'), person('Caio', 'member'), person('Davi', 'member'), person('Eli', 'member')];
    company.list_company_team = () => team;
    await app.go('Equipe');
    const row = name => page.getByRole('row').filter({ hasText: name });
    const cancel = name => row(name).getByRole('button', { name: 'Cancelar convite' });
    const refuse = message => () => { throw new Error(message); };

    // Accepted since the list was read: it leaves the invitations, and the person is among the members.
    await cancel('ana@').waitFor();
    company.cancel_company_invitation = refuse('Invitation was already accepted');
    // Until its row has left, the same press does not go to the one that takes its place. A message is already there, so
    // that the one of this refusal does not move the rows.
    await cancel('eva@').click();
    await page.getByRole('alert').waitFor();
    await app.answered();
    const reading = app.hold('list_company_team');
    company.tables.team_invitations[0].status = 'accepted';
    team.push(person('Ana', 'member'));
    const { x, y, height } = await cancel('ana@').boundingBox();
    await page.mouse.click(x + 20, y + height / 2);
    await reading.asked();
    await page.waitForTimeout(900);
    app.writes();
    assert.equal((await cancel('ana@').boundingBox()).y, y);
    await page.mouse.click(x + 20, y + height / 2);
    await page.waitForTimeout(100);
    assert.deepEqual(app.writes(), []);
    reading.release();
    await page.getByRole('alert').getByText('Este convite já foi aceito, e a pessoa está na equipe.').waitFor();
    await page.getByRole('combobox', { name: 'Papel de Ana' }).waitFor();
    assert.deepEqual([await row('ana@').count(), await page.getByText('Convite cancelado.').count()], [0, 0]);

    // The leader made it of an administrator since then: from the row, and by inviting the same e-mail again.
    company.cancel_company_invitation = company.invite_company_member = refuse('Only the owner can manage administrator invitations');
    company.tables.team_invitations[1].role = 'admin';
    const reserved = 'Esta pessoa foi convidada como Administrador, e só o Líder pode mudar ou cancelar esse convite.';
    await cancel('bia@').click();
    await page.getByRole('alert').getByText(reserved).waitFor();
    await cancel('bia@').waitFor({ state: 'detached' });
    await row('bia@').getByText('Administrador').waitFor();
    await page.getByRole('button', { name: 'Fechar aviso' }).click();
    await page.getByRole('button', { name: 'Convidar pessoa' }).click();
    const form = page.locator('form.form-panel');
    company.tables.team_invitations.push(waits('gil', 'admin'));
    await app.field('E-mail').fill('gil@example.invalid');
    await form.getByRole('button', { name: 'Criar convite' }).click();
    await form.getByText(reserved).waitFor();
    await row('gil@').getByText('Administrador').waitFor();
    assert.equal(await app.field('E-mail').inputValue(), 'gil@example.invalid');

    // When it cannot be read again, the refusal is what stays said.
    app.failing.add('list_company_team');
    company.invite_company_member = refuse('Invalid email address');
    const unread = page.waitForRequest(/list_company_team/);
    await form.getByRole('button', { name: 'Criar convite' }).click();
    await form.getByText('Confira o e-mail.').waitFor();
    await unread;
    await app.answered();
    assert.deepEqual([await page.getByText('Falha simulada').count(), await row('Ana').count(), await row('bia@').count()], [0, 1, 1]);
    app.failing.clear();
    await form.getByRole('button', { name: 'Cancelar' }).click();

    // The members too: who left the team leaves the list, and is still named; who is an administrator now has no actions.
    const role = name => page.getByRole('combobox', { name: `Papel de ${name}` });
    const leave = name => team.splice(team.findIndex(({ user_id }) => user_id === name), 1);
    const notice = text => page.getByRole('alert').getByText(text);
    company.update_company_member_role = refuse('Member not found');
    leave('Caio');
    await role('Caio').selectOption('viewer');
    await notice('O papel de Caio não mudou. Esta pessoa não está mais na equipe.').waitFor();
    await role('Caio').waitFor({ state: 'detached' });
    await notice('O papel de Caio não mudou.').waitFor();
    await page.getByRole('button', { name: 'Fechar aviso' }).click();
    const remove = async name => {
      await row(name).getByRole('button', { name: 'Remover' }).click();
      await page.getByRole('alertdialog').getByRole('button').last().click();
    };
    company.remove_company_member = refuse('Member not found');
    leave('Davi');
    await remove('Davi');
    await notice('Esta pessoa não está mais na equipe.').waitFor();
    await row('Davi').waitFor({ state: 'detached' });
    company.remove_company_member = refuse('Only the owner can remove administrators');
    team.find(({ user_id }) => user_id === 'Eli').role = 'admin';
    await remove('Eli');
    await notice('Só o Líder pode convidar, mudar ou remover um Administrador.').waitFor();
    await role('Eli').waitFor({ state: 'detached' });
    assert.equal(await row('Eli').getByRole('button').count(), 0);

    await page.getByRole('button', { name: 'Fechar aviso' }).click();

    // Saved with the answer lost on the way, the list shows it and nothing says that it did not change.
    company.update_company_member_role = () => { team.find(({ user_id }) => user_id === 'Ana').role = 'viewer'; throw new Error('TypeError: Failed to fetch'); };
    await role('Ana').selectOption('viewer');
    await app.answered();
    assert.deepEqual([await role('Ana').inputValue(), await page.getByRole('alert').count()], ['viewer', 0]);
    // Nor is it said of who was removed after that.
    company.update_company_member_role = refuse('TypeError: Failed to fetch');
    await role('Ana').selectOption('member');
    await notice('O papel de Ana não mudou.').waitFor();
    company.remove_company_member = () => leave('Ana');
    await remove('Ana');
    await page.getByText('Acesso removido.').waitFor();
    await app.answered();
    assert.equal(await page.getByRole('alert').count(), 0);

    // A refusal does not hide that what was saved just before could not be read.
    team.push(person('Ivo', 'member'));
    await app.go('Início');
    await app.go('Equipe');
    company.update_company_member_role = () => null;
    company.cancel_company_invitation = refuse('Invitation not found');
    const slow = app.hold('list_company_team');
    await role('Ivo').selectOption('viewer');
    await slow.asked();
    slow.spare();
    app.failing.add('list_company_team');
    await cancel('eva@').click();
    await notice(UNREAD).waitFor();
    slow.release();
    await app.answered();
    assert.equal(await notice(UNREAD).count(), 1);
  },

  'every role chosen in the team is saved, even while another is still being saved': async app => {
    const { page } = app;
    const people = ['Ana', 'Bia'].map(name => ({ user_id: name, full_name: name, email: null, role: 'member', joined_at: `${TODAY}T12:00:00Z` }));
    await app.open({});
    const company = app.companies[0];
    const saved = [];
    company.list_company_team = () => people.map(person => ({ ...person }));
    let refuse = () => false;
    const save = company.update_company_member_role = ({ p_user_id: id, p_role: role }) => {
      if (refuse(id, role)) throw new Error('Recusado de propósito');
      saved.push(`${id} ${role}`);
      people.find(person => person.user_id === id).role = role;
    };
    await app.go('Equipe');
    const role = name => page.getByRole('combobox', { name: `Papel de ${name}` });
    const shown = async () => [await role('Ana').inputValue(), await role('Bia').inputValue()];
    await role('Ana').waitFor();
    const saving = app.hold('update_company_member_role');
    await role('Ana').selectOption('viewer');
    await saving.asked();
    // Another person, and then the first one again, twice: all of it is on the screen before the first answer.
    await role('Bia').selectOption('admin');
    await role('Ana').selectOption('member');
    await role('Ana').selectOption('admin');
    await page.waitForTimeout(50);
    assert.deepEqual([await shown(), saved], [['admin', 'admin'], []]);
    saving.release();
    await app.answered();
    // What was replaced before it was sent is not sent. For one person, the last choice is the last to be saved.
    assert.deepEqual([await shown(), [...saved].sort(), saved.filter(line => line.startsWith('Ana'))],
      [['admin', 'admin'], ['Ana admin', 'Ana viewer', 'Bia admin'], ['Ana viewer', 'Ana admin']]);

    /** Chooses for several people before the first answer. */
    const together = async (...choices) => {
      const waiting = app.hold('update_company_member_role');
      for (const [name, next] of choices) await role(name).selectOption(next);
      await waiting.asked();
      waiting.release();
      await app.answered();
    };
    const refusals = page.getByRole('alert');
    // One refused goes back to the role it had and says so, in sight, even with another one saved after it.
    refuse = id => id === 'Ana';
    await together(['Ana', 'viewer'], ['Bia', 'member']);
    assert.deepEqual([await shown(), await refusals.locator('.notice-copy').innerText()], [['admin', 'member'], 'O papel de Ana não mudou. Recusado de propósito']);
    assert.equal(await refusals.evaluate(notice => getComputedStyle(notice).position), 'sticky');
    // Refused together, both are named.
    refuse = () => true;
    await together(['Ana', 'viewer'], ['Bia', 'admin']);
    assert.deepEqual([await shown(), (await refusals.locator('.notice-copy').innerText()).split('\n')],
      [['admin', 'member'], ['O papel de Ana não mudou. Recusado de propósito', 'O papel de Bia não mudou. Recusado de propósito']]);
    // Refused without a reason, it is said all the same.
    company.update_company_member_role = () => { throw new Error(''); };
    await together(['Ana', 'viewer']);
    assert.match(await refusals.locator('.notice-copy').innerText(), /^O papel de Ana não mudou\. Tente de novo em instantes\./);
    company.update_company_member_role = save;
    // The refusal of what was already replaced says nothing: what the person wants was saved.
    refuse = (_, next) => next === 'viewer';
    await together(['Bia', 'viewer'], ['Bia', 'admin'], ['Ana', 'viewer'], ['Ana', 'member']);
    assert.deepEqual([await shown(), await refusals.count()], [['member', 'admin'], 0]);
  },

  'every bank account that is linked is saved, even while another is still being saved': async app => {
    const { page } = app;
    await app.open({ tables: {
      bank_connections: [{ id: 'bank', institution_name: 'Banco', status: 'active', connection_type: 'aggregation' }],
      bank_connection_accounts: ['Corrente', 'Reserva'].map(name => ({ id: name, connection_id: 'bank', name, account_type: 'bank', number_masked: null, currency_code: 'BRL', balance: 0, local_account_id: null })),
    } });
    const [company] = app.companies;
    company['open-finance'] = () => ({ configured: true });
    const own = company.accounts[0].id;
    await app.go('Conexões bancárias');
    const link = name => page.getByRole('combobox', { name: `Conta do Valora para ${name}` });
    const shown = async () => [await link('Corrente').inputValue(), await link('Reserva').inputValue()];
    const saved = () => company.tables.bank_connection_accounts.map(({ local_account_id: id }) => id);
    await link('Corrente').waitFor();
    const saving = app.hold('PATCH bank_connection_accounts');
    await link('Corrente').selectOption(own);
    await saving.asked();
    // Another one, and then the first one again: all of it is on the screen before the first answer.
    await link('Reserva').selectOption(own);
    await link('Corrente').selectOption('');
    await page.waitForTimeout(50);
    assert.deepEqual([await shown(), saved()], [['', own], [null, null]]);
    saving.release();
    await app.answered();
    assert.deepEqual([await shown(), saved(), app.writes()], [['', own], [null, own], Array(3).fill('PATCH bank_connection_accounts')]);

    // A refused one goes back to what it had, and the notice says which one it was.
    app.failing.add('PATCH bank_connection_accounts');
    await link('Reserva').selectOption('');
    await page.getByText('Não foi possível mudar o vínculo de “Reserva”.').waitFor();
    assert.deepEqual([await shown(), saved()], [['', own], [null, own]]);
    await link('Corrente').selectOption(own);
    await page.getByText('Não foi possível mudar o vínculo de “Corrente” e “Reserva”.').waitFor();
    assert.deepEqual([await shown(), saved()], [['', own], [null, own]]);

    // Linked while the list is read again, it stays linked when that older list arrives.
    app.failing.clear();
    const reading = app.hold('GET bank_connection_accounts');
    await page.getByRole('button', { name: 'Sincronizar' }).click();
    await reading.asked();
    await link('Corrente').selectOption(own);
    await page.getByText('Conta vinculada.').waitFor();
    reading.release();
    await app.answered();
    assert.deepEqual([await shown(), saved()], [[own, own], [own, own]]);
  },

  'a company is created once for each time it is asked, and the one already open changes nothing': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [] } });
    const trigger = page.getByRole('button', { name: /^Empresa ativa/ });
    await app.go('Contas e caixas');
    await page.getByRole('button', { name: 'Nova conta' }).first().click();
    await app.field('Nome').fill('Reserva');
    await trigger.click();
    await page.locator('.company-menu-item.active').click();
    await page.locator('.company-menu').waitFor({ state: 'detached' });
    await page.waitForTimeout(50);
    assert.deepEqual([await form.count() && await app.field('Nome').inputValue(), await trigger.evaluate(node => node === document.activeElement)], ['Reserva', true]);

    await trigger.click();
    await page.getByRole('button', { name: /^Nova empresa/ }).click();
    const name = page.getByLabel('Nome da nova empresa');
    await name.fill('Oficina');
    const creating = app.hold('create_company_with_owner');
    app.companies[0].create_company_with_owner = () => 'company-1';
    await name.press('Enter');
    await creating.asked();
    const confirm = page.locator('.company-create-confirm');
    assert.deepEqual([await confirm.textContent(), await confirm.getAttribute('aria-busy')], ['Criando…', 'true']);
    await name.press('Enter');
    await confirm.click();
    creating.release();
    await page.locator('.company-menu').waitFor({ state: 'detached' });
    await app.answered();
    assert.deepEqual(app.writes(), ['create_company_with_owner']);
  },

  'the search takes what is typed, over the help and over a question': async app => {
    const { page } = app;
    await app.open({ tables: { categories: [], cost_centers: [center('Loja')] } });
    const search = page.locator('#command-palette-input');
    /** On top for the eyes too, and with the keyboard. */
    const onTop = async () => {
      await page.waitForTimeout(100);
      await page.keyboard.type('cart');
      assert.deepEqual([await search.inputValue(), await search.evaluate(node => {
        const { left, top, width, height } = node.getBoundingClientRect();
        return document.elementFromPoint(left + width / 2, top + height / 2) === node;
      })], ['cart', true]);
    };
    await app.go('Centros de custo');
    await page.keyboard.press('F1');
    await page.locator('.help-drawer').waitFor();
    await page.keyboard.press('Control+k');
    await onTop();
    assert.equal(await page.locator('.help-drawer').count(), 0);
    await page.keyboard.press('Control+k');
    await search.waitFor({ state: 'detached' });

    await app.more('Loja').click();
    await app.option('Excluir').click();
    await page.getByRole('alertdialog').waitFor();
    await page.keyboard.press('Control+k');
    await onTop();
  },

  'a date that is refused keeps its mark until it is right, also when the calendar gives it': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [], cost_centers: [], business_partners: [] } });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const due = page.getByLabel('Vencimento');
    await app.field('Descrição').fill('Luz');
    await app.field('Valor').fill('50');
    const red = async () => { await page.waitForTimeout(200); return isRed(due); };
    await due.fill('31/02/2027');
    await page.keyboard.press('Tab');
    assert.deepEqual([await red(), /não existe/.test(await due.getAttribute('title'))], [true, true]);
    await app.field('Descrição').fill('Água');
    assert.equal(await red(), true);
    // Empty, only the browser refuses it, and the day chosen in the calendar is no typing.
    await due.fill('');
    await page.keyboard.press('Tab');
    assert.equal(await red(), false);
    await form.getByRole('button', { name: /^Salvar/ }).click();
    assert.equal(await red(), true);
    await due.focus();
    await page.keyboard.press('F4');
    await page.keyboard.press('Enter');
    assert.deepEqual([await red(), /^\d\d\/\d\d\/\d{4}$/.test(await due.inputValue()), app.writes()], [false, true, []]);
  },

  'the premises of a scenario are typed as they are, and stay while another report is seen': async app => {
    const { page } = app;
    await app.open({ entries: [receive(1000, 10)] });
    await app.go('Relatórios');
    const tab = name => page.locator('.view-tabs').getByRole('button', { name, exact: true }).click();
    await tab('Cenários');
    const income = page.getByLabel(/^Receitas/);
    await income.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('-10');
    const typed = async () => [await income.inputValue(), await page.getByRole('button', { name: /^Receitas −10%/ }).getAttribute('aria-pressed')];
    assert.deepEqual(await typed(), ['-10', 'true']);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    assert.deepEqual(await typed(), ['', 'false']);
    await page.keyboard.type('-10');
    await tab('Projeção');
    await tab('Cenários');
    await income.waitFor();
    assert.deepEqual(await typed(), ['-10', 'true']);
    await page.getByRole('button', { name: 'Limpar' }).click();
    assert.deepEqual(await typed(), ['', 'false']);
  },

  'a budget is saved while the figures of the last one are still being read': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [category('Luz'), category('Aluguel')], cost_centers: [], financial_budgets: [], financial_goals: [] } });
    await app.go('Planejamento');
    await page.getByRole('button', { name: 'Novo orçamento' }).first().click();
    const target = form.locator('select').nth(1);
    const save = async (name, amount) => {
      await target.selectOption(name);
      await app.field('Limite do mês').fill(amount);
      await form.getByRole('button', { name: 'Salvar orçamento' }).click({ timeout: 2000 });
      await page.getByText(`Orçamento de ${name} salvo em R$\u00a0${amount},00.`).waitFor();
    };
    const reading = app.hold('refresh_financial_planning_alerts');
    await save('Luz', '100');
    await reading.asked();
    await save('Aluguel', '900');
    // The first one again, before any list was read: it is the same budget.
    await save('Luz', '150');
    reading.release();
    await app.answered();
    assert.deepEqual(app.writes(), ['POST financial_budgets', 'POST financial_budgets', 'PATCH financial_budgets']);
    assert.deepEqual(app.companies[0].tables.financial_budgets.map(({ category_id: id, amount }) => [id, amount]), [['Luz', 150], ['Aluguel', 900]]);

    // A new goal is already where the next reading puts it.
    app.companies[0].tables.financial_goals.push({ ...planned('expense'), company_id: 'company-1' });
    await app.go('Início');
    await app.go('Planejamento');
    const goals = page.locator('.panel, section').filter({ has: page.getByRole('heading', { name: 'Metas do mês' }) }).last();
    await goals.getByText('Limite de despesas').first().waitFor();
    await page.getByRole('button', { name: 'Nova meta' }).first().click();
    await form.locator('select').first().selectOption('cash');
    await app.field('Valor').fill('500');
    const again = app.hold('refresh_financial_planning_alerts');
    await form.getByRole('button', { name: 'Salvar meta' }).click();
    await again.asked();
    const rows = () => goals.getByRole('row').allInnerTexts().then(texts => texts.slice(1).map(text => /mínimo/i.test(text) ? 'cash' : 'expense'));
    assert.deepEqual(await rows(), ['cash', 'expense']);
    again.release();
    await app.answered();
  },

  'a value that was refused is marked in red, also inside a frame and under the pointer': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [] } });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    await app.field('Descrição').fill('Luz');
    const amount = app.field('Valor');
    const frame = form.locator('.input-group').filter({ has: page.locator('[data-field]') }).first();
    await amount.fill('0');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.locator('[aria-invalid="true"]').waitFor();
    const colors = () => frame.evaluate(node => {
      const probe = node.appendChild(Object.assign(document.createElement('i'), { style: 'color: var(--valora-danger)' }));
      const red = getComputedStyle(probe).color;
      probe.remove();
      const { borderTopColor, outlineColor } = getComputedStyle(node);
      return [borderTopColor === red, outlineColor === red];
    });
    assert.deepEqual(await colors(), [true, true]);
    await app.field('Descrição').focus();
    await frame.hover();
    await page.waitForTimeout(200);
    assert.equal((await colors())[0], true);
  },

  'a premise that is refused says why and is left out, and any other is used without red': async app => {
    const { page } = app;
    await app.open({ entries: [receive(1000, 10)] });
    await app.go('Relatórios');
    await page.locator('.view-tabs').getByRole('button', { name: 'Cenários', exact: true }).click();
    const type = async (label, value) => {
      const field = page.getByLabel(label);
      await field.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type(value);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(200);
      const balance = (await page.locator('.scenario-result .metric').first().innerText()).match(/R\$\s([\d.,]+)/)[1];
      return [await field.inputValue(), await isRed(field), await page.locator('label').filter({ has: field }).getByRole('alert').allTextContents(), balance];
    };
    const percent = ['Use de −100 a 300. Não entrou na simulação.'];
    const days = ['Use dias inteiros, de 0 a 120. Não entrou na simulação.'];
    assert.deepEqual(await type(/^Receitas/, '2.5'), ['2.5', false, [], '11.025,00']);
    assert.deepEqual(await type(/^Receitas/, '500'), ['500', true, percent, '11.000,00']);
    assert.equal(await page.getByRole('button', { name: 'Limpar' }).count(), 1);
    assert.deepEqual(await type(/^Receitas/, '-'), ['', false, [], '11.000,00']);
    assert.deepEqual(await type(/^Atraso/, '-5'), ['-5', true, days, '11.000,00']);
    assert.deepEqual(await type(/^Atraso/, '2.5'), ['2.5', true, days, '11.000,00']);
    assert.deepEqual(await type(/^Atraso/, '120'), ['120', false, [], '10.000,00']);
  },

  'a form that stays open after saving is not marked in red, and says what is missing': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [category('Luz')], cost_centers: [], financial_budgets: [], financial_goals: [] } });
    await app.go('Planejamento');
    const red = async () => [await isRed(form.locator('select').nth(1)), await isRed(app.field('Limite do mês'))];
    await page.getByRole('button', { name: 'Novo orçamento' }).first().click();
    await form.locator('select').nth(1).selectOption('Luz');
    await app.field('Limite do mês').click();
    await page.keyboard.type('100');
    await page.keyboard.press('Enter');
    await page.getByText('Orçamento de Luz salvo').waitFor();
    await app.answered();
    await page.waitForTimeout(200);
    assert.deepEqual(await red(), [false, false]);
    // Only left, a number that does not fit is not red yet: nothing on the screen would say why.
    const percent = page.getByLabel(/^Avisar quando chegar a/);
    await percent.fill('150');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    assert.equal(await isRed(percent), false);
    await form.getByRole('button', { name: 'Salvar orçamento' }).click();
    await page.waitForTimeout(200);
    assert.deepEqual([await red(), await isRed(percent)], [[true, true], true]);
    await percent.fill('90');
    await app.field('Limite do mês').fill('5');
    await page.waitForTimeout(200);
    assert.deepEqual([await red(), await isRed(percent)], [[true, false], false]);
    assert.deepEqual(app.writes(), ['POST financial_budgets']);
  },

  'the role given to someone else is said to who does not see the list, and moves nothing': async app => {
    const { page } = app;
    const person = (name, role) => ({ user_id: name, full_name: name, email: null, role, joined_at: `${TODAY}T12:00:00Z` });
    await app.open({ tables: { team_invitations: [] } });
    Object.assign(app.companies[0], { list_company_team: () => [person('Ana', 'member')], update_company_member_role: () => null });
    await app.go('Equipe');
    const role = page.getByRole('combobox', { name: 'Papel de Ana' });
    await role.waitFor();
    const { y } = await role.boundingBox();
    await role.selectOption('admin');
    await page.getByRole('status').filter({ hasText: 'Papel de Ana salvo: Administrador.' }).waitFor({ state: 'attached' });
    assert.equal((await role.boundingBox()).y, y);
  },

  'a rule of one very long word does not widen the table of the statement': async app => {
    const { page } = app;
    const word = 'pagamentofornecedorreferencia20261224ab';
    await app.open({ tables: { categories: [category('Contas')], bank_reconciliations: [], bank_categorization_rules: [textRule(word)] } });
    await app.go('Conciliação bancária');
    await app.statement([word.toUpperCase(), -150]);
    await page.getByText(`Regra: “${word}”`).waitFor();
    assert.equal(await page.locator('td.cell-category').first().evaluate(node => node.offsetWidth <= 240), true);
  },

  'the search and the help do not open behind the notice of a new version': async app => {
    const { page } = app;
    await app.open({});
    await page.locator('.workspace h1').first().waitFor();
    await page.evaluate(() => { window.__TAURI_INTERNALS__ = { invoke: () => new Promise(answer => { window.newVersion = answer; }) }; });
    await page.clock.runFor(3000);
    await page.evaluate(() => window.newVersion({ enabled: true, available: true, version: '9.9.9', currentVersion: '1.0.0' }));
    const notice = page.getByRole('dialog', { name: 'Nova versão disponível' });
    await notice.waitFor();
    for (const key of ['Control+k', 'F1']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(100);
      assert.equal(await page.locator('[aria-modal="true"]').count(), 1, key);
    }
    await notice.getByRole('button', { name: 'Agora não' }).click();
    await notice.waitFor({ state: 'detached' });
    await page.keyboard.press('Control+k');
    await page.locator('#command-palette-input').waitFor();
  },

  'a company that could not be created says so, wherever the person clicked meanwhile': async app => {
    const { page } = app;
    await app.open([{ tables: { bank_connection_accounts: [] } }, { name: 'Outra' }]);
    const trigger = page.getByRole('button', { name: /^Empresa ativa/ });
    await trigger.click();
    await page.getByRole('button', { name: /^Nova empresa/ }).click();
    const name = page.getByLabel('Nome da nova empresa');
    await name.fill('Oficina');
    app.failing.add('create_company_with_owner');
    const refusal = page.locator('#company-create-error');
    for (const elsewhere of [page.locator('.workspace h1').first(), trigger]) {
      const creating = app.hold('create_company_with_owner');
      await name.press('Enter');
      await creating.asked();
      assert.equal(await page.locator('.company-menu-item:not(.active)').isDisabled(), true);
      await elsewhere.click();
      await page.waitForTimeout(100);
      creating.release();
      await refusal.waitFor();
      assert.equal(await name.inputValue(), 'Oficina');
      await name.press('End');
    }
    // Someone who was already writing somewhere else keeps the focus, and the next click outside closes the menu.
    await page.locator('.workspace h1').first().click();
    await page.locator('.company-menu').waitFor({ state: 'detached' });
    await app.go('Contas e caixas');
    await page.getByRole('button', { name: 'Nova conta' }).first().click();
    await trigger.click();
    await page.getByRole('button', { name: /^Nova empresa/ }).click();
    const creating = app.hold('create_company_with_owner');
    await name.press('Enter');
    await creating.asked();
    await app.field('Nome').focus();
    creating.release();
    await refusal.waitFor();
    assert.equal(await app.field('Nome').evaluate(node => node === document.activeElement), true);
    await page.keyboard.type('Reserva');
    assert.deepEqual([await app.field('Nome').inputValue(), await name.inputValue()], ['Reserva', 'Oficina']);
    await page.keyboard.press('Tab');
    await page.locator('.company-menu').waitFor({ state: 'detached' });
  },

  'an entry is in the list as soon as it is saved, and the next one can be typed': async app => {
    const { page, form } = app;
    await app.open({ entries: [pay(10, 20, { description: 'Depois' }), pay(10, -20, { description: 'Antes' })], tables: { categories: [], cost_centers: [], business_partners: [] } });
    await app.go('Lançamentos');
    await page.getByText('Depois').first().waitFor();
    const open = () => page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const names = () => page.locator('tbody tr').allInnerTexts().then(rows => rows.map(row => /Depois|Antes|Luz/.exec(row)?.[0]));
    await open();
    await app.field('Descrição').fill('Luz');
    await app.field('Valor').fill('50');
    const { entries } = app.companies[0];
    // The server answers by date.
    entries.push = entry => entries.splice(1, 0, entry);
    const reading = app.hold('GET transactions');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await reading.asked();
    await form.waitFor({ state: 'detached', timeout: 2000 });
    assert.deepEqual(await names(), ['Depois', 'Luz', 'Antes']);
    await open();
    await app.field('Descrição').fill('Água');
    reading.release();
    await app.answered();
    await page.waitForTimeout(100);
    assert.equal(await app.field('Descrição').inputValue(), 'Água');
    assert.deepEqual([await names(), app.writes()], [['Depois', 'Luz', 'Antes'], ['POST transactions']]);
  },

  'a list shown whole stays whole after an entry is saved, and an edited one goes to its new day': async app => {
    const { page, form } = app;
    const many = Array.from({ length: 101 }, (_, index) => pay(10, -index, { id: `old-${index}`, description: `Conta ${index}` }));
    await app.open({ entries: many, tables: { categories: [], cost_centers: [], business_partners: [] } });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: /^Mostrar (mais|todos)/ }).last().click();
    const rows = page.locator('tbody tr');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 101);
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    await app.field('Descrição').fill('Antiga');
    await app.field('Valor').fill('50');
    await form.getByLabel('Vencimento').fill(day(-300).split('-').reverse().join('/'));
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.waitFor({ state: 'detached' });
    await app.answered();
    await page.waitForTimeout(100);
    assert.deepEqual([await rows.count(), /Antiga/.test(await rows.last().innerText())], [102, true]);

    await rows.last().getByRole('button', { name: /^Editar/ }).click();
    await form.getByLabel('Vencimento').fill(day(5).split('-').reverse().join('/'));
    const reading = app.hold('GET transactions');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await reading.asked();
    await form.waitFor({ state: 'detached' });
    assert.match(await rows.first().innerText(), /Antiga/);
    reading.release();
    await app.answered();
  },

  'the analysis of an entry says that it runs and that its suggestion is there': async app => {
    const { page } = app;
    await app.open({ tables: { categories: [], cost_centers: [], business_partners: [] } });
    let answer;
    await page.route('**/functions/v1/valora-ai', async route => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      await new Promise(resolve => { answer = resolve; });
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { draft: { type: 'expense', description: 'Luz', amount: 50, due_date: TODAY, status: 'pending', account_id: null, category_id: null, cost_center_id: null, partner_id: null, tag_ids: [], warnings: [], confidence: 'high', summary: '' } } });
    });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: /IA/ }).filter({ visible: true }).last().click();
    const text = page.locator('#ai-transaction-text');
    await text.click();
    await page.keyboard.type('Paguei a luz');
    await page.keyboard.press('Enter');
    const said = words => page.getByRole('dialog').getByRole('status').filter({ hasText: words }).waitFor({ state: 'attached' });
    await said('Analisando…');
    while (!answer) await page.waitForTimeout(20);
    answer();
    await said('Sugestão pronta. Revise antes de criar.');
    assert.equal(await text.evaluate(node => node === document.activeElement), true);
    await page.unroute('**/functions/v1/valora-ai');
  },

  'the settings of the automation are all saved, however fast they are chosen': async app => {
    const { page, said } = app;
    const settings = { company_id: 'company-1', safe_auto_reconcile_enabled: false, minimum_auto_score: 92, detect_duplicates: true, detect_transfers: true };
    await app.open({ tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [], bank_reconciliation_settings: [{ ...settings }],
      bank_connection_accounts: [{ id: 'link', name: 'Banco', provider_account_id: 'bank', local_account_id: 'account' }],
      bank_connection_transactions: [{ id: 'feed', external_account_id: 'link', provider_transaction_id: 'feed', description: 'PADARIA', movement_type: 'expense', status: 'POSTED', amount: 150, transaction_date: TODAY }] } });
    const rows = app.companies[0].tables.bank_reconciliation_settings;
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: 'Atualizar dados' }).click();
    const one = name => page.getByRole('switch', { name });
    if (!await one('Detectar duplicidades').isVisible()) await page.getByText('Automação', { exact: false }).first().click();
    const shown = async () => [await one('Detectar duplicidades').isChecked(), await one('Detectar transferências').isChecked(), await page.getByLabel('Confiança mínima').inputValue()];
    const saving = app.hold('POST bank_reconciliation_settings');
    await one('Detectar duplicidades').click();
    await saving.asked();
    await one('Detectar transferências').click({ timeout: 2000 });
    await page.getByLabel('Confiança mínima').selectOption('95');
    assert.deepEqual(await shown(), [false, false, '95']);
    saving.release();
    await app.answered();
    // The one that was replaced while it waited is not sent.
    assert.deepEqual([await shown(), rows.slice(1).map(row => [row.detect_duplicates, row.detect_transfers, row.minimum_auto_score])],
      [[false, false, '95'], [[false, true, 92], [false, false, 95]]]);
    app.failing.add('POST bank_reconciliation_settings');
    await one('Detectar duplicidades').click();
    await said('Não foi possível salvar as configurações da automação segura. Verifique sua internet e tente de novo.');
    assert.deepEqual(await shown(), [false, false, '95']);
    app.failing.clear();
    app.denied.add('bank_reconciliation_settings');
    await one('Detectar duplicidades').click();
    await said(NO_ACCESS);
    assert.deepEqual(await shown(), [false, false, '95']);
  },

  'the month stays in place while another one is read, and a month of the chart opens in sight': async app => {
    const { page } = app;
    const closing = month => ({ period_start: `${month}-01`, period_end: `${month}-28`, is_complete_period: true, goals_total: 0, goals_achieved: 0, income: 100, expense: 50 });
    await app.open({ tables: { monthly_financial_closings: ['2026-09', '2026-10'].map(month => ({ ...closing(month), id: month, snapshot: closing(month), ai_summary: null, revision: 1, closed_at: `${TODAY}T12:00:00Z` })) } });
    app.companies[0].get_monthly_close_preview = ({ p_period_start: start }) => closing(start.slice(0, 7));
    await app.go('Fechamento mensal');
    const month = page.getByRole('button', { name: /^Competência/ });
    const choose = async name => { await month.click(); await page.getByRole('button', { name, exact: true }).click(); };
    await choose('outubro de 2026');
    await page.getByRole('button', { name: 'Atualizar fechamento' }).waitFor();
    await app.answered();
    const place = async () => Math.round((await month.boundingBox()).x);
    const before = await place();
    const reading = app.hold('get_monthly_close_preview');
    await choose('setembro de 2026');
    await reading.asked();
    await page.locator('.loading-state').waitFor();
    assert.deepEqual([await place(), await page.getByRole('button', { name: 'Atualizar fechamento' }).isDisabled()], [before, true]);
    reading.release();
    await page.locator('.loading-state').waitFor({ state: 'detached' });

    const bar = page.locator('.monthly-performance-panel').getByRole('button', { name: /^Outubro de 2026:/ });
    await bar.scrollIntoViewIfNeeded();
    await bar.click();
    await page.locator('.loading-state').waitFor({ state: 'detached' });
    await app.answered();
    await page.waitForFunction(() => window.scrollY === 0);
    assert.equal(await page.evaluate(() => document.activeElement !== document.body), true);
  },

  'a tag marked by mistake is unmarked at once, and the next one being typed stays': async app => {
    const { page } = app;
    await app.open({ entries: [pay(100, 0, { id: 'light', description: 'Luz' })], tables: { categories: [], transaction_tags: [{ id: 'casa', name: 'Casa' }], transaction_tag_links: [], transaction_attachments: [] } });
    const { tables } = app.companies[0];
    await app.go('Lançamentos');
    await app.more(`Luz, ${written(TODAY)}`).click();
    await app.option('Tags e anexos').click();
    const chip = page.getByRole('dialog').getByRole('button', { name: 'Casa', exact: true });
    await chip.waitFor();
    const reading = app.hold('GET transaction_attachments');
    await chip.click();
    await page.waitForFunction(() => document.querySelector('.chip[aria-pressed="true"]'));
    await reading.asked();
    await page.waitForTimeout(900);
    await chip.click();
    await page.waitForTimeout(100);
    assert.deepEqual([await chip.getAttribute('aria-pressed'), tables.transaction_tag_links.length], ['false', 0]);
    reading.release();
    await app.answered();

    const typed = page.getByRole('dialog').getByRole('textbox').first();
    await typed.fill('viagem');
    const saving = app.hold('POST transaction_tags');
    await typed.press('Enter');
    await saving.asked();
    await typed.fill('reembolso');
    saving.release();
    await page.getByRole('dialog').getByRole('button', { name: 'viagem', exact: true }).waitFor();
    assert.equal(await typed.inputValue(), 'reembolso');
  },

  'a rule opens for editing in sight, with the cursor in it': async app => {
    const { page } = app;
    const patterns = Array.from({ length: 25 }, (_, index) => `loja ${index + 10}`);
    await app.open({ tables: { categories: [category('Contas')], bank_reconciliations: [], bank_categorization_rules: patterns.map((pattern, index) => textRule(pattern, { created_at: day(-index) })) } });
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    const field = page.getByRole('dialog').getByLabel(/^Padrão da descrição/);
    const edit = page.getByRole('dialog').getByRole('button', { name: 'Editar', exact: true }).last();
    await edit.scrollIntoViewIfNeeded();
    await edit.focus();
    // The window was seen: from here on an Enter counts.
    await page.keyboard.press('Shift');
    await page.keyboard.press('Enter');
    // One Enter too many does not save what was not seen yet.
    await page.keyboard.press('Enter');
    const state = () => field.evaluate(node => [node === document.activeElement, document.elementFromPoint(node.getBoundingClientRect().x + 20, node.getBoundingClientRect().y + 9) === node]);
    assert.deepEqual([await state(), app.writes()], [[true, true], []]);
    await field.press('End');
    await field.fill('loja nova');
    await field.press('Enter');
    await page.getByRole('dialog').getByRole('cell', { name: /^loja nova/ }).waitFor();
    assert.equal((await state())[0], true);
  },

  'the assistant stays in the conversation that was opened, and shows which answer is being saved': async app => {
    const { page } = app;
    const at = `${TODAY}T12:00:00Z`;
    const draft = { type: 'expense', description: 'Luz', amount: 100, due_date: TODAY, status: 'pending', account_id: null, category_id: null, cost_center_id: null, partner_id: null, tag_ids: [], confidence: 'high', summary: '', warnings: [] };
    await app.open({ tables: {
      ai_conversations: [{ id: 'talk', title: 'Conversa antiga', created_at: at, updated_at: at }],
      ai_messages: [{ id: 'one', conversation_id: 'talk', role: 'assistant', content: 'Proposta', created_at: at, metadata: { ai_action_id: 'one', action: { type: 'create_transaction', draft } } }],
      ai_action_logs: [{ id: 'one', action_type: 'create_transaction', status: 'proposed', payload: draft, created_at: at }], categories: [],
    } });
    const answer = Promise.withResolvers();
    app.companies[0]['valora-ai'] = () => answer.promise;
    await app.go('Valora IA');
    const old = page.locator('.ai-conversation-item').filter({ hasText: 'Conversa antiga' });
    await page.getByRole('button', { name: 'Nova conversa' }).click();
    const composer = page.locator('.ai-workspace textarea');
    await composer.fill('Quanto gastei?');
    await Promise.all([page.waitForRequest(/valora-ai/), composer.press('Enter')]);
    await old.getByRole('button').first().click();
    const cancel = page.getByRole('button', { name: 'Cancelar', exact: true });
    await cancel.waitFor();
    answer.resolve({ answer: 'Pouco.' });
    await app.answered();
    await page.waitForTimeout(100);
    assert.match(await old.getAttribute('class'), /active/);

    const cancelling = app.hold('cancel_ai_action');
    await cancel.click();
    await cancelling.asked();
    assert.deepEqual(await page.locator('.ai-operation-footer button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-busy'))), ['true', null]);
    cancelling.release();
    await app.answered();

    // Refused after another conversation was opened, trying again goes back to where the question is.
    await page.getByRole('button', { name: 'Nova conversa' }).click();
    const refused = Promise.withResolvers();
    app.companies[0]['valora-ai'] = () => refused.promise;
    await composer.fill('E ontem?');
    await Promise.all([page.waitForRequest(/valora-ai/), composer.press('Enter')]);
    await old.getByRole('button').first().click();
    refused.resolve({ error: 'Sem resposta' });
    const again = page.getByRole('button', { name: 'Tentar novamente' });
    await again.waitFor();
    app.companies[0]['valora-ai'] = () => ({ answer: 'Nada ontem.' });
    await again.click();
    await page.getByText('Nada ontem.').waitFor();
    await page.locator('.ai-workspace').getByText('E ontem?').first().waitFor();
    assert.doesNotMatch(await old.getAttribute('class'), /active/);
  },

  'an amount and a date are saved as they were typed': async app => {
    const { page, form } = app;
    await app.open({ tables: { categories: [category('Contas')], credit_cards: [card('Azul')], recurring_rules: [], financial_budgets: [], financial_goals: [] } });
    const company = app.companies[0];
    const last = list => () => list().at(-1);
    const forms = [
      ['Lançamentos', 'Novo lançamento', { 'Descrição': 'Luz' }, 'Valor', last(() => company.entries), 'amount'],
      ['Contas e caixas', 'Nova conta', { 'Nome': 'Reserva' }, 'Saldo inicial', last(() => company.accounts), 'opening_balance'],
      ['Cartões', 'Novo cartão', { 'Nome': 'Verde' }, 'Limite', last(() => company.tables.credit_cards), 'credit_limit'],
      ['Cartões', 'Nova compra', { 'Descrição': 'Luz' }, 'Valor total', last(() => company.entries.filter(({ credit_card_id }) => credit_card_id)), 'amount'],
      ['Recorrências', 'Nova recorrência', { 'Descrição': 'Luz' }, 'Valor', last(() => company.tables.recurring_rules), 'amount'],
      ['Planejamento', 'Novo orçamento', {}, 'Limite do mês', last(() => company.tables.financial_budgets), 'amount'],
      ['Planejamento', 'Nova meta', {}, 'Valor', last(() => company.tables.financial_goals), 'amount'],
    ];
    for (const [list, open, texts, amount, row, column] of forms) {
      await app.go(list);
      await page.getByRole('button', { name: open }).first().click();
      const field = label => form.locator('label').filter({ hasText: new RegExp(`^${label}`) }).locator('input, select').first();
      for (const [label, text] of Object.entries(texts)) await field(label).fill(text);
      if (open === 'Novo orçamento') await field('Categoria').selectOption('Contas');
      await field(amount).press('End');
      await page.keyboard.type('1.500');
      if (open === 'Novo lançamento') {
        await field('Vencimento').focus();
        await page.keyboard.type('050327');
      }
      await form.getByRole('button', { name: /^(Salvar|Registrar)/ }).click();
      // The ones of Planejamento stay open for the next.
      await page.waitForFunction(() => / salv[oa] em |^$/.test(document.querySelector('form.form-panel')?.textContent ?? ''));
      if (await form.count()) await form.getByRole('button', { name: 'Cancelar' }).click();
      assert.equal(row()[column], 1500, `${list}, ${open}`);
    }
    assert.equal(company.entries[0].due_date, '2027-03-05');

    // With more decimals than an amount has, it is not read as another one.
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    await app.field('Descrição').fill('Gás');
    await app.field('Valor').fill('0,001500');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await app.said('Informe um valor válido.');
  },

  'an entry keeps the category that was turned off when a line of the bank is linked to it': async app => {
    const { page, said } = app;
    await app.open({
      entries: [pay(150, 0, { id: 'light', description: 'ENEL ENERGIA', category_id: 'Multas', status: 'paid', paid_at: `${TODAY}T12:00:00Z` })],
      tables: { categories: [category('Contas'), category('Multas', { active: false })], bank_reconciliations: [] },
    });
    const sent = [];
    app.companies[0].reconcile_bank_statement_entry_v3 = body => { sent.push([body.p_transaction_id, body.p_category_id]); };
    await app.go('Conciliação bancária');
    const choice = page.getByLabel('Categoria de ENEL ENERGIA');
    const link = async () => {
      await app.statement(['ENEL ENERGIA', -150]);
      await page.getByLabel('O que fazer com ENEL ENERGIA').selectOption('light');
    };
    await link();
    const options = () => choice.evaluate(select => [...select.options].map(option => `${option.text}${option.selected ? ' ✓' : ''}`).join(', '));
    assert.equal(await options(), 'Sem categoria, Contas, Multas · inativa ✓');
    assert.equal(await page.getByRole('button', { name: 'Criar regra' }).count(), 0);
    await page.getByRole('button', { name: 'Confirmar 1 item' }).click();
    await page.getByText('1 movimentação conciliada').waitFor();
    await link();
    await choice.selectOption('Contas');
    await page.getByRole('button', { name: 'Criar regra' }).waitFor();
    await page.getByRole('button', { name: 'Confirmar 1 item' }).click();
    await page.getByText('1 movimentação conciliada').waitFor();
    await said();
    assert.deepEqual(sent, [['light', null], ['light', 'Contas']]);

    // Without the rules, the window says so instead of having none.
    app.failing.add('GET bank_categorization_rules');
    await app.go('Início');
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Regras de categorização' });
    await dialog.getByText('Não foi possível carregar as regras').waitFor();
    app.failing.clear();
    await dialog.getByRole('button', { name: 'Tentar novamente' }).click();
    await dialog.getByText('Nenhuma regra ainda.').waitFor();
  },

  'a form does not change while it is saved, and its row shows what was saved before the list is read again': async app => {
    const { page, form } = app;
    await app.open(inEveryList('Alfa', 'Beta'));
    /** What could take the form away, or fill it with another record. In Planejamento, also the month. */
    const ways = () => page.evaluate(() => [...document.querySelectorAll('button')]
      .filter(button => /^(Fechar|Cancelar|Editar)| de 2026$/.test(button.textContent.trim()) && !button.disabled).map(button => button.textContent.trim()));
    for (const [list, [table, , name]] of Object.entries(listForms)) {
      await app.go(list);
      await app.edit('Alfa').click();
      // Of this list alone: a customer is named in the row of a proposal too.
      const [typed, shown] = name === 'Limite do mês' ? ['250', 'R$\u00a0250,00'] : [`Alfa em ${list}`, `Alfa em ${list}`];
      await app.field(name).fill(typed);
      const saving = app.hold(`PATCH ${table}`);
      await form.getByRole('button', { name: /^Salvar/ }).click();
      await saving.asked();
      assert.deepEqual(await ways(), [], list);
      const reading = app.hold(`GET ${table}`);
      saving.release();
      await reading.asked();
      await page.getByRole('row').filter({ hasText: shown }).waitFor();
      reading.release();
      await form.waitFor({ state: 'detached' });
      await app.said();
    }
  },

  'a list that could not be read, or not yet, does not say that it is empty': async app => {
    const { page, form } = app;
    await app.open(inEveryList());
    const company = app.companies[0];
    const empty = page.locator('.empty-state:not(.empty-state--error)');
    for (const [list, [table, add, name, more]] of Object.entries(listForms)) {
      if (!add) continue;
      const failed = page.getByText(/^Não foi possível carregar /);
      app.failing.add(`GET ${table}`);
      await app.go(list);
      await failed.waitFor();
      await page.getByRole('button', { name: add }).first().click();
      await form.waitFor();
      assert.deepEqual([await failed.count(), await empty.count()], [1, 0], `${list}, not read`);
      app.failing.clear();
      await app.go('Início');
      await app.go(list);
      await empty.waitFor();
      await page.getByRole('button', { name: add }).first().click();
      for (const [label, text] of Object.entries({ [name]: 'Alfa', ...more })) await app.field(label).fill(text);
      const saving = app.hold(`POST ${table}`);
      await form.getByRole('button', { name: /^Salvar/ }).click();
      await saving.asked();
      const reading = app.hold(`GET ${table}`);
      saving.release();
      await reading.asked();
      await page.waitForTimeout(50);
      // In Lançamentos, the form is still being saved while the list is read.
      assert.ok(!(await empty.count()) || await form.locator('[aria-busy="true"]').count(), `${list}, just saved`);
      reading.release();
      await page.getByRole('row').filter({ hasText: 'Alfa' }).waitFor();
      await form.waitFor({ state: 'detached' });
    }

    // Neither when something new was refused there.
    const open = async () => {
      await app.go('Início');
      await app.go('Contas a receber');
      await empty.waitFor();
    };
    const receive = async text => {
      await page.getByRole('button', { name: 'Nova conta a receber' }).click();
      await app.field('Descrição').fill(text);
      await app.field('Valor').fill('100');
      await form.getByRole('button', { name: /^Salvar/ }).click();
    };
    await open();
    const reading = app.hold('GET transactions');
    await receive('Beta');
    await reading.asked();
    await form.waitFor({ state: 'detached' });
    assert.equal(await empty.count(), 0);
    reading.release();
    await page.getByRole('row').filter({ hasText: 'Beta' }).waitFor();
    company.entries.length = 0;
    await open();
    app.failing.add('GET transactions');
    await receive('Beta');
    const unread = page.getByText('Não foi possível carregar as contas a receber');
    await unread.waitFor();
    app.failing.add('POST transactions');
    await receive('Gama');
    await form.getByText('Falha simulada').waitFor();
    assert.deepEqual([await unread.count(), await empty.count()], [1, 0]);
    app.failing.clear();

    company.list_company_team = () => [];
    app.failing.add('list_company_team').add('invite_company_member');
    await app.go('Equipe');
    const failed = page.getByText('Não foi possível carregar a equipe');
    await failed.waitFor();
    await page.getByRole('button', { name: 'Convidar pessoa' }).click();
    await app.field('E-mail').fill('ana@example.invalid');
    await form.getByRole('button', { name: 'Criar convite' }).click();
    await form.getByText('Falha simulada').waitFor();
    assert.deepEqual([await failed.count(), await empty.count()], [1, 0]);
    app.failing.delete('invite_company_member');
    company.invite_company_member = ({ p_email: email }) => company.tables.team_invitations.push({ id: email, company_id: company.id, email, role: 'member', status: 'pending', created_at: TODAY });
    await form.getByRole('button', { name: 'Criar convite' }).click();
    await page.getByText(UNREAD).waitFor();
    assert.equal(await failed.count(), 1);

    // Nor that the invitation just made is not there, while it is read again or when it cannot be.
    company.list_company_team = () => [{ user_id: 'boss', full_name: 'Bia', role: 'owner', member_since: TODAY }];
    const none = page.getByText('Nenhum convite pendente.');
    for (const read of [false, true]) {
      company.tables.team_invitations.length = 0;
      app.failing.clear();
      await app.go('Início');
      await app.go('Equipe');
      await none.waitFor();
      await page.getByRole('button', { name: 'Convidar pessoa' }).click();
      await app.field('E-mail').fill('bruno@example.invalid');
      if (!read) app.failing.add('GET team_invitations');
      const reading = app.hold('GET team_invitations');
      await form.getByRole('button', { name: 'Criar convite' }).click();
      if (read) await reading.asked();
      else await page.getByText('Não foi possível atualizar os convites.').waitFor();
      await page.waitForTimeout(50);
      assert.deepEqual([await none.count(), await page.getByText(UNREAD).count()], read ? [0, 0] : [0, 1]);
      reading.release();
    }
    await page.getByRole('row').filter({ hasText: 'bruno@example.invalid' }).waitFor();

    // In a list that was never read, the new one alone is not the list: here the bills of the next 90 days are made first.
    await app.open({ tables: { business_partners: [partner('supplier', 'Gráfica')], recurring_rules: [recurringRule('Internet')] } });
    app.failing.add('GET recurring_rules');
    await app.go('Recorrências');
    await page.getByText('Não foi possível carregar as recorrências').waitFor();
    await page.getByRole('button', { name: 'Nova recorrência' }).first().click();
    await app.field('Descrição').fill('Aluguel');
    await app.field('Valor').fill('100');
    app.failing.clear();
    const making = app.hold('materialize_recurring_transactions');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await making.asked();
    await page.waitForTimeout(50);
    assert.deepEqual([await page.getByRole('row').count(), await empty.count(), await page.locator('.loading-state').count()], [0, 0, 1]);
    making.release();
    for (const name of ['Aluguel', 'Internet']) await page.getByRole('row').filter({ hasText: name }).waitFor();

    // The suppliers that were read are not customers.
    await app.go('Clientes');
    await empty.waitFor();
    await page.getByRole('button', { name: 'Novo cliente' }).first().click();
    await app.field('Nome').fill('Ana');
    app.failing.add('GET business_partners');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await page.getByText('Não foi possível carregar os clientes').waitFor();
    assert.deepEqual([await page.getByText(UNREAD).count(), await empty.count()], [1, 0]);
  },

  'what is saved over a deleted record is not said to be saved': async app => {
    const { page, form, said } = app;
    const rows = table => {
      const [{ accounts, entries, tables }] = app.companies;
      return { financial_accounts: accounts, transactions: entries }[table] ?? tables[table];
    };
    const gone = { 'Lançamentos': 'Este lançamento', 'Planejamento': 'Este orçamento' };
    for (const [list, [table, , name]] of Object.entries(listForms)) {
      // These two read the record again before they save it, and have their own words.
      if (['Propostas', 'Recorrências'].includes(list)) continue;
      await app.open(inEveryList('Alfa', 'Beta'));
      await app.go(list);
      await app.edit('Alfa').click();
      const typed = name === 'Limite do mês' ? '250' : 'Gama';
      await app.field(name).fill(typed);
      rows(table).splice(rows(table).findIndex(item => [item.name, item.description, item.category_id].includes('Alfa')), 1);
      await form.getByRole('button', { name: /^Salvar/ }).click();
      await said(`${gone[list] ?? 'Este cadastro'} não existe mais. Ele pode ter sido excluído por outra pessoa.${list === 'Planejamento' ? ' Salve de novo para criar outro.' : ''}`);
      await page.getByRole('row').filter({ hasText: 'Alfa' }).waitFor({ state: 'detached' });
      assert.equal(await app.field(name).inputValue(), typed, list);
      if (list !== 'Planejamento') continue;
      app.writes();
      await form.getByRole('button', { name: /^Salvar/ }).click();
      await form.waitFor({ state: 'detached' });
      assert.ok(app.writes().includes('POST financial_budgets'));
    }

    // Gone with its category or its cost center, a budget cannot be made again for it: the form asks for another.
    const { tables } = app.companies[0];
    const own = item => ({ company_id: 'company-1', active: true, ...item });
    tables.cost_centers.push(own(center('Obras')));
    tables.financial_budgets.push(own(planned('cost_center', { cost_center_id: 'Obras' })));
    for (const [table, target, scope, text] of [
      ['categories', 'Alfa', 'Categoria', 'A categoria deste orçamento foi excluída, e o orçamento foi junto. Escolha outra para criar um novo.'],
      ['cost_centers', 'Obras', 'Centro de custo', 'O centro de custo deste orçamento foi excluído, e o orçamento foi junto. Escolha outro para criar um novo.'],
    ]) {
      await app.go('Início');
      await app.go('Planejamento');
      await page.getByRole('row').filter({ hasText: target }).filter({ hasText: scope }).getByRole('button', { name: 'Editar', exact: true }).click();
      await app.field('Limite do mês').fill('250');
      for (const list of [table, 'financial_budgets']) tables[list].splice(tables[list].findIndex(({ id, category_id, cost_center_id }) => [id, category_id, cost_center_id].includes(target)), 1);
      tables[table].push(own(table === 'categories' ? category('Gama') : center('Gama')));
      const save = () => form.getByRole('button', { name: /^Salvar/ }).click();
      await save();
      await said(text);
      const other = form.locator('select').nth(1);
      assert.deepEqual([await other.inputValue(), await other.isDisabled()], ['', false]);
      await page.waitForTimeout(100);
      app.writes();
      await app.go('Início');
      await app.go('Planejamento');
      await page.getByRole('button', { name: 'Novo orçamento' }).first().click();
      await form.locator('select').first().selectOption({ label: scope });
      await other.selectOption('Gama');
      await app.field('Limite do mês').fill('250');
      await save();
      await page.getByText('Orçamento de Gama salvo em R$\u00a0250,00.').waitFor();
      assert.ok(app.writes().includes('POST financial_budgets'));
    }
  },

  'what this person can no longer change is not said to be saved, or to be gone': async app => {
    const { page, form, said } = app;
    await app.open(inEveryList('Alfa', 'Beta'));
    for (const [list, [table, , name]] of Object.entries(listForms)) {
      await app.go(list);
      await app.edit('Alfa').click();
      await app.field(name).fill(name === 'Limite do mês' ? '250' : `Alfa em ${list}`);
      app.denied.add(table);
      const save = () => form.getByRole('button', { name: /^Salvar/ }).click();
      await save();
      await said(NO_ACCESS);
      app.denied.clear();
      await page.getByRole('row').filter({ hasText: 'Alfa' }).waitFor();
      await save();
      await form.waitFor({ state: 'detached' });
      await said();
      // Taken out of the company, nobody deleted what is not found any more.
      await app.answered();
      await app.edit('Alfa').click();
      await form.waitFor();
      app.companies[0].left = true;
      await save();
      await said(NO_ACCESS);
      app.companies[0].left = false;
      await app.answered();
    }

    // Without an answer about the record, it is not said to be gone.
    await app.go('Centros de custo');
    await app.edit('Alfa').click();
    app.denied.add('cost_centers');
    app.failing.add('GET cost_centers');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.getByText('Nada foi salvo. Verifique sua internet e tente de novo.').waitFor();
  },

  'an entry that changed on another computer is not put back as it was here': async app => {
    const { page, field, form, said } = app;
    const at = hour => `${TODAY}T${hour}:00:00Z`;
    const bill = (name, more) => pay(100, 5, { id: name, description: name, account_id: null, category_id: null, cost_center_id: null, partner_id: null, updated_at: at('09'), ...more });
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      entries: [bill('Luz'), bill('Água'), bill('Gás', { account_id: 'Banco' })], tables: { categories: [category('Contas'), category('Casa')], cost_centers: [], business_partners: [] },
    });
    const [{ entries }] = app.companies;
    const [light, water, gas] = entries;
    const save = () => form.getByRole('button', { name: /^Salvar/ }).click();
    const changed = 'Este lançamento foi alterado em outro lugar depois que você o abriu, e nada foi salvo ainda. Confira os campos e salve de novo.';
    await app.go('Lançamentos');

    // Paid there, with a discount and a category. The form takes what is new, and keeps what was changed in it.
    await app.edit('Luz').click();
    await field('Categoria').selectOption('Casa');
    await field('Descrição').fill('Luz da loja');
    Object.assign(light, { status: 'paid', paid_at: at('12'), account_id: 'Banco', amount: 87.5, category_id: 'Contas', updated_at: at('12') });
    await save();
    await said(changed);
    assert.deepEqual([light.status, light.description, light.category_id], ['paid', 'Luz', 'Contas']);
    assert.deepEqual(await Promise.all(['Descrição', 'Valor', 'Conta', 'Categoria'].map(label => field(label).inputValue())), ['Luz da loja', '87,5', 'Banco', 'Casa']);
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([light.status, light.paid_at, light.amount, light.account_id, light.category_id, light.description], ['paid', at('12'), 87.5, 'Banco', 'Casa', 'Luz da loja']);

    // An older version of the app does not mark when it is paid.
    await app.edit('Água').click();
    await field('Categoria').selectOption('Casa');
    Object.assign(water, { status: 'paid', paid_at: at('12') });
    await save();
    await said(changed);
    assert.deepEqual([water.status, water.category_id], ['paid', null]);
    await form.getByRole('button', { name: 'Cancelar' }).click();

    // Nor is this one, paid in the other list of this computer, by a form that was opened before.
    await app.go('Contas a pagar');
    await page.getByRole('row').filter({ hasText: 'Gás' }).getByRole('button', { name: 'Marcar como pago' }).click();
    await page.getByRole('dialog').getByRole('button').last().click();
    await page.getByRole('row').filter({ hasText: 'Gás' }).waitFor({ state: 'detached' });
    assert.deepEqual([gas.status, gas.updated_at > at('09')], ['paid', true]);

    // What was saved here is what the next edit starts from, even when the list cannot be read again.
    await app.go('Lançamentos');
    await app.edit('Luz da loja').waitFor();
    app.failing.add('GET transactions');
    for (const name of ['Casa', 'Contas']) {
      await app.edit('Luz da loja').click();
      await field('Categoria').selectOption(name);
      await save();
      await form.waitFor({ state: 'detached' });
    }
    assert.equal(light.category_id, 'Contas');
    app.failing.clear();

    // Changed there, and paid as it was.
    await app.edit('Luz da loja').click();
    await field('Descrição').fill('Luz');
    Object.assign(light, { amount: 90, updated_at: at('14') });
    await save();
    await said(changed);
    assert.deepEqual([light.description, light.amount, await field('Valor').inputValue()], ['Luz da loja', 90, '90']);

    // Put there in a category that was made after this list was read: it is not taken as deleted.
    app.companies[0].tables.categories.push({ company_id: 'company-1', active: true, ...category('Energia') });
    Object.assign(light, { category_id: 'Energia', updated_at: at('15') });
    app.failing.add('GET categories');
    await save();
    await form.getByText('Não foi possível atualizar o lançamento. Tente novamente.').waitFor();
    app.failing.clear();
    await save();
    await form.getByText(changed).waitFor();
    assert.equal(await field('Categoria').inputValue(), 'Energia');
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([light.description, light.category_id], ['Luz', 'Energia']);

    // Saved, and only the answer was lost: the next try finds it there.
    await app.edit('Luz').click();
    await field('Valor').fill('95');
    await page.route(/transactions/, route => {
      Object.assign(light, route.request().postDataJSON());
      return route.abort();
    }, { times: 1 });
    await save();
    await said('Não foi possível falar com o servidor. Verifique sua internet e tente de novo.');
    await save();
    await form.waitFor({ state: 'detached' });
    await page.getByRole('row').filter({ hasText: 'R$\u00a095,00' }).waitFor();

    // Opened before the accounts are read, a new one gets the first of them, unless none was chosen.
    await app.go('Início');
    const reading = app.hold('GET financial_accounts');
    await app.go('Lançamentos');
    await reading.asked();
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const account = () => field('Conta').evaluate(select => select.selectedOptions[0].text);
    assert.equal(await account(), 'Sem conta');
    reading.release();
    await page.waitForFunction(() => document.querySelector('form.form-panel').textContent.includes('Caixa'));
    assert.equal(await account(), 'Banco');
    await field('Conta').selectOption({ label: 'Sem conta' });
    assert.equal(await account(), 'Sem conta');
  },

  'a card statement is paid only as the question showed it': async app => {
    const { page, said } = app;
    const bought = amount => ({ company_id: 'company-1', ...pay(amount, 5, { credit_card_id: 'Azul' }) });
    await app.open({ entries: [bought(100)], tables: { credit_cards: [card('Azul')] } });
    const payIt = async () => {
      await page.getByRole('button', { name: 'Pagar fatura' }).click();
      const question = page.getByRole('alertdialog');
      await question.getByRole('button').last().click();
      await question.waitFor({ state: 'detached' });
    };
    await app.go('Cartões');
    app.companies[0].entries.push(bought(50));
    app.failing.add('GET transactions');
    await payIt();
    await said('Não foi possível pagar esta fatura.');
    app.failing.clear();
    await payIt();
    await said('Esta fatura mudou depois que a lista foi lida. Confira como ela está agora antes de pagar.');
    await page.getByRole('row').filter({ hasText: '2 parcelas' }).filter({ hasText: 'R$\u00a0150,00' }).waitFor();
    assert.deepEqual(app.writes(), []);
    await payIt();
    await said();
    assert.deepEqual(app.writes(), ['pay_card_statement']);
  },

  'a new record keeps the account that it starts with when another one comes before it': async app => {
    const { page, field, form, more, option } = app;
    const account = name => row(name, { opening_balance: 0 });
    const bill = name => pay(10, 1, { description: name, account_id: 'Banco' });
    await app.open({ accounts: [account('Banco')], entries: [bill('Água'), bill('Gás'), pay(30, 2, { credit_card_id: 'Azul' })], tables: { credit_cards: [card('Azul'), card('Verde')] } });
    const [company] = app.companies;
    const answer = () => page.getByRole('alertdialog').getByRole('button').last().click();
    const readings = {
      'Lançamentos': async () => {
        await more(`Água, ${written(day(1))}`).click();
        await option('Excluir').click();
        await answer();
      },
      'Contas a pagar': async () => {
        await page.getByRole('row').filter({ hasText: 'Gás' }).getByRole('button', { name: 'Marcar como pago' }).click();
        await page.getByRole('dialog').getByRole('button').last().click();
      },
      'Cartões': async () => {
        await more('Verde, final 1234').click();
        await option('Desativar').click();
      },
    };
    for (const [list, button, label] of [
      ['Lançamentos', 'Novo lançamento', 'Conta'],
      ['Contas a pagar', 'Nova conta a pagar', 'Conta / caixa'],
      ['Cartões', 'Novo cartão', 'Conta para pagamento'],
    ]) {
      await app.go(list);
      await page.getByRole('button', { name: button }).first().click();
      const chosen = () => field(label).evaluate(select => select.selectedOptions[0].text);
      await field(label).locator('option', { hasText: 'Banco' }).waitFor({ state: 'attached' });
      company.accounts.unshift({ company_id: company.id, active: true, ...account(`Antes de ${list}`) });
      await readings[list]();
      await field(label).locator('option', { hasText: `Antes de ${list}` }).waitFor({ state: 'attached' });
      assert.equal(await chosen(), 'Banco', list);
      company.accounts.shift();
    }
    assert.equal(await page.getByRole('row').filter({ hasText: 'Pagar fatura' }).getByRole('combobox').evaluate(select => select.selectedOptions[0].text), 'Banco');
  },

  'a new bill and a card purchase are saved as their fields show, even with a record turned off meanwhile': async app => {
    const { page, field, form } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      entries: [pay(10, 1, { description: 'Água', account_id: 'Caixa' }), pay(20, 2, { description: 'Gás', account_id: null })],
      tables: { categories: [category('Aluguel'), category('Multas')], cost_centers: [center('Obras')], business_partners: [partner('supplier', 'Gráfica')], credit_cards: [card('Azul'), card('Verde')] },
    });
    const [company] = app.companies;
    const { categories, cost_centers, business_partners } = company.tables;
    const chosen = [[categories, 'Categoria', 'Multas'], [cost_centers, 'Centro de custo', 'Obras'], [business_partners, 'Fornecedor', 'Gráfica']];
    const choose = async () => { for (const [, label, name] of chosen) await field(label).selectOption(name); };
    const turn = active => chosen.forEach(([rows, , name]) => { rows.find(row => row.name === name).active = active; });
    const shown = label => field(label).evaluate(select => select.selectedOptions[0].text);
    const note = async label => (await form.locator('label').filter({ hasText: new RegExp(`^${label}`) }).locator('small').textContent()).split('. ')[0];
    const off = ['O cadastro “Multas” foi desativado', 'O cadastro “Obras” foi desativado', 'O cadastro “Gráfica” foi desativado'];

    await app.go('Contas a pagar');
    await page.getByRole('button', { name: 'Nova conta a pagar' }).click();
    await field('Descrição').fill('Luz');
    await field('Valor').fill('80');
    await field('Conta / caixa').locator('option:checked', { hasText: 'Banco' }).waitFor({ state: 'attached' });
    await choose();
    const gas = page.getByRole('row').filter({ hasText: 'Gás' });
    turn(false);
    company.accounts.find(({ name }) => name === 'Banco').active = false;
    // Paying another one reads the lists again.
    await page.getByRole('row').filter({ hasText: 'Água' }).getByRole('button', { name: 'Marcar como pago' }).click();
    await page.getByRole('dialog').getByRole('button').last().click();
    await page.getByText(off[0]).waitFor();
    // A bill without an account takes the only active one, and an inactive one is not offered.
    await gas.getByRole('button', { name: 'Marcar como pago' }).click();
    const account = page.getByRole('dialog').getByLabel('Conta / caixa');
    assert.deepEqual([await account.inputValue(), await account.locator('option:not(:disabled)').allTextContents()], ['Caixa', ['Caixa']]);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
    assert.deepEqual(await Promise.all(chosen.map(([, label]) => note(label))), off);
    assert.equal(await shown('Conta / caixa'), 'Caixa');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.waitFor({ state: 'detached' });
    const { account_id, category_id, cost_center_id, partner_id } = company.entries.at(-1);
    assert.deepEqual([account_id, category_id, cost_center_id, partner_id], ['Caixa', null, null, null]);

    turn(true);
    await app.go('Cartões');
    await page.getByRole('button', { name: 'Nova compra' }).click();
    await field('Cartão').selectOption('Verde');
    await field('Descrição').fill('Papel');
    await field('Valor total').fill('60');
    await choose();
    turn(false);
    // Turning a card off reads the lists again. The one that was chosen is not changed for another by itself.
    await app.more('Verde, final 1234').click();
    await app.option('Desativar').click();
    await page.getByText(off[0]).waitFor();
    assert.deepEqual([await Promise.all(chosen.map(([, label]) => note(label))), await shown('Cartão')], [off, 'Selecione']);
    await field('Cartão').selectOption('Azul');
    await app.idle();
    await app.reloaded();
    await form.getByRole('button', { name: 'Registrar compra' }).click();
    await form.waitFor({ state: 'detached' });
    const sent = company.entries.filter(({ credit_card_id }) => credit_card_id);
    assert.deepEqual(sent.map(row => [row.credit_card_id, row.category_id, row.cost_center_id, row.partner_id, row.amount, row.description]), [['Azul', null, null, null, 60, 'Papel']]);
    assert.ok(await app.reloaded(), 'The statements from before the purchase do not stay on the screen');
  },

  'closing a message presses nothing that comes under the pointer, and the focus goes on from there': async app => {
    const { page, more, option, said } = app;
    const close = page.getByRole('button', { name: 'Fechar aviso' });
    await app.open({
      entries: Array.from({ length: 5 }, (_, index) => pay(100 + index, -1 - index)),
      tables: { cost_centers: Array.from({ length: 30 }, (_, index) => center(`Centro ${index + 10}`)) },
    });
    await app.go('Alertas');
    app.failing.add('set_alert_state');
    await page.getByRole('button', { name: 'Dispensar', exact: true }).first().click();
    await said('Falha simulada');
    app.failing.clear();
    await page.waitForTimeout(800); // that press no longer waits for its second half
    app.writes();
    await close.dblclick();
    await said();
    await page.waitForTimeout(100);
    assert.deepEqual(app.writes(), []);

    await app.go('Centros de custo');
    app.failing.add('PATCH cost_centers');
    const refused = async () => {
      await more('Centro 20').click();
      await option('Desativar').click();
      await said('Falha simulada');
    };
    await refused();
    await close.click();
    await said();
    await app.focus('Mais opções de Centro 20');
    await refused();
    await close.press('Enter');
    await said();
    await page.waitForFunction(() => document.activeElement.matches('main'));
  },

  'a proposal is saved to the cent, and what was asked for before does not take the place of what is typed': async app => {
    const { page, form, said } = app;
    await app.open({ tables: {
      business_partners: [partner('customer', 'Ana')], proposals: [proposal('Reforma', 'approved'), proposal('Pintura', 'sent')],
      proposal_items: ['Reforma', 'Pintura'].map(name => ({ id: `item of ${name}`, proposal_id: name, description: 'Serviço', quantity: 1, unit_price: 100, sort_order: 0 })),
    } });
    const { tables } = app.companies[0];
    const title = form.getByLabel('Título');
    const item = async (quantity, price) => {
      await form.getByLabel('Quantidade do item 1').fill(quantity);
      await form.getByLabel('Valor unitário do item 1').fill(price);
    };
    const save = () => form.getByRole('button', { name: /^Salvar/ }).click();
    const amounts = name => { const { discount, subtotal, total } = tables.proposals.find(({ title }) => title === name); return [subtotal, discount, total]; };
    await app.go('Propostas');

    const opening = app.hold('GET proposal_items');
    await app.edit('Reforma').click();
    await opening.asked();
    await page.getByRole('button', { name: 'Nova proposta' }).click();
    await title.fill('Padaria');
    opening.release();
    await page.waitForTimeout(100);
    assert.equal(await title.inputValue(), 'Padaria');

    // The database rounds the sum of the items, and refuses a total that is not the subtotal less the discount.
    await form.getByLabel('Descrição do item 1').fill('Horas');
    await form.getByLabel('Desconto').fill('10');
    await item('0,5', '0,001.500');
    await save();
    await said('Confira o valor unitário do item 1.');
    await item('0,5', '79,99');
    await form.locator('.sum-total').filter({ hasText: 'R$\u00a030,00' }).waitFor();
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual(amounts('Padaria'), [40, 10, 30]);
    await app.edit('Pintura').click();
    await item('1,125', '33,35');
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([amounts('Pintura'), tables.proposal_items.find(({ proposal_id }) => proposal_id === 'Pintura').quantity], [[37.52, 0, 37.52], 1.125]);

    // The same refusal again is said again. A bill needs a day.
    const bill = page.getByRole('button', { name: 'Gerar conta a receber' });
    const unsaved = 'Salve ou cancele a edição desta proposta antes de gerar a conta a receber.';
    await app.edit('Reforma').click();
    await title.fill('Reforma da loja');
    await page.waitForTimeout(800); // the form moved the rows: a step only answers after it could be seen there
    await bill.click();
    await said(unsaved);
    await page.getByRole('alert').evaluate(alert => { alert.dataset.read = 'yes'; });
    await page.waitForTimeout(800);
    await bill.click();
    await page.waitForFunction(() => !document.querySelector('[role="alert"]')?.dataset.read);
    await said(unsaved);
    await form.getByRole('button', { name: 'Cancelar' }).click();
    app.writes();
    for (const date of ['', '0202-01-05']) {
      await page.getByLabel('Vencimento da conta a receber de Reforma').fill(date);
      await page.waitForTimeout(800);
      await bill.click();
      await said('Informe o vencimento da conta a receber.');
      await page.getByRole('button', { name: 'Fechar aviso' }).click();
    }
    assert.deepEqual(app.writes(), []);
  },

  'a proposal is never left with a total that is not of its items, nor twice in the list': async app => {
    const { page, form, said } = app;
    const item = (name, price) => ({ id: `${name} of Reforma`, proposal_id: 'Reforma', description: name, quantity: 1, unit_price: price, sort_order: 0 });
    await app.open({ tables: { business_partners: [partner('customer', 'Ana')], proposals: [proposal('Reforma', 'sent', { subtotal: 300, total: 300 })], proposal_items: [item('Pintura', 100), item('Piso', 200)] } });
    const { tables } = app.companies[0];
    const save = () => form.getByRole('button', { name: /^Salvar/ }).click();
    await app.go('Propostas');

    // What changed on another computer, in it or in its items, is not undone, and the total is of what the form shows.
    const changed = 'Esta proposta mudou depois que você a abriu, e nada foi salvo. Feche e abra de novo para ver como ela está.';
    for (const change of [
      () => tables.proposal_items.pop(),
      () => tables.proposal_items.push({ company_id: 'company-1', ...item('Elétrica', 500) }),
      () => { tables.proposal_items.at(-1).unit_price = 900; },
      () => { tables.proposals[0].notes = 'Entrega em janeiro'; },
      () => { tables.proposals[0].discount = 50; },
    ]) {
      await app.edit('Reforma').click();
      await form.waitFor();
      change();
      app.writes();
      await form.getByLabel('Título').fill('Reforma da loja');
      await save();
      await said(changed);
      assert.deepEqual([app.writes(), tables.proposals[0].title, tables.proposals[0].total], [[], 'Reforma', 300]);
      await app.answered();
      await form.getByRole('button', { name: 'Cancelar' }).click();
    }
    // Without knowing what it has now, nothing is saved, and it is not said to have changed.
    await app.edit('Reforma').click();
    await form.getByLabel('Descrição do item 2').waitFor();
    app.failing.add('GET proposal_items');
    await save();
    await said('Não foi possível atualizar esta proposta.');
    assert.deepEqual(app.writes(), []);
    app.failing.clear();
    // Taken out here, an item that is already gone there holds nothing.
    tables.proposal_items.pop();
    await form.getByRole('button', { name: 'Remover item 2' }).click();
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([tables.proposals[0].total, tables.proposal_items.length], [50, 1]);

    // Saved only in part, or with only the answer lost, it is not said that someone else changed it.
    const price = number => form.getByLabel(`Valor unitário do item ${number}`);
    await app.edit('Reforma').click();
    await form.getByLabel('Desconto').fill('10');
    await price(1).fill('20');
    await form.getByRole('button', { name: 'Adicionar item' }).click();
    await form.getByLabel('Descrição do item 2').fill('Rodapé');
    await price(2).fill('40');
    app.failing.add('PATCH proposals');
    await save();
    await said('Não foi possível atualizar esta proposta.');
    app.failing.clear();
    // The database lowered it to what the first item came to be.
    tables.proposals[0].discount = 20;
    await price(1).fill('160');
    await price(2).fill('30');
    const lost = route => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      Object.assign(tables.proposals[0], route.request().postDataJSON());
      return route.abort();
    };
    await form.getByLabel('Título').fill('Reforma da loja');
    await page.route(/\/proposals/, lost);
    await save();
    await said('Não foi possível falar com o servidor. Verifique sua internet e tente de novo.');
    await app.answered();
    await page.unroute(/\/proposals/, lost);
    await save();
    await form.waitFor({ state: 'detached' });
    assert.deepEqual([tables.proposals[0].title, tables.proposals[0].total, tables.proposal_items.map(({ description, unit_price }) => [description, unit_price])], ['Reforma da loja', 180, [['Pintura', 160], ['Rodapé', 30]]]);

    // A new one that is saved only in part goes out, now or when it is saved again.
    const parts = ['POST proposal_items', 'PATCH proposals'];
    const start = async title => {
      await page.getByRole('button', { name: 'Nova proposta' }).first().click();
      await form.getByLabel('Título').fill(title);
      await form.getByLabel('Descrição do item 1').fill('Serviço');
      await form.getByLabel('Valor unitário do item 1').fill('1000');
      await form.getByLabel('Desconto').fill('50');
    };
    for (const part of parts) {
      await start('Telhado');
      app.failing.add(part);
      await save();
      await said('Falha simulada');
      assert.equal(tables.proposals.length, 1, part);
      const left = 'Falha simulada A proposta ficou incompleta na lista: salve de novo para terminar, ou exclua a que ficou.';
      app.failing.add('DELETE proposals');
      await save();
      await said(left);
      await page.getByRole('row').filter({ hasText: 'Telhado' }).waitFor();
      app.failing.delete(part);
      await save();
      await app.answered();
      await said(left);
      assert.equal(tables.proposals.length, 2, part);
      app.failing.clear();
      await save();
      await form.waitFor({ state: 'detached' });
      assert.deepEqual(tables.proposals.slice(1).map(({ title, subtotal, discount, total }) => [title, subtotal, discount, total]), [['Telhado', 1000, 50, 950]]);
      tables.proposals.length = 1;
    }
    // Refused without a word, as by what stands between this and the server, the form is given back all the same.
    await start('Calçada');
    await page.route(/\/proposal_items/, route => route.fulfill({ status: 502, headers: { 'access-control-allow-origin': '*' }, body: '' }), { times: 1 });
    await save();
    await said('Não foi possível criar a proposta.');
    await form.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal(tables.proposals.length, 1);
    // Sent from the list meanwhile, it is not taken out. Nor is it by another new one, after the form was closed.
    for (const [title, next] of [['Muro', 'Muro'], ['Portão', 'Janela']]) {
      await start(title);
      for (const part of [parts[0], 'DELETE proposals']) app.failing.add(part);
      await save();
      await page.getByRole('row').filter({ hasText: title }).waitFor();
      app.failing.clear();
      if (title === next) tables.proposals.at(-1).status = 'sent';
      else {
        await form.getByRole('button', { name: 'Cancelar' }).click();
        await start(next);
      }
      await save();
      await form.waitFor({ state: 'detached' });
      assert.deepEqual(tables.proposals.slice(-2).map(({ title }) => title), [title, next]);
    }
  },

  'an open bill that is in an imported statement is settled, and the same file repeats nothing': async app => {
    const { page, said } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      entries: [
        pay(150, -1, { id: 'power', description: 'Energia', account_id: null }), pay(900, -10, { id: 'rent', description: 'Aluguel', account_id: 'Banco' }),
        pay(80, 0, { id: 'web', description: 'Internet', account_id: 'Caixa' }), pay(60, 0, { id: 'card', description: 'Livro', account_id: null, credit_card_id: 'one' }),
        pay(35, 0, { id: 'same', description: 'Jornal', account_id: 'Banco' }), pay(45, -20, { id: 'far', description: 'Dentista', account_id: null }),
        pay(40, 0, { id: 'reopened', description: 'Taxa', account_id: null }),
        pay(20, -5, { id: 'hand', description: 'Padaria', status: 'paid', paid_at: `${TODAY}T12:00:00Z`, account_id: 'Banco' }),
      ],
      tables: { categories: [], bank_categorization_rules: [], bank_reconciliations: [{ id: 'old', account_id: 'Caixa', transaction_id: 'reopened', statement_reference: 'old' }] },
    });
    const [company] = app.companies;
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    const names = ['ENEL ENERGIA', 'PAGTO ALUGUEL', 'OPERADORA', 'LIVRARIA', 'JORNAL', 'FARMACIA', 'TAXA', 'PIX PAO'];
    const file = () => dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...names.map((name, index) => `${written(TODAY)};${name};-${[150, 900, 80, 60, 35, 45, 40, 20][index]},00`)].join('\n')) });
    const does = name => dialog.getByLabel(`O que fazer com ${name}`);
    const start = name => dialog.getByRole('button', { name, exact: true });
    const now = id => { const { status, paid_at, account_id } = company.entries.find(entry => entry.id === id); return [status, paid_at?.slice(0, 10) ?? null, account_id]; };
    await dialog.getByLabel('Conta ou caixa').selectOption('Banco');
    await file();
    await start('Importar 5 lançamentos').waitFor();
    const state = async name => [await does(name).count() ? await does(name).inputValue() : null, await dialog.getByLabel(`Selecionar ${name}`).isChecked()];
    assert.deepEqual(await Promise.all(names.map(state)), [
      ['power', true], ['__review__', false], ['__review__', false], [null, true], ['same', true], ['__new__', true], [null, true], ['__review__', false],
    ]);
    await app.metric('Selecionados', '2 com baixa · 3 para revisar');
    await dialog.getByText('“Padaria” já está pago nesta conta, neste dia e com este valor. Se for o mesmo, deixe assim: a linha não entra.').waitFor();
    assert.match(await does('OPERADORA').locator('option[value="web"]').textContent(), /Dar baixa em Internet · vencimento 24\/12\/2026 · prevista em Caixa/);
    // What waits for the person is not selected along with the others.
    await dialog.getByLabel('Selecionar todos').uncheck();
    await dialog.getByLabel('Selecionar todos').check();
    await start('Importar 5 lançamentos').waitFor();
    await does('PAGTO ALUGUEL').selectOption('rent');
    await start('Importar 6 lançamentos').click();
    await dialog.getByText('6 lançamentos importados, com baixa em 3 contas em aberto.').waitFor();
    const settled = ['paid', TODAY, 'Banco'];
    assert.deepEqual([now('power'), now('rent'), now('same'), now('web'), now('far'), now('reopened'), now('card')[0], company.entries.length], [settled, settled, settled, ['pending', null, 'Caixa'], ['pending', null, null], ['pending', null, null], 'pending', 11]);

    // The same file again: what was settled says something else, so it waits instead of going in.
    await file();
    await dialog.getByText('“Energia” já está pago').waitFor();
    assert.deepEqual((await Promise.all(names.map(state))).map(([choice, checked]) => [choice, checked]), [
      ['__review__', false], ['__review__', false], ['__review__', false], [null, false], [null, false], [null, false], [null, false], ['__review__', false],
    ]);
    assert.equal(await start('Importar lançamentos').isDisabled(), true);
    await said();
  },

  'an import that stops at a bill neither loses it nor pays it twice': async app => {
    const { page, said } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 })],
      entries: [pay(150, 0, { id: 'power', description: 'Energia', account_id: null }), pay(80, 0, { id: 'web', description: 'Internet', account_id: null }), pay(30, 0, { id: 'news', description: 'Jornal', account_id: null })],
      tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] },
    });
    const [company] = app.companies;
    const of = id => company.entries.find(entry => entry.id === id);
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    const file = (...lines) => dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([name, amount]) => `${written(TODAY)};${name};${amount},00`)].join('\n')) });
    const does = name => dialog.getByLabel(`O que fazer com ${name}`);
    const start = name => dialog.getByRole('button', { name, exact: true });

    // Changed on another computer after it was read: nothing is written, and the line waits.
    await file(['ENERGIA', -150], ['MERCADO', -12]);
    await does('ENERGIA').waitFor(); // read, and only then changed
    of('power').amount = 170;
    await start('Importar 2 lançamentos').click();
    await said('A importação foi interrompida e nenhum lançamento entrou. “ENERGIA” não entrou: “Energia” mudou ou não está mais em aberto. Confira a linha de novo.');
    assert.deepEqual([of('power').status, await does('ENERGIA').inputValue(), company.entries.length], ['pending', '__review__', 3]);

    // Settled, and then the new ones are refused: the bill is known by its line, and only the rest goes in.
    await file(['INTERNET', -80], ['MERCADO', -12]);
    await start('Importar 2 lançamentos').waitFor();
    app.failing.add('POST transactions');
    await start('Importar 2 lançamentos').click();
    await said('A importação foi interrompida. 1 lançamento já entrou e aparece como “Já existe nesta conta”.');
    app.failing.clear();
    assert.deepEqual([of('web').status, await dialog.getByLabel('Selecionar INTERNET').isDisabled()], ['paid', true]);
    await start('Importar 1 lançamento').click();
    await dialog.getByText('1 lançamento importado.').waitFor();
    assert.equal(company.entries.length, 4);

    // One bill for two lines: chosen for one of them, it leaves the other. What was decided stays when it stops.
    await file(['PIX UM', -30], ['PIX DOIS', -30]);
    await does('PIX DOIS').waitFor();
    assert.deepEqual([await does('PIX UM').inputValue(), await does('PIX DOIS').inputValue()], ['__review__', '__review__']);
    await does('PIX UM').selectOption('news');
    await does('PIX DOIS').selectOption('news');
    assert.deepEqual([await does('PIX UM').inputValue(), await does('PIX DOIS').inputValue()], ['__review__', 'news']);
    await does('PIX UM').selectOption('__new__');
    app.failing.add('PATCH transactions?');
    await start('Importar 2 lançamentos').click();
    await said('A importação foi interrompida e nenhum lançamento entrou. Tente novamente.');
    app.failing.clear();
    assert.deepEqual([await does('PIX UM').inputValue(), await does('PIX DOIS').inputValue()], ['__new__', 'news']);
    await start('Importar 2 lançamentos').click();
    await dialog.getByText('2 lançamentos importados, com baixa em 1 conta em aberto.').waitFor();
    assert.deepEqual([of('news').status, company.entries.length], ['paid', 5]);
  },

  'a decision about a bill holds however many times the import stops': async app => {
    const { page, said } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 })],
      entries: [
        pay(150, 0, { id: 'power', description: 'Energia', account_id: null }), pay(80, 0, { id: 'web', description: 'Internet', account_id: null }),
        pay(30, 0, { id: 'news', description: 'Jornal', account_id: null }), pay(55, -1, { id: 'gas', description: 'Gás', account_id: null }),
      ],
      tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] },
    });
    const [company] = app.companies;
    const of = id => company.entries.find(entry => entry.id === id);
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    const file = (...lines) => dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([name, amount]) => `${written(TODAY)};${name};${amount},00`)].join('\n')) });
    const does = name => dialog.getByLabel(`O que fazer com ${name}`);
    const start = name => dialog.getByRole('button', { name, exact: true });
    const nothing = 'A importação foi interrompida e nenhum lançamento entrou.';
    /** The next settlement is answered like this. */
    const answer = (status, body) => page.route('**/rest/v1/transactions?*', route => route.request().method() === 'PATCH'
      ? route.fulfill({ status, body, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' } }) : route.fallback());

    // Taken from the line it was suggested to, the bill does not go back to it. An answer with nothing in it is no settlement.
    await file(['ENERGIA', -150], ['PIX ENVIADO', -150]);
    await does('PIX ENVIADO').selectOption('power');
    await answer(502, '');
    await start('Importar 1 lançamento').click();
    await said(`${nothing} Tente novamente.`);
    assert.deepEqual([await does('ENERGIA').inputValue(), await does('PIX ENVIADO').inputValue(), of('power').status], ['__review__', 'power', 'pending']);
    await page.unroute('**/rest/v1/transactions?*');

    // Refused by the database, it says which line and why, and the others can go in.
    await file(['INTERNET', -80], ['MERCADO', -12]);
    await start('Importar 2 lançamentos').waitFor();
    await answer(400, JSON.stringify({ code: 'P0001', message: 'Not authorized' }));
    await start('Importar 2 lançamentos').click();
    await said(`${nothing} “INTERNET” não entrou: Seu acesso a esta empresa não permite esta ação. Fale com quem administra a empresa.`);
    await page.unroute('**/rest/v1/transactions?*');
    await start('Importar 1 lançamento').click();
    await dialog.getByText('1 lançamento importado.').waitFor();
    assert.deepEqual([of('web').status, await does('INTERNET').inputValue()], ['pending', '__review__']);

    // Settled in one press, it is still known when the next ones stop, and a line that waits never goes in by itself.
    await file(['CONTA GÁS', -55], ['PIX UM', -30], ['PIX DOIS', -30]);
    await start('Importar 1 lançamento').click();
    await dialog.getByText('1 lançamento importado, com baixa em 1 conta em aberto.').waitFor();
    await does('PIX UM').selectOption('news');
    app.failing.add('PATCH transactions?');
    for (const _ of [1, 2]) {
      await start('Importar 1 lançamento').click();
      await said(`${nothing} Tente novamente.`);
      assert.equal(await dialog.getByLabel('Selecionar CONTA GÁS').isDisabled(), true);
      assert.equal(await does('CONTA GÁS').count(), 0);
    }
    app.failing.clear();
    await start('Importar 1 lançamento').click();
    await dialog.getByText('1 lançamento importado, com baixa em 1 conta em aberto.').waitFor();
    assert.deepEqual([await does('PIX DOIS').inputValue(), company.entries.length], ['__review__', 5]);
    // What it offered is gone, and the field stays where the keyboard is.
    await does('PIX DOIS').focus();
    await does('PIX DOIS').selectOption('__new__');
    assert.equal(await does('PIX DOIS').evaluate(select => select === document.activeElement), true);

    // Of two equal lines, the one that was sent is the one that went in, and not the one that waits above it.
    await file(['TAXA', -150], ['TAXA', -150]);
    await does('TAXA').last().selectOption('__new__');
    app.failing.add('POST transactions');
    company.entries.push({ id: 'fee', company_id: company.id, type: 'expense', description: 'TAXA', amount: 150, status: 'paid', due_date: TODAY, paid_at: `${TODAY}T12:00:00Z`, account_id: 'Banco' });
    await start('Importar 1 lançamento').click();
    await said('A importação foi interrompida. 1 lançamento já entrou e aparece como “Já existe nesta conta”.');
    app.failing.clear();
    assert.deepEqual([await does('TAXA').count(), await does('TAXA').inputValue(), await dialog.locator('tbody tr').last().locator('.badge').textContent()], [1, '__review__', 'Já existe nesta conta']);
  },

  'every line of a statement goes in once, to the account on the screen': async app => {
    const { page, said } = app;
    await app.open({ accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })] });
    const [company] = app.companies;
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    const file = (...lines) => dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines].join('\n')) });
    const start = name => dialog.getByRole('button', { name, exact: true });
    const today = written(TODAY);
    const coffee = `${today};Café;-7,00`;
    await dialog.getByLabel('Conta ou caixa').selectOption('Caixa');

    // A day that no calendar has is left out, and does not hold the others. A whole amount is not divided by a thousand.
    await file('31/02/2026;Tarifa;-5,00', coffee, coffee, `${today};Aluguel;-1.500`);
    await dialog.getByText('1 linha não foi lida, por falta de dados válidos.', { exact: true }).waitFor();
    // Two equal lines are two entries, even when only one of them went in before it stopped.
    app.failing.add('POST transactions');
    await start('Importar 3 lançamentos').click();
    await said('A importação foi interrompida e nenhum lançamento entrou. Tente novamente.');
    app.failing.clear();
    company.entries.push({ id: 'coffee', company_id: company.id, type: 'expense', description: 'Café', amount: 7, status: 'paid', due_date: TODAY, account_id: 'Caixa' });
    await dialog.getByLabel('Conta ou caixa').selectOption('Banco');
    await start('Importar 3 lançamentos').waitFor();
    await dialog.getByLabel('Conta ou caixa').selectOption('Caixa');
    await start('Importar 2 lançamentos').waitFor();
    // What is said about a file that cannot be read stays, also with another account chosen while it was being read.
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function () { return new Promise(done => { window.letRead = () => { Blob.prototype.arrayBuffer = read; done(read.call(this)); }; }); };
    });
    const another = app.hold('GET transactions');
    await file();
    await dialog.getByLabel('Conta ou caixa').selectOption('Banco');
    await another.asked();
    await page.evaluate(() => window.letRead());
    await said('O CSV não contém lançamentos para importar.');
    another.release();
    await page.waitForTimeout(100);
    await said('O CSV não contém lançamentos para importar.');
    await dialog.getByLabel('Conta ou caixa').selectOption('Caixa');
    await file(coffee, coffee, `${today};Aluguel;-1.500`);
    await start('Importar 2 lançamentos').waitFor();
    company.accounts.find(({ name }) => name === 'Caixa').active = false;
    await start('Importar 2 lançamentos').click();
    await dialog.getByText('2 lançamentos importados.').waitFor();
    assert.deepEqual(company.entries.map(({ description, amount, account_id }) => [description, amount, account_id]), [['Café', 7, 'Caixa'], ['Café', 7, 'Caixa'], ['Aluguel', 1500, 'Caixa']]);

    // The account was turned off meanwhile: another one has to be chosen.
    await file(`${today};Luz;-80,00`);
    await start('Importar 1 lançamento').waitFor();
    assert.deepEqual([await dialog.getByLabel('Conta ou caixa').evaluate(select => select.selectedOptions[0].text), await start('Importar 1 lançamento').isDisabled()], ['Selecione', true]);
    // What is said about a file that cannot be read stays, whatever was being read before it.
    const checking = app.hold('GET transactions');
    await dialog.getByLabel('Conta ou caixa').selectOption('Banco');
    await checking.asked();
    await file();
    await said('O CSV não contém lançamentos para importar.');
    checking.release();
    await page.waitForTimeout(100);
    await said('O CSV não contém lançamentos para importar.');

    // Of two equal lines, only the one that was sent is taken for the one that went in.
    await file(coffee, coffee);
    await start('Importar 2 lançamentos').waitFor();
    await dialog.getByLabel('Selecionar Café').first().uncheck();
    const sending = app.hold('POST transactions');
    await start('Importar 1 lançamento').click();
    await sending.asked();
    app.failing.add('POST transactions');
    company.entries.push({ id: 'other', company_id: company.id, type: 'expense', description: 'Café', amount: 7, status: 'paid', due_date: TODAY, account_id: 'Banco' });
    sending.release();
    await dialog.getByText('Já existe nesta conta', { exact: true }).waitFor();
    app.failing.clear();
    assert.deepEqual(await dialog.getByLabel('Selecionar Café').evaluateAll(lines => lines.map(({ checked, disabled }) => [checked, disabled])), [[false, false], [false, true]]);

    // Lines to which the bank gave the same number are different lines, also from those of the file before.
    const lines = () => dialog.locator('tbody input[type="checkbox"]').evaluateAll(boxes => boxes.map(box => [box.getAttribute('aria-label').replace('Selecionar ', ''), box.checked]));
    await dialog.locator('input[type="file"]').setInputFiles(ofx(['Tarifa', -10, '0'], ['Pix da Ana', 400, '0'], ['Internet', -80, '0']));
    await start('Importar 3 lançamentos').waitFor();
    await dialog.getByLabel('Selecionar Tarifa').uncheck();
    assert.deepEqual(await lines(), [['Tarifa', false], ['Pix da Ana', true], ['Internet', true]]);
    await dialog.locator('input[type="file"]').setInputFiles(ofx(['Aluguel', -900, '0']));
    await start('Importar 1 lançamento').waitFor();
    assert.deepEqual(await lines(), [['Aluguel', true]]);

    // One that is there with its letters lost, as up to the version 1.0.49, is still the same.
    company.entries.push({ id: 'moved', company_id: company.id, type: 'expense', description: 'Transfer\uFFFDncia', amount: 890, status: 'paid', due_date: TODAY, account_id: 'Banco' });
    const old = Buffer.from(`Data;Descrição;Valor\n${today};Transferência;-890,00\n${today};Transferência;-891,00`, 'latin1');
    await dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: old });
    await dialog.getByText('Já existe nesta conta', { exact: true }).waitFor();
    await start('Importar 1 lançamento').waitFor();
    assert.deepEqual(await lines(), [['Transferência', false], ['Transferência', true]]);

    // Of a line with more than one text, only one was saved up to that version. The one that says just that comes first,
    // and one that is there with all of them does not take the place of another.
    for (const [description, others, expected] of [
      ['Pix recebido', ['Ana', 'Bruno'], [['Pix recebido • Ana', false], ['Pix recebido • Bruno', true]]],
      [null, ['Ana', ''], [['Pix recebido • Ana', true], ['Pix recebido', false]]],
      ['Pix recebido • Ana', ['Ana', 'Bruno', 'Caio'], [['Pix recebido • Ana', false], ['Pix recebido • Bruno', false], ['Pix recebido • Caio', true]]],
    ]) {
      if (description) company.entries.push({ id: description, company_id: company.id, type: 'income', description, amount: 45, status: 'paid', due_date: TODAY, account_id: 'Banco' });
      await dialog.locator('input[type="file"]').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Título;Descrição;Valor', ...others.map(other => `${today};Pix recebido;${other};+45,00`)].join('\n')) });
      await dialog.getByLabel(`Selecionar ${expected[1][0]}`, { exact: true }).waitFor();
      await start('Importar 1 lançamento').waitFor();
      assert.deepEqual(await lines(), expected);
    }
  },

  'what is not a movement stays out of what a statement brings, and is told': async app => {
    const { page, said } = app;
    await app.open({ accounts: [row('Banco', { opening_balance: 0 })], tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] } });
    const [company] = app.companies;
    const today = written(TODAY);
    // For who does not see the screen.
    const heard = text => page.locator('p[role="status"]', { hasText: text }).waitFor({ state: 'attached' });
    const give = (...lines) => page.locator('input[type="file"]:enabled').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) });
    const names = 'Data;Histórico;Documento;Valor';
    const month = ['Extrato de conta corrente;;;', 'Conta;123;;', names, `${today};SALDO ANTERIOR;;1.000,00C`, `${today};Pix da Ana;1;50,00C`, `${today};Luz;2;90,00D`, '31/02/2026;Tarifa;3;5,00D', `${today};SALDO DO DIA;;960,00C`, 'Lançamentos futuros;;;', names, `${written(day(5))};Boleto;4;80,00D`];
    const left = '2 linhas de saldo ficaram de fora: não são movimentos. 1 lançamento futuro ficou de fora: ainda não aconteceu. 1 linha não foi lida, por falta de dados válidos.';
    const sales = [names, `${today};Venda;1;300,00`, `${today};Venda da loja;2;80,00`];
    const kinds = ['Data;Histórico;Tipo;Valor', `${today};Venda;Pix recebido;300,00`, `${today};Aluguel;Pagamento de conta;80,00`];
    const oneSide = page.getByText('2 linhas deste arquivo não dizem se o dinheiro entrou ou saiu. Elas aparecem como entrada.', { exact: true });
    const halfSide = page.getByText('1 linha deste arquivo não diz se o dinheiro entrou ou saiu. Ela aparece como entrada.', { exact: true });
    const refused = [
      [['date,title,amount', `${TODAY},Padaria,10.00`, `${TODAY},Pagamento recebido,-50.00`], 'Este arquivo parece ser a fatura de um cartão, e não o extrato de uma conta. Para lançar as compras, use “Importar fatura” em Cartões.'],
      [[names, `${today};SALDO ANTERIOR;;1.000,00C`], 'Este arquivo só tem linhas de saldo, sem nenhum movimento.'],
      // In a quiet month, what comes below the title has not happened.
      [[names, `${today};SALDO ANTERIOR;;1.000,00C`, 'Lançamentos futuros;;;', names, `${written(day(5))};Boleto;4;80,00D`], 'Este arquivo só tem linhas de saldo e lançamentos futuros, sem nenhum movimento.'],
      [[''], 'Este arquivo está vazio. Baixe o extrato de novo no site do banco.'],
    ];

    await app.go('Conciliação bancária');
    const table = page.locator('.reconciliation-table tbody tr');
    await give(...month);
    await page.getByText(left, { exact: true }).waitFor();
    await heard(`2 movimentações carregadas de CSV. ${left}`);
    await app.metric('Movimentações lidas', '2');
    assert.deepEqual(await table.evaluateAll(rows => rows.map(row => row.querySelector('.cell-movement strong').textContent)), ['Pix da Ana', 'Luz']);
    // Below a long list, it would not be seen.
    assert.ok(await page.getByText(left, { exact: true }).evaluate(note => note.getBoundingClientRect().bottom <= document.querySelector('.reconciliation-table').getBoundingClientRect().top));
    await oneSide.waitFor({ state: 'detached' });
    await give(...sales);
    await oneSide.waitFor();
    await page.getByText(left, { exact: true }).waitFor({ state: 'detached' });
    await give(...kinds);
    await halfSide.waitFor();
    for (const [lines, reason] of refused) {
      await give(...lines);
      await said(reason);
    }

    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Importar extrato' }).click();
    const dialog = page.getByRole('dialog', { name: 'Importar extrato' });
    await dialog.getByLabel('Conta ou caixa').selectOption('Banco');
    for (const [lines, reason] of refused) {
      await give(...month);
      await dialog.getByText(left, { exact: true }).waitFor();
      await heard(`2 lançamentos encontrados. ${left}`);
      await give(...lines);
      await said(reason);
      assert.deepEqual([await dialog.locator('tbody tr').count(), await dialog.getByText(left, { exact: true }).count()], [0, 0]);
    }
    await give(...kinds);
    await halfSide.waitFor();
    await give(...sales);
    await oneSide.waitFor();
    await dialog.getByRole('button', { name: 'Importar 2 lançamentos' }).click();
    await dialog.getByText('2 lançamentos importados.').waitFor();
    // Done, there is nothing more to look at before it.
    assert.equal(await oneSide.count(), 0);
    // What the window says of each file comes once, when its lines were checked, and nothing comes back of the one before.
    const changes = await dialog.evaluateHandle(window => {
      const texts = [];
      new MutationObserver(() => {
        const now = [...window.querySelectorAll('[role="status"]')].map(({ textContent }) => textContent).filter(Boolean).join(' | ');
        if (now && now !== texts.at(-1)) texts.push(now);
      }).observe(window, { childList: true, subtree: true, characterData: true });
      return texts;
    });
    await give(...month);
    await heard(`2 lançamentos encontrados. ${left}`);
    assert.deepEqual(await changes.jsonValue(), ['2 lançamentos importados.', `2 lançamentos encontrados. ${left}`]);
    await give(...sales);
    await heard('2 lançamentos encontrados, 2 já existem nesta conta.');
    assert.deepEqual((await changes.jsonValue()).slice(2).filter(text => text.includes('encontrados')).map(text => text.split(' | ')[0].trim()), ['2 lançamentos encontrados, 2 já existem nesta conta.']);
    await give(...month);
    await app.metric('Saídas', '90,00');
    assert.equal(await oneSide.count(), 0);
    await dialog.getByRole('button', { name: 'Importar 2 lançamentos' }).click();
    await dialog.getByText('2 lançamentos importados.').waitFor();
    assert.deepEqual(company.entries.map(({ description, type, amount }) => [description, type, amount]), [['Venda', 'income', 300], ['Venda da loja', 'income', 80], ['Pix da Ana', 'income', 50], ['Luz', 'expense', 90]]);
  },

  'an entry prepared by the AI is created once, as the window shows it': async app => {
    const { page } = app;
    await app.open({ accounts: [row('Banco', { opening_balance: 0 })], tables: { categories: [category('Internet'), category('Vendas', { type: 'income' })], transaction_tags: [row('viagem')] } });
    const [company] = app.companies;
    company['valora-ai'] = () => ({ draft: {
      type: 'expense', description: 'Internet', amount: 100 / 3, due_date: '0202-01-05', status: 'pending', account_id: 'Banco', category_id: 'Internet',
      cost_center_id: 'Obras', partner_id: 'Provedor', tag_ids: ['viagem', 'trip'], confidence: 'high', summary: '', warnings: [],
    } });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Criar com IA' }).click();
    const dialog = page.getByRole('dialog', { name: 'Criar lançamento com IA' });
    await dialog.getByLabel('O que aconteceu?').fill('Um terço da internet');
    await dialog.getByRole('button', { name: 'Preparar lançamento' }).click();
    const create = dialog.getByRole('button', { name: /^(Criar lançamento|Criando…)$/ });
    await create.waitFor();
    const shown = () => dialog.getByLabel('Categoria').evaluate(select => select.selectedOptions[0].text);
    // Another type and back, with what goes with each one.
    await dialog.getByRole('button', { name: 'Receita' }).click();
    assert.equal(await shown(), 'Sem categoria');
    await dialog.getByRole('button', { name: 'Despesa' }).click();
    assert.equal(await shown(), 'Internet');
    await create.click();
    await app.said('Informe uma data válida.');
    await dialog.getByLabel('Data').fill(TODAY);
    await dialog.getByRole('button', { name: 'viagem' }).waitFor();
    const reading = app.hold('GET transactions');
    await create.click();
    await reading.asked();
    await page.waitForTimeout(50);
    assert.equal(await create.isDisabled(), true);
    reading.release();
    await dialog.waitFor({ state: 'detached' });
    const [created, ...more] = company.entries.filter(({ description }) => description === 'Internet');
    assert.deepEqual([created.type, created.amount, created.account_id, created.category_id, created.cost_center_id, created.partner_id, more], ['expense', 33.33, 'Banco', 'Internet', null, null, []]);
    assert.deepEqual(company.tables.transaction_tag_links.map(link => [link.transaction_id, link.tag_id]), [[created.id, 'viagem']]);
  },

  'what the AI answers to a request that was cancelled is not for the next one': async app => {
    const { page } = app;
    await app.open({ accounts: [row('Banco', { opening_balance: 0 })], tables: { categories: [category('Internet')], transaction_tags: [] } });
    const answers = [];
    app.companies[0]['valora-ai'] = () => { const answer = Promise.withResolvers(); answers.push(answer); return answer.promise; };
    const answer = (index, amount) => answers[index].resolve({ draft: { type: 'expense', description: 'Internet', amount, due_date: TODAY, status: 'pending', account_id: 'Banco', category_id: 'Internet', cost_center_id: null, partner_id: null, tag_ids: [], confidence: 'high', summary: '', warnings: [] } });
    const dialog = page.getByRole('dialog', { name: 'Criar lançamento com IA' });
    const amount = dialog.getByLabel('Valor');
    const ask = async text => {
      await page.getByRole('button', { name: 'Criar com IA' }).click();
      await dialog.getByLabel('O que aconteceu?').fill(text);
      await Promise.all([page.waitForRequest(/valora-ai/), dialog.getByRole('button', { name: 'Preparar lançamento' }).click()]);
      await page.waitForTimeout(50);
    };
    await app.go('Lançamentos');
    await ask('Paguei 18,90 de internet');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await ask('Paguei 189,90 de internet');
    answer(0, 18.9);
    await page.waitForTimeout(100);
    assert.deepEqual([await amount.count(), await dialog.getByRole('button', { name: /^Analisando/ }).isDisabled()], [0, true]);
    answer(1, 189.9);
    await amount.waitFor();
    assert.equal(await amount.inputValue(), '189,9');

    // Nor is the refusal of one that was cancelled.
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await ask('Paguei 20 de internet');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Criar com IA' }).click();
    answers[2].resolve({ error: 'Falha simulada' });
    await page.waitForTimeout(100);
    await app.said();
  },

  'a refusal of a number of the alerts is said until that number is saved': async app => {
    const { page, said } = app;
    await app.open({ entries: [pay(100, 1)], rules: ['expense_due', 'income_due'].map(kind => ({ kind })) });
    const company = app.companies[0];
    const refresh = page.getByRole('button', { name: 'Atualizar alertas' });
    const apply = page.getByRole('button', { name: 'Aplicar e recalcular' });
    const [bills, income] = [0, 1].map(index => page.getByLabel('Avisar com antecedência de').nth(index));
    const saved = () => company.rules.map(({ days_before }) => days_before);
    const [unsaved, refused] = ['Não foi salvo.', 'A regra “Contas a pagar vencendo” não foi salvaFalha simulada'];
    const settings = page.getByRole('button', { name: /regras$/ });
    await app.go('Alertas');
    await settings.click();
    await app.answered();

    // Refused with the press that reads the alerts again, it is said, and nothing is calculated without it.
    let calculated = 0;
    const { refresh_company_alerts: calculate } = company;
    company.refresh_company_alerts = () => { calculated += 1; return calculate.call(company); };
    app.failing.add('PATCH automation_rules');
    await bills.fill('15');
    await refresh.click();
    await said(unsaved, refused);
    assert.deepEqual([await bills.inputValue(), calculated], ['15', 0]);

    // The same words again, for the same number, are not taken for the old ones by the next number that is saved.
    app.failing.clear();
    const refuseOne = () => page.route(/automation_rules/, route => route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, json: { message: 'Falha simulada' } }), { times: 1 });
    await refuseOne();
    await bills.fill('16');
    await income.fill('7');
    await income.press('Tab');
    await app.answered();
    await said(unsaved, refused);
    assert.deepEqual([await bills.inputValue(), saved()], ['16', [3, 7]]);

    // Accepted while the button is being pressed, it goes away without taking the button from under the pointer. So does
    // the note of a number that is sent again as the press leaves it.
    await refuseOne();
    await bills.press('Enter');
    await app.answered();
    await said(unsaved, refused);
    const middle = async () => { // pressed, the button gets smaller around it
      const { x, y, width, height } = await apply.boundingBox();
      return [x + width / 2, y + height / 2].map(Math.round);
    };
    const place = await middle();
    await page.mouse.move(...place);
    await page.mouse.down();
    await app.answered();
    await page.waitForTimeout(50);
    assert.deepEqual([saved(), await middle()], [[16, 7], place]);
    const reading = app.hold('GET automation_rules');
    await page.mouse.up();
    await apply.waitFor({ state: 'detached' });
    await said();
    await reading.asked();

    // After Enter, leaving the field does not show the old number until the answer comes. Nor does the list that was asked for before it.
    await settings.click();
    app.writes();
    const saving = app.hold('PATCH automation_rules');
    await bills.fill('21');
    await bills.press('Enter');
    await bills.press('Tab');
    await saving.asked();
    await page.waitForTimeout(50);
    assert.equal(await bills.inputValue(), '21');
    const answer = () => page.waitForResponse(response => response.request().method() === 'PATCH');
    const answered = answer();
    saving.release();
    await answered;
    reading.release();
    await app.answered();
    assert.deepEqual([await bills.inputValue(), saved(), app.writes()], ['21', [21, 7], ['PATCH automation_rules']]);

    // Refused, it is sent again with the press that calculates the alerts, and they do not go on without it.
    app.failing.add('PATCH automation_rules');
    await bills.fill('30');
    await bills.press('Tab');
    await said(unsaved, refused);
    calculated = 0;
    await Promise.all([answer(), apply.click()]);
    await app.answered();
    await said(unsaved, refused);
    assert.deepEqual([await bills.inputValue(), calculated], ['30', 0]);
    app.failing.clear();
    await refresh.click();
    await said();
    await app.idle();
    assert.deepEqual([await bills.inputValue(), saved()], ['30', [30, 7]]);

    // Saved as the person leaves the field once more, it is no longer said.
    await refuseOne();
    await bills.fill('31');
    await bills.press('Tab');
    await said(unsaved, refused);
    await bills.press('Tab');
    await said();
    assert.deepEqual([await bills.inputValue(), saved()], ['31', [31, 7]]);

    // Refused as the rules are closed, it is said above the list, and nothing of it waits any more.
    app.denied.add('automation_rules');
    await bills.fill('40');
    await settings.click();
    await said(`A regra “Contas a pagar vencendo” não foi salva${NO_ACCESS}`);
    company.rules[0].days_before = 5; // on another computer
    await refresh.click();
    await said();
    await app.idle();
    await settings.click();
    assert.equal(await bills.inputValue(), '5');
  },

  'who is no longer administrator is told so by the rules, the tags, the files and the bank accounts': async app => {
    const { page, more, option, said } = app;
    const automation = { company_id: 'company-1', safe_auto_reconcile_enabled: false, minimum_auto_score: 92, detect_duplicates: true, detect_transfers: true };
    await app.open({ entries: [pay(100, 0, { id: 'rent', description: 'Aluguel' })], tables: {
      categories: [category('Contas')], bank_reconciliations: [], bank_reconciliation_settings: [automation],
      bank_categorization_rules: [textRule('enel', { category_id: 'Contas' }), textRule('claro', { category_id: 'Contas' })],
      transaction_attachments: [file('contrato.pdf', 'rent')], transaction_tags: [{ id: 'works', name: 'obra' }, { id: 'trip', name: 'viagem' }],
      transaction_tag_links: [{ id: 'one', transaction_id: 'rent', tag_id: 'works' }],
      bank_connections: [{ id: 'bank', institution_name: 'Banco', status: 'active', connection_type: 'aggregation' }],
      bank_connection_accounts: [{ id: 'external', connection_id: 'bank', name: 'Corrente', account_type: 'bank', number_masked: null, currency_code: 'BRL', balance: 0, provider_account_id: 'external', local_account_id: null }],
      bank_connection_transactions: [],
    } });
    const [{ tables }] = app.companies;
    app.companies[0]['open-finance'] = () => ({ configured: true });
    const before = structuredClone(tables);
    const all = ['bank_categorization_rules', 'transaction-attachments', 'transaction_attachments', 'transaction_tags', 'transaction_tag_links', 'bank_connection_accounts', 'bank_reconciliation_settings'];
    const deny = () => all.forEach(name => app.denied.add(name));
    const NO_PERMISSION = 'Seu acesso a esta empresa não permite esta ação. Fale com quem administra a empresa.';

    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: /^Regras/ }).click();
    const rules = page.getByRole('dialog');
    await rules.getByText('enel').first().waitFor();
    deny();
    await more('enel, Contém, Despesa').click();
    await option('Pausar').click();
    await said(NO_ACCESS);
    await more('enel, Contém, Despesa').click();
    await option('Excluir').click();
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    await said(NO_ACCESS);
    await rules.getByRole('row').filter({ hasText: 'enel' }).getByRole('button', { name: /^Editar/ }).click({ timeout: 5000 });
    await rules.locator('form').getByRole('button', { name: /^Salvar/ }).click();
    await said(NO_ACCESS);
    await rules.getByRole('button', { name: 'Cancelar edição' }).click();
    await rules.getByLabel('Padrão').fill('vivo');
    await rules.getByLabel('Categoria').selectOption('Contas');
    await rules.getByRole('button', { name: 'Criar regra' }).click();
    await said(NO_PERMISSION);
    await rules.getByRole('row').filter({ hasText: 'enel' }).getByRole('button', { name: /^Editar/ }).click({ timeout: 5000 });
    // Deleted by someone else, it is not said to be a question of access, and it leaves the list.
    app.denied.clear();
    tables.bank_categorization_rules.shift();
    await rules.locator('form').getByRole('button', { name: /^Salvar/ }).click();
    await said('Esta regra não existe mais. Ela pode ter sido excluída por outra pessoa.');
    await more('enel, Contém, Despesa').waitFor({ state: 'detached' });
    tables.bank_categorization_rules.unshift(structuredClone(before.bank_categorization_rules[0]));
    await page.keyboard.press('Escape');
    await rules.waitFor({ state: 'detached' });

    deny();
    await app.go('Lançamentos');
    await more(`Aluguel, ${written(TODAY)}`).click();
    await option('Tags e anexos').click();
    const dialog = page.getByRole('dialog', { name: 'Tags e anexos' });
    const works = dialog.getByRole('button', { name: 'obra' });
    await works.click();
    await said(NO_ACCESS);
    assert.equal(await works.getAttribute('aria-pressed'), 'true');
    // Without an answer about it, it is not said to be off.
    app.failing.add('GET transaction_tag_links');
    await works.click();
    await said('Nada foi salvo. Verifique sua internet e tente de novo.');
    assert.equal(await works.getAttribute('aria-pressed'), 'true');
    app.failing.clear();
    await dialog.getByRole('button', { name: 'viagem' }).click();
    await said(NO_PERMISSION);
    assert.equal(await dialog.getByRole('button', { name: 'viagem' }).getAttribute('aria-pressed'), 'false');
    await more('contrato.pdf, 2 KB').click();
    await option('Remover anexo').click({ timeout: 5000 });
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    await said(NO_ACCESS);
    await more('contrato.pdf, 2 KB').waitFor();
    // Taken off by someone else meanwhile, it is as this person wanted it.
    app.denied.clear();
    tables.transaction_tag_links.length = 0;
    await works.click();
    await app.idle();
    await said();
    assert.equal(await works.getAttribute('aria-pressed'), 'false');
    tables.transaction_tag_links.push(structuredClone(before.transaction_tag_links[0]));
    await page.keyboard.press('Escape');

    deny();
    await app.go('Conexões bancárias');
    const link = page.getByRole('combobox', { name: 'Conta do Valora para Corrente' });
    await link.selectOption('Conta operacional');
    await said('Não foi possível mudar o vínculo de “Corrente”. Seu acesso a esta empresa mudou e não permite mais esta alteração. Fale com quem administra a empresa.');
    assert.equal(await link.inputValue(), '');
    assert.deepEqual(tables, before);
  },

  'the numbers and the refusals of the alerts are said as they are': async app => {
    const { page, said } = app;
    await app.open({ entries: [1, 2, 3].map(dueIn => pay(100, dueIn)), rules: ['expense_due', 'income_due', 'expense_overdue', 'income_overdue', 'card_statement_due', 'cash_projection'].map(kind => ({ kind })) });
    const company = app.companies[0];
    const rule = kind => company.rules.find(rule => rule.kind === kind);
    const settings = page.getByRole('button', { name: /regras$/ });
    const apply = page.getByRole('button', { name: 'Aplicar e recalcular' });
    const [days, least] = [page.getByLabel('Avisar com antecedência de').first(), page.getByLabel('Limite mínimo')];
    await app.go('Alertas');
    await settings.click();

    // Typed again as it was while the other one is saved, it is saved again after it, however long that one takes.
    const saving = app.hold('PATCH automation_rules');
    await days.fill('15');
    await days.press('Tab');
    await saving.asked();
    saving.spare();
    await days.fill('3');
    await days.press('Tab');
    await page.waitForTimeout(100);
    saving.release();
    await page.waitForTimeout(100);
    assert.deepEqual([rule('expense_due').days_before, await days.inputValue(), app.writes()], [3, '3', ['PATCH automation_rules', 'PATCH automation_rules']]);

    // What is not a number is not saved, stays there, and its note says what to type.
    const notes = () => page.locator('.setting-fields [role="alert"]').allTextContents();
    await days.fill('');
    await least.fill('1500 reais');
    await apply.click();
    assert.deepEqual([await days.inputValue(), await least.inputValue(), await notes(), app.writes()], ['', '1500 reais', ['Digite um número de 0 a 90.', 'Digite um valor, como 1.500,00.'], []]);
    assert.ok(await days.evaluate(input => input === document.activeElement));
    await days.fill('4');
    await least.fill('1.500');

    // A refusal is in sight in the rules, even when they go on below the window, and never over their button.
    app.failing.add('PATCH automation_rules');
    await least.press('Tab');
    const unsaved = 'Não foi salvo.'; // under each number
    await said(unsaved, 'A regra “Projeção de caixa” não foi salvaFalha simulada');
    await page.setViewportSize({ width: 1000, height: 680 });
    await days.fill('5');
    await days.press('Tab');
    await said(unsaved, unsaved, 'A regra “Contas a pagar vencendo” não foi salvaFalha simulada');
    assert.ok((await apply.boundingBox()).y > 680, 'the rules fit in the window');
    await app.inSight();
    for (const height of [680, 800]) {
      await page.setViewportSize({ width: 1280, height });
      await apply.evaluate(button => scrollBy(0, button.getBoundingClientRect().bottom + 16 - innerHeight));
      await app.inSight();
      const [note, button] = await Promise.all([page.locator('.notice--held').boundingBox(), apply.boundingBox()]);
      assert.ok(note.y + note.height < button.y, `the message is over the button at ${height}`);
    }
    // Refused again with the press that closes the rules, they stay open. Accepted, all of them are saved.
    await apply.click();
    await app.answered();
    await said(unsaved, unsaved, 'A regra “Projeção de caixa” não foi salvaFalha simulada');
    app.failing.clear();
    await apply.click();
    await apply.waitFor({ state: 'detached' });
    await said();
    await app.idle();
    assert.deepEqual([rule('expense_due').days_before, rule('cash_projection').threshold], [5, 1500]);

    // Read again from the button at the top, they are calculated with the number that was being typed.
    await app.answered();
    const { refresh_company_alerts: refresh } = company;
    const used = [];
    company.refresh_company_alerts = () => { used.push(rule('expense_due').days_before); return refresh.call(company); };
    await settings.click();
    // Typed in another way while it is on its way, a refused number is still the one to send.
    const going = app.hold('PATCH automation_rules');
    await least.fill('2000');
    await least.press('Enter');
    await going.asked();
    await least.fill('2.000,00');
    await least.press('Tab');
    app.failing.add('PATCH automation_rules');
    going.release();
    await said(unsaved, 'A regra “Projeção de caixa” não foi salvaFalha simulada');
    app.failing.clear();
    const last = app.hold('PATCH automation_rules');
    await days.fill('9');
    await page.getByRole('button', { name: 'Atualizar alertas' }).click();
    await last.asked();
    await page.waitForTimeout(100);
    last.release();
    await page.getByRole('button', { name: 'Atualizar alertas' }).waitFor();
    assert.deepEqual([[...new Set(used)], rule('cash_projection').threshold], [[9], 2000]);

    // Of many, only one was saved: the refusal of the next is what is said, even if the list cannot be read after it.
    const mark = company.set_alert_state;
    company.set_alert_state = body => {
      mark.call(company, body);
      app.failing.add('set_alert_state').add('list_company_alerts');
    };
    const read = app.hold('list_company_alerts');
    await page.getByRole('button', { name: 'Marcar todos como lidos' }).click();
    await read.asked();
    read.release();
    await page.waitForTimeout(100);
    await said('Falha simulada');
    assert.equal(await page.getByRole('button', { name: 'Marcar como lido' }).count(), 2);

    // Of two messages, the one that is held in sight is not over the other.
    app.failing.add('PATCH automation_rules');
    await days.fill('8');
    await days.press('Tab');
    await page.getByText(unsaved).waitFor();
    await settings.click();
    await said('A regra “Contas a pagar vencendo” não foi salvaFalha simulada', 'Falha simulada');
    await page.setViewportSize({ width: 1000, height: 400 });
    await page.evaluate(() => scrollTo({ top: 9999, behavior: 'instant' }));
    await app.inSight();
    const [first, second] = await page.locator('.notice--held').evaluateAll(notes => notes.map(note => note.getBoundingClientRect().toJSON()));
    assert.ok(first.bottom < 0 && second.top >= 0, `the messages are at ${first.top} and ${second.top}`);
  },

  'a date typed as people write it is that date, and one that no calendar has is refused': async app => {
    const { page, field, form } = app;
    await app.open({ tables: { business_partners: [partner('customer', 'Ana')], proposals: [], proposal_items: [] } });
    const [company] = app.companies;
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const due = field('Vencimento');
    const type = async text => {
      await field('Descrição').focus();
      await due.focus();
      await page.keyboard.type(text);
    };
    const dates = { '5/1/2027': '2027-01-05', '15/1/27': '2027-01-15', '271226': '2026-12-27', '05/03/2027': '2027-03-05', '1/2': '2027-02-01', '1.12.2027': '2027-12-01' };
    for (const [text, date] of Object.entries(dates)) {
      await type(text);
      await field('Descrição').focus();
      assert.equal(await due.inputValue(), written(date), text);
    }
    await field('Descrição').fill('Luz');
    await field('Valor').fill('80');
    for (const text of ['31/2/2027', '30.2.27', '5/1/202', '5/1/2926']) {
      await type(text);
      await page.keyboard.press('Enter');
      assert.equal(await due.evaluate(input => input.validity.valid), false, text);
    }
    // The year typed over, by itself.
    await type('5/1/2027');
    await due.press('Shift+Tab');
    await due.focus();
    await due.press('ArrowRight');
    await due.press('ArrowRight');
    await page.keyboard.type('202');
    await page.keyboard.press('Enter');
    assert.equal(await due.evaluate(input => input.validity.valid), false, 'the year 202');
    assert.deepEqual(app.writes(), []);
    await type('7/1/2027');
    await page.keyboard.press('Enter');
    await form.waitFor({ state: 'detached' });
    assert.equal(company.entries[0].due_date, '2027-01-07');

    // Where a date can be left out, an impossible one is not taken for none.
    await app.go('Propostas');
    await page.getByRole('button', { name: 'Nova proposta' }).first().click();
    await field('Título').fill('Muro');
    await form.getByLabel('Descrição do item 1').fill('Serviço');
    await form.getByLabel('Valor unitário do item 1').fill('80');
    const until = field('Válida até');
    app.writes();
    for (const text of ['1/13/2027', '10/1/2027']) {
      assert.deepEqual(app.writes(), []);
      await field('Título').focus();
      await until.focus();
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
    }
    await form.waitFor({ state: 'detached' });
    assert.equal(company.tables.proposals[0].valid_until, '2027-01-10');

    // Erased, in the field or in the calendar, it is none.
    await app.edit('Muro').click();
    await until.focus();
    await page.keyboard.type('1/13/2027');
    await page.keyboard.press('Enter');
    await until.press('F4');
    await page.getByRole('button', { name: 'Limpar' }).click();
    assert.deepEqual([await until.inputValue(), await until.evaluate(input => input.validity.valid)], ['', true]);
    await until.focus();
    await page.keyboard.type('1/13/2027');
    await page.keyboard.press('Enter');
    await until.fill('');
    await page.keyboard.press('Enter');
    await form.waitFor({ state: 'detached' });
    assert.equal(company.tables.proposals[0].valid_until, null);

    // What was refused in one is not in the next one that is opened.
    company.tables.proposals.push({ company_id: company.id, ...proposal('Piso', 'draft', { valid_until: null }) });
    await app.go('Início');
    await app.go('Propostas');
    await app.edit('Muro').click();
    await typeDate(page, until, '1/13/2027');
    await app.edit('Piso').click();
    await page.waitForFunction(() => document.querySelector('form.form-panel input[required]').value === 'Piso');
    assert.deepEqual([await until.inputValue(), await until.evaluate(input => input.validity.valid)], ['', true]);
  },

  'a date is changed by its parts, and what is seen in the field is what is saved': async app => {
    const { page, field, form } = app;
    const sold = (amount, ago) => receive(amount, -ago, { status: 'paid', paid_at: `${day(-ago)}T12:00:00Z` });
    await app.open({
      entries: [sold(200, 2), sold(30, 20), sold(1000, 40), pay(80, 3, { description: 'Luz' }), pay(90, 5, { description: 'Gás' })],
      tables: { recurring_rules: [recurringRule('Curso', { active: false, end_date: day(-1) }), recurringRule('Aluguel')] },
    });
    const [company] = app.companies;
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    const due = field('Vencimento');
    await field('Descrição').fill('Internet');
    await field('Valor').fill('80');
    // What is typed over December 24, 2026, and the date that it leaves there.
    const dates = {
      '05012027': '05/01/2027', '0501/2027': '05/01/2027', '05/012027': '05/01/2027', '051/2027': '05/01/2027', '3/12': '03/12/2026', '3/11/': '03/11/2026', '7': '07/12/2026', '5//1/2027/': '05/01/2027',
      '<day>05': '05/12/2026', '<day>5/1': '05/01/2026', '<day>0501': '05/01/2026', '<month>1': '24/01/2026', '<year>2027': '24/12/2027',
      '<day><Backspace>1/2': '01/02/2026', '<month><Backspace>1/2027': '24/01/2027', '5/1/2026<Backspace>7': '05/01/2027',
      '<month><Control+a>5': '05/12/2026', 'a5/1/2027': '05/01/2027', '<month><ArrowUp><ArrowUp>': '24/02/2027',
      '<day><ArrowUp>': '25/12/2026', '<day><ArrowRight><ArrowUp>': '24/01/2027', '<year><ArrowDown>': '24/12/2025', '<year><ArrowLeft><ArrowLeft>1': '01/12/2026',
    };
    for (const [keys, date] of Object.entries(dates)) {
      await due.fill(TODAY);
      await field('Descrição').focus();
      await typeDate(page, due, keys);
      await field('Descrição').focus();
      assert.deepEqual([await due.inputValue(), await due.evaluate(input => input.validity.valid)], [date, true], keys);
    }
    // Clicked from outside of it, once or twice, what is typed over is the part under the pointer.
    for (const clickCount of [1, 2]) {
      await due.fill(TODAY);
      await field('Descrição').focus();
      await due.click({ position: { x: 48, y: 20 }, clickCount });
      await page.keyboard.type('1');
      await field('Descrição').focus();
      assert.equal(await due.inputValue(), '24/01/2026', `${clickCount} clicks`);
    }
    // The mouse chooses whole parts, also when it slides, and after the text it starts from the day, as in the field of the
    // browser. The marks of a date tell it from a year.
    for (const [from, to, keys, date] of [
      [150, 150, '5/1', '05/01/2026'], [150, 150, '27', '27/12/2026'], [100, 100, '05/01/2027', '05/01/2027'], [100, 100, '05012027', '05/01/2027'],
      [14, 18, '05/01/2027', '05/01/2027'], [34, 38, '1', '24/01/2026'], [66, 70, '2027', '24/12/2027'], [20, 45, '5/1', '05/01/2026'], [42, 500, '5/1', '05/01/2026'],
      [30, 38, '1', '24/01/2026'], [40, 70, '5/1', '05/01/2026'],
      [82, 82, '5/1', '05/01/2026'], [66, 66, '05.01.2027', '05/01/2027'], [66, 66, '27', '24/12/2027'], [150, 150, '5/1/27 ', '05/01/2027'], [66, 66, '27 ', '24/12/2027'],
    ]) {
      await due.fill(TODAY);
      await field('Descrição').focus();
      const { x, y } = await due.boundingBox();
      await page.mouse.move(x + from, y + 20);
      await page.mouse.down();
      await page.mouse.move(x + to, y + 20);
      await page.mouse.up();
      await page.keyboard.type(keys);
      await field('Descrição').focus();
      assert.equal(await due.inputValue(), date, `${keys} from ${from} to ${to}`);
    }
    // So does the finger, that has already let go when the screen tells of the press.
    const finger = await page.context().newCDPSession(page);
    await due.fill(TODAY);
    await field('Descrição').focus();
    const { x, y } = await due.boundingBox();
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 40, y: y + 20 }] });
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(input => document.activeElement === input && input.selectionEnd > input.selectionStart, await due.elementHandle());
    await page.keyboard.type('1');
    await field('Descrição').focus();
    assert.equal(await due.inputValue(), '24/01/2026', 'finger');
    // A date that was copied takes the place of the whole one, and what is not a date changes nothing.
    for (const [copied, date] of Object.entries({
      '05/01/2027': '05/01/2027', '2027-01-05T10:30': '05/01/2027', ' Vence em 05.01.27, às 10h': '05/01/2027', '05012027': '05/01/2027',
      '5 de janeiro de 2027': '24/12/2026', '31/02/2027': '24/12/2026', '1.234,56': '24/12/2026', '5/1/20271': '24/12/2026', '7': 'typed',
    })) {
      await due.fill(TODAY);
      await typeDate(page, due, '<day>');
      const typed = await due.evaluate((input, copied) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text', copied);
        return input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      }, copied);
      // A day alone is only typed over the part that is selected.
      assert.deepEqual([typed, await due.inputValue()], date === 'typed' ? [true, written(TODAY)] : [false, date], copied);
    }
    // A press that was never seen to end, let go over another window, holds it only until the next key.
    await field('Descrição').focus();
    await typeDate(page, due, '5/1');
    await field('Descrição').hover();
    await page.mouse.down();
    assert.equal(await due.inputValue(), '5/1');
    await page.keyboard.press('Shift');
    assert.equal(await due.inputValue(), '05/01/2026');
    await typeDate(page, due, '6/2');
    await field('Descrição').focus();
    assert.equal(await due.inputValue(), '06/02/2026');
    await page.mouse.up();
    // What is not a date stays as it was typed, and is not saved, for another entry either.
    app.writes();
    for (const [keys, text] of Object.entries({ '5/13/2027': '5/13/2027', '5/1/<Backspace>3/2027': '5/13/2027', '<month>05012027': '24/05/0120', '5/1/26<Backspace>': '5/1/2', '5/32027': '5/32027' })) {
      await due.fill(TODAY);
      await field('Descrição').focus();
      await typeDate(page, due, keys);
      await form.getByRole('button', { name: /^Salvar/ }).click();
      assert.deepEqual([await due.inputValue(), await due.evaluate(input => input.validationMessage)], [text, 'Esta data está incompleta ou não existe. Digite dia, mês e ano, como 05/01/2027.'], keys);
    }
    // The day chosen in the calendar takes its place.
    await due.press('F4');
    await page.locator(`[data-date="${day(4)}"]`).click();
    assert.deepEqual([await due.inputValue(), await due.evaluate(input => input.validity.valid)], [written(day(4)), true]);
    // When only the window was left, what was being typed goes on.
    await field('Descrição').focus();
    await typeDate(page, due, '5/1');
    await due.evaluate(input => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await page.keyboard.type('/2027');
    await field('Descrição').focus();
    assert.equal(await due.inputValue(), '05/01/2027');
    await app.edit('Luz').click();
    assert.equal(await due.inputValue(), written(day(3)));
    await typeDate(page, due, '5/13/2027');
    await app.edit('Gás').click();
    assert.deepEqual([await due.inputValue(), app.writes()], [written(day(5)), []]);
    await typeDate(page, due, '<month>1');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.waitFor({ state: 'detached' });
    assert.equal(company.entries.find(({ description }) => description === 'Gás').due_date, '2026-01-29');

    // The form that grows with the new date does not take the button from under the press that ends the typing.
    await app.go('Recorrências');
    const end = field('Término');
    await app.edit('Curso').click();
    await end.fill('');
    await form.getByRole('button', { name: /^Salvar/ }).click();
    await form.waitFor({ state: 'detached' });
    assert.equal(company.tables.recurring_rules[0].end_date, null);
    // What was refused in one is not in the next one that is opened.
    await app.edit('Curso').click();
    await typeDate(page, end, '1/13/2027');
    await app.edit('Aluguel').click();
    assert.deepEqual([await field('Descrição').inputValue(), await end.inputValue(), await end.evaluate(input => input.validity.valid)], ['Aluguel', '', true]);

    // A date that only chooses what is shown is never refused: the one that was there comes back.
    await app.go('Relatórios');
    const from = page.getByLabel('De', { exact: true });
    await app.metric('Receitas', 'R$\u00a0230,00');
    for (const [keys, date, amount] of [['20/12/2026', '20/12/2026', '200,00'], ['31/11/2026', '20/12/2026', '200,00'], ['<Delete>', '20/12/2026', '200,00'], ['1/11/2026', '01/11/2026', '1.230,00']]) {
      await typeDate(page, from, keys);
      await page.getByLabel('Até', { exact: true }).focus();
      assert.equal(await from.inputValue(), date, keys);
      await app.metric('Receitas', `R$\u00a0${amount}`);
    }
    // Whole, it already counts while it is being typed.
    await typeDate(page, from, '20/12/2026');
    await app.metric('Receitas', 'R$\u00a0200,00');
  },

  'the type of an entry pressed again, or changed back, keeps what goes with it': async app => {
    const { page, field, form } = app;
    await app.open({ tables: { categories: [category('Contas'), category('Vendas', { type: 'income' })], business_partners: [partner('supplier', 'Gráfica')] } });
    const shown = () => form.evaluate(form => [...form.querySelectorAll('select')].slice(-3).map(select => select.selectedOptions[0].text));
    const type = name => form.getByRole('button', { name });
    await app.go('Lançamentos');
    await page.getByRole('button', { name: 'Novo lançamento' }).first().click();
    await field('Categoria').selectOption('Contas');
    await field('Fornecedor').selectOption('Gráfica');
    await type('Despesa').click();
    assert.deepEqual(await shown(), ['Contas', 'Sem centro de custo', 'Gráfica']);
    await type('Receita').click();
    await form.getByText('“Contas” não aceita receitas. Ao salvar, o lançamento fica sem categoria.').waitFor();
    assert.deepEqual(await shown(), ['Sem categoria', 'Sem centro de custo', 'Sem vínculo']);
    await type('Despesa').click();
    assert.deepEqual(await shown(), ['Contas', 'Sem centro de custo', 'Gráfica']);
  },

  'a line of the bank is saved with the category on the screen, and none is automatic before the rules are read': async app => {
    const { page, said } = app;
    await app.open({
      entries: [pay(150, 0, { id: 'light', description: 'ENEL ENERGIA', status: 'paid', paid_at: `${TODAY}T12:00:00Z` })],
      tables: {
        categories: [category('Contas'), category('Luz')], bank_reconciliations: [], bank_categorization_rules: [textRule('enel', { category_id: 'Luz' })],
        bank_reconciliation_settings: [{ safe_auto_reconcile_enabled: true, minimum_auto_score: 92, detect_duplicates: true, detect_transfers: true }],
        bank_connection_accounts: [{ id: 'link', name: 'Banco', provider_account_id: 'bank', local_account_id: 'account' }],
        bank_connection_transactions: [{ id: 'feed', external_account_id: 'link', provider_transaction_id: 'feed', description: 'ENEL ENERGIA', movement_type: 'expense', status: 'POSTED', amount: 150, transaction_date: TODAY }],
      },
    });
    const [company] = app.companies;
    const sent = [];
    company.reconcile_bank_statement_entry_v3 = body => { sent.push([body.p_reconciliation_mode, body.p_transaction_id, body.p_category_id]); };
    const unread = page.getByText('Não foi possível ler as categorias e as regras. As linhas podem ficar sem categoria.');
    app.failing.add('GET bank_categorization_rules');
    await app.go('Conciliação bancária');
    await page.getByRole('button', { name: 'Atualizar dados' }).click();
    await unread.waitFor();
    await page.waitForTimeout(100);
    assert.deepEqual(sent, []);
    app.failing.clear();
    const matching = app.hold('reconcile_bank_statement_entry_v3');
    await page.getByRole('button', { name: 'Tentar novamente' }).click();
    await matching.asked();
    app.failing.add('GET bank_reconciliations');
    matching.release();
    await page.getByText('1 movimentação conciliada pela automação segura.').waitFor();
    await said(UNREAD);
    app.failing.clear();
    assert.deepEqual([sent.splice(0), await unread.count()], [[['automatic', 'light', 'Luz']], 0]);

    // Turned off meanwhile, a category that was chosen is not one any more: the line goes as its field shows.
    await app.statement(['PADARIA', -20]);
    const choice = page.getByLabel('Categoria de PADARIA');
    await choice.selectOption('Contas');
    company.tables.categories.forEach(category => { category.active = false; });
    await page.getByRole('button', { name: /^Regras/ }).click();
    await app.more('enel, Contém, Despesa').click();
    await app.option('Pausar').click();
    await page.getByRole('dialog').getByRole('cell', { name: 'Luz · inativa', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await choice.evaluate(select => select.selectedOptions[0].text), 'Sem categoria');
    app.failing.add('GET bank_reconciliations');
    await page.getByRole('button', { name: 'Confirmar 1 item' }).click();
    await page.getByText('1 movimentação conciliada.').waitFor();
    await said(UNREAD);
    assert.deepEqual(sent, [['manual', null, null]]);
  },

  'what was decided about a line of the bank goes on when the others are confirmed': async app => {
    const { page, said } = app;
    const lines = () => page.locator('.reconciliation-table tbody tr').evaluateAll(rows => rows.map(row => [
      row.querySelector('.cell-movement strong').textContent, ...[...row.querySelectorAll('select')].map(select => select.selectedOptions[0].text),
    ]));
    const category_ = name => page.getByLabel(`Categoria de ${name}`);
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const file = async (...rows) => {
      await app.go('Início');
      await app.go('Conciliação bancária');
      await app.statement(...rows);
      await page.getByRole('row').filter({ hasText: rows.at(-1)[0] }).waitFor();
      await app.answered();
    };
    const press = async (label, done) => {
      await Promise.all([page.waitForRequest(request => request.method() !== 'GET'), confirm.filter({ hasText: label }).click()]);
      await page.getByText(done).waitFor();
      await app.answered();
    };
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      tables: { categories: ['Luz', 'Multas', 'Casa', 'Viagem'].map(name => category(name)), bank_reconciliations: [], bank_categorization_rules: [textRule('enel', { category_id: 'Luz' })] },
    });
    const [company] = app.companies;
    const { categories } = company.tables;
    const saved = () => company.entries.map(({ description, category_id }) => [description, category_id]);

    // None instead of the one of the rule, and one left out. The same button does not offer the opposite after that.
    await file(['ENEL', -150], ['MERCADO', -80], ['PADARIA', -20]);
    await category_('ENEL').selectOption('');
    await page.getByLabel('O que fazer com PADARIA').selectOption('__skip__');
    await press('Confirmar 2 itens', '2 movimentações conciliadas.');
    assert.deepEqual([await lines(), await confirm.textContent(), saved()], [
      [['ENEL', 'Sem categoria'], ['MERCADO', 'Sem categoria'], ['PADARIA', 'Sem categoria', 'Ignorar movimentação']], 'Tudo conciliado', [['ENEL', null], ['MERCADO', null]],
    ]);

    // The same when nothing can be read again: what was chosen by hand is not changed for the one of the rule.
    await file(['ENEL DEZEMBRO', -160], ['AÇOUGUE', -30]);
    await category_('ENEL DEZEMBRO').selectOption('Multas');
    await page.getByLabel('O que fazer com AÇOUGUE').selectOption('__skip__');
    app.failing.add('GET bank_reconciliations');
    app.failing.add('GET transactions');
    await press('Confirmar 1 item', '1 movimentação conciliada.');
    await said(UNREAD);
    app.failing.clear();
    assert.deepEqual((await lines()).map(([, name]) => name), ['Multas', 'Sem categoria']);
    await press('Confirmar 1 item', '1 movimentação conciliada.');
    assert.deepEqual(saved(), [['ENEL', null], ['MERCADO', null], ['ENEL DEZEMBRO', 'Multas']]);
    // Saved, it is not a choice any more: changed in Lançamentos after that, it stays as it was changed there.
    company.entries.at(-1).category_id = 'Casa';
    await page.getByLabel('O que fazer com AÇOUGUE').selectOption('__new__');
    await press('Confirmar 1 item', '1 movimentação conciliada.');
    assert.deepEqual([(await lines()).map(([, name]) => name), await confirm.textContent(), saved().slice(2)], [['Casa', 'Sem categoria'], 'Tudo conciliado', [['ENEL DEZEMBRO', 'Casa'], ['AÇOUGUE', null]]]);

    // Refused with a category that was turned off meanwhile, a line stops offering it, and the ones after it go on.
    await file(['FARMÁCIA', -10], ['PAPELARIA', -40], ['CORREIO', -5]);
    await category_('PAPELARIA').selectOption('Casa');
    categories.find(({ id }) => id === 'Casa').active = false;
    await confirm.click();
    await said('A conciliação foi interrompida após 1 item, em “PAPELARIA”. A categoria usada aqui está inativa, foi excluída ou não aceita este tipo. Use outra ou reative o cadastro.');
    await app.answered();
    await press('Confirmar 2 itens', '2 movimentações conciliadas.');
    assert.deepEqual(saved().slice(4), [['FARMÁCIA', null], ['PAPELARIA', null], ['CORREIO', null]]);
    // Nor when it was deleted, and only the category of a line was being changed.
    await category_('CORREIO').selectOption('Viagem');
    categories.splice(categories.findIndex(({ id }) => id === 'Viagem'), 1);
    app.failing.add('PATCH transactions');
    await confirm.filter({ hasText: 'Salvar 1 categoria' }).click();
    await said('As conciliações foram preservadas, mas a atualização de categorias parou após 0 itens. Tente de novo em instantes.');
    app.failing.clear();
    await app.answered();
    assert.deepEqual([(await lines()).at(-1), await confirm.textContent()], [['CORREIO', 'Sem categoria'], 'Tudo conciliado']);

    // The same with an entry that was linked to another line meanwhile.
    company.entries.push({ company_id: company.id, ...pay(60, 0, { id: 'gym', description: 'ACADEMIA', status: 'paid', paid_at: `${TODAY}T12:00:00Z`, account_id: 'Banco', category_id: null }) });
    await file(['ACADEMIA', -60], ['SEGURO', -15]);
    await page.getByLabel('O que fazer com ACADEMIA').selectOption('gym');
    company.tables.bank_reconciliations.push({ company_id: company.id, id: 'other', account_id: 'Banco', transaction_id: 'gym', statement_reference: 'other', statement_date: day(-9), statement_amount: 60, statement_type: 'expense', statement_description: 'Mensalidade' });
    await confirm.click();
    await said('A conciliação foi interrompida após 0 itens, em “ACADEMIA”. O lançamento escolhido mudou, foi excluído ou já foi conciliado. Confira a linha e tente de novo.');
    await app.answered();
    assert.deepEqual((await lines())[0], ['ACADEMIA', 'Sem categoria', 'Criar novo lançamento']);
    await press('Confirmar 2 itens', '2 movimentações conciliadas.');

    // Of an entry that is not here any more, the category is not known: none is saved over it.
    await file(['ENEL', -150], ['GÁS', -70]);
    Object.assign(company.entries.find(({ description }) => description === 'ENEL'), { account_id: 'Caixa', category_id: 'Multas' });
    await file(['ENEL', -150], ['GÁS', -70]);
    await page.getByRole('row').filter({ hasText: 'ENEL' }).getByText('Veja em Lançamentos').waitFor();
    app.writes();
    await press('Confirmar 1 item', '1 movimentação conciliada.');
    assert.deepEqual([app.writes(), saved()[0]], [['reconcile_bank_statement_entry_v3'], ['ENEL', 'Multas']]);
  },

  'an open bill that the bank paid is settled, and no other entry is made for it': async app => {
    const { page } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      entries: [
        pay(150, -1, { id: 'power', description: 'Energia', account_id: null, category_id: 'Luz' }), pay(150, 30, { id: 'next', description: 'Energia', account_id: null }),
        pay(900, -10, { id: 'rent', description: 'Aluguel', account_id: 'Banco' }), pay(80, 0, { id: 'web', description: 'Internet', account_id: 'Caixa' }),
        pay(60, 0, { id: 'card', description: 'Livro', account_id: null, credit_card_id: 'one' }), receive(300, 0, { id: 'sale', description: 'Venda', account_id: null }),
        pay(45, -20, { id: 'far', description: 'Dentista', account_id: null }), pay(70, 0, { id: 'gone', description: 'Desistiu', account_id: null, status: 'cancelled' }),
      ],
      tables: { categories: [category('Luz')], bank_reconciliations: [], bank_categorization_rules: [] },
    });
    const [company] = app.companies;
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const does = name => page.getByLabel(`O que fazer com ${name}`);
    const state = async name => [await does(name).inputValue(), await page.getByRole('row').filter({ hasText: name }).locator('.badge').textContent()];
    await app.go('Conciliação bancária');
    await app.statement(['ENEL ENERGIA', -150], ['PAGTO ALUGUEL', -900], ['OPERADORA', -80], ['LIVRARIA', -60], ['PIX ANA', 300], ['FARMACIA', -45], ['MERCADO', -70]);
    await does('MERCADO').waitFor();
    assert.deepEqual(await Promise.all(['ENEL ENERGIA', 'PAGTO ALUGUEL', 'OPERADORA', 'LIVRARIA', 'PIX ANA', 'FARMACIA', 'MERCADO'].map(state)), [
      ['power', 'A dar baixa'], ['__review__', 'Revisar'], ['__review__', 'Revisar'], ['__new__', 'A criar'], ['sale', 'A dar baixa'], ['__new__', 'A criar'], ['__new__', 'A criar'],
    ]);
    // The one with nothing in common but the amount is only offered; the one on a card is not.
    assert.deepEqual([await does('FARMACIA').locator('> option').count(), await does('LIVRARIA').locator('> option').count()], [3, 2]);
    assert.match(await does('OPERADORA').locator('option[value="web"]').textContent(), /Dar baixa em Internet · vencimento 24\/12\/2026 · prevista em Caixa/);
    assert.equal(await page.getByLabel('Categoria de ENEL ENERGIA').inputValue(), 'Luz');
    await page.getByText('“Energia”, vencimento 23/12/2026. A baixa fica em 24/12/2026.').waitFor();
    await app.metric('A vincular', '2 com baixa');
    await page.getByText('Ao confirmar: baixa em 2 contas em aberto e 3 lançamentos criados. Ficam de fora: 2 para revisar.').waitFor();
    app.writes();
    await confirm.click();
    await page.getByText('5 movimentações conciliadas, com baixa em 2 contas.').waitFor();
    await app.answered();
    const now = id => { const { status, paid_at, account_id } = company.entries.find(entry => entry.id === id); return [status, paid_at, account_id]; };
    const settled = ['paid', `${TODAY}T12:00:00Z`, 'Banco'];
    assert.deepEqual([now('power'), now('sale'), now('next'), now('rent')], [settled, settled, ['pending', null, null], ['pending', null, 'Banco']]);
    assert.equal(company.entries.length, 11);
    await does('PAGTO ALUGUEL').selectOption('rent');
    await does('OPERADORA').selectOption('web');
    await confirm.filter({ hasText: 'Confirmar 2 itens' }).click();
    await page.getByText('2 movimentações conciliadas, com baixa em 2 contas.').waitFor();
    assert.deepEqual([now('rent'), now('web'), company.entries.length, company.tables.bank_reconciliations.length], [settled, settled, 11, 7]);
    await confirm.filter({ hasText: 'Tudo conciliado' }).waitFor();
  },

  'what runs by itself in the reconciliation never settles a bill': async app => {
    const { page } = app;
    const movement = (id, description, amount) => ({ id, external_account_id: 'link', provider_transaction_id: id, description, movement_type: 'expense', status: 'POSTED', amount, transaction_date: TODAY });
    await app.open({
      entries: [pay(150, 0, { id: 'power', description: 'ENEL ENERGIA' }), pay(80, 0, { id: 'web', description: 'INTERNET', status: 'paid', paid_at: `${TODAY}T12:00:00Z` })],
      tables: {
        categories: [], bank_reconciliations: [], bank_categorization_rules: [],
        bank_reconciliation_settings: [{ safe_auto_reconcile_enabled: true, minimum_auto_score: 92, detect_duplicates: true, detect_transfers: true }],
        bank_connection_accounts: [{ id: 'link', name: 'Banco', provider_account_id: 'bank', local_account_id: 'account' }],
        bank_connection_transactions: [movement('one', 'ENEL ENERGIA', 150), movement('two', 'INTERNET', 80)],
      },
    });
    const [company] = app.companies;
    await app.go('Conciliação bancária');
    app.writes();
    await page.getByRole('button', { name: 'Atualizar dados' }).click();
    await page.getByText('1 movimentação conciliada pela automação segura.').waitFor();
    await app.answered();
    assert.deepEqual([app.writes(), company.entries[0].status, await page.getByLabel('O que fazer com ENEL ENERGIA').inputValue()], [['reconcile_bank_statement_entry_v3'], 'pending', 'power']);
  },

  'a bill that changed meanwhile, or whose line was refused, is neither lost nor paid twice': async app => {
    const { page } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 })],
      entries: [pay(150, 0, { id: 'power', description: 'Energia', account_id: null }), pay(80, 0, { id: 'web', description: 'Internet', account_id: null }), pay(60, 0, { id: 'gas', description: 'Gás', account_id: null })],
      tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] },
    });
    const [company] = app.companies;
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const does = name => page.getByLabel(`O que fazer com ${name}`);
    const of = id => company.entries.find(entry => entry.id === id);
    const said = text => page.locator('.reconciliation-confirm [role="alert"]').filter({ hasText: text }).waitFor();
    await app.go('Conciliação bancária');
    await app.statement(['ENERGIA', -150]);
    await does('ENERGIA').waitFor();
    // Its amount was changed on another computer: it stays open, and nothing is reconciled.
    of('power').amount = 170;
    app.writes();
    await confirm.click();
    await said('“Energia” mudou ou não está mais em aberto. Confira a linha de novo.');
    await app.answered();
    assert.deepEqual([of('power').status, await does('ENERGIA').inputValue(), app.writes()], ['pending', '__review__', ['PATCH transactions']]);

    // Settled and then refused: the line keeps the bill that is already paid, also beside another one like it.
    const twin = pay(80, -1, { id: 'twin', company_id: company.id, description: 'Outra', status: 'paid', paid_at: `${day(-1)}T12:00:00Z`, account_id: 'Banco' });
    await app.statement(['INTERNET', -80]);
    await does('INTERNET').waitFor();
    company.entries.push(twin);
    app.failing.add('reconcile_bank_statement_entry_v3');
    await confirm.click();
    await said('“Internet” já ficou com a baixa; falta só conciliar.');
    app.failing.clear();
    await app.answered();
    assert.deepEqual([of('web').status, await does('INTERNET').inputValue()], ['paid', 'web']);
    await page.getByRole('row').filter({ hasText: 'INTERNET' }).getByText('A vincular').waitFor();
    await confirm.click();
    await page.getByText('1 movimentação conciliada.').waitFor();
    assert.deepEqual([company.entries.length, company.tables.bank_reconciliations.length], [4, 1]);

    // The line had already been reconciled on another computer, with another entry: the bill is given back.
    await app.statement(['GÁS', -60]);
    await does('GÁS').waitFor();
    company.reconcile_bank_statement_entry_v3 = () => 'another';
    await confirm.click();
    await said('Esta linha já tinha sido conciliada com outro lançamento. “Gás” continua em aberto.');
    assert.deepEqual([of('gas').status, of('gas').paid_at, of('gas').account_id], ['pending', null, null]);
  },

  'interrupted in the middle, a settlement stays with its line, also below another one like it': async app => {
    const { page } = app;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 })],
      entries: [pay(900, 0, { id: 'rent', description: 'Aluguel', account_id: null }), pay(30, 0, { id: 'news', description: 'Jornal', account_id: null })],
      tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] },
    });
    const [company] = app.companies;
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const does = name => page.getByLabel(`O que fazer com ${name}`);
    const both = (...names) => Promise.all(names.map(name => does(name).inputValue()));
    const stopped = page.locator('.reconciliation-confirm [role="alert"]').filter({ hasText: 'A conciliação foi interrompida após 0 itens' });
    await app.go('Conciliação bancária');

    // The answer to the settlement is lost, but it was saved.
    await app.statement(['PIX ENVIADO', -900], ['PAGTO ALUGUEL', -900]);
    await does('PAGTO ALUGUEL').waitFor();
    assert.deepEqual(await both('PIX ENVIADO', 'PAGTO ALUGUEL'), ['__review__', 'rent']);
    app.failing.add('PATCH transactions?');
    Object.assign(company.entries[0], { status: 'paid', paid_at: `${TODAY}T12:00:00Z`, account_id: 'Banco' });
    await confirm.click();
    await stopped.waitFor();
    app.failing.clear();
    await app.answered();
    assert.deepEqual(await both('PIX ENVIADO', 'PAGTO ALUGUEL'), ['__new__', 'rent']);

    // Settled, and the line refused: chosen by hand for the second line, it does not go to the first one.
    await app.statement(['PIX UM', -30], ['PIX DOIS', -30]);
    await does('PIX DOIS').waitFor();
    await does('PIX DOIS').selectOption('news');
    app.failing.add('reconcile_bank_statement_entry_v3');
    await confirm.click();
    await stopped.waitFor();
    app.failing.clear();
    await app.answered();
    assert.deepEqual(await both('PIX UM', 'PIX DOIS'), ['__new__', 'news']);
    await confirm.filter({ hasText: 'Confirmar 2 itens' }).click();
    await page.getByText('2 movimentações conciliadas.').waitFor();
    assert.deepEqual([company.entries.length, company.tables.bank_reconciliations.map(({ transaction_id }) => transaction_id).includes('news')], [3, true]);
  },

  'a bill is only suggested when nothing else may be what the bank paid': async app => {
    const { page } = app;
    const taken = { id: 'old', account_id: 'Caixa', transaction_id: 'reopened', statement_reference: 'old', statement_date: day(-9), statement_amount: 40, statement_type: 'expense', statement_description: 'Taxa' };
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0 })],
      entries: [
        pay(900, 0, { id: 'rent', description: 'Aluguel', account_id: null }), pay(50, 0, { id: 'week', description: 'Feira', account_id: null }),
        pay(50, -3, { id: 'paid', description: 'Feira', account_id: 'Banco', status: 'paid', paid_at: `${day(-3)}T12:00:00Z` }), pay(40, 0, { id: 'reopened', description: 'Taxa', account_id: null }),
        pay(30, 0, { id: 'one', description: 'Jornal', account_id: null }),
      ],
      tables: { categories: [], bank_reconciliations: [taken], bank_categorization_rules: [] },
    });
    const does = name => page.getByLabel(`O que fazer com ${name}`).inputValue();
    await app.go('Conciliação bancária');
    // Two lines for one bill: the one with its name has it, wherever it is in the statement, and the other waits.
    await app.statement(['PIX ENVIADO', -900], ['PAGTO ALUGUEL', -900], ['FEIRANTE', -50], ['TAXA', -40], ['PIX UM', -30], ['PIX DOIS', -30]);
    await page.getByLabel('O que fazer com PIX DOIS').waitFor();
    assert.deepEqual(await Promise.all(['PIX ENVIADO', 'PAGTO ALUGUEL', 'FEIRANTE', 'TAXA', 'PIX UM', 'PIX DOIS'].map(does)), ['__review__', 'rent', '__review__', '__new__', '__review__', '__review__']);
    await page.locator('.reconciliation-confirm button.primary').click();
    await page.getByText('2 movimentações conciliadas, com baixa em 1 conta.').waitFor();
    await app.answered();
    // The bill has its line now, so the other one is something else.
    assert.equal(await does('PIX ENVIADO'), '__new__');
  },

  'movements to which the bank gave the same number are each reconciled, once': async app => {
    const { page } = app;
    await app.open({ tables: { categories: [], bank_reconciliations: [], bank_categorization_rules: [] } });
    const [company] = app.companies;
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const file = async (...movements) => {
      await app.go('Início');
      await app.go('Conciliação bancária');
      await page.locator('input[type="file"]:enabled').setInputFiles(ofx(...movements));
      await page.getByRole('row').filter({ hasText: movements.at(-1)[0] }).first().waitFor();
      await app.answered();
    };
    const month = [['Tarifa', -10, '0'], ['Pix da Ana', 400, '0'], ['Tarifa', -10, '0'], ['Tarifa', -10, '0'], ['Internet', -80, '0'], ['Aluguel', -900, '77'], ['Juros', -5, '88'], ['Juros', -5, '88']];
    await file(...month);
    await confirm.filter({ hasText: 'Confirmar 8 itens' }).click();
    await page.getByText('8 movimentações conciliadas.').waitFor();
    assert.deepEqual(company.entries.map(({ description, amount }) => [description, amount]), month.map(([text, amount]) => [text, Math.abs(amount)]));

    // In the statement of another time, the ones already reconciled are known, and the new ones are not taken for them.
    await file(['Pix do Bruno', 60, '0'], ...month, ['Telefone', -80, '0', day(-1)]);
    await confirm.filter({ hasText: 'Confirmar 2 itens' }).click();
    await page.getByText('2 movimentações conciliadas.').waitFor();
    assert.deepEqual(company.entries.slice(8).map(({ description, due_date }) => [description, due_date]), [['Pix do Bruno', TODAY], ['Telefone', day(-1)]]);
    await file(['Telefone', -80, '0', day(-1)], ['Aluguel', -900, '77']);
    await confirm.filter({ hasText: 'Tudo conciliado' }).waitFor();
    // Another amount, the same given back, or on another day is another movement when the number is of many.
    await file(['Café', -3, '0'], ['Estorno', 10, '0'], ['Tarifa', -10, '0', day(-30)], ['Aluguel', -900, '77']);
    await confirm.filter({ hasText: 'Confirmar 3 itens' }).waitFor();
    // Also when it is the only one of them in the file.
    await file(['Juros', -5, '88', day(-30)], ['Aluguel', -900, '77']);
    await confirm.filter({ hasText: 'Confirmar 1 item' }).waitFor();
    // A number of its own is also of the next month, as the one of a contract. A few days later, only the person can tell.
    await file(['Aluguel', -900, '77', day(-30)]);
    await confirm.filter({ hasText: 'Confirmar 1 item' }).waitFor();
    await file(['Aluguel', -900, '77', day(-3)]);
    await confirm.filter({ hasText: '1 item para revisar' }).waitFor();
    await page.getByRole('row').getByText('Duplicidade?').waitFor();
    // Only zeros are a number of many too, even when no other was seen.
    await file(['Taxa', -7, '000']);
    await confirm.filter({ hasText: 'Confirmar 1 item' }).click();
    await page.getByText('1 movimentação conciliada.').waitFor();
    await file(['Taxa', -7, '000']);
    await confirm.filter({ hasText: 'Tudo conciliado' }).waitFor();
    await file(['Taxa', -7, '000', day(-3)]);
    await confirm.filter({ hasText: 'Confirmar 1 item' }).waitFor();
  },

  'a line of the bank is known again, and a new one is not taken for it': async app => {
    const { page } = app;
    await app.open({ tables: {
      categories: [], bank_reconciliations: [], bank_categorization_rules: [],
      bank_connection_transactions: [{ id: 'feed', external_account_id: 'link', provider_transaction_id: 'feed', description: 'MERCADO', movement_type: 'expense', status: 'POSTED', amount: 150, transaction_date: TODAY }],
      bank_connection_accounts: [{ id: 'link', name: 'Banco', provider_account_id: 'bank', local_account_id: 'account' }],
    } });
    const [company] = app.companies;
    const confirm = page.locator('.reconciliation-confirm button.primary');
    const situations = () => page.locator('.reconciliation-table tbody tr').evaluateAll(rows => rows.map(row => [row.querySelector('.cell-movement strong').textContent, row.querySelector('.badge').textContent]));
    const read = async (lines, names = 'Descrição') => {
      await app.go('Início');
      await app.go('Conciliação bancária');
      if (lines) await page.locator('input[type="file"]:enabled').setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from([`Data;${names};Valor`, ...lines.map(([text, amount]) => `${written(TODAY)};${text};${amount},00`)].join('\n'), 'latin1') });
      else await page.getByRole('button', { name: 'Atualizar dados' }).click();
      await page.getByRole('row').filter({ hasText: lines?.at(-1)[0].replace(';', ' • ') ?? 'MERCADO' }).first().waitFor();
      await app.answered();
    };
    const save = async (label, done) => {
      await confirm.filter({ hasText: label }).click();
      await page.getByText(done).waitFor();
      await app.answered();
    };

    // In the Open Finance the bank may correct the amount of one that is already here.
    await read();
    await save('Confirmar 1 item', '1 movimentação conciliada.');
    company.tables.bank_connection_transactions[0].amount = 162.35;
    await read();
    await page.getByRole('row').filter({ hasText: '162,35' }).waitFor();
    await confirm.filter({ hasText: 'Tudo conciliado' }).waitFor();

    // In a file without the numbers of the bank, a new line has the place of the one that was there.
    await read([['Pix da Ana', 100], ['Transferência', -890]]);
    await save('Confirmar 2 itens', '2 movimentações conciliadas.');
    await read([['Pix da Ana', 100], ['Transferência', -890]]);
    await confirm.filter({ hasText: 'Tudo conciliado' }).waitFor();
    await read([['Pix do Bruno', 100], ['Pix da Ana', 100]]);
    assert.deepEqual(await situations(), [['Pix do Bruno', 'A criar'], ['Pix da Ana', 'Duplicidade?']]);
    await save('Confirmar 1 item', '1 movimentação conciliada.');
    assert.deepEqual(company.entries.map(({ description, amount }) => [description, amount]), [['MERCADO', 150], ['Pix da Ana', 100], ['Transferência', 890], ['Pix do Bruno', 100]]);

    // Up to the version 1.0.49 the letters with an accent of these files were lost.
    company.tables.bank_reconciliations.find(line => line.statement_description === 'Transferência').statement_description = 'Transfer\uFFFDncia';
    await read([['Pix da Ana', 100], ['Transferência', -890]]);
    assert.deepEqual(await situations(), [['Pix da Ana', 'Conciliada'], ['Transferência', 'Conciliada']]);
    await read([['Pix da Ana', 100], ['Luz', -50], ['Transferência', -890]]);
    assert.deepEqual(await situations(), [['Pix da Ana', 'Conciliada'], ['Luz', 'A criar'], ['Transferência', 'Duplicidade?']]);
    // And of a line with more than one text, only one was saved.
    await read([['Recebido;Pix da Ana', 100], ['Enviado;Transferência', -890]], 'Título;Descrição');
    assert.deepEqual(await situations(), [['Recebido • Pix da Ana', 'Conciliada'], ['Enviado • Transferência', 'Conciliada']]);
    await read([['Pago;Luz', -50], ['Recebido do sócio da loja;Pix da Ana', 100], ['Enviado ao fornecedor;Transferência', -890]], 'Título;Descrição');
    assert.deepEqual(await situations(), [['Pago • Luz', 'A criar'], ['Recebido do sócio da loja • Pix da Ana', 'Duplicidade?'], ['Enviado ao fornecedor • Transferência', 'Duplicidade?']]);
    // With two that may be the one that was saved, it is the person who knows.
    await read([['Pix da Ana;Almoço', 100], ['Pix da Ana;Jantar', 100]], 'Título;Descrição');
    assert.deepEqual(await situations(), [['Pix da Ana • Almoço', 'Duplicidade?'], ['Pix da Ana • Jantar', 'Duplicidade?']]);
  },

  'the answer of the AI, and what became of its actions, are said as they are': async app => {
    const { page, said } = app;
    const draft = { type: 'expense', description: 'Internet', amount: 100, due_date: TODAY, status: 'pending', account_id: 'Banco', category_id: null, cost_center_id: 'Obras', partner_id: 'Provedor', tag_ids: [], confidence: 'high', summary: 'Internet do escritório', warnings: [] };
    const names = ['pagar', 'trocar', 'largar', 'manter'];
    const at = `${TODAY}T12:00:00Z`;
    await app.open({
      accounts: [row('Banco', { opening_balance: 0 }), row('Caixa', { opening_balance: 0, active: false })],
      tables: {
        cost_centers: [center('Obras')],
        ai_conversations: [{ id: 'talk', title: 'Internet', created_at: at, updated_at: at }],
        ai_messages: names.map(id => ({ id, conversation_id: 'talk', role: 'assistant', content: id, created_at: at, metadata: { ai_action_id: id, action: { type: 'create_transaction', draft: { ...draft, account_id: id === 'manter' ? 'Caixa' : 'Banco' } } } })),
        ai_action_logs: names.map(id => ({ id, conversation_id: 'talk', action_type: 'create_transaction', status: 'proposed', summary: id, payload: {}, error_message: null, created_at: at })),
      },
    });
    const [company] = app.companies;
    const { ai_action_logs: logs, cost_centers } = company.tables;
    const settle = (id, status, error_message = null) => Object.assign(logs.find(log => log.id === id), { status, error_message });
    company.execute_ai_action = ({ p_action_id: id }) => {
      if (['cancelled', 'failed'].includes(logs.find(log => log.id === id).status)) throw new Error('AI action is no longer available');
      if (id === 'trocar') { settle(id, 'failed', 'Invalid cost center'); return { success: false, error: 'Invalid cost center' }; }
      settle(id, 'confirmed');
      return { success: true };
    };
    company.cancel_ai_action = ({ p_action_id: id }) => { settle(id, 'cancelled'); };
    // One list that cannot be read does not take the names of the others, nor what they say about them.
    app.failing.add('GET business_partners');
    await app.go('Valora IA');
    await page.locator('.ai-conversation-open').click();
    const card = id => page.locator('.ai-message', { hasText: id }).locator('.ai-operation');
    const state = id => card(id).locator('.ai-operation-state strong').textContent();
    const press = (id, name) => card(id).getByRole('button', { name }).click();

    // An action that uses a record that is off would be refused, and lost.
    await card('manter').getByText('Caixa · inativa').waitFor();
    await card('manter').getByText('Esta proposta usa um cadastro desativado').waitFor();
    assert.deepEqual([await card('manter').getByRole('button', { name: 'Confirmar lançamento' }).isDisabled(), await card('pagar').getByText(/^(Obras|Nome não encontrado)$/).count()], [true, 2]);

    // One at a time: the others do not look as if they would answer.
    app.failing.add('GET ai_action_logs');
    const paying = app.hold('execute_ai_action');
    await press('pagar', 'Confirmar lançamento');
    await paying.asked();
    assert.equal(await card('largar').getByRole('button', { name: 'Cancelar' }).isDisabled(), true);
    paying.release();
    await card('pagar').getByText('O lançamento foi registrado.').waitFor();
    await said();
    await app.idle();
    // Cancelled may have been confirmed on another computer: without the history, the card does not say which.
    await press('largar', 'Cancelar');
    await said('Não foi possível conferir se a proposta foi cancelada. Verifique sua internet e abra esta tela de novo.');
    assert.equal(await state('largar'), 'Aguardando sua confirmação');
    await app.idle();
    await press('largar', 'Confirmar lançamento');
    await said('Esta proposta já tinha sido cancelada ou recusada. Se ainda precisar dela, peça outra.');
    app.failing.clear();
    await app.idle();
    cost_centers[0].active = false;
    app.failing.add('GET financial_accounts');
    await press('trocar', 'Confirmar lançamento');
    const refusal = 'O centro de custo usado aqui está inativo ou foi excluído. Use outro ou reative o cadastro.';
    await said(refusal, refusal);
    await card('largar').getByText('Cancelada').waitFor();
    await app.answered();
    assert.equal(await card('manter').getByText('Caixa · inativa').count(), 1); // read before, it is not forgotten
    assert.deepEqual(await Promise.all(names.map(state)), ['Confirmada', 'Falhou', 'Cancelada', 'Aguardando sua confirmação']);

    // A question that could not be saved goes back to the box.
    const box = page.locator('.ai-composer textarea');
    app.failing.add('POST ai_messages');
    await box.fill('Quanto gastei com internet?');
    await box.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ai-composer textarea').value === 'Quanto gastei com internet?' && !document.querySelector('.ai-thinking'));
    app.failing.clear();
    app.failing.add('POST ai_conversations');
    await page.getByRole('button', { name: 'Nova conversa' }).click();
    await box.fill('E com energia?');
    await box.press('Enter');
    await said('Falha simulada');
    assert.equal(await box.inputValue(), 'E com energia?');
  },

  'a bill just paid is gone on the first visit': async app => {
    await app.open({ entries: [pay(500, -3), receive(2000, 10)] });
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    await app.go('Contas a pagar');
    await app.page.getByRole('button', { name: 'Marcar como pago', exact: true }).click();
    await app.page.getByRole('dialog').getByRole('button', { name: 'Registrar pagamento', exact: true }).click();
    await app.page.getByRole('dialog').waitFor({ state: 'detached' });
    await app.page.getByText('Nenhuma conta pendente').waitFor();
    await app.seen();
    const slow = app.hold('refresh_company_alerts');
    await app.go('Início');
    await app.status(...checking);
    await app.attention();
    slow.release();
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 11.500,00.'));
    await app.attention('Nenhum alerta prioritário');
    await app.unread(0);
    assert.deepEqual(await app.seen(), [checking[1], 'Finanças em ordem']);
  },

  'an older list that arrives last does not bring the paid bill back': async app => {
    await app.open({ entries: [pay(500, -3), receive(2000, 10)] });
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    const slow = app.hold('list_company_alerts');
    await app.go('Contas a pagar');
    await app.page.getByRole('button', { name: 'Marcar como pago', exact: true }).click();
    await app.page.getByRole('dialog').getByRole('button', { name: 'Registrar pagamento', exact: true }).click();
    await app.page.getByText('Nenhuma conta pendente').waitFor();
    slow.spare();
    await app.go('Início');
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 11.500,00.'));
    slow.release();
    await app.page.waitForTimeout(300);
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 11.500,00.'));
    await app.unread(0);
  },

  'a new alert counts on the first visit, even when it takes long to be found': async app => {
    await app.open({ threshold: 50000, entries: [receive(2000, 10)] });
    const slow = app.hold('refresh_company_alerts');
    await app.page.reload();
    await app.status(...checking);
    slow.release();
    await app.status(...warning(lowCash, 'Saldo previsto em 23/01/27: R$ 12.000,00.'));
    await app.attention(lowCash);
    assert.deepEqual(await app.seen(), [checking[1], lowCash]);
  },

  'a recurring bill created on opening is already counted': async app => {
    await app.open({ recurring: [pay(300, -1)], entries: [receive(2000, 10)] });
    await app.status(...critical(overdue, 'R$ 300,00 a pagar.'));
    await app.attention('Conta a pagar em atraso');
    assert(!(await app.seen()).includes('Finanças em ordem'));
  },

  'without the alerts there is no green, and trying again brings them': async app => {
    for (const name of ['refresh_company_alerts', 'refresh_financial_planning_alerts', 'list_company_alerts']) {
      await app.open({ entries: [receive(2000, 10)] });
      app.failing.add(name);
      await app.page.reload();
      await app.status(...unchecked);
      assert(!(await app.seen()).includes('Finanças em ordem'), name);
      app.failing.clear();
      await app.page.locator('.executive-status-banner').getByRole('button', { name: 'Tentar novamente' }).click();
      await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    }
  },

  'a failure of the alerts does not hide what the figures say': async app => {
    await app.open({ entries: [pay(500, -3)] });
    app.failing.add('list_company_alerts');
    await app.page.reload();
    await app.status(...warning(overdue, 'R$ 500,00 a pagar.'));
    await app.button('Ver contas a pagar');
    app.failing.clear();
    await app.page.getByRole('button', { name: 'Tentar novamente' }).click();
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    await app.button('Ver alertas');
    await app.attention('Conta a pagar em atraso');
  },

  'a failure of the panel shows without waiting for the alerts, and trying again reads both': async app => {
    for (const name of ['get_ai_operational_context', 'transactions']) {
      await app.open({ entries: [receive(2000, 10)] });
      app.failing.add(name).add('list_company_alerts');
      const slow = app.hold('refresh_company_alerts');
      await app.page.reload();
      await app.page.getByText('Não foi possível carregar o Início').waitFor();
      slow.release();
      await app.page.waitForTimeout(200);
      app.failing.clear();
      await app.page.getByRole('button', { name: 'Tentar novamente' }).click();
      await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    }
  },

  'only the cash limit alert, with no entries at all, is not green': async app => {
    await app.open({ balance: 1000, threshold: 5000 });
    await app.status(...warning(lowCash, 'Saldo previsto em 23/01/27: R$ 1.000,00.'));
    assert(!(await app.seen()).includes('Finanças em ordem'));
  },

  'the cash limit alert gives its day and amount, and says when it counts the overdue bills': async app => {
    await app.open({ threshold: 50000, entries: [pay(500, -3)] });
    await app.status(...critical(overdue, `R$ 500,00 a pagar. ${lowCash}.`));
    await app.go('Alertas');
    await app.page.getByRole('button', { name: 'Dispensar', exact: true }).first().click();
    await app.page.getByText('Conta a pagar em atraso').waitFor({ state: 'detached' });
    await app.go('Início');
    await app.status(...warning(lowCash, 'Saldo previsto em 23/01/27: R$ 9.500,00, já com as contas em atraso. Também há R$ 500,00 a pagar em atraso.'));
    await app.button('Ver projeção');
    await app.open({ entries: [receive(2000, 10)], planningAlerts: [{ kind: 'cash_projection', severity: 'warning', title: lowCash, source_id: null, reference_date: TODAY, amount: 10000 }] });
    await app.status(...warning(lowCash, 'Saldo previsto para hoje: R$ 10.000,00.'));
  },

  'an important alert is not lost behind many reminders': async app => {
    await app.open({ threshold: 50000, entries: Array.from({ length: 12 }, () => pay(10, 1)) });
    await app.status(...warning(lowCash, 'Saldo previsto em 23/01/27: R$ 9.880,00.'));
    await app.attention(lowCash, ...Array(3).fill('Conta a pagar próxima do vencimento'));
    await app.unread(13);
  },

  'budgets and goals are named once, by the panel or by the alert': async app => {
    const entries = [receive(2000, 10)];
    await app.open({ entries, goals: [spending(0.85)], planningAlerts: [overLimit] });
    await app.status(...warning('Limite mensal de despesas em risco', 'Acompanhe em Planejamento.'));
    await app.open({ entries, goals: [spending(1.2)], planningAlerts: [{ ...overLimit, severity: 'critical' }] });
    await app.status(...critical('Limite de despesas em risco', 'R$ 1.200,00 previstos para um limite de R$ 1.000,00.'));
    await app.open({ balance: 800, goals: [cashGoal(800)], planningAlerts: [{ kind: 'goal_risk', severity: 'warning', title: 'Meta de saldo em risco', source_id: 'goal-cash' }] });
    await app.status(...warning('Saldo abaixo do mínimo', 'R$ 800,00 em caixa para um mínimo de R$ 1.000,00.'));
    await app.open({ entries, goals: [spending(1.2), cashGoal(800)] });
    await app.status(...warning('2 metas em risco', 'Limite de despesas e Saldo mínimo fora do plano.'));
    await app.open({ entries, budgets: [budget('Serviços', 150)], planningAlerts: [{ kind: 'budget_exceeded', severity: 'critical', title: 'Orçamento mensal excedido', source_id: 'budget-Serviços' }] });
    await app.status(...critical('Orçamento estourado em Serviços', 'R$ 50,00 acima do limite do mês.'));
    await app.button('Ver alertas');
    await app.open({ entries, budgets: [budget('Viagens', 85)], planningAlerts: [{ kind: 'budget_warning', severity: 'warning', title: 'Orçamento próximo do limite', source_id: 'budget-Viagens' }] });
    await app.status(...warning('Orçamento perto do limite em Viagens', 'R$ 15,00 disponíveis até o fim do mês.'));
    await app.open({ entries, budgets: [budget('Serviços', 150), budget('Marketing', 100), budget('Viagens', 85)], goals: [spending(1.2)] });
    await app.status(...critical('2 orçamentos estourados', 'Serviços e Marketing já usaram todo o limite do mês. Também há 1 orçamento perto do limite e 1 meta em risco.'));
    await app.button(null);
  },

  'an alert of a kind the panel does not know speaks for itself, and several are counted': async app => {
    const stopped = (name, severity) => ({ kind: 'recurrence_stopped', severity, title: `A recorrência “${name}” não está gerando lançamentos`, message: 'Faltam os lançamentos a partir de 05/01/2027. Em Recorrências, confira os dados.', source_id: name });
    await app.open({ entries: [receive(2000, 10)], planningAlerts: [stopped('Internet', 'warning'), stopped('Aluguel', 'critical'), stopped('Limpeza', 'warning')] });
    await app.status(...critical('A recorrência “Aluguel” não está gerando lançamentos', 'Faltam os lançamentos a partir de 05/01/2027. Em Recorrências, confira os dados. Também há 2 outros alertas.'));
    await app.button('Ver alertas');
    await app.open({ entries: [receive(2000, 10)], goals: [spending(1.2)], planningAlerts: [stopped('Aluguel', 'critical'), stopped('Limpeza', 'critical')] });
    await app.status(...critical('A recorrência “Aluguel” não está gerando lançamentos', 'Faltam os lançamentos a partir de 05/01/2027. Em Recorrências, confira os dados. Também há 1 meta em risco e 1 outro alerta.'));
    await app.open({ entries: [pay(500, -3)], planningAlerts: [stopped('Internet', 'warning')] });
    await app.status(...critical(overdue, 'R$ 500,00 a pagar. A recorrência “Internet” não está gerando lançamentos.'));
  },

  'with nothing registered the panel says where to start': async app => {
    await app.open({ balance: 1000 });
    await app.status('neutral', 'Ainda não há lançamentos para mostrar', 'Com receitas e despesas cadastradas, este painel mostra o resultado do mês e a projeção de caixa.');
    assert.deepEqual(await app.seen(), ['Ainda não há lançamentos para mostrar']);
    await app.open({ accounts: [] });
    await app.page.getByText('Nenhuma conta ativa nesta empresa').waitFor();
    assert.deepEqual(await app.seen(), []);
  },

  'the theme follows Windows until the person chooses one, and the choice is there before the first paint': async app => {
    const { page } = app;
    const dark = 'rgb(15, 24, 37)', light = 'rgb(239, 241, 244)';
    const canvas = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const turns = async (expected, what) => {
      await page.waitForFunction(color => getComputedStyle(document.body).backgroundColor === color, expected, { timeout: 3000 })
        .catch(async () => assert.fail(`${what}: ${await canvas()} instead of ${expected}`));
    };
    const settings = () => page.getByRole('button', { name: 'Configurações', exact: true }).click();
    const choose = name => page.getByRole('group', { name: 'Tema do Valora' }).getByRole('button', { name }).click();
    let go = () => {};
    try {
      await page.emulateMedia({ colorScheme: 'light' });
      await app.open({ balance: 1000 });
      await turns(light, 'Windows light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await turns(dark, 'Windows goes dark with Valora open');
      await settings();
      await choose('Claro');
      await turns(light, 'light chosen, Windows dark');
      await choose('Escuro');
      await page.emulateMedia({ colorScheme: 'light' });
      await turns(dark, 'dark chosen, Windows light');

      // The program itself is held back: whatever is on the screen by then is the first paint.
      const held = new Promise(resolve => { go = resolve; });
      await page.route('**/assets/*.js', async route => { await held; await route.continue(); });
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => document.body && document.styleSheets.length > 0);
      assert.equal(await page.locator('#root > *').count(), 0);
      await turns(dark, 'before the program starts');
      go();
      await settings();
      assert.equal(await page.getByRole('button', { name: 'Escuro', exact: true }).getAttribute('aria-pressed'), 'true');
      await choose('Igual ao Windows');
      await turns(light, 'back to Windows, light');
      assert.equal(await page.evaluate(() => localStorage.getItem('valora.theme')), null);
    } finally {
      // The window goes on to other scenarios as it came: light, whatever Windows is using, and with nothing held back.
      go();
      await page.unrouteAll({ behavior: 'wait' });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.evaluate(() => localStorage.removeItem('valora.theme'));
    }
  },

  'in the dark every text can be read, and nothing stays white': async app => {
    const { page } = app;
    const faults = () => page.evaluate(() => {
      const channels = color => { const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number); return [r, g, b, a]; };
      const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
      const light = color => color.slice(0, 3).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const behind = element => {
        const layers = [];
        for (let at = element; at; at = at.parentElement) {
          if (at.matches('.segmented') && element.closest('[aria-pressed="true"]')) layers.push(channels(getComputedStyle(at, '::before').backgroundColor));
          layers.push(channels(getComputedStyle(at).backgroundColor));
        }
        return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255]);
      };
      const shown = element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !element.closest('.visually-hidden, .button-plus, :disabled');
      const found = [];
      let texts = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const element = node.parentElement;
        if (!node.data.trim() || element.closest('script, style, option') || !shown(element)) continue;
        texts += 1;
        const under = behind(element), style = getComputedStyle(element);
        const [a, b] = [light(over(channels(style.color), under)), light(under)];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < (parseFloat(style.fontSize) >= 24 ? 3 : 4.5)) found.push(`${node.data.trim()}: ${ratio.toFixed(2)}`);
      }
      for (const element of document.querySelectorAll('.shell *')) {
        const color = channels(getComputedStyle(element).backgroundColor), { width, height } = element.getBoundingClientRect();
        if (shown(element) && !element.matches('.sidebar-logo-mark') && color[3] > 0.5 && light(color) > 0.5 && width * height > 400) found.push(`white: ${element.className || element.tagName}`);
      }
      return { texts, found };
    });
    try {
      await page.emulateMedia({ colorScheme: 'dark' });
      await app.open({ entries: [pay(500, -3), receive(2000, 10)], goals: [spending(1.2)] });
      for (const name of ['Início', 'Alertas', 'Lançamentos', 'Contas a pagar', 'Planejamento', 'Relatórios', 'Valora IA']) {
        await app.go(name);
        await page.locator('.workspace h1').getByText(name === 'Início' ? /./ : name).waitFor();
        await page.locator('.loading-state').first().waitFor({ state: 'detached' });
        const { texts, found } = await faults();
        assert(texts > 40, `${name}: only ${texts} texts were read`);
        assert.deepEqual(found, [], name);
      }
    } finally {
      await page.emulateMedia({ colorScheme: 'light' });
    }
  },

  'each company has its own alerts, even when the answer of the last one arrives late': async app => {
    const select = async name => {
      await app.page.getByRole('button', { name: /^Empresa ativa:/ }).click();
      await app.page.getByRole('region', { name: 'Empresas vinculadas' }).getByRole('button', { name }).click();
    };
    await app.open([{ name: 'Atrasada', entries: [pay(500, -3)] }, { name: 'Em dia', entries: [receive(2000, 10)] }]);
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    const slow = app.hold('list_company_alerts');
    await app.page.reload();
    await app.status(...checking);
    await app.seen();
    await select('Em dia');
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    slow.release();
    await app.page.waitForTimeout(300);
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    await app.unread(0);
    assert(!(await app.seen()).includes(overdue));
    await select('Atrasada');
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    await app.unread(1);
  },

  'the check every five minutes updates the verdict without starting it over': async app => {
    await app.open({ entries: [receive(2000, 10)] });
    await app.status(...healthy('Em 30 dias, o saldo previsto é de R$ 12.000,00.'));
    await app.seen();
    app.companies[0].entries.push(pay(500, -3, { description: 'Aluguel' }));
    await app.page.clock.fastForward('05:00');
    await app.status(...critical('Conta a pagar em atraso', 'Aluguel venceu em 21/12/2026.'));
    app.companies[0].entries.pop();
    app.failing.add('list_company_alerts');
    await app.page.clock.fastForward('05:00');
    await app.status(...unchecked);
    assert.deepEqual(await app.seen(), ['Conta a pagar em atraso', unchecked[1]]);
  },
};

// The built app, as it is installed: it opens many times here, and this way each one takes a moment.
const config = {
  root, configFile: path.join(root, 'vite.config.ts'), configLoader: 'runner', cacheDir: path.join(artifacts, 'vite-cache'), logLevel: 'error',
  build: { outDir: path.join(artifacts, 'app') }, preview: { host: '127.0.0.1', port: 4180, strictPort: true },
};
await build(config);
const server = await preview(config);
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true });
  const only = process.argv.slice(2);
  const waiting = Object.entries(scenarios).filter(([name]) => !only.length || only.some(part => name.includes(part)));
  const count = waiting.length;
  assert(count > 0, `No scenario named "${only.join('" or "')}"`);
  const failures = [];
  // Three windows share the list, each taking the next one as it gets free.
  await Promise.all(Array.from({ length: Math.min(3, count) }, async () => {
    const app = await createWindow(browser);
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [name, check] = next;
      const file = path.join(artifacts, `${name.replace(/\W+/g, '-')}.png`);
      try {
        await check(app);
      } catch (error) {
        failures.push(`${name}\n${error.message}`);
      }
      await app.page.screenshot({ path: file });
    }
    await app.close();
  }));
  assert.equal(failures.length, 0, `\n\n${failures.join('\n\n')}`);
  assert.deepEqual(blockedHosts, []);
  console.log(JSON.stringify({ artifacts, scenarios: count, passed: true }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
