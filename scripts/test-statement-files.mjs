// JavaScript · amounts, dates and letters in the files of the banks · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as XLSX from '@stackline/xlsx';
import ts from 'typescript';
const compiled = async (name, change = code => code) => {
  const source = change(await fs.readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), 'utf8'));
  const {outputText} = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
};
const dates = await compiled('dates'), ofBanks = await compiled('banks');
const statementImport = await compiled('statementImport', code => code
  .replace('"./banks"', JSON.stringify(ofBanks))
  .replace('"./dates"', JSON.stringify(dates))
  .replace('"@stackline/xlsx"', JSON.stringify(import.meta.resolve('@stackline/xlsx'))));
const {parseStatementFile, savedSignatures, statementReferences, statementRowSignature} = await import(statementImport);
const {detectPotentialDuplicate} = await import(await compiled('reconciliationAutomation', code => code.replace('"./statementImport"', JSON.stringify(statementImport))));

const LOST_LETTER = '\uFFFD';
const sheet = (...lines) => new File([['Data;Descrição;Valor', ...lines].join('\n')], 'extrato.csv');
const ofx = (...amounts) => new File(amounts.map((amount, index) => `<STMTTRN>\n<DTPOSTED>20261220\n<TRNAMT>${amount}\n<FITID>${index}\n<MEMO>Pix\n</STMTTRN>\n`), 'extrato.ofx');
const amounts = async file => (await parseStatementFile(file)).rows.map(({type, amount}) => (type === 'expense' ? -amount : amount));
/** A sheet with the columns of this header, in the letters of Windows when it is of an older bank. */
const table = (header, lines, encoding = 'utf8') => new File([Buffer.from([header, ...lines].join('\n'), encoding)], 'extrato.csv');
let checks = 0;

// In a sheet each bank writes them in its way. Whole ones come without the cents too.
const written = {
  '1.500':1500,'-1.500':-1500,'1.234.567':1234567,'1,500':1500,'1.500,00':1500,'1,500.00':1500,'R$ 1.234,56':1234.56,'(80,00)':-80,'1500':1500,'150,5':150.5,'99.90':99.9,'0,500':0.5,',50':0.5,
  '1.500,00 (-)':-1500,'1.500,00(-)':-1500,'300,00 (+)':300,'150,00- BRL':-150,'R$ (1.500,00)':-1500,'(R$ 1.500,00)':-1500,'- R$ 70,00':-70,'1 500,00':1500,'R$\u00a01.500,00':1500,'150,00 reais':150,
};
for (const [text, amount] of Object.entries(written)) {
  assert.deepEqual(await amounts(sheet(`20/12/2026;Pix;${text}`)), [amount], text);
  checks += 1;
}
// What only has a number in it is not an amount: its line stays out and is counted, and no other column is taken for it.
for (const text of ['22/12/2026', 'final 1234', '1.500,00 (parcela 1/3)', '10 20', '-', '']) {
  const {rows, skipped} = await parseStatementFile(sheet(`20/12/2026;Pix;${text}`, '20/12/2026;Pix;1,00', '20/12/2026;Pix;2,00'));
  assert.deepEqual([rows.map(({amount}) => amount), skipped], [[1, 2], 1], text);
  checks += 1;
}
// The OFX of the bill of a card is for another window. With the account in the same file, only the account is read.
const moved = (text, amount) => `<BANKTRANLIST><STMTTRN><DTPOSTED>20261220</DTPOSTED><TRNAMT>${amount}</TRNAMT><FITID>1</FITID><MEMO>${text}</MEMO></STMTTRN></BANKTRANLIST>`;
const cardPart = `<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>1</ACCTID></CCACCTFROM>${moved('Loja Exemplo', '-30.00')}</CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>`;
const accountPart = `<BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>2</ACCTID></BANKACCTFROM>${moved('Pix enviado', '-12.00')}</STMTRS></STMTTRNRS></BANKMSGSRSV1>`;
await assert.rejects(parseStatementFile(new File([`<OFX>${cardPart}</OFX>`], 'fatura.ofx')), /parece ser a fatura de um cartão.*“Importar fatura” em Cartões/);
for (const content of [accountPart + cardPart, cardPart + accountPart]) assert.deepEqual(await amounts(new File([`<OFX>${content}</OFX>`], 'extrato.ofx')), [-12]);
// In OFX the only mark is the one of the cents.
assert.deepEqual(await amounts(ofx('-150.00', '1500.5', '-150,00', '150.000')), [-150, 1500.5, -150, 150]);

