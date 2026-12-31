// JavaScript · the bills of the cards, as each bank exports them, and what each one adds to what is saved · Windows/Node · existing Vite
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import * as XLSX from '@stackline/xlsx';
const {runnerImport} = await import('vite');
const load = async name => (await runnerImport(fileURLToPath(new URL(`../src/lib/${name}.ts`, import.meta.url)), {configFile: false, logLevel: 'error'})).module;
const [{parseCardBill}, {billDates, billDue, dayInBill, entriesOf, netAmounts, otherBill, planBill, suggestCredits}, {parseStatementFile}] = await Promise.all(['cardBill', 'cardBillPlan', 'statementImport'].map(load));

let checks = 0;
const same = (...sides) => { assert.deepEqual(...sides); checks += 1; };
const file = (content, name = 'fatura.csv', encoding = 'utf8') => new File([typeof content === 'string' ? Buffer.from(content, encoding) : content], name);
const lines = (...all) => all.join('\r\n');
const book = (...sheets) => {
  const workbook = XLSX.utils.book_new();
  sheets.forEach((rows, index) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows, {cellDates: true}), `Folha ${index + 1}`));
  return XLSX.write(workbook, {type: 'buffer', bookType: 'xlsx'});
};
/** Each line as "day amount shop n/N", with a minus in what takes from the bill. */
const told = bill => bill.lines.map(({date, amount, kind, shop, part, parts, holder}) => `${date.slice(5)} ${kind === 'credit' ? '-' : ''}${amount} ${shop}${parts > 1 ? ` ${part}/${parts}` : ''}${holder && ` [${holder}]`}`);
const read = async (content, name, encoding) => { const bill = await parseCardBill(file(content, name, encoding)); return {told: told(bill), due: bill.due, leftOut: bill.leftOut, skipped: bill.unread.length, digits: bill.digits}; };

// 1. What each bank writes.
const banks = {
  'Nubank': [lines('date,title,amount', '2026-10-02,Padaria Exemplo,"18,90"', '2026-10-06,Loja Exemplo - Parcela 2/3,"1.099,90"', '2026-10-25,Pagamento recebido,"- 1.234,56"', '2026-10-08,"IOF de ""Assinatura""","1,40"', '2026-10-09,"Estorno de ""Loja Exemplo""","- 29,90"', '2026-10-10,Valor pendente do mês anterior,"300,00"', '2026-10-11,Bar 05/12,"20,00"'), 'Nubank_2026-11-05.csv',
    {told: ['10-02 18.9 Padaria Exemplo', '10-06 1099.9 Loja Exemplo 2/3', '10-08 1.4 IOF de "Assinatura"', '10-09 -29.9 Estorno de "Loja Exemplo"', '10-11 20 Bar 05/12'], due: '2026-11-05', leftOut: 2, skipped: 0, digits: []}],
  'Nubank, older': [lines('date,category,title,amount', '2026-09-09,casa,Eletro Exemplo - Parcela 2/3,166.33', '2026-09-28,,Pagamento recebido,-1100.00'), '2026-09.csv',
    {told: ['09-09 166.33 Eletro Exemplo 2/3'], due: null, leftOut: 1, skipped: 0, digits: []}],
  'Nubank, bank slip paid with the card': [lines('date,title,amount', '2026-10-02,Pagamento de boleto - Luz,120.00', '2026-10-03,PAG*LojaDaAna,30.00', '2026-10-25,Pagamento recebido,-50.00'), 'x.csv',
    {told: ['10-02 120 Pagamento de boleto - Luz', '10-03 30 PAG*LojaDaAna'], due: null, leftOut: 1, skipped: 0, digits: []}],
  'Inter': ['\uFEFF' + lines('"Data","Lançamento","Categoria","Tipo","Valor"', '"27/06/2026","LOJA EXEMPLO           Betim         BRA","TRANSPORTE","Compra à vista","R$ 15,00"', '"12/06/2026","OFICINA EXEMPLO        BETIM         BRA","OUTROS","Parcela 1/2","R$\u00a0166,50"', '"02/06/2026","PAGAMENTO ON LINE","OUTROS","Compra à vista","-R$ 318,19"'), 'fatura-inter-2026-07.csv',
    {told: ['06-27 15 LOJA EXEMPLO', '06-12 166.5 OFICINA EXEMPLO 1/2'], due: '2026-07', leftOut: 1, skipped: 0, digits: []}],
  'Inter, each line inside quotation marks and no sign': [lines('"Data,""Lançamento"",""Categoria"",""Tipo"",""Valor"""', '"27/02/2026,""PAGAMENTO ON LINE"",""OUTROS"",""Compra à vista"",""R$ 500,00"""', '"28/02/2026,""LOJA"",""OUTROS"",""Parcela 1/2 da compra"",""R$ 20,00"""', '"28/02/2026,""ESTORNO LOJA"",""OUTROS"",""Compra à vista"",""R$ 5,00"""'), 'x.csv',
    {told: ['02-28 20 LOJA 1/2', '02-28 -5 ESTORNO LOJA'], due: null, leftOut: 1, skipped: 0, digits: []}],
  'C6': [lines('Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)', '23/10/2026;ANA EXEMPLO;1111;Elétrico;LOJA ESTRANGEIRA;Única;21.82;5.30;115.69', '23/08/2026;ANA EXEMPLO;2222;Varejo;MERCADO;3/10;0;0;40,00', '11/10/2026;ANA EXEMPLO;2222;-;"Inclusao de Pagamento    ";Única;0;0;-6661.61', '12/10/2026;ANA EXEMPLO;1111;-;Estorno Anuidade;Única;0;0;-20.00'), 'Fatura_2026-11-10.csv',
    {told: ['10-23 115.69 LOJA ESTRANGEIRA [ANA EXEMPLO · final 1111]', '08-23 40 MERCADO 3/10 [ANA EXEMPLO · final 2222]', '10-12 -20 Estorno Anuidade [ANA EXEMPLO · final 1111]'], due: '2026-11-10', leftOut: 1, skipped: 0, digits: ['1111', '2222']}],
  'XP': ['\uFEFF' + lines('Data;Estabelecimento;Portador;Valor;Parcela', '06/10/2026;Pagamento de fatura;MARIA EXEMPLO;R$ -1.234,56; de 1', '10/09/2026;MERCADO EXEMPLO LTDA;MARIA EXEMPLO;R$ 123,45;-', '06/09/2026;LOJA EXEMPLO;MARIA EXEMPLO;R$ 89,90;1 de 3'), 'Fatura2026-10-15.csv',
    {told: ['09-10 123.45 MERCADO EXEMPLO LTDA', '09-06 89.9 LOJA EXEMPLO 1/3'], due: '2026-10-15', leftOut: 1, skipped: 0, digits: []}],
  'BTG, saved as CSV': [lines(';Fatura Cartão de Crédito;;;;;Outubro/2026;', ';Vencimento;05/11;;;;;', ';Data;Descrição;;Valor;Tipo de compra;Código de autorização;Final Cartão', ';10/10;Loja Exemplo (3/4);;RR$ 100,00 ;Parcela sem juros;CCC333;1111', ';12/10;Estorno loja;;-RR$ 50,00 ;Estorno;DDD444;1111', ';;Total de compras;;RR$ 50,00 ;;;'), 'x.csv',
    {told: ['10-10 100 Loja Exemplo 3/4', '10-12 -50 Estorno loja'], due: '2026-11-05', leftOut: 0, skipped: 0, digits: ['1111']}],
  'Sicredi': ['\uFEFF' + lines(' Associado ;ANA EXEMPLO', ' Data de Vencimento ;10/11/2026;;;;', ' Cartão ;4111.11XX.XXXX.9999', ' Data ; Descrição ; Parcela ; Valor ; Valor em Dólar ; Adicional ; Nome;', '24/10/2026;MERCADO TESTE      ;;"R$ 65,80";;;Ana Exemplo', '20/09/2026;LOJA DE CASA;(02/10);"R$ 888,00";;;Ana Exemplo', '12/10/2026;Pag Fat Deb Cc;;"R$ -900,00";;;Ana Exemplo'), 'x.csv',
    {told: ['10-24 65.8 MERCADO TESTE', '09-20 888 LOJA DE CASA 2/10'], due: '2026-11-10', leftOut: 1, skipped: 0, digits: ['9999']}],
  'Bradesco, one block for each card': [lines('ANA EXEMPLO;;;', 'Data;Histórico;Valor(US$);Valor(R$)', '05/03;SALDO ANTERIOR;;1500,00', '08/03;PAG BOLETO BANCARIO;;-1500,00', '10/03;MERCADO SÃO JOÃO;0,00;89,90', 'Data;Histórico;Valor(US$);Valor(R$)', '11/03;LOJA 02/05;;10,00', ';Total;;99,90'), 'x.csv',
    {told: ['03-10 89.9 MERCADO SÃO JOÃO', '03-11 10 LOJA 2/5'], due: null, leftOut: 2, skipped: 0, digits: []}, 'latin1'],
  'Itaú, copied from the site': [lines('25/03\tPADARIA EXEMPLO\t13,50', '28/03\tLOJA EXEMPLO 09/12\t99,90', '29/03\tESTORNO LOJA\t-9,90'), 'x.txt',
    {told: ['03-25 13.5 PADARIA EXEMPLO', '03-28 99.9 LOJA EXEMPLO 9/12', '03-29 -9.9 ESTORNO LOJA'], due: null, leftOut: 0, skipped: 0, digits: []}],
  'Banco do Brasil, text': [lines('Nr.Cartão          : 4984.****.****.1234', 'Vencimento         : 05.11.2026', '30/07    STREAMING EXEMPLO      SAO PAULO       BR             16,90        0,00', '26/06    LOJA EXEMPLO  PARC 02/03 FLORIANOPOLI  BR            352,00        0,00', '05.10.2026PGTO DEBITO CONTA 1234 000001234  200211             -850,00        0,00', 'Total                                                    368,90        0,00'), 'x.txt',
    {told: ['07-30 16.9 STREAMING EXEMPLO', '06-26 352 LOJA EXEMPLO 2/3'], due: '2026-11-05', leftOut: 1, skipped: 0, digits: ['1234']}, 'latin1'],
};
for (const [bank, [content, name, expected, encoding]] of Object.entries(banks)) same(await read(content, name, encoding), expected, bank);

