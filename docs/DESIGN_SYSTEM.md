# Valora: sistema visual em vigor

Referência para criar e alterar telas. Os documentos `DESIGN_SYSTEM_PHASE1.md` e
`DESIGN_SYSTEM_PHASE2.md` registram como se chegou aqui; onde divergirem, vale
este.

O ponto de partida são as Apple HIG (clareza, hierarquia, deferência ao
conteúdo, feedback) e as heurísticas de Nielsen, com as expectativas de quem usa
Windows. Nenhuma regra financeira, chamada ao Supabase, RPC, migration ou
permissão faz parte desta camada.

## Princípios

1. **Uma resposta por tela.** Cada tela tem um número ou uma lista que importa
   mais. Ele aparece primeiro e maior; o resto apoia.
2. **Agrupar por superfície, não por cartão.** Métricas relacionadas dividem uma
   faixa; itens de uma lista são linhas separadas por um fio, não caixas.
3. **Uma ação principal por tela.** Verde sólido só nela. As demais são
   secundárias (borda) ou discretas (texto).
4. **Cor confirma, não informa sozinha.** Todo estado tem palavra, e quase sempre
   símbolo: "Atenção", "Estourado", seta de entrada ou saída, sinal + ou −.
5. **Só o que flutua tem sombra de verdade.** Barra do topo, janelas, calendários
   e listas suspensas passam na frente da página. O que se lê e compara (painéis,
   tabelas, valores, campos) fica apoiado no fundo. Toda superfície é sólida.
6. **Só afirmar o que há dados para afirmar.** Sem lançamentos, metas ou
   orçamentos, a tela não diz que está tudo em ordem: diz por onde começar. Também
   não diz enquanto uma leitura não chegou, nem quando ela falhou.

## Onde fica cada coisa

| Arquivo | Papel |
| --- | --- |
| `src/styles.css` | base: reset, utilitários, valores monetários |
| `src/styles/design-system.css` | tokens, foco, botões, campos, mensagens, estados, o que flutua, diálogos, movimento |
| `src/styles/navigation.css` | estrutura da janela, menu lateral, menu da empresa, busca Ctrl+K, ajuda |
| `src/styles/refinement.css` | Conexões bancárias e Conciliação bancária |
| `src/styles/system.css` | padrões de tela: painéis, faixa de métricas, tabelas, filtros, formulários, medidores, gráficos |
| `src/styles/screens.css` | composição de telas específicas, Valora IA e telas de entrada |
| `src/components/ui/` | os mesmos padrões como componentes React |
| `src/lib/dates.ts` | dias no calendário de quem usa |
| `src/lib/readRows.ts` | leitura de listas longas até o fim |
| `src/lib/cashProjection.ts` | saldo do caixa dia a dia: a mesma conta no Início e nos Relatórios |
| `src/lib/alerts.ts` | alertas da empresa e quais deles pedem atenção |
| `src/components/financialStatus.ts` | o que a faixa do Início diz, e em que ordem |

As folhas de estilo carregam na ordem da tabela. Uma tela posiciona essas peças;
não redefine a aparência delas.

## Tokens

- **Texto (px):** 12 micro (atalhos, contadores, eixos) · 13 pequeno (rótulos,
  apoio, cabeçalho de tabela) · 14 corpo · 16 destaque · 17 título de painel ·
  24 métrica · 28 título da tela · 36 o número principal. A partir de 2400 px de
  largura, tudo sobe um degrau.
- **Pesos:** 400 leitura, 500 ênfase, 600 títulos, valores e ações. Não há caixa
  alta aplicada por CSS.
- **Espaço (px):** 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48.
- **Alturas (px):** 40 para botões, 44 para campos, 52 para linhas de tabela, 60
  para a barra do topo (`--valora-bar`).
- **Cantos (px):** 4 · 10 campos · 12 · 16 painéis e listas · 20 menu lateral,
  calendários e janelas · 28 barra de salvar, que cresce com um aviso · pílula para
  botões e barra do topo. Um canto dentro do outro é concêntrico: o raio de fora é o
  de dentro mais o espaço entre eles.
- **Sombras:** `xs` painéis e menu lateral; `md` barras, listas, calendários e dica
  dos gráficos; `lg` janelas, busca e ajuda.