// What goes out is told by a sign, by a letter after the amount, by a column with letters, or by the words of the type.
const sides = [
  ['Data;Descrição;Valor;D/C', ['Pix;1.000,00;C', 'Boleto;250,00;D'], [1000, -250]],
  ['Data;Descrição;Valor;D/C', ['Boleto;250,00;D'], [-250]],
  ['Conta;Data_Mov;Nr_Doc;Historico;Valor;Deb_Cred', ['1;PIX;1000.00;C', '2;BOLETO;250.00;D'], [1000, -250]],
  ['Data;Descrição;Valor;Crédito/Débito', ['Luz;250,00;D', 'Venda;300,00;C'], [-250, 300]],
  ['Data;Descrição;Valor;Natureza', ['Luz;250,00;DB', 'Venda;300,00;CR', 'Água;50,00;Déb.', 'Pix;60,00;Cred'], [-250, 300, -50, 60]],
  // With only one letter, a column that is not named for that says something else.
  ['Data;Descrição;Agência;Valor', ['Venda;D;300,00'], [300]],
  ['Data;Descrição;Valor', ['Boleto;250,00D', 'Venda;1.250,00 C', 'Saque;50,00-', 'Pix;R$ -70,00', 'Pix;-R$ 71,00', 'Tarifa;D 45,90'], [-250, 1250, -50, -70, -71, -45.9]],
  ['Data;Descrição;Valor', ['Luz;\u2212150,00', 'Água;\u201350,00', 'Venda;80,00'], [-150, -50, 80]],
  ['Data;Descrição;Valor;Tipo', ['Boleto;250,00;Débito', 'Venda;300,00;Crédito em conta', 'Luz;30,00;Débito automático'], [-250, 300, -30]],
  // With signs, the words are only words: here they are the way each one was paid.
  ['Data;Descrição;Valor;Tipo', ['Fatura;-900,00;Pagamento cartão de crédito', 'Venda;300,00;Cartão de débito'], [-900, 300]],
  ['Data;Descrição;Valor;Tipo', ['Luz;-30,00;Débito automático', 'Luz;30,00;Estorno de débito', 'Mercado;20,00;Ajuste de compra'], [-30, 30, 20]],
  ['Data;Descrição;Valor;Tipo', ['Venda;300,00;Cartão de débito', 'Venda;80,00;Cartão de crédito'], [300, 80]],
  ['Data;Descrição;Crédito/Débito', ['Luz;-250,00', 'Venda;300,00'], [-250, 300]],
  ['Data;Descrição;Crédito;Débito', ['Luz;;250,00', 'Venda;300,00;', 'Água;0,00;-40,00'], [-250, 300, -40]],
  ['Data;Descrição;Valor Crédito;Valor Débito', ['Luz;0,00;250,00', 'Venda;300,00;0,00'], [-250, 300]],
  ['Data;Descrição;Valor Débito;Valor Crédito;Saldo', ['Luz;250,00;0,00;1.000,00', 'Venda;0,00;300,00;1.300,00'], [-250, 300]],
  ['Data;Descrição;Valor Débito;Valor Crédito', ['Luz;250,00;', 'Água;40,00;'], [-250, -40]],
  ['Data;Descrição;Saídas;Entradas;Total', ['Luz;250,00;-;1.000,00', 'Venda;-;300,00;1.300,00'], [-250, 300]],
  ['Data;Descrição;Crédito;Débito;Valor do saldo', ['Luz;;250,00;1.000,00', 'Venda;300,00;;1.300,00'], [-250, 300]],
  ['Data;Descrição;Total', ['Luz;-250,00', 'Venda;300,00'], [-250, 300]],
  // Each line has its own side, whatever is in the others.
  ['Data;Descrição;Valor;Tipo', ['Rendimento;500,00;-', 'Boleto;250,00;D', 'Venda;300,00;C', 'Data;Valor;Tipo', 'Luz;90,00;D'], [500, -250, 300, -90]],
  ['Data;Descrição;Valor;Tipo', ['Loja;300,00;Vendas - Disponível DÉBITO VISA', 'Loja;80,00;Venda no crédito', 'Loja;20,00;Estorno de venda no débito', 'Luz;50,00;Débito automático'], [300, 80, -20, -50]],
  ['Data;Descrição;Valor;Tipo', ['Mercado;250,00;Compra cartão de débito', 'Venda;300,00;Crédito em conta', 'Luz;50,00;Estorno de débito', 'Pix;60,00;Pix enviado', 'Pix;70,00;Transferência recebida', 'Venda;20,00;Estorno de crédito'], [-250, 300, 50, -60, 70, -20]],
  // The first word says what it is, and the others are of whom or of what, wherever the column says both.
  ['Data;Movimentações;Valor', ['Cobrança recebida - fatura 12 Compra de camisa;100,00', 'Pix enviado - Venda do carro;50,00', 'Compra no crédito;20,00', 'Depósito;30,00'], [100, -50, -20, 30]],
  ['Data;Descrição da operação;Valor', ['Pix recebido - Tarifa de entrega;100,00', 'Estorno de crédito da compra;50,00', 'Débito automático;20,00'], [100, 50, -20]],
  // What was undone or charged in a sale went out, and so did what is paid by itself, whatever the name of the shop.
  ['Data;Descrição;Valor;Tipo', ['Cancelamento', 'Devolução', 'Chargeback', 'Contestação', 'Taxa', 'Tarifa', 'Comissão', 'Recebimento', 'Antecipação'].map(kind => `Loja;50,00;${kind} de vendas débito`), [-50, -50, -50, -50, -50, -50, -50, 50, 50]],
  ['Data;Descrição;Valor;Tipo', ['Venda débito estornada', 'Estorno de débito', 'Débito automático - Estorno', 'Estorno de crédito', 'Crédito de estorno', 'Estorno a crédito', 'Débito por estorno', 'Estorno a débito'].map(kind => `Loja;50,00;${kind}`), [-50, 50, 50, -50, 50, 50, -50, -50]],
  // What went out and came back. A fee for that, or what is sent to give it back, went out.
  ['Data;Descrição;Valor;Tipo', ['Devolução de compra', 'Compra cancelada', 'Pix enviado devolvido', 'Transferência enviada estornada', 'Cancelamento de tarifa', 'Reembolso de TED enviada', 'Cashback de compra'].map(kind => `Loja;50,00;${kind}`), Array(7).fill(50)],
  ['Data;Descrição;Valor;Tipo', ['Pix enviado - Devolução de compra', 'Reembolso enviado', 'Tarifa de cancelamento', 'Tarifa devolução de cheque', 'Compra cancelamento seguro'].map(kind => `Loja;50,00;${kind}`), Array(5).fill(-50)],
  ['Data;Descrição;Valor;Tipo', ['Posto;250,00;Venda Nova débito automático', 'Carro;300,00;Revenda débito em conta', 'Loja;5,00;Vendas débito - Tarifa', 'Loja;80,00;Vendas débito - Parcela'], [-250, -300, -5, 80]],
  ['Data;Descrição;Valor;Tp', ['Boleto;250,00;D', 'Data;Descrição;Valor;Tp', 'Venda;300,00;C'], [-250, 300]],
  ['Data;Descrição;Valor;Grupo', ['Boleto;250,00;Despesa', 'Venda;300,00;Receita'], [-250, 300]],
  ['Data;Descrição;Valor;Entrada/Saída', ['Boleto;250,00;Saída'], [-250]],
  ['Data;Descrição;Valor;Tipo', ['Boleto;250,00;D', 'Venda;300,00;C', 'Tarifa;-5,00;D', 'Estorno;-6,00;C'], [-250, 300, -5, 6]],
  // A balance under zero does not tell that the others have signs.
  ['Data;Descrição;Valor;Tipo', ['Saldo anterior;-500,00;', 'Luz;250,00;Débito em conta', 'Venda;300,00;Crédito em conta'], [-250, 300]],
  // Nor does one with a sign take the side from the others.
  ['Data;Descrição;Valor;Tipo', ['Luz;30,00;Débito', 'Venda;300,00;Crédito', 'Tarifa;-5,00;Débito'], [-30, 300, -5]],
  // The letter of the balance is only of the balance, and the way to pay is not a side.
  ['Data;Descrição;Valor;D/C;Saldo;D/C', ['Luz;250,00;D;1.000,00;C', 'Venda;300,00;C;200,00;D'], [-250, 300]],
  ['Data;Descrição;Valor;Saldo;D/C', ['Aluguel;-1.500,00;500,00;D', 'Pix;300,00;200,00;D', 'Venda;900,00;700,00;C'], [-1500, 300, 900]],
  ['Data;Descrição;Valor;Forma de pagamento', ['Venda;300,00;Débito', 'Venda;80,00;Crédito', 'Tarifa;-5,00;Débito'], [300, 80, -5]],
  ['Data;Descrição;Valor;Modalidade', ['Venda;300,00;Débito', 'Venda;80,00;Crédito'], [300, 80]],
  ['Data;Descrição;Valor;Tipo de pagamento', ['Venda;300,00;Débito', 'Venda;80,00;Crédito'], [300, 80]],
  // A day or the end of the number of a card is not the amount of a line without one.
  ['Data;Descrição;Valor;Data Crédito', ['Tarifa isenta;0,00;22/12/2026', 'Venda;300,00;22/12/2026'], [300]],
  ['Data;Descrição;Valor;Cartão de crédito', ['Anuidade;;final 1234', 'Venda;300,00;final 1234'], [300]],
  ['Data;Descrição;Valor;Limite de crédito', ['Anuidade;;5.000,00', 'Venda;300,00;5.000,00'], [300]],
  ['Data;Descrição;Valor;Crédito disponível', ['Tarifa isenta;0,00;5.000,00', 'Venda;300,00;5.000,00'], [300]],
  ['Data;Data Valor;Descrição;Débito;Crédito', ['22/12/2026;Luz;250,00;', '22/12/2026;Venda;;300,00'], [-250, 300]],
  ['Data;Data Valor;Descrição;Valor (R$)', ['22/12/2026;Luz;-250,00', '22/12/2026;Venda;300,00'], [-250, 300]],
  // Only a sign, in a column of its own. Without a +, the - may be the mark of an empty cell.
  ['Data;Descrição;Valor;Sinal', ['Luz;250,00;-', 'Venda;300,00;+'], [-250, 300]],
  ['Data;Descrição;Valor;Sinal', ['Luz;250,00;-'], [-250]],
  ['Data;Descrição;Valor;Documento', ['Venda;300,00;-', 'Venda;80,00;-'], [300, 80]],
  // What reached the account is the net amount. The amount of an accountant is not in the numbers of the accounts.
  ['Data;Descrição;Valor bruto;Taxa;Valor líquido', ['Venda;300,00;9,00;291,00', 'Estorno;-50,00;0,00;-50,00'], [291, -50]],
  ['Data;Histórico;Débito;Crédito;Valor', ['Aluguel;411;111;-1.000,00', 'Venda;111;311;500,00', 'Rateio;411;;-50,00', 'Ajuste;411;111;0,00', 'Nota;411;111;'], [-1000, 500, -50]],
  ['Data;Histórico;Débito;Crédito;Valor Lcto', ['Aluguel;411;111;150,00', 'Venda;111;311;80,00'], [150, 80]],
  ['Data;Histórico;Débito;Crédito;Valor', ['Aluguel;1101;;150,00', 'Venda;;3101;80,00'], [150, 80]],
  ['Data;Histórico;Débito;Crédito;Valor do lançamento (R$)', ['Aluguel;1101;;150,00', 'Venda;;3101;80,00'], [150, 80]],
  ['Data;Histórico;Débito;Crédito;Valor (R$)', ['Aluguel;1.000,00;;1.000,00', 'Venda;;500,00;500,00', 'Luz;80,00;;', 'Ajuste;;;20,00'], [-1000, 500, -80]],
  ['Data;Histórico;Débito;Crédito;Valor da tarifa', ['Aluguel;1.000,00;;7,00', 'Venda;;500,00;8,00'], [-1000, 500]],
  ['Data;Histórico;Débito;Crédito;Valor', ['Aluguel;;;-1.000,00', 'Venda;;;500,00'], [-1000, 500]],
  ['Data;Descrição;Valor líquido;Crédito de cliente', ['Luz;-250,00;9,00', 'Venda;300,00;'], [-250, 300]],
  // Neither how a sale was paid nor the number of an account is of a side.
  ['Data;Descrição;Valor;Cartão de crédito;Cartão de débito', ['Venda;300,00;300,00;', 'Venda;80,00;;80,00'], [300, 80]],
  ['Data;Histórico;Conta débito;Conta crédito;Valor Lcto', ['Aluguel;411;;-1.000,00', 'Venda;;311;500,00'], [-1000, 500]],
  ['Data;Descrição;Valor do saldo (R$);Valor (R$)', ['Luz;1.000,00;-250,00', 'Venda;1.300,00;300,00'], [-250, 300]],
  // Both in one line, what came in and what went out: the balance changes by what is left.
  ['Data;Descrição;Entradas;Saídas;Total', ['Caixa do dia;300,30;50,10;1.250,20', 'Feira;80,00;100,00;1.230,20', 'Troca;10,00;10,00;1.230,20'], [250.2, -20]],
  ['Data;Descrição;Valor crédito;Valor débito', ['Caixa do dia;300,00;50,00', 'Luz;;80,00'], [250, -80]],
];
for (const [header, lines, expected] of sides) {
  // The header comes again on each page.
  const dated = lines.map(line => (header.startsWith('Conta') ? line.replace(';', ';20261220;1;').replace(/^\d/, '1') : line === header ? line : `20/12/2026;${line}`));
  assert.deepEqual(await amounts(table(header, dated)), expected, `${header} ${lines}`);
  checks += 1;
}

// The letters of the older files are the ones of Windows. Taken for others, the headers and the types would not be read.
for (const [encoding, mark] of [['latin1', ''], ['utf8', ''], ['utf8', '\uFEFF']]) {
  const {rows} = await parseStatementFile(table(`${mark}Data;Descrição;Valor;Tipo`, ['20/12/2026;Transferência;250,00;Débito', '20/12/2026;Depósito;10,00;Crédito'], encoding));
  assert.deepEqual(rows.map(({description, type}) => [description, type]), [['Transferência', 'expense'], ['Depósito', 'income']], encoding);
  checks += 1;
}
const old = new File([Buffer.from('CHARSET:1252\n<STMTTRN>\n<DTPOSTED>20261220\n<TRNAMT>-10.00\n<FITID>1\n<MEMO>Tarifa de manutenção\n</STMTTRN>', 'latin1')], 'extrato.ofx');
assert.equal((await parseStatementFile(old)).rows[0].description, 'Tarifa de manutenção');
// A letter that the bank cut in the middle is lost alone. The others of the same file are still the ones of UTF-8.
const cut = Buffer.concat([Buffer.from('Data;Descrição;Valor\n20/12/2026;Transferência José;-250,00\n20/12/2026;SAQUE NO BALC'), Buffer.from([0xC3]), Buffer.from(';-300,00')]);
assert.deepEqual((await parseStatementFile(new File([cut], 'extrato.csv'))).rows.map(({description}) => description), ['Transferência José', `SAQUE NO BALC${LOST_LETTER}`]);