// Sheets, with days and amounts of their own.
const day = text => new Date(`${text}T12:00:00`);
same(await read(book([
  ['Fatura Fechada - Outubro/2026'], ['Cartão', 'Valor', 'Vencimento'], ['Visa Exemplo - final 1234', 159.46, day('2026-10-20')], ['Lançamentos'],
  ['', 'Data', 'Lançamento', 'Parcelamento', 'Valor', '', 'Titularidade', 'Nome', 'Tipo do cartão', 'Número do cartão'],
  ['', day('2026-10-01'), 'Pagamento Efetuado', '', -6873.37, '', '', '', '', ''],
  ['', day('2026-09-26'), 'LOJA EXEMPLO', '', 44.32, '', 'Titular', 'ANA EXEMPLO', 'Físico', '****1234'],
  ['', day('2026-06-19'), 'LOJA DEMO*COMPRA', 'Parcela 2 de 12', 115.14, '', 'Adicional', 'RUI EXEMPLO', 'Virtual', '****5678'],
  ['', day('2026-10-02'), 'Controle De Saldo', '', 0, '', '', '', '', ''], ['', '', 'Encargos', '', 12.5], ['', '', 'Subtotal', '', 159.46],
]), 'x.xlsx'), {told: ['09-26 44.32 LOJA EXEMPLO [ANA EXEMPLO · final 1234]', '06-19 115.14 LOJA DEMO*COMPRA 2/12 [RUI EXEMPLO · final 5678]'], due: '2026-10-20', leftOut: 2, skipped: 1, digits: ['1234', '5678']}, 'Itaú');
same(await read(book([
  ['', 'Fatura Cartão de Crédito', '', '', '', 'Outubro/2026'], ['', 'Vencimento', day('2026-10-05')], ['', 'Total da Fatura', '', 1486.82],
  ['', 'Data', 'Descrição', '', 'Valor', 'Tipo de compra', 'Código de autorização', 'Final Cartão'],
  ['', day('2026-09-12'), 'PADARIA EXEMPLO', '', 18.5, 'Compra à vista', 'K1', '4321'], ['', day('2026-09-13'), 'Clínica (1/2)', '', 30, 'Parcela sem juros', 'K2', '4321'], ['', '', 'Total de compras', '', 48.5],
  ['', 'Data', 'Descrição', '', 'Valor'], ['', day('2026-09-05'), 'Pagamento de fatura', '', -900],
]), 'x.xlsx'), {told: ['09-12 18.5 PADARIA EXEMPLO', '09-13 30 Clínica 1/2'], due: '2026-10-05', leftOut: 1, skipped: 0, digits: ['4321']}, 'BTG');

// OFX: there the purchases have a minus, whatever the kind says.
const ofx = (rows, head = '<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>4984********1234</CCACCTFROM>') =>
  `OFXHEADER:100\n<OFX>${head}<BANKTRANLIST>\n${rows.map(([date, amount, memo]) => `<STMTTRN>\n<TRNTYPE>PAYMENT\n<DTPOSTED>${date}\n<TRNAMT>${amount}\n<FITID>1\n<MEMO>${memo}\n</STMTTRN>`).join('\n')}</BANKTRANLIST></OFX>`;
