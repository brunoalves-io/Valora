# Valora: sistema visual, fase 2

> Histórico. O sistema em vigor está em [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

Revisão visual e de experiência com base nas Apple HIG (clareza, hierarquia,
deferência ao conteúdo e profundidade sutil), adaptadas ao Windows 11 e às
heurísticas de Nielsen. Não há mudança de lógica financeira, Supabase, RPCs,
migrations, autenticação, Valora IA, conciliação ou updater.

## Diagnóstico

- **Tipografia microscópica.** Havia 588 declarações entre 7 e 12 px em
  `styles.css`. Uma camada recente fixava 9,5 px nas áreas densas do Dashboard
  e do Fechamento. Medido no navegador, eram 211 textos visíveis abaixo de
  12 px em 24 telas e estados (48 só no Planejamento).
- **Pesos inconsistentes.** Havia 114 ocorrências de 900, 82 de 800 e valores
  como 750, 780, 830 e 850. Negrito pesado era usado como hierarquia.
- **Raios e sombras sem escala.** Eram 15 raios diferentes (5 a 20 px) e 120
  sombras.
- **Tokens duplicados e conflitantes.** Havia dois blocos `:root` com valores
  diferentes (`styles.css` v1.0.40 e `design-system.css`).
- **Decoração sem significado.** Eram 41 gradientes (brilhos radiais, barras em
  gradiente), círculos decorativos nos KPIs e emojis/glifos (✦, ✓) como ícones.
- **Caixa alta excessiva.** Havia 31 `text-transform: uppercase` e 58 rótulos
  escritos em maiúsculas no TSX.
- **Ultrawide.** O conteúdo podia chegar a 160 rem (2560 px), com grids
  esticados.
- **Ação principal ambígua.** Botões verdes sólidos se repetiam em cada linha de
  tabela, e o "Fechar" do formulário competia com "Salvar".
- **Ações da IA.** Uma operação proposta pela IA tinha o mesmo peso visual de
  uma resposta comum.

## Sistema definido

Os tokens ficam em `src/styles/design-system.css`, a fonte única. Os
componentes compartilhados ficam em `src/styles/system.css`, carregado por
último.

| Família | Decisão |
| --- | --- |
| Tipo | caption 12 · small 13 · body 14 · body-lg 15 · lead 16 · section 17 · metric 24 · display 32 · title 26–30 (clamp) |
| Fonte | Segoe UI Variable Text para leitura e Display para títulos; sistema Apple como fallback |
| Pesos | 400 leitura · 500 ênfase · 600 títulos, valores e ações |
| Espaço | 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 |
| Forma | 6 · 8 (controles) · 10 · 12 (superfícies) · 16 (diálogos) · pill |
| Superfícies | bg `#f3f5f8` → surface → raised; borda hairline `#e2e8ef`, separador `#edf1f5`, controle `#8190a4` (3,25:1, WCAG 1.4.11) |
| Texto | strong `#0f1b2d` · primary `#1f2b3d` · secondary `#4f5e73` (6,6:1) · tertiary `#5e6d81` (5,3:1) |
| Semântica | success, warning, danger e info com fundo suave e texto ≥ 5,8:1; income/expense |
| Ação | `--valora-action #1d7a55` com texto branco (5,3:1). O verde da marca `#49c390` e `#269b72` continuam em acentos, gráficos e foco |
| Profundidade | hairline + sombra ambiente; elevação só em overlays |
| Movimento | 120/160/220 ms, ease-out, sempre respeitando `prefers-reduced-motion` |
| Largura | conteúdo limitado a 115 rem (1840 px), centralizado |

### Mudanças mecânicas, revisáveis no diff

- Tamanhos em px foram mapeados para tokens de forma monotônica: ≤9 → caption;
  9,5–12 → small; 13–14 → body; 15 → body-lg. A ordem relativa original fica
  preservada.
- Raios em px viraram tokens; pesos ≥540 viraram 600; caixa alta virou
  sentence case com tracking leve.

## Componentes padronizados

- **Botões:** primary (um por tela), secondary (`ghost`), quiet
  (`table-action`), danger e compacto. Estados: hover, pressed, focus,
  disabled e `aria-busy`. Em tabelas, `primary` repetido vira secundário.
- **Campos:** altura de 44 px, borda de controle, foco com anel verde, estados
  disabled, read-only e `aria-invalid`. O select ganhou seta vetorial. Campos
  compostos (sufixo %, busca, seletor de conta) usam uma única moldura.
- **Tabelas:** cabeçalho fixo e discreto, sem regras verticais, separadores
  sutis, valores tabulares à direita, hover de linha.
- **Superfícies:** um raio e uma sombra. O fundo é de cada superfície, então os
  painéis escuros executivos continuam escuros, agora em navy sólido.
- **Badges:** texto primeiro, tom depois, com borda para cores forçadas.
- **Abas/segmentados:** um único padrão para filtros, relatórios e histórico da
  IA.
- **Modais:** um overlay, uma superfície, cabeçalho, rodapé e botão fechar
  consistentes, altura máxima dentro do viewport e animação discreta.
- **Empty states:** superfície tracejada com título e explicação.
- **Sidebar:** grupos com mais respiro entre si e menos dentro; o item ativo
  combina tom, barra de acento e peso.
- **Valora IA:** operação proposta tem trilho âmbar, cabeçalho tingido e
  rótulo, e não se confunde com resposta. A lista de conversas empilha a partir
  do topo.
- **Ícones:** o glifo ✦ virou o vetor `sparkle` (mesmo traço do ícone da
  sidebar), e ✓ virou `StatusIcon`.

## Fora do escopo (envolve comportamento ou dados)

- Status "Pendente/Pago" em Lançamentos aparece como texto simples. Virar badge
  exige mudar a marcação de cada linha e o cálculo de atraso exibido; fica
  recomendado.
- O tema escuro global continua opt-in. Muitas telas de recurso ainda têm cores
  literais.
- Paginação e virtualização de tabelas longas.
- O diálogo de atualização (`AppUpdateGate`) não fecha com Escape. Isso foi
  mantido, porque pode ser uma atualização obrigatória.

## Segunda passada

- **Contraste (WCAG 1.4.3):** um audit com axe-core em todas as telas encontrou
  67 textos abaixo de 4,5:1. Quase todos eram cinzas literais do CSS legado,
  como `#8a95a6` e `#8490a3`, com contraste de cerca de 3:1. Foram 254
  declarações `color` mapeadas para tokens: `muted-soft` (5,3:1) para cinzas e
  `success`, `warning`, `info` ou `danger` para cores semânticas. Seletores de
  contexto escuro (sidebar, menu da empresa, onboarding, caixa da IA) foram
  preservados. Resultado: 0 violações.
- **Ícones:** os glifos ✓ × ↘ ! restantes (login, onboarding, projeção,
  cenários) viraram vetores do `StatusIcon` (`tick`, `cross`, `exclaim`,
  `trend-down`).
- **Contas e caixas:** as ações dos cards ficam em uma linha discreta; só
  "Excluir" tem cor e fica isolado no fim.
- **Auditoria e Equipe:** os botões "Atualizar" e "Criar convite" deixaram de
  ocupar uma coluna inteira.
- **Painéis executivos escuros:** o título passou a ter a especificidade
  correta, porque antes herdava a cor escura do título genérico de painel.

## Liquid Glass

Camada visual em `src/styles/glass.css`, carregada depois de `system.css`.
Só CSS: nenhuma classe, handler ou dado mudou.

- **Fundo ambiente:** campos de cor suaves (verde da marca, azul, turquesa,
  pêssego) numa camada fixa atrás de tudo, para o vidro ter luz para refratar.
- **Sidebar:** uma placa de vidro escuro flutuante (margem, raio de 24 px,
  blur e reflexo na borda superior). A identidade navy foi mantida e o item
  ativo virou uma pílula iluminada com barra verde.
- **Superfícies claras:** painéis, KPIs, cards de conta, alertas e o painel
  da IA usam vidro claro (66–80% de branco, blur de 26 px, saturação de
  180%), com raio de 20 px e sombra em camadas. Superfícies aninhadas não
  repetem o blur, para continuar nítidas e leves.
- **Superfícies escuras:** a leitura executiva, o resumo da IA, o saldo
  consolidado e os cartões de crédito viraram vidro escuro com reflexos de
  cor da marca.
- **Controles:** botões em cápsula (primário em verde esmeralda com reflexo e
  contraste de 4,9 a 6,9:1), campos com preenchimento de vidro e anel de foco
  verde, segmentados com trilho de vidro e seletor elevado, badges em cápsula.
- **Diálogos:** lâminas de vidro fosco sobre o fundo desfocado.
- **Acessibilidade:** o contraste continua com 0 violações no axe em todas as
  telas. Há fallback sólido sem `backdrop-filter` e com
  `prefers-reduced-transparency`, borda explícita em `forced-colors` e
  `prefers-reduced-motion` respeitado.
- **Layout:** a sidebar recolhida mantém 76 px, e em janelas de até 980 px a
  placa encosta na borda.

### Modais e ícones (revisão)

- **Um material só:** o cabeçalho, o corpo e o rodapé dos diálogos usam o
  mesmo vidro, sem faixas brancas ou cinza. Os separadores são hairlines de 7%.
- **Confirmação:** o ícone fica num medalhão circular de vidro tingido (vermelho
  para excluir, verde para confirmar) com luz interna. O aviso de consequência
  virou um poço neutro com o ícone vetorial `info`, no lugar da caixa amarela
  com a letra "i".
- **Fechar:** um único botão circular só com ícone (36 px) em todos os
  diálogos e na ajuda. O glifo "×" virou o vetor `close`.
- **Ctrl+K:** a linha do cabeçalho é o próprio campo de busca, sem caixa
  dentro de caixa.
- **Agenda financeira:** as setas ↑↓ em texto viraram vetores de entrada e
  saída (`flow-in` e `flow-out`) em discos tingidos. O "+" de "Conectar banco"
  virou o vetor `plus`.

### Pente fino (consistência)

Revisão tela a tela em 1440 px (todas as páginas, abas de Relatórios e modais).

- **Ícones vetoriais:** o "+" de todos os botões de criar virou vetor (o texto
  "+" continua no nome acessível). As setas "→" viraram chevron, o "↳" das
  subcategorias virou o vetor `subitem` e os "×" (IA, itens de proposta) viraram
  o vetor `close`.
- **Tabelas:** as ações ficam numa linha só (Lançamentos, Recorrências,
  Clientes/Fornecedores, Categorias) e o CNPJ não quebra. O status virou pill
  em Lançamentos e Categorias. "Pagar pela fatura" agora é uma dica discreta,
  não parece botão.
- **Campos compostos** (%, dias, R$, ícone + select): uma caixa só, com o foco
  no conjunto. Todos os selects voltaram a mostrar a seta.
- **Conexões bancárias:** os KPIs seguem o padrão das outras telas e o
  monograma da instituição ficou num bloco neutro.
- **Conciliação:** as quatro etapas usam o mesmo marcador numerado.
- **Relatórios:** as tabelas lado a lado empilham abaixo de 1600 px (antes
  cortavam colunas) e os atalhos de período viraram chips. Os presets de
  cenário ficaram em vidro.
- **Outros:** as ações dos cartões de Centros de custo ficam compactas e com
  espaçamento uniforme, o selo "Líder" usa o tom da marca, as seções de Configurações não
  têm mais faixa interna, a tabela de Propostas cabe na tela e a navegação
  lateral faz um fade em vez de cortar.

### Seletor de mês e ações da Valora IA

- **Seletor de mês próprio** (`MonthPicker`): Planejamento (Período) e
  Fechamento mensal (Competência) trocaram o `input type="month"`, cujo
  popup nativo do Chromium não aceita estilo, por um popover em vidro com grade
  de 12 meses, troca de ano e atalho "Este mês". O valor continua `AAAA-MM` e o
  `onChange` recebe o mesmo formato, então a lógica das páginas não mudou. O
  Fechamento mantém o limite no mês atual: meses futuros e o próximo ano ficam
  desabilitados.
  - Teclado: setas navegam (atravessam o ano), Home/End vão ao primeiro e ao
    último mês, PageUp/PageDown trocam o ano, Enter escolhe e Esc fecha
    devolvendo o foco ao campo.
  - Acessibilidade: o nome acessível é "rótulo + valor"; o mês escolhido usa
    `aria-pressed` e o mês atual `aria-current="date"`.
  - Não há opção "Limpar", porque as páginas sempre precisam de um mês.
- **Ações IA (lista):** os itens não esticam mais para preencher a coluna. O
  ícone fica num disco com o tom do status, o título usa até duas linhas e o
  ponto colorido saiu (o status já aparece no texto e no ícone).
- **Cartão de ação:** sem a faixa lateral e sem o cabeçalho amarelo. Um
  medalhão com a seta de entrada/saída (ou o ícone de recorrência) identifica o
  tipo. Confiança e status viraram pills, e os campos ficam num painel com
  linhas finas. Os valores quebram linha em vez de cortar, para que o texto
  completo apareça antes da confirmação. O aviso usa um ícone vetorial de
  atenção no lugar do "•", e o rodapé segue o material do cartão. Em colunas
  estreitas as pills descem e os campos ficam em duas colunas.
- **Conversa:** as mensagens fazem um fade sob a barra superior em vez de
  serem cortadas.

### Calendário dos campos de data

- Os 15 campos de data (Lançamentos, Contas a pagar/receber, Cartões,
  Recorrências, Propostas, Relatórios, Cenários, extrato da conta e o diálogo
  da Valora IA) usam `DateInput`. O `input type="date"` continua o mesmo, então
  digitar a data, `required`, `min`/`max` e o `onChange` de cada página não
  mudaram. Só o calendário trocou: o popup nativo do Chromium, que não aceita
  estilo, virou um popover em vidro na camada superior (Popover API), que não é
  cortado por cartões nem por modais.
- O ícone do campo virou um bloco verde com o vetor de calendário. Ele abre o
  calendário com o mouse; com o teclado, Alt+↓ ou F4. Clicar no texto da data
  continua servindo para digitar.
- No calendário: setas andam por dia/semana, Home/End vão ao início/fim da
  semana, PageUp/PageDown trocam o mês (com Shift, o ano), Enter escolhe e Esc
  fecha devolvendo o foco ao campo. O título abre a grade de meses para pular
  de ano. Dias fora do `min`/`max` ficam desabilitados.
- "Hoje" sempre aparece; "Limpar" só aparece em campos não obrigatórios, como no
  popup nativo.
- O valor escolhido é gravado pelo caminho nativo do campo (evento `input` e
  `change`), então o `onChange` de cada página roda como antes. Teclas dentro
  do calendário não chegam aos atalhos globais nem ao Esc dos modais.

### Verificações que o Kaspersky escondia

`verify-refinement.mjs` para na checagem de hosts bloqueados, que falha neste
computador porque o Kaspersky injeta um script. As verificações seguintes
(`verify-polish-checks.mjs` e `verify-icon-accessibility.mjs`) nunca chegavam a
rodar. Rodando uma cópia temporária sem só essa linha, apareceram quatro
regressões das passadas anteriores, todas corrigidas em `glass.css`:

- **Centros de custo:** "Excluir" tinha sido empurrado para a direita; as três
  ações voltaram a ter espaçamento igual.
- **Valora IA:** as abas Conversas / Ações IA voltaram a 44 px (`system.css`
  reduzia para 36 px).
- **Conciliação bancária:** os botões do cabeçalho e o seletor de conta
  voltaram a 44 px.
- **Painéis escuros** (IA do Fechamento, insights, total de contas): ganharam
  uma cor sólida por baixo do gradiente. Na tela nada muda, porque o gradiente
  é ~95% opaco, mas a checagem de contraste do projeto, que só lê
  `background-color`, passa a medir o fundo real.

Com isso, as duas verificações passam inteiras, exceto a linha do Kaspersky,
que continua falhando só por causa do ambiente.

## Contenção (auditoria visual completa)

A passada anterior aplicou vidro em todo painel. Funcionou como impacto, mas
deixou o Valora com cara de template: blur sem efeito sobre um fundo liso,
cápsulas em tudo, brilho verde no menu, sombra colorida nos botões, cartões
dentro de cartões e um título triplo (sobretítulo verde + título + descrição)
em cada painel. Esta passada mantém a identidade e corta o excesso. Tudo está
na seção 26 de `src/styles/glass.css`; nenhum componente, dado ou regra mudou.

### Material

- **Vidro de verdade só no que flutua:** menu lateral, modais, menus, paleta de
  comandos e calendários. É onde o blur tem algo atrás para desfocar.
- **Superfícies de conteúdo** são papel quase opaco (`--glass-fill`, 94%), sem
  blur, com uma borda de 1 px desenhada por sombra. Cartões que não são
  clicáveis não sobem mais no hover.
- **Fundo** mais calmo: as manchas coloridas ficaram mais fracas e a pêssego
  saiu.

### Raios e controles

| Token | Valor | Uso |
| --- | --- | --- |
| `--glass-radius-sheet` | 20 px | modais e menu lateral |
| `--glass-radius` | 16 px | painéis |
| `--glass-radius-sm` | 12 px | grupos internos |
| `--glass-radius-control` | 10 px | campos **e** botões |
| — | 6 px | etiquetas de status |

Botões deixaram de ser cápsulas: retângulos de 10 px, com a mesma altura dos
campos ao lado. O primário perdeu a sombra verde; o secundário é branco sólido
com borda fina. Controles segmentados usam trilho de 10 px e seleção de 7 px.
Círculos continuam só onde o objeto é circular (ícones, fechar, dias do
calendário).

### Grupos são linhas, não caixas

Listas dentro de painéis (orçamentos, metas, alertas, insights, saúde do
fechamento, linhas do Planejamento) viraram linhas separadas por um fio
(`--glass-rule`, 8%), sem fundo próprio. A cor de status fica no texto e na
barra, não numa caixa tingida. Os modais seguem a mesma regra: as seções de
Organizar lançamento, Criar com IA e Regras de categorização são separadas por
fios, não por caixas brancas dentro da folha. Como as caixas davam ao texto
auxiliar um fundo opaco, essas quatro folhas ganharam uma cor sólida por baixo
do vidro, e o texto pequeno mantém contraste 4,5:1 sobre qualquer cena.

### Ritmo e alinhamento

- **Um recuo só:** 24 px na lateral de painéis, títulos de tabela e primeira e
  última coluna. Antes eram 16, 20 e 24 px dependendo da tela.
- **Tabelas:** linhas de 52 px, cabeçalho de 40 px, mesmo com botões ou
  seletores na célula (antes variavam de 45 a 76 px). O tipo do lançamento
  virou um ponto colorido com o rótulo, em vez de uma etiqueta que repetia a
  cor do valor.
- **Sobretítulos** em cinza, 12 px: o verde fica para ações e valores.
- **Barras de filtro** (Lançamentos, Alertas, Auditoria) ficam soltas sobre o
  fundo, sem um cartão inteiro para um único seletor.
- **Alinhamento óptico:** ações em texto que abrem uma linha de botões recuam
  12 px, para o texto alinhar com o título acima. Na outra ponta, a última ação
  de uma linha de tabela ("Excluir", "Marcar como pago") termina na mesma linha
  do cabeçalho e dos valores.

### Composição por tela

- **Início:** as colunas da grade terminam juntas; o gráfico de receitas ×
  despesas ocupa a altura do painel; o painel de caixa virou um resumo com o
  link de projeção no rodapé.
- **Fechamento mensal:** metas passam para a primeira coluna, eliminando o
  vazio à esquerda; o gráfico preenche o painel; as margens viraram três
  colunas com divisórias.
- **Planejamento:** sem recuo duplo nos painéis de orçamento e metas; o
  formulário de orçamento usa quatro colunas a partir de 1600 px; as ações
  ficam no rodapé do cartão.
- **Configurações:** a partir de 1440 px, rótulo da seção à esquerda e campos
  à direita (até 52rem), como um painel de preferências. Abaixo disso, uma
  coluna só, para a linha de endereço caber inteira.
- **Equipe:** a explicação dos papéis virou colunas com divisórias.
- **Ultrawide (≥ 2800 px):** a coluna de conteúdo vai de 115rem para 136rem,
  para não flutuar no meio de 3440 px de fundo.
