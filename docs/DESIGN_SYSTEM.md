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
5. **Só o que flutua é de vidro e tem sombra de verdade.** Menu, barra do topo,
   janelas, calendários e listas suspensas. O que se lê e compara (painéis,
   tabelas, valores, campos) fica em superfície sólida, apoiada no fundo.
6. **Só afirmar o que há dados para afirmar.** Sem lançamentos, metas ou
   orçamentos, a tela não diz que está tudo em ordem: diz por onde começar.

## Onde fica cada coisa

| Arquivo | Papel |
| --- | --- |
| `src/styles.css` | base: reset, utilitários, valores monetários |
| `src/styles/design-system.css` | tokens, foco, botões, campos, mensagens, estados, diálogos, movimento |
| `src/styles/navigation.css` | estrutura da janela, menu lateral, menu da empresa, busca Ctrl+K, ajuda |
| `src/styles/refinement.css` | Conexões bancárias e Conciliação bancária |
| `src/styles/system.css` | padrões de tela: painéis, faixa de métricas, tabelas, filtros, formulários, medidores, gráficos |
| `src/styles/screens.css` | composição de telas específicas, Valora IA e telas de entrada |
| `src/styles/glass.css` | vidro: a luz do fundo, o material e o que entra no lugar dele |
| `src/components/ui/` | os mesmos padrões como componentes React |
| `src/lib/liquidGlass.ts` | a lente que curva a imagem na borda do vidro |
| `src/lib/dates.ts` | dias no calendário de quem usa |
| `src/lib/readRows.ts` | leitura de listas longas até o fim |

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
- **Cantos (px):** 4 · 10 campos · 12 · 16 painéis · 20 menu e janelas · pílula
  para botões. Um canto dentro do outro é concêntrico: o raio de fora é o de
  dentro mais o espaço entre eles.
- **Sombras:** `xs` painéis, `md` menus, `lg` diálogos, `--glass-shadow` vidro.
- **Vidro:** `--glass-clear` menu, `--glass-regular` barra do topo,
  `--glass-reading` listas, busca e ajuda, `--glass-frame` moldura das janelas,
  `--glass-solid` quando não há vidro. Do mais transparente ao que se lê melhor.
- **Folga da janela:** 10 px (`--valora-dock`) entre o vidro e a borda.
- **Largura do conteúdo:** 110 rem; 124 rem em monitores grandes. Em ultrawide o
  conteúdo fica centralizado em vez de esticar.
- **Movimento:** 110 e 170 ms; `prefers-reduced-motion` desliga.
- **Cor:** superfícies (`bg`, `surface`, `surface-soft`, `surface-sunken`), bordas
  (`border`, `-subtle`, `-strong`, `-control`), textos (`text-strong`, `text`,
  `muted`, `muted-soft`), ação (`primary`) e significado (`success`, `warning`,
  `danger`, `info`, `income`, `expense`), sempre com o prefixo `--valora-`. Todo
  texto tem contraste mínimo de 4,5:1.

## Vidro

`<Glass />` é uma placa: entra como primeiro filho de uma superfície com
`position` e `isolation: isolate`, que continua sem fundo próprio.

```tsx
<div className="save-bar"><Glass />…</div>
```

O tom vem de `--glass-tint`. A lente vem de `--lens-rim` (largura da borda que
curva), `--lens-depth` (quanto curva) e `--lens-frost` (quanto embaça o meio),
números sem unidade definidos no CSS da superfície.

- **Texto sobre vidro** precisa de 4,5:1 com o pior fundo que possa passar atrás.
  O que se lê com calma usa `--glass-reading`.
- **Nada acima do vidro pode esmaecer.** Um pai com `opacity` menor que 1,
  `filter`, `mask`, `clip-path` ou outro `backdrop-filter` deixa o vidro sem ver o
  que está atrás. Quem abre anima só `transform`, e o conteúdo aparece por
  dentro; o fundo escuro das janelas muda de cor, não de opacidade.
- **Janelas** são uma folha sólida em uma moldura de vidro (`--frame`). A lente
  delas vem de `useModal`, sem `<Glass />`. Só a busca e a ajuda, que não mostram
  valores, são vidro por inteiro.
- **Peso.** O navegador reenvia o mapa da lente à placa de vídeo a cada quadro. Por
  isso ele é só quatro cantos e uma fatia de cada lado, que o filtro estica: poucos
  KB em qualquer tamanho. Uma imagem do tamanho do menu custava 7 ms por quadro e
  derrubava a rolagem de 180 para 90 quadros por segundo.
- **Sem vidro, a mesma superfície fica sólida:** efeitos de transparência
  desligados no Windows, alto contraste, cores forçadas ou um navegador sem o
  recurso. Os casos estão no fim de `glass.css`.
- **O foco não para embaixo de uma barra.** No alto, a página reserva a altura da
  barra com `scroll-padding`, em `styles.css`, e os botões presos dentro dessa faixa (os
  da barra e os dois primeiros do menu lateral) descontam a reserva. Embaixo, quem
  reserva são os próprios campos e botões, com `scroll-margin`. Sem isso, a página
  andaria quando o foco fosse para o menu ou para uma barra.

### Barra do topo

`PageHeader` vira a barra de vidro conforme a página rola. Um único interruptor
decide isso, `--bar`, em `system.css`: ele desliga onde título e ações não cabem
em uma linha (menos de 1180 px com o menu aberto, 960 px com ele recolhido) e em
janelas de até 560 px de altura. Aí o cabeçalho rola junto com a página. Nenhuma
tela precisa saber disso.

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
| Superfície que flutua | `Glass` |
| Entrada no aplicativo | `EntryLayout` |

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
- Os scripts `scripts/verify-*.mjs` e `scripts/test-reconciliation-guidance.mjs`.
- Olhar a tela em 1000, 1280, 1920, 2560 e 3440 px de largura, no topo e rolada,
  e nos estados carregando, vazio, erro e somente leitura.
- Se houver vidro novo, olhar também com os efeitos de transparência do Windows
  desligados, e medir a rolagem no próprio aplicativo: ela precisa acompanhar a taxa
  do monitor.
- Percorrer com Tab: todo controle tem foco visível e nome, e nenhum fica embaixo de
  uma barra.