same(await read(ofx([['20261005', '-45.90', 'PADARIA EXEMPLO        BRASILIA      BR'], ['20260905', '-100.00', 'EC *LOJAEXEMP PARC 01/06 CAJAMAR       BR'], ['20261005', '-900.00', 'PGTO DEBITO CONTA 1234 000001234 200211'], ['20261006', '10.00', 'P&amp;B LOJA']]), 'OUROCARD-Nov_26.ofx'),
  {told: ['10-05 45.9 PADARIA EXEMPLO', '09-05 100 EC *LOJAEXEMP 1/6', '10-06 -10 P&B LOJA'], due: null, leftOut: 1, skipped: 0, digits: ['1234']}, 'Banco do Brasil');
same((await read(ofx([['20261121000000[-3:BRT]', '-50.00', 'Loja Exemplo - Parcela 2/10'], ['20261121', '-8.00', 'Bar 05/12'], ['20261122', '58.00', 'Pagamento recebido']]), 'Nubank_2026-12-05.ofx')),
  {told: ['11-21 50 Loja Exemplo 2/10', '11-21 8 Bar 05/12'], due: '2026-12-05', leftOut: 1, skipped: 0, digits: ['1234']}, 'Nubank');
same((await read(ofx([['20261101', '50.00', 'LOJA'], ['20261102', '20.00', 'BAR'], ['20261103', '-70.00', 'PAGAMENTO EFETUADO'], ['20261103', '-5.00', 'ESTORNO BAR']]), 'x.ofx')).told, ['11-01 50 LOJA', '11-02 20 BAR', '11-03 -5 ESTORNO BAR'], 'OFX with the other sign');

// A month with more refunds than purchases does not turn the file around.
same((await read(lines('date,title,amount', '2026-10-02,Loja,100.00', '2026-10-03,Estorno de Loja,-60.00', '2026-10-04,Loja,-40.00'))).told, ['10-02 100 Loja', '10-03 -60 Estorno de Loja', '10-04 -40 Loja']);

const nubank = (...rows) => lines('date,title,amount', ...rows);
same(await read(nubank('2026-10-02,PAG*LojaDaAna,"80,00"', '2026-10-03,"Estorno de ""PAG*LojaDaAna""","- 80,00"', '2026-10-03,Estorno de Pague Menos,"- 5,00"', '2026-10-04,PAG FATIMA MODAS,"30,00"', '2026-10-04,PAG DEBORA,"31,00"',
  '2026-10-05,Saldo em atraso,"1.000,00"', '2026-10-05,Crédito de atraso,"- 1.000,00"', '2026-10-05,Saldo restante da fatura anterior,"300,00"', '2026-10-06,DEB AUTOM DE FATURA EM C/C,"- 900,00"', '2026-10-06,OBRIGADO PELO PAGAMENTO,"- 900,00"', '2026-10-06,DEBITO AUTOMATICO,"- 9,00"'), 'x.csv'),
  {told: ['10-02 80 PAG*LojaDaAna', '10-03 -80 Estorno de "PAG*LojaDaAna"', '10-03 -5 Estorno de Pague Menos', '10-04 30 PAG FATIMA MODAS', '10-04 31 PAG DEBORA'], due: null, leftOut: 6, skipped: 0, digits: []});
same((await read(nubank('2026-10-02,Loja,100.00', ...[1, 2, 3, 4].map(n => `2026-10-03,Estorno de Loja${n},-20.00`)))).told.map(one => one.split(' ')[1]), ['100', '-20', '-20', '-20', '-20']);
// The letter beside the amount, and the one in a column.
same((await read(lines('Fatura do cartão', 'Data;Descrição;Valor', '01/10/2026;OBRIGADO PELO PAGAMENTO;900,00C', '02/10/2026;LOJA A;30,00 D', '03/10/2026;LOJA B;40,00', '03/10/2026;LOJA A;30,00 C'))).told, ['10-02 30 LOJA A', '10-03 40 LOJA B', '10-03 -30 LOJA A']);
same((await read(lines('Fatura do cartão', 'Data;Descrição;Valor;D/C', '01/10/2026;PAGAMENTO PIX;900,00;C', '02/10/2026;LOJA A;50,00;D', '03/10/2026;LOJA B;40,00;D', '04/10/2026;LOJA A;50,00;C'))).told, ['10-02 50 LOJA A', '10-03 40 LOJA B', '10-04 -50 LOJA A']);
same((await read(lines('Fatura do cartão', 'Data;Descrição;Valor;D/C', '01/10/2026;PAGAMENTO EFETUADO;900,00;C', '02/10/2026;LOJA A;-50,00;D', '03/10/2026;LOJA B;-40,00;D', '04/10/2026;LOJA A;50,00;C'))).told, ['10-02 50 LOJA A', '10-03 40 LOJA B', '10-04 -50 LOJA A']);
same(await read(nubank('2026-10-02,Loja,5.00', '2026-10-03,Saldo em rotativo,1000.00', '2026-10-03,Crédito de rotativo,-1000.00', '2026-10-04,Pagamento de débitos veiculares,900.00', '2026-10-05,PAGAMENTO DEBITO AUTOMATICO,-9.00')), {told: ['10-02 5 Loja', '10-04 900 Pagamento de débitos veiculares'], due: null, leftOut: 3, skipped: 0, digits: []});
same((await read(ofx([['20261005', '-45.90', 'PADARIA'], ['20261006', '-900.00', 'PGTO. COBRANCA 2958 000000200 211']]), 'x.ofx')).told, ['10-05 45.9 PADARIA']);
// A name that was cut, right before the installment.
same((await read(lines('data,lançamento,valor', '2026-10-01,DROGARIA EXEMPL02/03,10.00', '2026-10-02,LOJA 02/05,11.00', '2026-10-03,LOJA 02/05 OSASCO,12.00'))).told, ['10-01 10 DROGARIA EXEMPL 2/3', '10-02 11 LOJA 2/5', '10-03 12 LOJA 02/05 OSASCO']);
// 3/10 after Excel saved the file again.
const [c6] = banks.C6;
same((await read(c6.replace(';3/10;', ';03/out;'))).told[1], '08-23 40 MERCADO 3/10 [ANA EXEMPLO · final 2222]');
same((await read(c6.replace(';3/10;', ';out/24;'))).told[1], '08-23 40 MERCADO 10/24 [ANA EXEMPLO · final 2222]');
same([(await parseCardBill(file(c6.replace(';3/10;', ';45933;')))).unclear, (await parseCardBill(file(c6))).unclear, (await parseCardBill(file(banks.XP[0]))).unclear], [['MERCADO'], [], []]);
same((await parseCardBill(file(book([['Data', 'Descrição', 'Parcela', 'Valor'], [day('2026-10-01'), 'MERCADO', day('2026-10-03'), 40]]), 'x.xlsx'))).unclear, ['MERCADO']);
// A bill of last year, without the year in its days.
const btg = (title, on = '05/01', bought = '10/12') => parseCardBill(file(lines(title, `;Vencimento;${on};;`, ';Data;Descrição;;Valor;Tipo de compra;Código de autorização;Final Cartão', `;${bought};Loja;;RR$ 100,00;Compra à vista;C;1111`, ';02/01;Bar;;RR$ 10,00;Compra à vista;C;1111')));
const year = Number(new Date().toLocaleDateString('en-CA').slice(0, 4)), old = await btg(`;Fatura Cartão de Crédito;;Janeiro/${year - 2}`);
same([old.due, old.lines.map(({date}) => date)], [`${year - 2}-01-05`, [`${year - 3}-12-10`, `${year - 2}-01-02`]]);
const again24 = await btg(`;Fatura Cartão de Crédito;;Janeiro/${year - 2}`, '05/jan', '10/dez');
same([again24.due, again24.lines.map(({date}) => date)], [`${year - 2}-01-05`, [`${year - 3}-12-10`, `${year - 2}-01-02`]]);
same((await btg(';ANA MARTINS - 2034', '05/01')).due.slice(5), '01-05');
// What was charged and could not be read is told.
same((await parseCardBill(file(nubank('2026-10-02,Loja,"44,32"', ',Encargos,"12,50"', '2026-10-03,Bar,'), 'x.csv'))).unread, [{text: 'Encargos', amount: 12.5}, {text: 'Bar', amount: null}]);

