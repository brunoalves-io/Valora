// JavaScript · Início status regression · Windows/Chromium · Node/Playwright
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
  constructor(id, { name = 'Empresa Exemplo', balance = 10000, accounts, entries = [], recurring = [], budgets = [], goals = [], planningAlerts = [], threshold = 0, rules = [] }) {
    Object.assign(this, { id, name, recurring, budgets, goals, planningAlerts, threshold });
    this.rules = rules.map(rule => ({ company_id: id, id: `rule-${rule.kind}`, enabled: true, days_before: 3, horizon_days: 30, threshold: 0, ...rule }));
    this.accounts = (accounts ?? [{ id: 'account', opening_balance: balance }])
      .map(account => ({ company_id: id, name: 'Conta operacional', kind: 'checking', active: true, ...account }));
    this.entries = entries.map(item => ({ company_id: id, ...item }));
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
  const waits = new Map();
  const errors = [];

  await context.route(/^https?:\/\/(?!127\.0\.0\.1:4180\/)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== 'valora-ui-test.invalid') { blockedHosts.push(url.hostname); return route.abort(); }

    const name = url.pathname.split('/').pop();
    const body = request.postDataJSON() ?? {};
    const reply = (data, { status = 200, ...headers } = {}) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(data),
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', ...headers },
    });
    const failure = () => reply({ message: 'Falha simulada' }, { status: 500 });

    if (url.pathname.includes('/rpc/')) {
      const company = companies.find(({ id, alerts }) => id === body.p_company_id || alerts.has(body.p_alert_id));
      // What reads answers with how things were when it was asked; what writes only does it at the end.
      const reads = /^(get|list)_/.test(name) && company?.[name]?.(body);
      await waits.get(`${name} ${company?.id}`);
      return failing.has(name) ? failure() : reply(reads || (company?.[name]?.(body) ?? null));
    }
    if (failing.has(name)) return failure();
    if (url.pathname === '/auth/v1/user') return reply({ id: userId, email: 'teste@example.invalid', user_metadata: { full_name: 'Usuário de validação' } });

    const rows = {
      company_members: companies.map(({ id, name }) => ({ role: 'owner', created_at: '2026-01-01', company: { id, name, slug: id, created_at: '2026-01-01', logo_url: null } })),
      financial_accounts: companies.flatMap(({ accounts }) => accounts),
      automation_rules: companies.flatMap(({ rules }) => rules),
      transactions: companies.flatMap(({ entries }) => entries),
    }[name] ?? [];
    const found = rows.filter(row => [...url.searchParams].every(([column, condition]) => {
      const [, operator, value] = /^(eq|neq|lte|gte)\.(.*)$/.exec(condition) ?? [];
      const own = String(row[column]);
      return !operator || !(column in row) || { eq: own === value, neq: own !== value, lte: own <= value, gte: own >= value }[operator];
    }));
    if (request.method() === 'PATCH') { found.forEach(row => Object.assign(row, body)); return reply([]); }
    const from = Number(url.searchParams.get('offset') ?? 0);
    const part = found.slice(from, from + Number(url.searchParams.get('limit') ?? 1000));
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
    window.seen = [];
    new MutationObserver(() => {
      const title = document.querySelector('.executive-status-banner strong')?.textContent;
      if (title && title !== window.seen.at(-1)) window.seen.push(title);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { userId });

  const page = await context.newPage();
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
    failing,
    get companies() { return companies; },
    async open(data) {
      companies = [data].flat().map((company, index) => new Company(`company-${index + 1}`, company));
      failing.clear();
      waits.clear();
      await page.goto('http://127.0.0.1:4180');
    },
    /** From now on this function of the database only answers after `release`. With `spare`, new calls stop waiting. */
    hold(name, company = companies[0]) {
      const { promise, resolve } = Promise.withResolvers();
      const spare = () => waits.delete(`${name} ${company.id}`);
      waits.set(`${name} ${company.id}`, promise);
      return { spare, release() { spare(); resolve(); } };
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
const spending = share => ({ id: 'goal', kind: 'expense', amount: 1000, current_value: 0, projected_value: 1000 * share, current_ratio: 0, projected_ratio: share, on_track: share <= 1 });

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

  'a bill just paid is gone on the first visit': async app => {
    await app.open({ entries: [pay(500, -3), receive(2000, 10)] });
    await app.status(...critical(overdue, 'R$ 500,00 a pagar.'));
    await app.go('Contas a pagar');
    await app.page.getByRole('button', { name: 'Marcar como pago', exact: true }).click();
    await app.page.getByRole('alertdialog').getByRole('button', { name: 'Marcar como pago', exact: true }).click();
    await app.page.getByRole('alertdialog').waitFor({ state: 'detached' });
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
    await app.page.getByRole('alertdialog').getByRole('button', { name: 'Marcar como pago', exact: true }).click();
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
      await app.page.getByText('Não foi possível montar a visão executiva').waitFor();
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
  const only = process.argv[2];
  const waiting = Object.entries(scenarios).filter(([name]) => !only || name.includes(only));
  const count = waiting.length;
  assert(count > 0, `No scenario named "${only}"`);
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