- **Folga da janela:** 10 px (`--valora-dock`) entre as barras, ou o menu, e a borda.
- **Largura do conteúdo:** 110 rem; 124 rem em monitores grandes. Em ultrawide o
  conteúdo fica centralizado em vez de esticar.
- **Movimento:** 110 e 170 ms; `prefers-reduced-motion` desliga.
- **Cor:** superfícies (`bg`, `surface`, `surface-soft`, `surface-sunken`), bordas
  (`border`, `-subtle`, `-strong`, `-control`), textos (`text-strong`, `text`,
  `muted`, `muted-soft`), ação (`primary`) e significado (`success`, `warning`,
  `danger`, `info`, `income`, `expense`), sempre com o prefixo `--valora-`. Todo
  texto tem contraste mínimo de 4,5:1. O fundo da página e os botões têm cor chapada,
  sem gradiente nem brilho.

## O que flutua

Tudo que passa na frente da página é a mesma folha sólida: fundo
`--valora-surface`, linha de 1 px em `--valora-border-strong` e sombra. A receita
aparece uma vez, na seção 6 de `design-system.css`, e serve à barra do topo, à
barra de salvar, ao menu da empresa, aos calendários, à dica dos gráficos, às
janelas, à busca, à ajuda e ao atalho "Ir para o conteúdo". A lista de um campo de
escolha repete os valores, porque o navegador a desenha à parte. O que é parte de um
painel e só fica preso enquanto ele rola não é folha: os nomes das colunas de uma lista
longa e o campo de mensagem da Valora IA usam o fundo do painel, sem sombra.

- **Uma superfície nova que flutua** entra na lista de seletores dessa regra. Ela
  não ganha fundo, borda ou sombra próprios.
- **O menu lateral e o cartão de entrada não flutuam:** nada passa por trás deles.
  Usam a linha e a sombra dos painéis.
- **A linha é uma borda de verdade,** não uma sombra fina: é ela que continua
  aparecendo com o alto contraste do Windows.
- **O foco não para embaixo de uma barra.** No alto, a página reserva a altura da
  barra com `scroll-padding`, em `styles.css`, e os botões presos dentro dessa faixa (os
  da barra e os dois primeiros do menu lateral) descontam a reserva. Embaixo, quem
  reserva são os próprios campos e botões, com `scroll-margin`. Sem isso, a página
  andaria quando o foco fosse para o menu ou para uma barra.
- **O que uma barra esconde não recebe clique,** nem na faixa lisa entre ela e a borda
  da janela.

**Por que não é vidro.** O vidro já entrou duas vezes (1.0.44 e 1.0.47) e saiu nas
duas. Ele pedia um fundo colorido só para ter o que refletir, deixava números e
botões da página aparecerem embaçados sob o título e não dizia nada sobre os
dados. Uma linha e uma sombra já mostram o que está na frente.

### Barra do topo

`PageHeader` vira uma barra conforme a página rola: a frase de apoio sai e a barra
fica inteira antes de o conteúdo passar por trás dela. Um único interruptor decide
isso, `--bar`, em `system.css`: ele desliga onde título e ações não cabem em uma
linha (menos de 1180 px com o menu aberto, 960 px com ele recolhido) e em janelas
de até 560 px de altura. Aí o cabeçalho rola junto com a página. Nenhuma tela
precisa saber disso. Quando há um aviso acima do título (sem internet, somente
leitura, recorrências não atualizadas), a barra espera o aviso passar:
`--bar-wait` guarda a altura dele.

O que um botão da barra abre na própria tela, como um cadastro, aparece embaixo do
título. Com a página rolada, isso ficaria fora da vista: quem abre também leva a
página para o alto com `window.scrollTo`, como faz quem edita uma linha.

### Menu

O menu acompanha a página: ao chegar por busca, atalho ou link, ele rola até o
item aberto.

## Componentes

Importados de `"./ui"`.