// 2. What is not a bill says why.
const account = lines('Data,Valor,Identificador,Descrição', '01/11/2026,170.00,a1,Valor adicionado na conta por cartão de crédito', '01/11/2026,-170.00,a1,Transferência enviada pelo Pix - Ana', '05/11/2026,-1.49,a2,Pagamento de fatura');
const accounts = /extrato de uma conta.*Importar extrato/;
for (const [content, name, reason] of [
  [account, 'NU_1_01NOV2026.csv', accounts],
  [ofx([['20261101', '-170.00', 'Pagamento de fatura']], '<BANKMSGSRSV1><STMTRS><BANKACCTFROM><ACCTID>1</BANKACCTFROM>'), 'x.ofx', accounts],
  [lines('Data;Descrição;Valor', '01/11/2026;Luz;-90,00', '02/11/2026;Aluguel;-900,00', '03/11/2026;Venda;500,00'), 'x.csv', accounts],
  [lines('Data;Descrição;Valor;Saldo', '01/11/2026;Venda;90,00;90,00'), 'x.csv', accounts],
  [lines('Data;Descrição;Valor', '01/11/2026;Pix recebido - Ana;90,00', '01/11/2026;Pix recebido - Rui;90,00'), 'x.csv', accounts],
  ['%PDF-1.7 ...', 'fatura.pdf', /PDF.*CSV, Excel ou OFX/], ['%PDF-1.7 ...', 'fatura.csv', /PDF/], ['PK', 'fatura.zip', /compactado/],
  ['', 'x.csv', /vazio. Baixe a fatura/], [lines('Nome;Telefone', 'Ana;1234'), 'x.csv', /Não encontrei compras/],
  [lines('date,title,amount', '2026-10-02,Pagamento recebido,-10.00'), 'x.csv', /só tem pagamentos e saldos/],
]) { await assert.rejects(parseCardBill(file(content, name)), reason, name); checks += 1; }
await assert.rejects(parseStatementFile(file(lines('date,title,amount', '2026-10-02,Loja,10.00'))), /Importar fatura.*Cartões/);

// 3. Which bill it is, on the day that the card has.
const card = {closing_day: 25, due_day: 5}, due0 = '2026-12-05';
let numbered = 0;
const line = (shop, amount, more) => ({id: `line-${++numbered}`, date: '2026-11-10', shop, amount, kind: 'purchase', part: 1, parts: 1, holder: '', ...more});
same(billDue([line('A', 1)], '2026-12-05', card), '2026-12-05');
same(billDue([line('A', 1)], '2026-12-07', card), '2026-12-05'); // a weekend
same(billDue([line('A', 1)], '2026-12-31', card), '2027-01-05');
same(billDue([line('A', 1)], '2026-12', card), '2026-12-05');
same(billDue([line('A', 1), line('B', 1, {date: '2026-11-26'}), line('C', 1, {date: '2026-10-26'}), line('D', 1, {date: '2026-01-02', part: 9, parts: 10})], null, card), '2026-12-05'); // where most are
same(billDue([line('D', 1, {date: '2026-08-10', part: 4, parts: 10})], null, card), '2026-12-05'); // only installments
for (const [bill, terms, today, day] of [
  [due0, card, '2026-12-31', '2026-11-25'], [due0, card, '2026-11-10', '2026-11-10'], [due0, card, '2026-01-10', '2026-10-26'],
  ['2027-03-20', {closing_day: 10, due_day: 20}, '2027-06-01', '2027-03-10'], ['2027-03-05', {closing_day: 28, due_day: 5}, '2027-06-01', '2027-02-28'],
]) same(dayInBill(bill, terms, today), day); // to type a purchase of this bill
same(billDates(5, '2026-11-20', '2027-01-10'), ['2026-11-05', '2026-12-05', '2027-01-05']);

// 4. What takes from a purchase.
const credit = (shop, amount) => line(shop, amount, {kind: 'credit'});
const purchases = [line('Loja Exemplo', 100), line('Loja Exemplo', 30), line('Anuidade Diferenciada', 20), line('Uber', 9)];
const pick = (...credits) => { const all = [...purchases, ...credits]; return Object.values(suggestCredits(all)).map(id => id && all.find(one => one.id === id).amount); };
same(pick(credit('Estorno de "Loja Exemplo"', 30), credit('Estorno Anuidade Diferenciada', 20), credit('Desconto Antecipação Loja Exemplo', 5), credit('Estorno', 9), credit('Loja Exemplo', 500)), [30, 20, 100, '', '']);
same(Object.values(suggestCredits([purchases[0], line('Loja Exemplo Centro', 10), credit('Estorno Loja Exemplo Centro', 40)])), ['']); // the one it names is too small
const less = credit('Uber', 4);
same([...netAmounts([...purchases, less], {[less.id]: purchases[3].id}).values()], [10000, 3000, 2000, 500]);

