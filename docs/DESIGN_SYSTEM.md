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
5. **Só o que flutua tem sombra de verdade.** Modais, menus e calendários.
   Painéis ficam apoiados no fundo.

## Onde fica cada coisa

| Arquivo | Papel |
| --- | --- |
| `src/styles.css` | base: reset, utilitários, valores monetários |
| `src/styles/design-system.css` | tokens, foco, botões, campos, mensagens, estados, diálogos, movimento |
| `src/styles/navigation.css` | estrutura da janela, menu lateral, menu da empresa, busca Ctrl+K, ajuda |
| `src/styles/refinement.css` | Conexões bancárias e Conciliação bancária |
| `src/styles/system.css` | padrões de tela: painéis, faixa de métricas, tabelas, filtros, formulários, medidores, gráficos |
| `src/styles/screens.css` | composição de telas específicas, Valora IA e telas de entrada |
| `src/components/ui/` | os mesmos padrões como componentes React |

A ordem de carga é a da tabela. Uma tela posiciona essas peças; não redefine a
aparência delas.

## Tokens

- **Texto (px):** 12 micro (atalhos, contadores, eixos) · 13 pequeno (rótulos,
  apoio, cabeçalho de tabela) · 14 corpo · 16 destaque · 17 título de painel ·
  24 métrica · 28 título da tela · 36 o número principal. A partir de 2400 px de
  largura, tudo sobe um degrau.
- **Pesos:** 400 leitura, 500 ênfase, 600 títulos, valores e ações. Não há caixa
  alta aplicada por CSS.
- **Espaço (px):** 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48.
- **Alturas (px):** 40 para botões, 44 para campos, 52 para linhas de tabela.
- **Cantos (px):** 4 · 8 controles · 10 · 12 painéis · 16 diálogos · pílula.
- **Sombras:** `xs` painéis, `md` menus, `lg` diálogos.
- **Largura do conteúdo:** 110 rem; 124 rem em monitores grandes. Em ultrawide o
  conteúdo fica centralizado em vez de esticar.
- **Movimento:** 110 e 170 ms; `prefers-reduced-motion` desliga.
- **Cor:** superfícies (`bg`, `surface`, `surface-soft`, `surface-sunken`), bordas
  (`border`, `-subtle`, `-strong`, `-control`), textos (`text-strong`, `text`,
  `muted`, `muted-soft`), ação (`primary`) e significado (`success`, `warning`,
  `danger`, `info`, `income`, `expense`), sempre com o prefixo `--valora-`. Todo
  texto tem contraste mínimo de 4,5:1.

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

### Valores na tela

`money`, `compactMoney`, `signedMoney`, `flowMoney` e `percentFormat`
(`ui/format.ts`) são os únicos formatadores de tela. O negativo usa o sinal de
menos verdadeiro (−), que alinha com o +; valores que aparecem como zero não
levam sinal. **Arquivos exportados não usam esses formatadores**: a planilha
precisa do hífen comum.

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
- Em listas longas, `table-scroll--sticky` mantém o cabeçalho visível a partir de
  1360 px. Abaixo disso, o que não couber rola de lado dentro do painel, com uma
  sombra na borda enquanto houver mais colunas.
- A janela abre em 1280 × 800 e pode chegar a 1000 × 680. Em 1280 toda tabela
  precisa caber inteira.
- Informação de apoio vai na segunda linha da célula (`cell-subtitle`) antes de
  virar mais uma coluna.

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
- Olhar a tela em 1000, 1280, 1920, 2560 e 3440 px de largura, e nos estados
  carregando, vazio, erro e somente leitura.
- Percorrer com Tab: todo controle tem foco visível e nome.