| Necessidade | Componente |
| --- | --- |
| Título, frase de apoio e ações da tela | `PageHeader` |
| Título de um painel | `PanelHeader` |
| Números do topo | `MetricStrip` + `Metric` (`lead` no principal) |
| Veredito com símbolo e atalho para agir | `StatusBanner` |
| Aviso, sucesso ou erro em linha | `Notice` |
| Lista curta de achados | `SignalList` |
| Nada cadastrado ainda | `EmptyState`: o que é, por que está vazio, o que fazer |
| Falha ao ler dados | `LoadErrorState`, sempre com "Tentar novamente" |
| Carregando | `LoadingState` com a forma do que vem (`table`, `lines`, `page`) |
| Abas e filtros curtos | `Segmented` |
| Situação | `Badge` |
| Receita ou despesa | `Flow` |
| Uso de um limite | `Meter` + `MeterKey` |
| Ranking de valores | `RankList` |
| DRE | `Statement` |
| Série no tempo | `TimeChart` (dica no ponteiro, teclado e tabela) |
| Qualquer janela | `Dialog` |
| Confirmação | `ConfirmDialog` |
| Data e mês | `DateInput`, `MonthPicker` |
| Entrada no aplicativo | `EntryLayout` |

### Faixa do Início

É o `StatusBanner` que responde se há algum problema. O verde é o que sobra: só aparece
com os alertas conferidos naquela hora e sem nenhum motivo para as outras cores.

| Cor | Motivos |
| --- | --- |
| Vermelho | caixa negativo em algum dos próximos 30 dias, alerta crítico, orçamento estourado |
| Amarelo | caixa apertado (menos de 15% do saldo de hoje, com mínimo de R$ 100), valor em atraso, orçamento perto do limite, meta em risco, qualquer outro alerta que não seja lembrete |
| Neutra | alertas ainda sendo conferidos, ou que não puderam ser; empresa sem lançamentos |

- O título diz o problema mais grave, e nunca só que há um: "O caixa fica negativo em
  29/12", não "Há pontos críticos". O texto traz o valor e, em seguida, o que mais houver.
- Com a mesma gravidade, a ordem é caixa, atraso, orçamento, meta e outros alertas.
- Se o primeiro problema é de caixa, o botão é "Ver projeção"; nos outros casos, "Ver alertas".
  Conta em atraso sem alerta na lista, porque foi dispensado, está desligado ou não pôde ser
  lido, leva a "Ver contas a pagar" (ou "a receber", se só falta receber). Sem nenhum alerta,
  orçamento e meta ficam sem botão: o quadro deles está na mesma tela.
- O menor saldo conta o que está em atraso, e o "Saldo previsto em 30 dias", logo abaixo,
  não conta. Quando há atraso, o texto diz isso, para os dois números não se contradizerem.
- Conta, recebimento ou fatura perto do vencimento é lembrete: não tira o verde.
- Alerta dispensado não aparece nem conta. O que está nos números continua: dispensar o
  aviso de uma conta atrasada não paga a conta.
- Em Alertas, a lista vazia diz "Nenhum alerta na lista", e nunca que está tudo em ordem.
  O texto conta o que ficou de fora: os dispensados, com o botão "Mostrar dispensados", e
  as regras desligadas.

### Valores na tela

`money`, `compactMoney`, `signedMoney`, `flowMoney` e `percentFormat`
(`ui/format.ts`) são os únicos formatadores de tela. O negativo usa o sinal de
menos verdadeiro (−), que alinha com o +; valores que aparecem como zero não
levam sinal. **Arquivos exportados não usam esses formatadores**: a planilha
precisa do hífen comum.

### Campos de escolha

São `<select>` comuns, com a lista do Valora (`appearance: base-select`); onde o
recurso não existe, abre a lista do sistema. Com o campo fechado, a seta do
teclado abre a lista em vez de trocar o valor sem aviso.

### Diálogos

`Dialog` cuida de largura, cabeçalho, corpo com rolagem, rodapé, Esc, clique
fora, foco preso e devolução do foco. Com `busy`, nada fecha a janela durante a
gravação. O botão principal fica à direita; em confirmações, o foco começa em
"Cancelar". Vermelho só quando a ação apaga algo.

Dar baixa (pagar fatura, marcar como pago ou recebido) também passa pelo
`ConfirmDialog`, com `tone="primary"` e uma `fact-list` com valor, conta e
vencimento: quem confirma vê de onde o dinheiro sai ou onde ele entra.

### Tabelas

- Primeira coluna com o nome; valores à direita, com algarismos de largura igual.
- Só fios horizontais. As ações da linha são texto cinza e ganham cor com o
  ponteiro ou o teclado, mas nunca ficam escondidas.