// 5. What is already there.
const due = '2026-12-05', idOf = (one, part) => `${one.id}#${part}`;
let made = 0, simulated = 0;
const entry = (description, amount, more) => ({id: `saved-${++made}`, description, amount, due_date: due, status: 'pending', installment_number: 1, installment_total: 1, ...more});
const plan = (file, saved, on = due, decided = {}) => { const {plans, credits, settled} = planBill(file, saved, on, suggestCredits(file), idOf, decided); return {states: file.filter(({kind}) => kind === 'purchase').map(({id}) => `${plans.get(id).state} ${plans.get(id).missing.join()}`.trim()), credits, settled, plans}; };
const part = (n, more) => line('Loja', 33.33, {part: n, parts: 5, date: '2026-10-01', ...more});
const parts = (from, first, more) => Array.from({length: 6 - from}, (_, index) => entry(`Loja (${from + index}/5)`, 33.33, {installment_number: from + index, installment_total: 5, due_date: first(index), ...more}));
const months = ['2026-12-05', '2027-01-05', '2027-02-05', '2027-03-05'];
same(plan([line('Uber', 9), line('Uber', 9), line('Bar', 5)], [entry('UBER', '9.00')]).states, ['saved', 'new 1', 'new 1']); // as many as there are
same(plan([line('Uber', 9)], [entry('Uber', 9, {due_date: '2026-11-05'})]).states, ['new 1']); // of another month
same(plan([line('Uber', 9)], [entry('Uber', 9, {status: 'paid', due_date: '2026-12-10'})]).states, ['saved']); // the card changed its day
same(plan([part(2)], []).states, ['new 2,3,4,5']);
same(plan([part(2)], parts(2, index => months[index])).states, ['saved']); // the month after
same(plan([part(3)], parts(2, index => months[index]), '2027-01-05').states, ['saved']);
same(plan([part(2)], parts(3, index => months[index + 1])).states, ['new 2']); // an older bill, imported after the next one
same(plan([part(2, {amount: 33.36})], parts(2, index => months[index])).states, ['saved']); // the cents left over
same(plan([part(2, {amount: 33.9})], parts(2, index => months[index])).states, ['alike 2,3,4,5']); // the first one was dearer
same(plan([part(2), part(3), part(4)], []).states, ['new 2', 'new 3', 'new 4,5']); // paid ahead
same(plan([part(2), part(3, {date: '2026-08-02'})], []).states, ['new 2,3,4,5', 'new 3,4,5']); // two purchases
// Nubank: on the day that the bill began, they are of two purchases. On another day of it they were paid ahead.
const opens = '2026-10-28';
const ofNubank = (n, more) => part(n, {date: opens, noDay: true, ...more});
same(plan([ofNubank(3), ofNubank(4)], []).states, ['new 3,4,5', 'new 4,5']);
same(plan([line('Bar', 5, {date: '2026-10-27'}), ofNubank(3), ofNubank(4)], []).states, ['new 1', 'new 3,4,5', 'new 4,5']); // a purchase of the day before does not change it
same(plan([ofNubank(2), ofNubank(3), ofNubank(5)], []).states, ['new 2,3,4,5', 'new 3,4,5', 'new 5']);
// The other banks give the day of the purchase: they are of one, even when it is the oldest of the file.
same(plan([part(3, {date: opens}), part(4, {date: opens})], []).states, ['new 3', 'new 4,5']);
// With the first one of that day there, the purchase was made on it, and the others were paid ahead.
same(plan([part(1, {date: opens}), ofNubank(2), ofNubank(3)], []).states, ['new 1', 'new 2', 'new 3,4,5']);
// Bought and paid ahead in the same bill, on two days: they are one. With an older one there, each has its own.
same(plan([part(1, {date: '2026-11-04'}), ofNubank(4, {date: '2026-11-20'}), ofNubank(5, {date: '2026-11-20'})], []).states, ['new 1,2,3', 'new 4', 'new 5']);
same(plan([part(1, {date: '2026-11-04'}), ofNubank(5, {date: '2026-11-20'})], []).states, ['new 1,2,3,4', 'new 5']);
same(plan([part(1, {date: '2026-11-04'}), ofNubank(3)], []).states, ['new 1,2,3,4,5', 'new 3,4,5']);
// Saved alone in the bill before, the last one was paid ahead there. With its whole purchase, it is of an equal one.
const alone = more => ({id: 'last', installment_group_id: 'last', description: 'Loja (5/5)', amount: 33.33, due_date: '2026-11-05', installment_number: 5, installment_total: 5, status: 'pending', ...more});
same(plan([ofNubank(4)], [alone()]).states, ['new 4']);
same(plan([ofNubank(4)], [alone({installment_group_id: 'whole'})]).states, ['new 4,5']);
// Paid ahead on another day: they are of the one of this month, and there is no other.
same(plan([ofNubank(3), ofNubank(4, {date: '2026-11-10'}), ofNubank(5, {date: '2026-11-10'})], []).states, ['new 3', 'new 4', 'new 5']);
same(plan([line('Bar', 5, {date: opens}), ofNubank(4, {date: '2026-11-10'}), ofNubank(5, {date: '2026-11-10'})], []).states, ['new 1', 'new 4', 'new 5']);
same(plan([part(3)], parts(2, index => months[index]).slice(1)).states, ['elsewhere 3']); // it is waiting in the next bill
same(plan([line('MERCADO*123', 80), line('Bar', 5)], [entry('Compras do mês', 80), entry('Outra', 7)]).states, ['alike 1', 'new 1']); // typed by hand
same(plan([line('Mercado', 80), line('Feira', 80)], [entry('Mercado', 80)]).states, ['saved', 'new 1']);
const refunded = [line('Loja X', 100), credit('Estorno Loja X', 30)];
same(plan(refunded, [entry('Loja X', 70)]).states, ['saved']);
same([plan(refunded, [entry('Loja X', 70)]).settled.size, plan(refunded, [entry('Loja X', 100)]).states, plan(refunded, [entry('Loja X', 100)]).settled.size], [1, ['saved'], 0]);
const byHand = [line('Loja X', 100), credit('Crédito qualquer', 30)];
const again = plan(byHand, [entry('Loja X', 70)]);
same([again.states, again.credits[byHand[1].id], again.settled.size], [['saved'], byHand[0].id, 1]);
const sent = line('Uber', 9);
same(plan([sent], [{...entry('Trocado', 1), id: idOf(sent, 1)}]).states, ['saved']); // sent before, and the answer was lost