// Many sheets of the banks are a page or a text with the name of a sheet. Read as in English, 05/12 would be May 12.
// In a text, the mark between the columns is the one of the header, whatever is written in the lines.
const [rent, pix] = ['Aluguel, loja 2, centro, dezembro', 'Pix, Ana, Bruno, Caio, loja 1'];
const cells = [['Data', 'Histórico', 'Valor'], ['05/12/2026', 'Água', '-150,00'], ['06/12/2026', rent, '-1.500,00'], ['20/12/2026', pix, '2.345,67']];
const pages = {
  page: `<html><body><table>${cells.map(line => `<tr>${line.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table></body></html>`,
  tabs: cells.map(line => line.join('\t')).join('\n'), semicolons: cells.map(line => line.join(';')).join('\r\n'),
};
const books = Object.entries(pages).flatMap(([name, text]) => ['utf8', 'latin1'].map(code => [`${name} ${code}`, Buffer.from(text, code)]));
// The “Texto Unicode” of the Excel.
books.push(['tabs utf16', Buffer.from(`\uFEFF${pages.tabs}`, 'utf16le')]);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([cells[0], [new Date(2026, 11, 5), 'Água', -150], ['06/12/2026', rent, '-1.500,00'], [new Date(2026, 11, 20), pix, 2345.67]], {cellDates: true}), 'Extrato');
for (const bookType of ['xlsx', 'biff8']) books.push([bookType, Buffer.from(XLSX.write(book, {type: 'array', bookType}))]);
for (const [name, bytes] of books) {
  const {format, rows} = await parseStatementFile(new File([bytes], 'extrato.xls'));
  assert.deepEqual([format, rows.map(({date, description, amount, type}) => [date, description, amount, type])], ['Excel', [['2026-12-05', 'Água', 150, 'expense'], ['2026-12-06', rent, 1500, 'expense'], ['2026-12-20', pix, 2345.67, 'income']]], name);
  checks += 1;
}

/** What was read, as “12-20 -150 Pix”, after how many lines were left out: not read, balances and still to come. */
const told = async (content, name = 'extrato.csv') => {
  const {rows, skipped, balances, upcoming} = await parseStatementFile(new File([content], name));
  return [[skipped, balances, upcoming], ...rows.map(({date, type, amount, description}) => `${date.slice(5)} ${type === 'expense' ? '-' : '+'}${amount} ${description}`)];
};
const workbook = (bookType, ...lines) => {
  const made = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(made, XLSX.utils.aoa_to_sheet(lines), 'Extrato');
  return Buffer.from(XLSX.write(made, {type: 'array', bookType}));
};
const lines = (...all) => all.join('\n');
const sheetOf = (header, line) => new File([lines(header, `20/12/2026;${line}`)], 'extrato.csv');

// A line that only says how much there was is not a movement, in whichever words. With any other word, it is one.
const onlyBalances = [
  'SALDO', 'S A L D O', 'S A L D O  A N T E R I O R', 'Saldo Anterior            ', 'SALDO DO DIA', 'Saldo Diário', 'SALDO TOTAL DISPONÍVEL DIA', 'SALDO TOTAL DISPONÍVEL DI', 'SALDO TOTAL DISPONÃ\u008dVEL DIA', 'SALDO ANT EM 30/11/2026',
  'SALDO ANTERIOR AO PERÍODO SOLICITADO', '(-) SALDO A LIBERAR', 'SALDO FINAL DEVEDOR', 'SDO CTA/APL AUTOMATICAS', 'SALDO BLOQ.ANTERIOR', 'SALDO APLIC AUT MAIS', 'Saldo no final do período', 'Saldo Invest Fácil',
  'SALDO EM C/C', 'Saldo atual (disponível em conta)', 'Saldo da Conta em 23/10/2026', 'Saldo: R$ 10,00', 'SALDO DISPONÍVEL SEM INVESTIMENTOS AUTOMÁTICOS', 'Total', 'Total geral', 'Total de entradas',
  'initial_available_balance', 'Opening balance', 'Closing balance', 'SALDO NA DATA', 'SALDO BLOQUEADO JUDICIALMENTE', 'Saldo bloqueado judicial', 'Saldo bloqueado cautelar', 'Saldo para saque', 'Saldo com limite',
  'Saldo da conta garantida', 'Saldo atualizado', 'Saldo consolidado', 'Saldo em caixa', 'Saldo inicial de caixa', 'Saldo do mês passado', 'Saldo transportado', 'Saldo a transportar', 'Saldo acumulado', 'Saldo banco',
  // With its letters broken on the way: one mark for each letter or two, one for two of them, or the letters of another alphabet.
  'SALDO DI\uFFFDRIO', 'SALDO DISPON\uFFFDVEL', 'SALDO DISPON\uFFFD\uFFFDVEL', 'SALDO APLICA\uFFFD\uFFFDO', 'Saldo aplica\uFFFDo', 'SALDO DIÃ\u0081RIO', 'SALDO DO MÃ\u0160S', 'Saldo do mÃªs', 'SALDO DI?RIO', 'SALDO AT? 30/11', 'SALDO DISPON#VEL', 'SALDO DISPON VEL', 'SALDO DISPONÃ VEL', 'SALDO\u2013DIA',
];
const movements = [
  'PIX SALDO DEVEDOR ANA', 'JUROS SALDO DEVEDOR C/C', 'TRANSF SALDO C/SAL P/CC', 'SALDO DEV.TRANSF.PARA CL', 'Saldo Aplic Aut Resgate', 'SALDO PAGAMENTO COLABORADORES', 'Saldo da obra', 'Saldo parc. 3', 'Saldo Marcia',
  'Encargo sd Vinc', 'Rend Pago Aplic Aut Mais', 'Aplicação automática', 'Total Pass', 'Total Express', 'New Balance', 'Saldo de novembro', 'Saldo transporte', 'Saldo banco horas', 'Bloqueio judicial',
  'Saldo pe\uFFFDas', 'Saldo a\uFFFD\uFFFDo', 'Saldo \uFFFDrea', 'SALDO SAL\uFFFDO', 'Saldo automa\uFFFD\uFFFDo', 'SALDO MA\uFFFD\uFFFD', 'Saldo n\u00c3\u00a3o',
];
for (const [descriptions, areBalances] of [[onlyBalances, true], [movements, false]]) {
  for (const description of descriptions) {
    const expected = [[0, areBalances ? 1 : 0, 0], ...(areBalances ? [] : [`12-20 +500 ${description}`]), '12-20 -1 Pix'];
    assert.deepEqual(await told(lines('Data;Descrição;Valor', `20/12/2026;${description};500,00`, '20/12/2026;Pix;-1,00')), expected, description);
    assert.deepEqual(await told(lines(...[[description, '500.00'], ['Pix', '-1.00']].map(([memo, amount]) => `<STMTTRN>\n<DTPOSTED>20261220\n<TRNAMT>${amount}\n<MEMO>${memo}\n</STMTTRN>`)), 'extrato.ofx'), expected, `OFX ${description}`);
    checks += 2;
  }
}

// How each bank writes its statement, with other names and amounts.
const banks = {
  'Banco do Brasil': [lines('"Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"', '"30/11/2026","Saldo Anterior","","","1.000,00",""', '"20/12/2026","Pix - Enviado","20/12 10:20 ANA","1","-150,00","Saída"',
    '"21/12/2026","Tarifa Pacote de Serviços"," ","2","60,00","Saída"', '"00/00/0000","Saldo do dia","","","790,00",""', '"22/12/2026","Pix - Recebido","22/12 09:00 BRUNO","3","2.500,00","Entrada"', '"31/12/2026","S A L D O","","","3.290,00",""'),
    [0, 3, 0], '12-20 -150 20/12 10:20 ANA', '12-21 -60 Tarifa Pacote de Serviços', '12-22 +2500 22/12 09:00 BRUNO'],
  // The days change more than the months, and one is after the 12th.
  'Banco do Brasil, month first': [lines('"Data","Dependencia Origem","Histórico","Data do Balancete","Número do documento","Valor",', '"11/30/2026","","Saldo Anterior","","0","100.00",', '"12/05/2026","","Tarifa","","1","-45.90",', '"12/06/2026","0001-9","TED","","2","2500.00",'),
    [0, 1, 0], '12-05 -45.9 Tarifa', '12-06 +2500 TED'],
  'Banco do Brasil, company': [workbook('xlsx', ['Extrato Conta Corrente'], ['Agencia 1 Conta corrente 2'], ['Data', 'observacao', 'Data balancete', 'Numero Documento', 'Cod. Historico', 'Historico', 'Valor R$ ', 'Inf.'],
    ['30/11/2026', '', '30/11/2026', '0', '000', 'Saldo Anterior           ', '500,00', 'C'], ['20/12/2026', '', '20/12/2026', '12', '870', 'Transferência recebida', '724,50', 'C'], ['21/12/2026', '', '21/12/2026', '13', '345', 'BB RF Sim SD Diferenciad', '1.020,94', 'D'], ['31/12/2026', '', '31/12/2026', '0', '999', 'S A L D O', '203,56', 'C']),
    [0, 2, 0], '12-20 +724.5 Transferência recebida', '12-21 -1020.94 BB RF Sim SD Diferenciad'],
  // Below a movement comes whose it is, and below the total the ones of the last days, where one of the period may come again, and other balances.
  'Bradesco': [lines('Extrato de: Agência: 1 | Conta: 2 | Entre 01/12/2026 e 24/12/2026;;;;;', 'Data;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$);', '30/11/2026;SALDO ANTERIOR;;;;1.000,00;', '20/12/2026; Pix Enviado;02;;-45,90;954,10;', ';Des: Ana Souza 20/12;;;;;',
    '21/12/2026; Pix Recebido;13;2.000,00;;2.954,10;', ';Rem: Bruno Lima 21/12;;;;;', ';Total;;2.000,00;-45,90;2.954,10;', 'Os dados acima têm como base 24/12/2026 às 18h47 e estão sujeitos a alterações.', 'Últimos Lançamentos', 'Data;Histórico;Docto.;Crédito (R$);Débito (R$);', '20/12/2026;SALDO ANTERIOR;;;;',
    '21/12/2026; Pix Recebido;13;2.000,00;;', ';Rem: Bruno Lima 21/12;;', '21/12/2026; Pix Recebido;14;2.000,00;;', ';Rem: Caio Reis 21/12;;', ';Total;;4.000,00;0,00;', 'Saldos Invest Fácil', 'Data;Histórico;Saldo (R$);', '01/12/2026; Saldo Invest Fácil;1.000,10;'),
    [0, 3, 0], '12-20 -45.9 Pix Enviado • Des: Ana Souza 20/12', '12-21 +2000 Pix Recebido • Rem: Bruno Lima 21/12', '12-21 +2000 Pix Recebido • Rem: Caio Reis 21/12'],
  // Only below that title is an equal line the same movement.
  'Bradesco, new': [lines('Extrato de: Ag: 1 | Conta: 2;;;;;', 'Data;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$)', '20/12/2026;TARIFA;1; ;1,50;98,50', '20/12/2026;TARIFA;1; ;1,50;97,00', ';;;;;', 'Os dados acima tem como base 24/12/2026 às 10:00 e estão sujeitos a alterações.;;;;;', 'Lançamentos periódicos;;;;;',
    'Data;Histórico;Docto.;Crédito (R$);Débito (R$);', '30/12/2026;SEGURO;2; ;90,00;', ';;;;Não há lançamentos disponíveis;;;;', ';;Total;0,00;0,00;0,00;'), [0, 0, 1], '12-20 -1.5 TARIFA', '12-20 -1.5 TARIFA'],
  // The day only in the first of each one, and the others go on from the balance above. The totals do not, whatever is in them.
  'Bradesco, company': [workbook('biff8', ['Bradesco Net Empresa'], ['Data', 'Lançamento', 'Dcto.', 'Crédito (R$)', 'Débito (R$)', 'Saldo (R$)'], ['30/11/2026', 'SALDO ANTERIOR', '', '', '', '1.000,00'], ['20/12/2026', 'TRANSFERENCIA PIX', '1', '', '114,00', '886,00'],
    ['', 'DES: ANA SOUZA 20/12', '', '', '', ''], ['', 'PIX RECEBIDO', '2', '120,00', '', '1.006,00'], ['21/12/2026', 'VISA ELECTRON', '3', '', '42,79', '963,21'], ['', 'TOTAL PASS', '4', '', '-7,00', '956,21'], ['', 'TOTAL EXPRESS', '5', '', '9,00', ''],
    ['', 'Total', '', '120,00', '163,79', '956,21'], ['', 'Total', '', '', '6,21', '950,00']), [1, 1, 0], '12-20 -114 TRANSFERENCIA PIX • DES: ANA SOUZA 20/12', '12-20 +120 PIX RECEBIDO', '12-21 -42.79 VISA ELECTRON', '12-21 -7 TOTAL PASS'],
  // A movement that is called balance, and changes it. The balance comes only after the last one of the day.
  'Bradesco, savings': [lines('Data;Histórico;Docto.;Crédito (R$);Débito (R$);Saldo (R$)', '30/11/2026;SALDO ANTERIOR;;;;100,00', '20/12/2026;SALDO POUPANCA;698;50,00;;150,00', '21/12/2026;Tarifa;738;;5,00;', '21/12/2026;SALDO POUPANCA;739;;20,00;125,00'),
    [0, 1, 0], '12-20 +50 SALDO POUPANCA', '12-21 -5 Tarifa', '12-21 -20 SALDO POUPANCA'],
  'Itaú': [workbook('biff8', ['Logotipo Itaú'], ['Atualização:', '24/12/2026 às 10:20:00'], ['Nome:', 'LOJA'], ['Agência:', '0001'], [], ['Lançamentos'], [], ['data', 'lançamento', 'ag./origem', 'valor (R$)', 'saldos (R$)'], ['lançamentos'], ['30/11/2026', 'SALDO ANTERIOR', '', '', 1000],
    ['20/12/2026', 'PIX TRANSF ANA20/12', '0001', -150, ''], ['20/12/2026', 'SALDO TOTAL DISPONÍVEL DIA', '', '', 850], ['21/12/2026', 'PIX RECEBIDO BRUNO', '', 2500, ''], ['lançamentos futuros'], ['data', 'lançamento', 'ag./origem', 'valor (R$)', 'saldos (R$)'], ['30/12/2026', 'BOLETO', '', -90, '']),
    [0, 2, 1], '12-20 -150 PIX TRANSF ANA20/12', '12-21 +2500 PIX RECEBIDO BRUNO'],
  'Itaú, text': [lines('CLIENTE;LOJA', 'PERÍODO;2026-12-01;2026-12-24', '', '[LANÇAMENTOS RECENTES]', 'DATA;AÇÃO;IMPACTO;DESCRIÇÃO;TIPO;VALOR ASSINADO;SALDO', '2026-12-24;;;SALDO TOTAL DISPONÍVEL DIA;;1.500,00;1.500,00', '2026-12-21;Entrada;SALARIO;PAGTO SALARIO;CONTA_CORRENTE;3.000,00;',
    '2026-12-20;Pagamento de Pix QR Code;PADARIA SOL LTDA;PIX QRS PADARIA SOL20/12;PIX;-42,50;', '2026-12-01;;;SALDO ANTERIOR;;0,00;0,00', '2026-11-30;;;SALDO TOTAL DISPONÍVEL DIA;;200,00;200,00', '', '[LANÇAMENTOS FUTUROS]', 'DATA;AÇÃO;TIPO', '2026-12-30;Entrada;CONTA_CORRENTE', '', '[LIMITES]', 'LIMITE;0,00'),
    [0, 3, 1], '12-21 +3000 PAGTO SALARIO', '12-20 -42.5 PIX QRS PADARIA SOL20/12'],
  'Itaú, without a header': [lines('20/12/2026;RSHOP-LOJA EXEMPL-20/12 ;-31,10', '21/12/2026;REMUNERACAO/SALARIO     ;1000,00'), [0, 0, 0], '12-20 -31.1 RSHOP-LOJA EXEMPL-20/12', '12-21 +1000 REMUNERACAO/SALARIO'],
  'Santander': [workbook('biff8', ['EXTRATO DE CONTA CORRENTE'], ['Agência: 1 Conta: 2'], [], ['Data', '', 'Descrição', 'Docto', 'Situação', 'Crédito (R$)', 'Débito (R$)', 'Saldo (R$)'], ['20/12/2026', '', 'PIX ENVIADO', '0', '', '', -150, 850], ['21/12/2026', '', 'PIX RECEBIDO', '0', '', 2000, '', 2850]),
    [0, 0, 0], '12-20 -150 PIX ENVIADO', '12-21 +2000 PIX RECEBIDO'],
  'Caixa': [lines('"Conta";"Data_Mov";"Nr_Doc";"Historico";"Valor";"Deb_Cred"', '"1";"20261220";"41";"DEP D LOT";"444.61";"C"', '"1";"20261221";"42";"ENVIO TED";"3000.00";"D"', '"1";"20261221";"43";"REM BASICA";"0.00";"C"'), [1, 0, 0], '12-20 +444.61 DEP D LOT', '12-21 -3000 ENVIO TED'],
  // The balance of each day is in the column of the amounts.
  'Sicoob': [workbook('xlsx', ['SICOOB'], ['EXTRATO CONTA CORRENTE'], ['DATA', 'DOCUMENTO', 'HISTÓRICO', 'VALOR'], ['30/11/2026', '', 'SALDO ANTERIOR', '1.000,00C'], ['20/12/2026', 'Pix', 'PIX RECEB.OUTRA IF', '50,00C'], ['', '', 'Recebimento Pix', ''], ['', '', 'ANA SOUZA', ''], ['21/12/2026', '1', 'DEB.CONV.ENERGIA', '90,00D'], ['', '', 'SALDO DO DIA', '960,00C']),
    [0, 2, 0], '12-20 +50 PIX RECEB.OUTRA IF • Recebimento Pix • ANA SOUZA', '12-21 -90 DEB.CONV.ENERGIA'],
  'Sicredi': [workbook('biff8', ['Associado:', 'LOJA'], ['Dados referentes ao período de 01/12/2026 a 24/12/2026'], ['Data', 'Descrição', 'Documento', 'Valor (R$)', 'Saldo (R$)'], ['', 'Saldo Anterior', '', '', 100], ['20/12/2026', 'RECEBIMENTO PIX', 'PIX_CRED', 50.5, 150.5], ['21/12/2026', 'PAGAMENTO BOLETO', '', -20, 130.5], [],
    ['Saldo da Conta em 24/12/2026'], ['Saldo atual (disponível em conta)', '', 130.5], [], ['Lançamentos Futuros (Próximos 30 dias)'], ['Data', 'Descrição', 'Valor (R$)'], ['30/12/2026', 'DÉBITO AUTOMÁTICO', -725.1]), [0, 2, 1], '12-20 +50.5 RECEBIMENTO PIX', '12-21 -20 PAGAMENTO BOLETO'],
  // This one has the name of a text and is a sheet.
  'Sicredi, new': [workbook('xlsx', ['Data', 'Descricao', 'CodTransacao', 'Identificador', 'Tipo', 'Valor', 'Saldo'], [46376, 'DEBITO AUTOMATICO SEGURO', 111, 'id-1', 'DEBITO', -0.37, 0], [46377, 'RECEBIMENTO PIX ANA', 222, 'id-2', 'CREDITO', 100.5, 100.5]), [0, 0, 0], '12-20 -0.37 DEBITO AUTOMATICO SEGURO', '12-21 +100.5 RECEBIMENTO PIX ANA'],
  'Inter': [lines(' Extrato Conta Corrente ', 'Conta ;12345678', 'Período ;01/12/2026 a 24/12/2026', 'Saldo ;2.850,00', '', 'Data Lançamento;Histórico;Descrição;Valor;Saldo', '21/12/2026;Pix recebido;Bruno;2.000,00;2.850,00', '20/12/2026;Pix enviado ;Ana;-1.150,00;850,00'), [0, 0, 0], '12-21 +2000 Bruno', '12-20 -1150 Ana'],
  'C6': [lines('EXTRATO DE CONTA CORRENTE C6 BANK', '', 'Agência: 1 / Conta: 2', 'Extrato gerado em 24/12/2026 - as 18:09:20', '', 'Data Lançamento,Data Contábil,Título,Descrição,Entrada(R$),Saída(R$),Saldo do Dia(R$)', '20/12/2026,21/12/2026,Pix recebido de Ana Souza,aluguel,300.00,0.00,300.00',
    '21/12/2026,21/12/2026,IOF CHEQUE ESPECIAL,,0.00,4.00,296.00', '22/12/2026,22/12/2026,Pix recebido de Loja,Pix recebido de Loja,10.00,0.00,306.00'), [0, 0, 0], '12-20 +300 Pix recebido de Ana Souza • aluguel', '12-21 -4 IOF CHEQUE ESPECIAL', '12-22 +10 Pix recebido de Loja'],
  'BTG': [workbook('biff8', ['', 'Extrato de conta corrente'], ['', 'Conta:', '123456-7'], ['', 'Lançamentos', '', '', '', '', 'Saldo atual:', -10.5], ['', 'Data e hora', 'Categoria', 'Transação', '', '', 'Descrição', '', '', '', 'Valor'], ['', '20/12/2026 09:12', 'Transferência', 'Pix recebido', '', '', 'Ana Souza', '', '', '', 500],
    ['', '20/12/2026 23:59', '', '', '', '', 'Saldo Diário', '', '', '', 500], ['', 'Extrato de conta corrente'], ['', 'Data e hora', 'Categoria', 'Transação', '', '', 'Descrição', '', '', '', 'Valor'], ['', '21/12/2026 00:00', 'Impostos e Tributos', 'IOF limite da conta', '', '', 'BTG Pactual', '', '', '', -0.29]),
    [0, 1, 0], '12-20 +500 Pix recebido • Ana Souza', '12-21 -0.29 IOF limite da conta • BTG Pactual'],
  // The day on which the money moved is the second, and it goes by the first, as the bank does.
  'XP': [lines('Conta XP: 1', 'Saldo total projetado;1.000,00', '', 'Movimentação;Liquidação;Lançamento;Valor;Saldo', '20/12/2026;21/12/2026;Pix enviado;-10,00;90,00', '', 'Lançamentos futuros', 'Movimentação;Liquidação;Lançamento;Valor;Saldo', '30/12/2026;31/12/2026;Resgate;50,00;140,00'), [0, 0, 1], '12-20 -10 Pix enviado'],
  // The fee leaves the balance besides the amount, and has no line of its own.
  'Stone': [lines('Movimentação;Tipo;Valor;Saldo antes;Saldo depois;Tarifa;Data;Situação;Destino;Origem', 'Débito;Transferência;50,00;1.000,00;948,50;1,50;20/12/2026 10:00;Concluída;Ana Souza;Loja', 'Crédito;Vendas;200,00;800,00;1.000,00;Grátis;19/12/2026 09:00;Concluída;Loja;Desconhecido'),
    [0, 0, 0], '12-20 -50 Transferência • Ana Souza', '12-20 -1.5 Tarifa • Transferência • Ana Souza', '12-19 +200 Vendas'],
  'Fee inside the amount': [lines('Data;Descrição;Valor;Tarifa;Saldo antes;Saldo depois', '20/12/2026;Ted;-51,50;1,50;1.000,00;948,50'), [0, 0, 0], '12-20 -51.5 Ted'],
  'Mercado Pago': [lines('INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE', '1.000,00;500,00;-150,00;1.350,00', '', 'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE', '20-12-2026;Pix enviado Ana ;1;-150,00;850,00', '21-12-2026;Rendimentos ;2;500,00;1.350,00'), [0, 0, 0], '12-20 -150 Pix enviado Ana', '12-21 +500 Rendimentos'],
  'Mercado Pago, released money': [lines('DATE,SOURCE_ID,RECORD_TYPE,DESCRIPTION,NET_CREDIT_AMOUNT,NET_DEBIT_AMOUNT,GROSS_AMOUNT,MP_FEE_AMOUNT', '2026-12-20T15:07:53.000-04:00,,initial_available_balance,,900.00,0.00,900.00,0.00', '2026-12-20T15:07:53.000-04:00,1,release,withdrawal,0.00,303.00,-300.00,-3.00',
    '2026-12-21T15:11:12.000-04:00,2,release,payment,225.96,0.00,269.00,-43.04', '2026-12-21T15:11:12.000-04:00,,total,,822.96,0.00,822.96,0.00'), [0, 2, 0], '12-20 -303 withdrawal', '12-21 +225.96 payment'],
  'PicPay': [lines('data,hora,tipo,"origem / destino",valor,"forma de pagamento"', '2026-12-20,18:16,"Pix enviado","MERCADO","\u2212R$ 1.021,57","Com saldo"', '2026-12-19,23:20,"Pix recebido","ANA SOUZA","+R$ 3,00",'), [0, 0, 0], '12-20 -1021.57 Pix enviado • MERCADO', '12-19 +3 Pix recebido • ANA SOUZA'],
  'Cora': [lines('Data,Transação,Tipo Transação,Identificação,Valor', '20/12/2026,Transf Pix enviada,DÉBITO,FORNECEDOR,-10.00', '21/12/2026,Transf Pix recebida,CRÉDITO,CLIENTE,25.00'), [0, 0, 0], '12-20 -10 Transf Pix enviada • FORNECEDOR', '12-21 +25 Transf Pix recebida • CLIENTE'],
  // A sheet made by hand: the total of the month is a line without a day.
  'By hand': [lines('Data;Descrição;Valor;Saldo', '05/11/2026;Aluguel;-1.000,00;4.000,00', '10/11/2026;Luz;-100,00;3.900,00', ';Novembro;-1.100,00;3.900,00', '05/12/2026;Aluguel;-1.000,00;2.900,00'), [1, 0, 0], '11-05 -1000 Aluguel', '11-10 -100 Luz', '12-05 -1000 Aluguel'],
  // Neither a line above that has two names of columns, nor a movement with them in its words, is the one of the names.
  'Names': [lines('Data de emissão;Limite de crédito;', 'Data;Histórico;Detalhes;Valor', '20/12/2026;Crédito em conta;Data base 19/12;150,00', ';SALDO DO DIA;;', '21/12/2026;Luz;;-80,00', ';Total;;'), [0, 0, 0], '12-20 +150 Crédito em conta', '12-21 -80 Luz'],
  // Without a description, what the movement is: not its day, nor a column that has only the side, nor a balance.
  'Kind': [lines('Data do lançamento;Operação;Tipo;Loja;Valor', '20/12/2026;Débito;Pix enviado;1;10,00', '21/12/2026;Crédito;Venda;1;30,00', '21/12/2026;Crédito;Saldo do dia;1;20,00'), [0, 1, 0], '12-20 -10 Pix enviado', '12-21 +30 Venda'],
  'Kind of a balance': [lines('Data;Tipo;Descrição;Valor', '20/12/2026;Saldo do dia;Conta 123;500,00', '20/12/2026;Pix;Ana;-10,00'), [0, 1, 0], '12-20 -10 Ana'],
  // In the middle of a text, the quotes are of the text.
  // These name the amount or the description in another way, and some files lost the letters with an accent before they came.
  'Santander, by month': [lines('Data;Descrição;Nº Documento;Movimento (R$);Saldo (R$)', '20/12/2026;PIX RECEBIDO;1;500,00;1.500,00', '21/12/2026;TARIFA;2;86,10-;1.413,90'), [0, 0, 0], '12-20 +500 PIX RECEBIDO', '12-21 -86.1 TARIFA'],
  'Unicred': [lines('Data;Nº DOC;Histórico;Lançamentos (R$);Saldo (R$)', '20/12/2026;1;CRED PIX;500,00;1.500,00', '21/12/2026;2;DEB PIX;-200,00;1.300,00'), [0, 0, 0], '12-20 +500 CRED PIX', '12-21 -200 DEB PIX'],
  'Asaas': [lines('Data;Movimentações;Valor', '20/12/2026;Pagamento de conta;-R$ 100,00', '21/12/2026;Cobrança recebida;R$ 500,00'), [0, 0, 0], '12-20 -100 Pagamento de conta', '12-21 +500 Cobrança recebida'],
  'Banco do Brasil, lost letters': [lines(`"Data","Dependencia Origem","Hist${LOST_LETTER}rico","Data do Balancete","N${LOST_LETTER}mero do documento","Valor",`, '"11/30/2026","","Saldo Anterior","","0","100.00",', `"12/20/2026","1-9","Compra com Cart${LOST_LETTER}o","","1","-15.64",`),
    [0, 1, 0], `12-20 -15.64 Compra com Cart${LOST_LETTER}o`],
  'Bradesco, lost letters': [lines('Data;Descrição;Valor', '20/12/2026;Pix;-1,00', `${LOST_LETTER}ltimos\u00a0Lan${LOST_LETTER}amentos`, 'Data;Descrição;Valor', '20/12/2026;Pix;-1,00', '21/12/2026;Luz;-2,00'), [0, 0, 0], '12-20 -1 Pix', '12-21 -2 Luz'],
  'Itaú, lost letters': [lines(`Data;Lan${LOST_LETTER}amento;Valor (R$)`, '20/12/2026;Pix;-1,00'), [0, 0, 0], '12-20 -1 Pix'],
  // Only of the other one is it nothing to say.
  'Unknown': [lines('Data;Descrição;Valor', '20/12/2026;Desconhecido;-12,00'), [0, 0, 0], '12-20 -12 Desconhecido'],
  'Quotes': [lines('Data;Descrição;Valor', '20/12/2026;TV 32" SALA;-100,00', '21/12/2026;Loja "Bela" Ltda;-50,00', '22/12/2026;"Rosa ""A"" Flores";-30,00', '23/12/2026; "Uva" ;-5,00'), [0, 0, 0], '12-20 -100 TV 32" SALA', '12-21 -50 Loja "Bela" Ltda', '12-22 -30 Rosa "A" Flores', '12-23 -5 Uva'],
};
for (const [bank, [content, ...expected]] of Object.entries(banks)) {
  assert.deepEqual(await told(content), expected, bank);
  checks += 1;
}
// What is below one of these titles has not happened. With a day, the same words are of a movement.
for (const title of ['Lançamentos futuros', 'LANÇAMENTOS FUTUROS (Próximos 30 dias)', '[LANÇAMENTOS FUTUROS]', 'Saídas futuras', 'Débitos agendados', 'Pagamentos previstos', 'Lan\uFFFDamentos peri\uFFFDdicos', 'Sa\uFFFDdas futuras', 'D\uFFFDbitos agendados']) {
  assert.deepEqual(await told(lines('Data;Descrição;Valor', `20/12/2026;${title};-1,00`, title, 'Data;Descrição;Valor', '30/12/2026;Luz;-90,00')), [[0, 0, 1], `12-20 -1 ${title}`]);
  checks += 1;
}
// Above the names of the columns, it only says how much there is of them.
assert.deepEqual(await told(lines('Saldo em conta;10,00;', 'Lançamentos futuros;0,00;', 'Data;Descrição;Valor', '20/12/2026;Luz;-90,00')), [[0, 0, 0], '12-20 -90 Luz']);
// In the OFX a balance may have no day, or only a mark in the place of its amount, and its name may be in either of the two.
const blocks = [['20261220', '-10.00', 'Tarifa', ''], ['', '500.00', 'Saldo do dia', ' '], ['20261221', '            .  ', '', 'SALDO DIA'], ['20261222', '300.00', 'Pix - Recebido', '22/12 09:00 ANA'], ['20261223', '', 'Pix', '']];
assert.deepEqual(await told(blocks.map(([date, amount, name, memo]) => `<STMTTRN><DTPOSTED>${date}</DTPOSTED><TRNAMT>${amount}</TRNAMT><FITID></FITID><NAME>${name}</NAME><MEMO>${memo}</MEMO></STMTTRN>`).join('\n'), 'extrato.ofx'),
  [[1, 2, 0], '12-20 -10 Tarifa', '12-22 +300 Pix - Recebido • 22/12 09:00 ANA']);
// Some sheets say that they have only one cell.
const zip = XLSX.CFB.read(workbook('xlsx', ['Data', 'Descrição', 'Valor'], ['20/12/2026', 'Pix', -150]), {type: 'buffer'});
const [page] = zip.FileIndex.filter(({name}) => name === 'sheet1.xml');
page.content = Buffer.from(Buffer.from(page.content).toString().replace(/<dimension ref="[^"]+"/, '<dimension ref="A1:A1"'));
assert.ok(Buffer.from(page.content).includes('<dimension ref="A1:A1"/>'));
assert.deepEqual(await told(XLSX.CFB.write(zip, {type: 'buffer', fileType: 'zip'}), 'extrato.xlsx'), [[0, 0, 0], '12-20 -150 Pix']);

// The movements may be in any of the sheets, or of the tables of a page, and the first one that can be read is the one.
const many = XLSX.utils.book_new();
for (const [name, ...rows] of [['Cliente', ['Nome', 'Conta'], ['LOJA', '1']], ['Resumo', ['Data', 'Descrição', 'Valor'], ['20/12/2026', 'SALDO ANTERIOR', 100]], ['Extrato', ['Data', 'Descrição', 'Valor'], ['20/12/2026', 'Pix', -150]]]) {
  XLSX.utils.book_append_sheet(many, XLSX.utils.aoa_to_sheet(rows), name);
}
const inSheets = ['xlsx', 'biff8'].map(bookType => Buffer.from(XLSX.write(many, {type: 'array', bookType})));
const inTables = '<table><tr><td>Nome</td><td>Conta</td></tr><tr><td>LOJA</td><td>1</td></tr></table><table><tr><td>Data</td><td>Descrição</td><td>Valor</td></tr><tr><td>20/12/2026</td><td>Pix</td><td>-150,00</td></tr></table>';
for (const content of [...inSheets, inTables]) {
  assert.deepEqual(await told(content, 'extrato.xls'), [[0, 0, 0], '12-20 -150 Pix']);
  checks += 1;
}
// The one that has only what has not happened yet, by its title or by the name of the sheet, is not taken for the statement.
const asPage = (...tables) => tables.map(rows => `<table>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`).join('');
const asBook = sheets => {
  const made = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(made, XLSX.utils.aoa_to_sheet(rows), name);
  return Buffer.from(XLSX.write(made, {type: 'array', bookType: 'xlsx'}));
};
const asText = (...tables) => lines(...tables.flat().map(row => row.join(';')));
const [title, names] = [['Lançamentos futuros'], ['Data', 'Descrição', 'Valor']];
const [quiet, busy, future] = [['20/12/2026', 'SALDO ANTERIOR', '100,00'], ['21/12/2026', 'Pix', '-1,00'], ['30/12/2026', 'Luz', '-90,00']].map(row => [names, row]);
const [noMovement, onlyFuture] = [/^Error: Este arquivo só tem linhas de saldo, sem nenhum movimento\.$/, /^Error: Este arquivo só tem lançamentos futuros, sem nenhum movimento\.$/];
for (const [content, expected] of [
  [asPage(quiet, [title, ...future]), noMovement], [asPage(quiet, [['Lançamentos Futuros (Próximos 30 dias)'], ...future]), noMovement], [asBook({Extrato: quiet, Outra: [['Lançamentos\u00a0futuros'], ...future]}), noMovement], [asBook({Extrato: quiet, Outra: [title, ['', ''], ...future]}), noMovement], [asBook({Extrato: quiet, 'Lançamentos futuros': [['Conta 1'], ...future]}), noMovement],
  [asBook({'Lançamentos futuros': future, Extrato: busy}), [[0, 0, 0], '12-21 -1 Pix']], [asBook({'Lançamentos futuros': future}), onlyFuture],
  [asText([title], future), onlyFuture], [asText([title], future, [['Saídas futuras'], names, ['Não há']]), onlyFuture], [asText([title], future, [['Lançamentos']], busy), [[0, 0, 0], '12-21 -1 Pix']], [asText([title, names, ['Lançamentos']], busy), [[0, 0, 0], '12-21 -1 Pix']],
  [asText([title], future, [['Lançamentos']], [[...names, 'Saldo'], ['20/12/2026', 'SALDO ANTERIOR', '', '100,00']]), noMovement],
  // The first sheet may be empty.
  [asPage([], [title, ...future]), onlyFuture], [asBook({Capa: [], 'Lançamentos futuros': future}), onlyFuture], [asPage([], [['Nome', 'Telefone'], ['Ana', '1234']]), /identificar automaticamente Data, Descrição e Valor/],
  // Above the statement, one that says something else is only a summary.
  [asText([['Lançamentos futuros: não há']], busy), [[0, 0, 0], '12-21 -1 Pix']], [asText([title, ['0,00']], busy), [[0, 0, 0], '12-21 -1 Pix']], [asText([[...title, '500,00']], busy), [[0, 0, 0], '12-21 -1 Pix']],
]) {
  const reading = told(content, typeof content === 'string' && !content.startsWith('<') ? 'extrato.csv' : 'extrato.xls');
  if (expected instanceof RegExp) await assert.rejects(reading, expected);
  else assert.deepEqual(await reading, expected);
  checks += 1;
}
// Banco do Brasil writes its balances in the OFX too, and a month may have only them.
const [oneBalance, unread] = ['20261220', ''].map((date, index) => `<STMTTRN><DTPOSTED>${date}</DTPOSTED><TRNAMT>${index ? '' : '100.00'}</TRNAMT><MEMO>${index ? 'Pix' : 'Saldo Anterior'}</MEMO></STMTTRN>`);
for (const [content, reason] of [[oneBalance, noMovement], [oneBalance + unread, /não contém movimentações bancárias válidas/], ['<OFX></OFX>', /não contém movimentações bancárias válidas/]]) {
  await assert.rejects(told(content, 'extrato.ofx'), reason);
  checks += 1;
}

// What is not the statement of an account is refused, and says why. In the bill of a card, a purchase would be money that came in.
const locked = XLSX.CFB.utils.cfb_new();
for (const name of ['EncryptedPackage', 'EncryptionInfo']) XLSX.CFB.utils.cfb_add(locked, `/${name}`, Buffer.alloc(64, 1));
const [bill, unknown] = [/fatura de um cartão.*Cartões/, /identificar automaticamente Data, Descrição e Valor/];
const refused = [
  [lines('date,title,amount', '2026-12-20,Padaria,10.00', '2026-12-21,Pagamento recebido,-50.00'), bill],
  [lines('date,category,title,amount', '2026-12-20,casa,Padaria,10.00'), bill],
  [lines('Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)', '20/12/2026;ANA;1111;Varejo;LOJA;1/3;0;0;300.00'), bill],
  [lines('Data;Estabelecimento;Portador;Valor;Parcela', '20/12/2026;LOJA;ANA;R$ 300,00;1 de 3', '21/12/2026;Pagamento de fatura;ANA;R$ -50,00;-'), bill],
  [lines('Data,Lançamento,Categoria,Tipo,Valor', '20/12/2026,LOJA,COMPRAS,Compra à vista,"R$ 10,00"', '20/12/2026,LOJA,COMPRAS,Parcela 1/3,"R$ 20,00"', '21/12/2026,PAGAMENTO,OUTROS,Pagamento,"-R$ 30,00"'), bill],
  [lines('Data;Descrição;Valor;Saldo', '20/12/2026;SALDO ANTERIOR;;10,00'), /só tem linhas de saldo, sem nenhum movimento/],
  // In a quiet month the names come again below the title, before any movement.
  [lines('Conta;1', 'Data;Descrição;Valor;Saldo', '20/12/2026;SALDO ANTERIOR;;10,00', 'Lançamentos futuros', 'Data;Descrição;Valor;Saldo', '30/12/2026;Luz;-90,00;'), /só tem linhas de saldo e lançamentos futuros, sem nenhum movimento/],
  ...['Lançamentos futuros (próximos 30 dias)', 'Lançamentos futuros;;-90,00'].map(title => [lines('Data;Descrição;Valor', title, 'Data;Descrição;Valor', '30/12/2026;Luz;-90,00'), /só tem lançamentos futuros, sem nenhum movimento/]),
  // One that could not be read may be a movement.
  [lines('Data;Descrição;Valor', '20/12/2026;SALDO ANTERIOR;10,00', '31/11/2026;Pix;150,00'), /Nenhum lançamento válido/],
  ['', /está vazio/], ['\uFEFF \n', /está vazio/],
  [lines('Data;Descrição;Valor', '20/12/2026;Pix;a combinar'), /Nenhum lançamento válido/],
  [lines('Nome;Telefone', 'Ana;1234'), unknown],
  [lines('Data;Descrição', '20/12/2026;Pix'), unknown],
  [XLSX.CFB.write(locked, {type: 'buffer'}), /Se ela tiver senha, salve uma cópia sem senha/],
];
for (const [content, reason] of refused) {
  await assert.rejects(told(content), reason);
  checks += 1;
}
const inUse = Object.assign(new File([''], 'extrato.csv'), {arrayBuffer: () => Promise.reject(new Error('The requested file could not be read'))});
await assert.rejects(parseStatementFile(inUse), /^Error: Não foi possível abrir este arquivo\. Se ele estiver aberto/);
// With a side in its lines, the statement of a card that belongs to an account is one of them.
const holders = lines('Data;Descrição;Portador;Valor;Tipo', '20/12/2026;Loja;ANA;300,00;Débito', '21/12/2026;Recarga;ANA;500,00;Crédito', '22/12/2026;Estorno;ANA;20,00;Crédito');
assert.deepEqual(await told(holders), [[0, 0, 0], '12-20 -300 Loja', '12-21 +500 Recarga', '12-22 +20 Estorno']);

// How many lines do not tell what came in from what went out.
for (const [header, line, sideless] of [
  ['Data;Descrição;Valor', 'Venda;300,00', 1], ['Data;Descrição;Valor', 'Venda;+300,00', 0], ['Data;Descrição;Valor', 'Luz;-300,00', 0], ['Data;Descrição;Valor;D/C', 'Venda;300,00;C', 0], ['Data;Descrição;Valor;Sinal', 'Venda;300,00;+', 0],
  ['Data;Descrição;Crédito;Débito', 'Venda;300,00;', 0], ['Data;Descrição;Crédito;Débito', 'Luz;;300,00', 0], ['Data;Descrição;Valor;Tipo', 'Luz;300,00;Pagamento', 1], ['Data;Descrição;Valor;Tipo', 'Luz;300,00;Débito em conta', 0],
  ['Data;Descrição;Valor', 'Luz;-300,00\n20/12/2026;Venda;80,00', 0], ['Data;Descrição;Valor;Tipo', 'Ana;500,00;Pix recebido\n20/12/2026;Luz;120,00;Pagamento de conta\n20/12/2026;Saldo do dia;9,00;', 1],
]) {
  assert.equal((await parseStatementFile(sheetOf(header, line))).sideless, sideless, `${header} ${line}`);
  checks += 1;
}

// The place of a line in the file is in what is saved of it: the ones that stay out still count, and what is above the names does not.
const places = ['Conta;1;2', 'Data;Descrição;Valor', '20/12/2026;SALDO ANTERIOR;500,00', '20/12/2026;Pix;-1,00', '', 'Data;Descrição;Valor', '20/12/2026;Tarifa;a combinar', '20/12/2026;Luz;-2,00'];
for (const from of [0, 1]) {
  const {rows} = await parseStatementFile(new File([places.slice(from).join('\n')], 'extrato.csv'));
  assert.deepEqual(rows.map(({id}) => id), ['tabular-1-2026-12-20-1', 'tabular-4-2026-12-20-2']);
}

const repeated = await parseStatementFile(new File([10, 20, 20].map(amount => `<STMTTRN>\n<DTPOSTED>20261220\n<TRNAMT>-${amount}.00\n<FITID>0\n<MEMO>Tarifa\n</STMTTRN>\n`), 'extrato.ofx'));
assert.deepEqual([new Set(repeated.rows.map(({id}) => id)).size, repeated.rows.map(({sourceId}) => sourceId)], [3, ['0', '0', '0']]);

// Which line of a file is one that is already reconciled. The ones with \u2713 are; the others get a reference that no other has.
const line = (sourceId, description, amount, date = '2026-12-24', type = 'expense') => ({sourceId, description, amount, date, type});
const inFile = (...lines) => lines.map(({sourceId, ...item}, index) => ({...item, id: `tabular-${index}-${item.date}-${item.amount}`, sourceId}));
const saved = new Map();
const reconcile = rows => {
  const references = statementReferences(rows, saved);
  assert.equal(new Set(references).size, rows.length);
  return rows.map((row, index) => {
    const known = saved.has(references[index]);
    if (!known) saved.set(references[index], {statement_date: row.date, statement_description: row.description, statement_amount: String(row.amount), statement_type: row.type});
    return known ? '\u2713' : 'new';
  });
};
const [ana, bruno, light] = [line(undefined, 'Pix Ana', 100), line(undefined, 'Pix Bruno', 100), line(undefined, 'Luz', 150, '2026-12-23')];
const files = [
  // The place of a line in a sheet is of another one in the next, with the newest on top.
  [inFile(ana, light), ['new', 'new']], [inFile(ana, light), ['\u2713', '\u2713']], [inFile(bruno, line(undefined, 'Pix Caio', 100), light), ['new', 'new', 'new']], [inFile(bruno), ['\u2713']],
  // The number of a contract is the same every month, and a fee of the same amount may come every day.
  [inFile(line('123', 'Prestação', 900, '2026-11-24')), ['new']], [inFile(line('123', 'Prestação', 900)), ['new']], [inFile(line('123', 'Prestação', 900, '2026-11-24')), ['\u2713']], [inFile(line('123', 'Prestação', 900)), ['\u2713']],
  // One number for many: each one is itself, in whichever order they come.
  [inFile(line('0', 'Tarifa', 5), line('0', 'Saque', 5)), ['new', 'new']], [inFile(line('0', 'Saque', 5), line('0', 'Tarifa', 5), line('0', 'Tarifa', 5)), ['\u2713', '\u2713', 'new']],
  [inFile(line('55', 'Juros', 5), line('55', 'Multa', 5)), ['new', 'new']], [inFile(line('55', 'Taxa', 5)), ['new']],
  [inFile(line('66', 'Juros', 5)), ['new']], [inFile(line('66', 'Taxa', 5), line('66', 'Juros', 5)), ['new', '\u2713']], [inFile(line('000', 'Taxa', 7)), ['new']], [inFile(line('000', 'IOF', 7)), ['new']],
  // With a number of its own, the bank may change the text. In the Open Finance, the amount too.
  [inFile(line('77', 'Compra', 30)), ['new']], [inFile(line('77', 'Compra Posto', 30)), ['\u2713']], [inFile(line('77', 'Compra', 40)), ['new']],
  [inFile(line('pluggy:a:1', 'Posto', 150)), ['new']], [inFile(line('pluggy:a:1', 'Posto', 162.35, '2026-12-22')), ['\u2713']],
];
for (const [rows, expected] of files) {
  assert.deepEqual(reconcile(rows), expected, JSON.stringify(rows.map(({sourceId, description, date}) => [sourceId, description, date])));
  checks += 1;
}
// Read when the letters of the older banks were lost, it is still the same line.
const [right, broken, other] = ['Manutenção José\u00a0Luís', new TextDecoder().decode(Buffer.from('Manutenção José\u00a0Luís', 'latin1')), 'Manutenção João Luís'].map(description => line(undefined, description, 100));
saved.clear();
saved.set('tabular-0-2026-12-24-100', {statement_date: '2026-12-24', statement_description: broken.description, statement_amount: 100, statement_type: 'expense'});
assert.deepEqual([broken.description.includes(LOST_LETTER), reconcile(inFile(right)), reconcile(inFile(other))], [true, ['\u2713'], ['new']]);
assert.ok(savedSignatures(right)[0].includes(statementRowSignature(broken)));
// Up to the version 1.0.49 only one of the texts of a line was saved. The others of the same day and amount are not it.
for (const [text, now, known] of [['Pix recebido', 'Pix recebido • Rem: Ana', true], ['TRANSF ENVIADA PIX', 'Pix para Ana • TRANSF ENVIADA PIX', true], [`Cobran${LOST_LETTER}a`, 'Cobrança • Ana', true], ['Pix', 'Pix recebido • Ana', false], ['Pix recebido • Ana', 'Pix recebido', false]]) {
  saved.clear();
  saved.set('tabular-0-2026-12-24-100', {statement_date: '2026-12-24', statement_description: text, statement_amount: 100, statement_type: 'expense'});
  assert.deepEqual(reconcile(inFile(line(undefined, now, 100))), [known ? '\u2713' : 'new'], `${text} / ${now}`);
  checks += 1;
}
// One saved line is of one line only: first of the one that says all of it, and of none when more of them may be it than were saved.
for (const [number, kept, now, expected] of [
  ['tabular', 1, ['Ana • Pix recebido', 'Pix recebido'], ['new', 'new']], ['tabular', 1, ['Ana • Pix recebido', 'Bruno • Pix recebido'], ['new', 'new']],
  ['tabular', 2, ['Ana • Pix recebido', 'Bruno • Pix recebido'], ['\u2713', '\u2713']], ['tabular', 3, ['Ana • Pix recebido', 'Pix recebido', 'Pix recebido'], ['\u2713', '\u2713', '\u2713']],
  // From one OFX to another the text is the same.
  ['000', 1, ['Pix recebido • Ana', 'Pix recebido'], ['new', '\u2713']], ['000', 1, ['Pix recebido • Ana'], ['new']],
]) {
  saved.clear();
  for (let index = 0; index < kept; index += 1) saved.set(number === 'tabular' ? `tabular-${index}-2026-12-24-100` : number, {statement_date: '2026-12-24', statement_description: 'Pix recebido', statement_amount: 100, statement_type: 'expense'});
  assert.deepEqual(reconcile(inFile(...now.map(text => line(number === 'tabular' ? undefined : number, text, 100)))), expected, `${kept} ${now}`);
  checks += 1;
}
assert.equal(statementRowSignature(right), statementRowSignature({...right, description: 'MANUTENCAO  JOSE LUIS '}));

// Which new line may be one that is already reconciled. What comes from a sheet or from the Open Finance may have only one of the texts, and what comes from an OFX has all of them.
for (const [reference, text, sourceId, now, expected] of [
  ['tabular-3-2026-12-24-100', 'Pix recebido', undefined, 'Pix recebido • Ana', true], ['tabular-3-2026-12-24-100', 'Pix recebido', 'N2', 'Pix recebido • Ana', true], ['N1', 'Pix recebido', undefined, 'Pix recebido • Ana', true],
  ['pluggy:a:1', 'Pix recebido', 'N2', 'Pix recebido • Ana', true], ['N1', 'Pix recebido', 'N2', 'Pix recebido • Ana', false], ['N1', 'Pix recebido • Ana', 'N2', 'Pix recebido • Ana', true], ['tabular-3-2026-12-24-100', 'Pix enviado', undefined, 'Pix recebido • Ana', false],
]) {
  const [row] = inFile(line(sourceId, now, 100));
  const record = {transaction_id: 'one', statement_reference: reference, statement_date: '2026-12-24', statement_description: text, statement_amount: 100, statement_type: 'expense'};
  assert.equal(detectPotentialDuplicate(row, sourceId ?? row.id, [record]), expected, `${reference} ${text} / ${sourceId} ${now}`);
  checks += 1;
}

// A day that no calendar has leaves its line out. The others go in, and it is counted.
const {rows, skipped} = await parseStatementFile(sheet('05/01/2027;Pix;10,00', '30/02/2026;Pix;20,00', '12/25/2026;Pix;30,00', '2026-12-20;Pix;40,00', '1/2/27;Pix;50,00', '29/02/2027;Pix;60,00'));
assert.deepEqual([rows.map(({date, amount}) => [date, amount]), skipped], [[['2027-01-05', 10], ['2026-12-20', 40], ['2027-02-01', 50]], 3]);

// One that does not exist is of its line only: neither the month of the others nor the day of the line above changes.
for (const [content, expected] of [
  [lines('Data;Descrição;Valor', '05/12/2026;Aluguel;-10,00', '06/12/2026;Luz;-20,00', '07/12/2026;Pix;30,00', '08/13/2026;Água;-5,00'), [[1, 0, 0], '12-05 -10 Aluguel', '12-06 -20 Luz', '12-07 +30 Pix']],
  [lines('Data;Descrição;Valor;Saldo', '20/12/2026;Pix;10,00;110,00', '32/12/2026;Luz;-5,00;105,00'), [[1, 0, 0], '12-20 +10 Pix']],
]) {
  assert.deepEqual(await told(content), expected);
  checks += 1;
}
// A line with what is left of a damaged file does not hold the others.
assert.deepEqual((await told(lines('Data;Descrição;Valor', `20/12/2026;SALDO ${`d${LOST_LETTER}`.repeat(5000)};-1,00`, '20/12/2026;Pix;-1,00'))).at(-1), '12-20 -1 Pix');

// A day in other words is that day, and what is not a day is left out: the browser would take 05/03 for May of 2001.
const read = async text => (await parseStatementFile(sheet(`"${text}";Pix;1,00`, '01/12/2026;Pix;2,00'))).rows.filter(({amount}) => amount === 1).map(({date}) => date)[0] ?? null;
const local = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return new Date(date.getTime() - date.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const short = date => `${date.slice(8)}/${date.slice(5, 7)}`;
// The year before one with February 29 has none.
const yearBefore = date => (date.endsWith('-02-29') ? null : `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`);
const days = {
  '05/12/2026 10:20:30': '2026-12-05', '2026-12-05T03:00:00Z': '2026-12-05', '20261205': '2026-12-05', '5.12.2026': '2026-12-05', '31/12/99': '1999-12-31',
  '05/mar/2026': '2026-03-05', '05 ago 2026': '2026-08-05', '24-Dec-2026': '2026-12-24', '24 de dezembro de 2026': '2026-12-24', 'Dec 24, 2026': '2026-12-24', 'Thu Dec 24 2026': '2026-12-24',
  // Without the year, it is the last one that came: this year, or the one before.
  [short(local(0))]: local(0), [`${short(local(-1))} 14:30`]: local(-1), [`${short(local(-1))} 10h20`]: local(-1), [`${short(local(-1))} 20:26`]: local(-1), [short(local(1))]: yearBefore(local(1)),
  '05/12/2026.': '2026-12-05', '05/12/2026-10:20': '2026-12-05', '05/12/26-10:20': '2026-12-05', '05/12-10:20': null, '05/12-10h20': null, 'Sat, 05 Dec 2026': '2026-12-05', '5 de dez. de 2026': '2026-12-05', '05/dez./2026': '2026-12-05',
  '05/12/26 10:20': '2026-12-05', '05/12 2025': '2025-12-05', '05-12/2025': '2025-12-05', '5 dez 25': '2025-12-05',
  '05/13': null, '05/2026': null, '05/12/226': null, '5': null, 'Saldo': null, 'Saldo em 05/12/2026': null, 'Total 2026': null, '30 dias': null,
};
for (const names of ['jan fev mar abr mai jun jul ago set out nov dez', 'jan feb mar apr may jun jul aug sep oct nov dec']) {
  names.split(' ').forEach((name, index) => { days[`5 ${name} 2025`] = `2025-${String(index + 1).padStart(2, '0')}-05`; });
}
for (const [text, date] of Object.entries(days)) {
  assert.equal(await read(text), date, text);
  checks += 1;
}
// Of which bank it is comes along, when the file says so.
const movement = '<STMTTRN>\n<DTPOSTED>20261220\n<TRNAMT>-1.00\n<MEMO>Pix\n</STMTTRN>';
const nubank = new File(['Data,Valor,Identificador,Descrição\n20/12/2026,-1.00,a1,Pix'], 'novembro.csv');
const read4 = await Promise.all([new File([`<BANKACCTFROM><BANKID>0341<ACCTID>1</BANKACCTFROM>${movement}`], 'a.ofx'), nubank, new File([movement], 'a.ofx'), sheet('20/12/2026;Pix;1,00')].map(parseStatementFile));
assert.deepEqual(read4.map(({bank}) => bank?.of), ['do Itaú', 'do Nubank', undefined, undefined]);
console.log(JSON.stringify({scenarios: 18, checks: checks + 18, passed: true}));