- Em listas longas, `table-scroll--sticky` mantém o cabeçalho visível, logo abaixo
  da barra do topo, a partir de 1360 px. Abaixo disso, o que não couber rola de
  lado dentro do painel, com uma sombra na borda enquanto houver mais colunas.
- Uma lista que mostra só uma parte diz quantos itens existem e oferece o resto
  (`list-more`: "Mostrar mais", "Mostrar todos"). Um filtro procura em todos, não
  só nos que estão na tela.
- Depois de editar ou excluir, a pessoa continua no mesmo lugar. A referência é a
  posição de uma linha vizinha, não a da rolagem: o conteúdo muda a largura das
  colunas e, com ela, a altura das linhas. Pelo mesmo motivo, o texto das ações da
  linha não muda durante a gravação.
- A janela abre em 1280 × 800 e pode chegar a 1000 × 680. Em 1280 toda tabela
  precisa caber inteira.
- Informação de apoio vai na segunda linha da célula (`cell-subtitle`) antes de
  virar mais uma coluna.

## Datas e leitura de listas

O servidor conta os dias em UTC e, em São Paulo, o dia dele vira às 21h. No aplicativo:

- Hoje é `localDate()`; o dia de uma baixa é `settledDate(paid_at)`. Nunca
  `toISOString().slice(0, 10)`.
- Uma baixa feita agora grava `settledNow()`, que cai no mesmo dia para a pessoa e
  para o servidor.
- Para comparar com instantes gravados, `startOfLocalDay(dia)`.

O servidor também limita quantas linhas devolve por pedido (1.000 por padrão), sem
avisar. Toda lista que vira soma, saldo ou conferência é lida com `readRows`, que repete
o pedido até a lista acabar.

- A consulta precisa de `count: "exact"` e de uma ordem sem empates: a da tela e, por
  último, `id`.
- Se um pedido falha, não vem linha nenhuma: uma parte da lista nunca passa por ela
  inteira. Se a lista muda durante a leitura, ela é lida de novo.
- Quem trocou de tela, mês ou conta já fez outro pedido: a resposta antiga é descartada
  (`latestRead`).

As recorrências podem criar lançamentos com uma tela já aberta. Quem mostra lançamentos
previstos lê de novo com `useAfterRecurringSync`, sem tirar nada do lugar
(`load({ quiet: loaded.current })`): nem a lista, nem uma mensagem, nem o que a pessoa
está digitando.

## Montagem de uma tela

```tsx
<PageHeader title="…" description="…" actions={…} />
{!loading && !loadFailed && <MetricStrip label="…">…</MetricStrip>}
{showForm && <form className="panel form-panel">…</form>}
<section className="panel table-panel">
  {loading ? <LoadingState label="…" />
    : loadFailed ? <LoadErrorState title="…" message={error} onRetry={load} />
    : items.length === 0 ? <EmptyState icon="…" title="…" action={…}>…</EmptyState>
    : <div className="table-scroll table-scroll--sticky"><table>…</table></div>}
</section>
```

`loadFailed` só vale quando não há nada para mostrar. Se a leitura falhar com
dados na tela, eles ficam e o erro aparece em um `Notice`.

## O que a consolidação removeu

| | 1.0.45 | 1.0.46 |
| --- | ---: | ---: |
| CSS no código | 510 KB | 150 KB |
| CSS entregue (minificado) | 403 KB | 125 KB |
| Regras | 3.576 | 1.116 |
| Declarações | 11.207 | 3.460 |
| Tamanhos de fonte | 44 | 18 |
| Pesos de fonte | 7 | 3 |
| Sombras | 119 | 11 |
| Cores de texto | 372 | 26 |
| `!important` | 117 | 6 (movimento reduzido e cores forçadas) |
| Regras sem uso | 99 | 0 |
| Cópias do formatador de moeda | 20 | 1 |

## Antes de entregar uma mudança visual

- `npx tsc -b` e `npm run build`.
- Os scripts `scripts/verify-*.mjs` e `scripts/test-*.mjs`.
- Olhar a tela em 1000, 1280, 1920, 2560 e 3440 px de largura, no topo e rolada,
  e nos estados carregando, vazio, erro e somente leitura.
- Olhar com o alto contraste do Windows ligado: o que flutua continua com contorno e
  o item aberto continua marcado.
- Percorrer com Tab: todo controle tem foco visível e nome, e nenhum fica embaixo de
  uma barra.