// The credits that come later, or that the person put in another place.
const group = (id, ...entries) => entries.map(one => ({...one, installment_group_id: id}));
const more = [line('Loja X', 100), credit('Estorno Loja X', 30), credit('Estorno Loja X', 20)];
const partly = plan(more, [entry('Loja X', 70)]);
same([partly.states, partly.settled.has(more[1].id), partly.settled.has(more[2].id)], [['saved'], true, false]);
same(plan([line('Uber', 100), line('Uber', 40), credit('Estorno Uber', 30)], [entry('Uber', 70)]).states, ['saved', 'new 1']);
const two = [line('Uber', 100), line('Uber', 50), credit('Estorno Uber', 30)];
same(plan(two, [entry('Uber', 70), entry('Uber', 50)]).states, ['saved', 'saved']);
same(plan([line('Uber', 100), credit('Ajuste', 30), credit('Outro ajuste', 20)], [entry('Uber', 50)]).states, ['saved']);
const cent = [line('Loja', 33.34, {part: 2, parts: 3}), credit('Estorno Loja', 10)];
same([plan(cent, [entry('Loja (2/3)', 33.33, {installment_number: 2, installment_total: 3})]).settled.size], [0]);
const fresh = [line('Loja', 50, {part: 2, parts: 3}), line('Loja', 100), credit('Estorno Loja', 20)], moved = plan(fresh, [entry('Loja (2/3)', 50, {installment_number: 2, installment_total: 3})]);
same([moved.states, moved.credits[fresh[2].id]], [['saved', 'new 1'], fresh[1].id]);
same(plan(fresh, [entry('Loja (2/3)', 50, {installment_number: 2, installment_total: 3})], due, {[fresh[2].id]: fresh[0].id}).credits[fresh[2].id], fresh[0].id); // the person said so
// Paid ahead, and an older bill after it.
same(plan([part(3), line('Loja', 33.33, {part: 5, parts: 5, date: '2026-10-01'})], []).states, ['new 3,4', 'new 5']);
same(plan([part(2)], [3, 4, 5].flatMap(n => parts(n, () => '2027-01-05').slice(0, 1))).states, ['new 2']);
// An installment with a credit has the amount of the others in its group.
const lower = group('g', entry('Loja (3/5)', 10, {installment_number: 3, installment_total: 5, due_date: months[1]}), ...parts(4, index => months[index + 2]));
same(plan([part(2)], lower).states, ['new 2']);
// Typed by hand in the bill before: only the person knows. An equal one, made a month later, is another.
same(plan([part(1)], parts(1, index => ['2026-11-05', ...months][index])).states, ['elsewhere 1']);
same(plan([part(2), part(1, {date: '2026-11-12'})], parts(1, index => ['2026-11-05', ...months][index])).states, ['saved', 'new 1,2,3,4,5']);
same(plan([part(1), part(1)], parts(1, index => [...months, '2027-04-05'][index])).states, ['saved', 'new 1,2,3,4,5']); // the second one has its own
// Typed by hand under another name.
same(plan([line('MAGALU PAY', 300, {parts: 3}), line('OUTRA', 300, {part: 2, parts: 3})], [1, 2, 3].map(n => entry(`Notebook (${n}/3)`, 300, {installment_number: n, installment_total: 3, due_date: [due, ...months.slice(1)][n - 1]}))).states, ['alike 1,2,3', 'new 2,3']);
// A purchase that was going on, typed by hand only with the installments that were left of it.
const rest = (name, amount, from, count, first = 1) => Array.from({length: count}, (_, index) => entry(`${name} (${first + index}/${count + first - 1})`, amount, {installment_number: first + index, installment_total: count + first - 1, installment_group_id: name, due_date: billDates(5, from, '2028-12-05')[index]}));
const going = (n, more) => line('NOTEBOOK LTDA', 100, {part: n, parts: 10, date: '2026-10-01', ...more}), all = '3,4,5,6,7,8,9,10';
const held = (file, saved, on) => { const {plans, states} = plan(file, saved, on); return file.map(({id}, index) => `${states[index]}${plans.get(id).entry ? ` ${plans.get(id).entry.description}` : ''}`); };
same(held([going(3)], rest('Notebook', 100, due, 8)), [`alike ${all} Notebook (1/8)`]);
same(held([going(4)], rest('Notebook', 100, due, 8), '2027-01-05'), ['alike 4,5,6,7,8,9,10 Notebook (2/8)']); // the month after
same(held([going(3)], rest('Notebook', 100.07, due, 8)), [`alike ${all} Notebook (1/8)`]); // the cents left over
same(held([going(3)], rest('Notebook', 101, due, 8)), [`new ${all}`]);
same(held([going(3)], [...rest('Sofá', 100, due, 6), ...rest('Notebook Ltda', 100, due, 8)]), [`alike ${all} Notebook Ltda (1/8)`]); // the same name first
same(held([going(3), line('SOFA SUL', 100, {part: 1, parts: 8})], rest('Sofá', 100, due, 8)), [`new ${all}`, 'alike 1,2,3,4,5,6,7,8 Sofá (1/8)']); // the installment of another line
same(held([going(3), line('SOFA SUL', 100, {part: 1, parts: 8})], [...rest('Sofa Sul', 100, due, 8), ...rest('Notebook', 100, due, 8)]), [`alike ${all} Notebook (1/8)`, 'saved Sofa Sul (1/8)']); // which has its own
same(held([going(3)], rest('Notebook Ltda', 100, due, 8, 3)), ['saved Notebook Ltda (3/10)']);
// Typed from the next bill on, or from the one after it. They end in the same month.
same(held([going(3)], rest('Notebook', 100, '2027-01-05', 7)), [`later ${all} Notebook (1/7)`]);
same(held([going(3)], rest('Notebook', 100, '2027-02-05', 6)), [`later ${all} Notebook (1/6)`]);
same(held([line('NOTEBOOK LTDA', 100, {part: 9, parts: 10})], [entry('Notebook', 100, {due_date: '2027-01-05', installment_number: null, installment_total: null})]), ['later 9,10 Notebook']); // only the last one
same(held([going(3)], rest('Notebook', 100, '2027-01-05', 6)), [`new ${all}`]); // ends before
same(held([going(3)], rest('Notebook', 100, '2027-01-05', 8)), [`new ${all}`]); // ends after
same(held([going(3)], rest('Notebook Ltda', 100, '2027-01-05', 7, 4)), ['new 3']); // it is in its own bill
same(held([line('NOTEBOOK LTDA', 100)], [entry('Notebook', 100, {due_date: '2027-01-05'})]), ['new 1']); // one payment has nothing left
// Each entry explains one line: first the one with its name, and then the one that it looks most like.
const sofa = line('SOFA SUL', 100, {part: 1, parts: 8}), chair = line('CADEIRA GAMER', 100, {part: 3, parts: 10}), next = '2027-01-05';
same(held([going(3), sofa], rest('Notebook Ltda', 100, due, 8)), [`alike ${all} Notebook Ltda (1/8)`, 'new 1,2,3,4,5,6,7,8']);
same(held([sofa, going(3)], [...rest('Notebook', 100, due, 8), ...rest('Sofá', 100, due, 8)]), ['alike 1,2,3,4,5,6,7,8 Sofá (1/8)', `alike ${all} Notebook (1/8)`]);
same(held([going(3), sofa], rest('Presente', 100, due, 8)), [`new ${all}`, 'alike 1,2,3,4,5,6,7,8 Presente (1/8)']);
same(held([going(3), chair], [...rest('Cadeira', 100, due, 8), ...rest('Notebook', 100, due, 8)]), [`alike ${all} Notebook (1/8)`, `alike ${all} Cadeira (1/8)`]);
same(held([going(3), chair], [...rest('Cadeira', 100, next, 7), ...rest('Notebook', 100, next, 7)]), [`later ${all} Notebook (1/7)`, `later ${all} Cadeira (1/7)`]);
same(held([going(3), chair], rest('Presente', 100, due, 8)), [`alike ${all} Presente (1/8)`, `alike ${all} Presente (1/8)`]); // either of them
same(held([line('SAPATARIA', 100, {part: 2, parts: 3}), going(5), line('CURSO', 100, {part: 3, parts: 12})], rest('Sapato', 100, due, 2)).map(text => text.split(' ')[0]), ['alike', 'new', 'new']);
same(held([going(3)], rest('Notebook', 100, due, 7)), [`alike ${all} Notebook (1/7)`]); // typed with one less
// With the same name, the number that is left tells. A line that something else explains does not hide the entry from another.
const sul = (n, parts) => line('SOFA SUL', 100, {part: n, parts}), short = held => held.map(text => text.replace(/ [\d,]+ /, ' '));
same(short(held([sul(3, 10), sul(1, 12)], rest('Sofa Sul', 100, due, 8))), ['alike Sofa Sul (1/8)', 'new 1,2,3,4,5,6,7,8,9,10,11,12']);
same(short(held([sul(3, 10), sul(5, 6)], [...rest('Sofa Sul', 100, due, 2), ...rest('Sofa Sul', 100, due, 8)])), ['alike Sofa Sul (1/8)', 'alike Sofa Sul (1/2)']);
same(short(held([sofa, going(3)], [...rest('Presente', 100, due, 8), ...rest('Sofa Sul', 100, next, 7)])), ['alike Presente (1/8)', 'alike Presente (1/8)']);
same(short(held([sofa, going(3)], [...rest('Presente', 100, due, 8), ...rest('Sofa Sul', 100, next, 7, 2)])), ['alike Presente (1/8)', 'alike Presente (1/8)']);
// The entry with the exact value is not of another purchase in the same shop.
for (const order of [all => all, all => [...all].reverse()]) same(short(held(order([line('LOJA ABC', 500, {part: 1, parts: 8}), line('LOJA ABC', 50, {part: 3, parts: 10})]), rest('Loja Abc', 50, due, 8))).sort(), ['alike Loja Abc (1/8)', 'new 1,2,3,4,5,6,7,8']);
// But another one with that value does not take what has the same name and number.
same(short(held([line('LOJA ABC', 100, {part: 3, parts: 10}), line('LOJA ABC', 90)], rest('Loja Abc', 90, due, 8, 3))), ['alike Loja Abc (3/10)', 'new 1']);
// Something else with this value in the bill does not hide the rest of the purchase.
const lunch = plan([going(3)], [entry('Almoço', 100), ...rest('Notebook', 100, next, 7)]).plans.values().next().value;
same([lunch.state, lunch.entry.description, lunch.rest.description], ['alike', 'Almoço', 'Notebook (1/7)']);
// Paid ahead, all of them wait.
const ahead = [3, 4, 5, 10].map(n => going(n));
same(held(ahead, rest('Notebook', 100, next, 7)), ['later 3 Notebook (1/7)', 'elsewhere 4 Notebook (1/7)', 'elsewhere 5,6,7,8,9 Notebook (2/7)', 'elsewhere 10 Notebook (7/7)']);
for (const name of ['Notebook', 'Notebook Ltda']) same(held(ahead, rest(name, 100, due, 8)), [`alike 3 ${name} (1/8)`, `elsewhere 4 ${name} (2/8)`, `elsewhere 5,6,7,8,9 ${name} (3/8)`, `elsewhere 10 ${name} (8/8)`]);
const letIn = {...entry('NOTEBOOK LTDA (3/10)', 100, {installment_number: 3, installment_total: 10}), installment_group_id: 'sent'};
same(held(ahead, [letIn, ...rest('Notebook', 100, next, 7)]), ['saved NOTEBOOK LTDA (3/10)', 'elsewhere 4 Notebook (1/7)', 'elsewhere 5,6,7,8,9 Notebook (2/7)', 'elsewhere 10 Notebook (7/7)']); // only the one of the month went in
const single = entry('Notebook', 100, {due_date: next, installment_number: null, installment_total: null});
same(held([going(9), going(10)], [single]), ['later 9 Notebook', 'elsewhere 10 Notebook']); // only the last one was left
const hidden = plan(ahead, [entry('Almoço', 100), ...rest('Notebook', 100, next, 7)]).plans;
same([...hidden.values()].map(({state, entry: one, rest: other}) => `${state} ${one.description} ${other.description}`), ['alike Almoço Notebook (1/7)', 'alike Almoço Notebook (1/7)', 'alike Almoço Notebook (2/7)', 'alike Almoço Notebook (7/7)']);
same(plan([going(3), going(5)], []).states, ['new 3,4,6,7,8,9,10', 'new 5']); // with a gap, each one goes in once
same(plan([going(3), going(9)], []).states, ['new 3,4,5,6,7,8,10', 'new 9']);
// With a refund taken from the first one.
const lowered = rest('Notebook', 100, due, 8).map((one, index) => (index ? one : {...one, amount: 80})), returned = credit('Estorno NOTEBOOK LTDA', 20);
same(held([going(3), returned].slice(0, 1), lowered), [`alike ${all} Notebook (1/8)`]);
same(plan([going(3), returned], lowered).states, [`alike ${all}`]);
// The card changed its day by more than half a month.
same(held([going(3)], rest('Notebook', 100, due, 8).map(one => ({...one, due_date: one.due_date.slice(0, 8) + 25}))), [`alike ${all} Notebook (1/8)`]);
same(held([going(3)], rest('Notebook', 100, next, 7).map(one => ({...one, due_date: one.due_date.slice(0, 8) + 25}))), [`later ${all} Notebook (1/7)`]);
// An older bill after the next one, whose own installments are there: another purchase that begins there is not the rest.
same(held([line('LOJA A', 100, {part: 1, parts: 2})], [entry('LOJA A (2/2)', 100, {installment_number: 2, installment_total: 2, due_date: next}), entry('RESTAURANTE', 100, {due_date: next})]), ['new 1']);
same(held([going(3)], [...rest('NOTEBOOK LTDA', 100, next, 7, 4), ...rest('Sofá', 100, next, 7)]), ['new 3']);
same(held([going(3)], rest('Notebook', 100, next, 7, 4)), [`later ${all} Notebook (4/10)`]); // renamed after it was imported
same(held([line('LOJA X', 50, {part: 2, parts: 5}), line('LOJA X', 50, {part: 3, parts: 5, date: '2026-09-10'})], rest('LOJA X', 50, next, 2, 4)), ['new 2,3,4,5', 'new 3']); // each one has its own
// The one of the month and the ones paid ahead, in the same bill.
same(plan([part(2), part(4), part(5)], parts(2, index => months[index])).states, ['saved', 'elsewhere 4', 'elsewhere 5']);
// Two credits taken from the same purchase, and one that names another shop.
const both = [line('Ferragem', 100), line('Taxi', 8), credit('Ajuste', 5), credit('Promocional', 4)], twice = plan(both, [entry('Ferragem', 91), entry('Taxi', 8)]);
same([twice.states, twice.settled.size], [['saved', 'saved'], 2]);
const undone = [line('Uber', 30), credit('Estorno Uber', 30), line('Loja', 100), credit('Desconto', 30)], kept = plan(undone, [entry('Loja', 70)]);
same([kept.states, kept.credits[undone[1].id], kept.credits[undone[3].id]], [['new 1', 'saved'], undone[0].id, undone[2].id]); // Uber is worth nothing: it does not go in
// The last installment, alone and with a credit taken from it.
same(plan([line('Loja', 100, {part: 1, parts: 2})], [entry('Loja (2/2)', 70, {installment_number: 2, installment_total: 2, due_date: months[1]})]).states, ['new 1']);
// The file is of another bill.
const three = [line('Uber', 9), line('Bar', 5), line('Feira', 7)], january = ['Uber', 'Bar'].map((name, index) => entry(name, [9, 5][index], {due_date: '2027-01-05'}));
same([otherBill(three, january, due), otherBill(three, january.slice(1), due), otherBill(three, january, '2027-01-05')], ['2027-01-05', null, null]);

// Months of purchases, some equal and some in installments, with their bills imported in any order and some of them twice.
let seed = 7;
const random = count => (seed = (seed * 48271) % 2147483647) % count;
for (let round = 0; round < 400; round += 1) {
  const first = '2026-01-05', at = month => billDates(5, first, '2028-12-05')[month];
  const all = Array.from({length: 1 + random(6)}, (_, index) => ({shop: ['Uber', 'Loja', 'Bar'][random(3)], amount: [10, 33.33, 70][random(3)], parts: [1, 1, 3, 5][random(4)], month: random(4), date: `2025-12-${10 + index}`}));
  const bills = Array.from({length: 8}, (_, month) => all.filter(one => month >= one.month && month < one.month + one.parts).map(one => ({...line(one.shop, one.amount), date: one.date, part: month - one.month + 1, parts: one.parts})));
  const order = round % 2 ? bills.map((_, month) => month) : bills.map((_, month) => [random(1000), month]).sort((a, b) => a[0] - b[0]).map(([, month]) => month);
  let saved = [], reviewed = false;
  for (const month of [...order, order[0], order[3]]) {
    const {plans} = planBill(bills[month], saved, at(month), {}, idOf);
    for (const one of bills[month]) {
      reviewed ||= !['new', 'saved'].includes(plans.get(one.id).state);
      saved = saved.concat(entriesOf(one, plans.get(one.id), {}, at(month), Math.round(one.amount * 100), () => `row-${++made}`).map(row => ({...row, installment_group_id: `${one.id}-${made}`})));
    }
  }
  if (reviewed) continue; // the person decides those
  const total = rows => rows.map(row => `${row.due_date} ${row.amount}`).sort();
  assert.deepEqual(total(saved), total(all.flatMap(one => Array.from({length: one.parts}, (_, index) => ({due_date: at(one.month + index), amount: one.amount})))), JSON.stringify({round, order, all}));
  simulated += 1;
}
checks += 1;

// Two or three equal purchases, made in different months, in bills that date the installments as Nubank does. Imported from
// any month on, each one goes in once and nothing waits.
for (const apart of [[0, 1], [0, 2], [0, 3], [0, 1, 2], [0, 0, 1], [0, 1, 2, 3]]) for (const count of [2, 3, 6, 10]) for (let from = 0; from < 5; from += 1) {
  const at = month => billDates(5, '2026-01-05', '2028-12-05')[month], daysBefore = (month, days) => new Date(Date.parse(`${at(month)}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  const billOf = month => apart.filter(start => month >= start && month < start + count).map((start, index) => ({...line('Loja', 50), date: month === start ? daysBefore(month, 20 + index) : daysBefore(month, 38), part: month - start + 1, parts: count, ...(month > start && {noDay: true})}));
  let saved = [];
  for (let month = from; month < count + 4; month += 1) for (const twice of [false, true]) {
    const file = billOf(month), {plans} = planBill(file, saved, at(month), {}, idOf);
    for (const one of file) {
      const found = plans.get(one.id);
      assert.ok(twice ? found.state === 'saved' : ['new', 'saved'].includes(found.state), JSON.stringify({apart, count, from, month, twice, state: found.state, part: one.part}));
      if (found.state === 'new') { const id = `equal-${++made}`; saved = saved.concat(entriesOf(one, found, {}, at(month), 5000, () => `row-${++made}`).map(row => ({...row, installment_group_id: id}))); }
    }
  }
  const all = apart.flatMap(start => Array.from({length: count}, (_, index) => start + index)).filter(month => month >= from).map(at).sort();
  assert.deepEqual(saved.map(({due_date}) => due_date).sort(), all, JSON.stringify({apart, count, from}));
  checks += 1;
}

// 6. What is saved, twice: the second time nothing is new.
const bill = [part(3), line('Uber', 9), line('Uber', 9), line('Loja X', 100), credit('Estorno Loja X', 30)];
const first = plan(bill, []), net = netAmounts(bill, first.credits);
const rows = bill.filter(({kind}) => kind === 'purchase').flatMap(one => entriesOf(one, first.plans.get(one.id), {company_id: 'c', credit_card_id: 'k', category_id: null}, due, net.get(one.id), idOf));
same(rows.map(({description, amount, due_date, installment_number, installment_total}) => [description, amount, due_date, installment_number, installment_total]), [
  ['Loja (3/5)', 33.33, '2026-12-05', 3, 5], ['Loja (4/5)', 33.33, '2027-01-05', 4, 5], ['Loja (5/5)', 33.33, '2027-02-05', 5, 5], ['Uber', 9, due, 1, 1], ['Uber', 9, due, 1, 1], ['Loja X', 70, due, 1, 1]]);
same(new Set(rows.slice(0, 3).map(row => row.installment_group_id)).size, 1);
same(plan(bill, rows.map((row, index) => ({...row, id: `other-${index}`}))).states, ['saved', 'saved', 'saved', 'saved']);
console.log(JSON.stringify({checks, simulated, passed: true}));
