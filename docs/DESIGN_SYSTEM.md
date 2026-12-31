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
2. **Agrupar por superfície, não por cartão.** Um grupo é branco sobre o fundo cinza
   (no escuro, um tom mais claro que o fundo), sem contorno nem sombra. Métricas relacionadas dividem uma faixa; itens de uma
   lista são linhas separadas por um fio, que começa onde o texto começa.
3. **Uma ação principal por tela.** Verde sólido só nela, e só no que a tela serve para
   fazer: o Início, que é para ler, não tem nenhuma. As demais são secundárias
   (preenchimento leve) ou discretas (texto). Uma lista vazia que repete a ação do
   cabeçalho usa o botão secundário.
4. **Cor é para a exceção.** O que está como se espera (pago, pendente, ativo, no
   plano) é texto cinza; só o que pede um olhar tem etiqueta colorida. Todo estado tem
   palavra, e quase sempre símbolo: a cor confirma, não informa sozinha.
   - **Vermelho:** só problema, como atraso, falha ou valor abaixo de zero, e a
     confirmação de uma ação que apaga algo. Despesa não é problema: tem a cor do texto
     e o sinal de menos; no gráfico, cinza-azulado.
   - **Verde:** o que se pode acionar, onde você está, dinheiro que entra e o que está
     dentro do plano. Não enfeita ícone nem marca novidade.
   - **Âmbar:** atenção ou perto de um limite. **Azul:** em andamento ou só informação.
5. **Só o que flutua tem sombra de verdade.** Barra do topo, janelas, calendários
   e listas suspensas passam na frente da página. O que se lê e compara (painéis,
   tabelas, valores, campos) fica apoiado no fundo. Toda superfície é sólida.
6. **Só afirmar o que há dados para afirmar.** Sem lançamentos, metas ou
   orçamentos, a tela não diz que está tudo em ordem: diz por onde começar. Também
   não diz enquanto uma leitura não chegou, nem quando ela falhou.
7. **A frase de apoio diz o que o título não diz.** Uma data, uma contagem, uma regra
   dos números ("Só o que já foi pago ou recebido"). Se ela só explica o título, sai: para
   que a tela serve, quem conta é o estado vazio. O Início também responde uma vez só: a
   faixa, os números e os orçamentos não se repetem em outro resumo.

## O que não entra

Escolhas de reflexo, que caberiam em qualquer programa, já retiradas daqui:

- **Símbolo dentro de um quadrado colorido.** O símbolo fica solto, e só onde diz um estado
  (alerta, falha). A exceção é a faixa de situação (`StatusBanner`).
- **Números antes de haver o que contar.** A faixa de métricas só aparece com registros.
- **Legenda que repete o rótulo.** `note` traz uma conta, um período ou uma regra; sem isso, fica
  de fora. O mesmo vale para a frase sob o título de um formulário.
- **Reticências no lugar do nome inteiro.** Um nome longo quebra a linha. Onde não há como, `title`.
- **Ponto dentro da etiqueta,** contorno tracejado onde não se arrasta nada, porcentagem de
  cadastro preenchido e o mesmo aviso dito duas vezes na tela.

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
| `src/lib/theme.ts` | claro ou escuro: a escolha guardada no computador, ou a do Windows |
| `src/lib/readRows.ts` | leitura de listas longas até o fim |
| `src/lib/pdf.ts`, `src/lib/proposalPdf.ts` | o arquivo PDF e o documento da proposta |
| `src/lib/cashProjection.ts` | saldo do caixa dia a dia: a mesma conta no Início e nos Relatórios |
| `src/lib/alerts.ts` | alertas da empresa e quais deles pedem atenção |
| `src/components/financialStatus.ts` | o que a faixa do Início diz, e em que ordem |

As folhas de estilo carregam na ordem da tabela. Uma tela posiciona essas peças;
não redefine a aparência delas.

## Tokens

- **Texto (px):** 12 micro (atalhos, contadores, eixos) · 13 pequeno (rótulos,
  apoio, cabeçalho de tabela) · 14 corpo · 16 destaque · 18 título de painel ·
  24 métrica · 32 título da tela · 40 o número principal. A partir de 2400 px de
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
- **Sombras:** `xs` o que se destaca dentro de um painel (a conversa aberta, a proposta
  da Valora IA); painéis e menu lateral não têm; `md` barras, listas, calendários e dica
  dos gráficos; `lg` janelas, busca e ajuda.
- **Folga da janela:** 10 px (`--valora-dock`) entre as barras, ou o menu, e a borda.
- **Largura do conteúdo:** 110 rem; 124 rem em monitores grandes. Em ultrawide o
  conteúdo fica centralizado em vez de esticar.
- **Movimento:** 110 e 170 ms nos controles e menus, de 200 a 260 ms em janelas e medidores; `prefers-reduced-motion` desliga. O que abre muitas vezes por dia (menu
  das linhas, listas dos campos, busca) aparece sem animação; os gráficos mudam junto com a escala, e a troca de tema,
  de uma vez.
- **Resposta ao clique:** o que se aperta ganha um fundo mais forte, ou outra cor no texto, enquanto o mouse está
  pressionado; a opção que já está escolhida não muda. Um interruptor, uma tag ou
  uma escolha muda no clique, sem esperar o servidor, e volta atrás, com aviso, se for recusado. Em uma
  lista, várias podem ser salvas ao mesmo tempo (`useSavedChoices`), e o aviso diz quais não foram. Um botão que trabalha
  mostra isso e reserva lugar para "Salvando…", para não empurrar o vizinho; frase de espera longa ainda o alarga.
  Atualizar uma lista não a tira da tela.
- **Enquanto salva ou lê:** o que ainda não pode ser usado fica no lugar, apagado, para nada mudar de posição sob o
  mouse. O campo em que a pessoa escreve fica só para leitura, e não desabilitado, que perderia o cursor. O formulário
  se libera assim que a gravação responde, sem esperar as contas da tela, e o que já foi digitado depois dela fica.
- **Vermelho sempre com palavras:** um campo fica vermelho quando algo diz por quê: a frase da tela (`aria-invalid`) ou
  a do navegador ao salvar (`data-refused`, posto por `markRefusedFields`). O `:user-invalid` não é usado, porque marca
  também o campo de que só se saiu e o que foi esvaziado depois de salvar. Uma data que não existe diz o motivo ao parar
  o mouse nela e ao salvar. Em Cenários, um número recusado não entra na conta.
- **Janelas uma sobre a outra:** todas têm o mesmo `z-index`, e a última aberta fica por cima, que é a que tem o teclado.
  A busca Ctrl+K toma o lugar da ajuda. Com o aviso de versão nova na tela, nem a busca nem a ajuda abrem.
- **Zoom:** Ctrl + e Ctrl − aumentam e diminuem a tela. A janela mínima (1000 px) em 200% equivale a
  500 px de largura: nada pode ser cortado ali.
- **Cor:** superfícies (`bg`, `surface`, `surface-soft`, `surface-sunken`), preenchimento
  de botões secundários, busca e linha do menu (`fill`, `-hover`, `-pressed`), bordas
  (`border`, `-subtle`, `-strong`, `-control`), textos (`text-strong`, `text`,
  `muted`, `muted-soft`), ação (`primary`) e significado (`success`, `warning`,
  `danger`, `info`, `income`, `expense`), sempre com o prefixo `--valora-`. Todo
  texto tem contraste mínimo de 4,5:1. O fundo da página e os botões têm cor chapada,
  sem gradiente nem brilho.

### Tema escuro

O Valora segue o claro ou escuro do Windows. Em Configurações, "Aparência" deixa fixar um
dos dois; a escolha vale na hora, só naquele computador, e não depende de permissão na
empresa. `index.html` lê a escolha antes da primeira pintura, para a janela não abrir
branca e depois escurecer; `src/lib/theme.ts` cuida do resto, inclusive de avisar a barra
de título. Antes da página, quem pinta a janela é `src-tauri/src/lib.rs`, com a mesma cor
de fundo do escuro: mudou uma, mude a outra.

- **Um só lugar.** As cores do escuro são os mesmos tokens com outros valores, no bloco
  `[data-valora-theme="dark"]` de `design-system.css`. Nenhuma tela tem regra própria para
  o escuro. Cor escrita à mão só onde ela é igual nos dois temas: o fundo branco das logos
  e o verde do texto selecionado.
- **A profundidade vem da luz:** fundo `#0f1825`, grupo `#1a2738`, o que flutua `#223247`.
  A sombra só ajuda. A regra do que flutua entrega aos itens de dentro as cores
  `--valora-raised`, então um campo ou uma tabela numa janela não precisa saber onde está.
- **`--valora-primary` é botão; `--valora-accent` é traço, símbolo ou marca pequena.** No
  claro são o mesmo verde. No escuro, o do botão continua fundo, com letra branca, e o
  outro clareia para aparecer.
- **Tinta leve** (ponteiro em cima, teclas de atalho): `rgb(var(--valora-ink) / 7%)`, que é
  azul-escuro no claro e branco no escuro.
- Texto com 4,5:1 (3:1 a partir de 24 px), símbolo e contorno de campo com 3:1, medidos
  também no escuro.

## O que flutua

Tudo que passa na frente da página é a mesma folha sólida: fundo
`--valora-surface`, linha de 1 px em `--valora-border-strong` e sombra. A receita
aparece uma vez, na seção 6 de `design-system.css`, e serve à barra do topo, à
barra de salvar, ao menu da empresa, ao menu de uma linha, aos calendários, à dica dos
gráficos, às janelas, à busca, à ajuda e ao atalho "Ir para o conteúdo". A lista de um campo de
escolha repete os valores, porque o navegador a desenha à parte. O que é parte de um
painel e só fica preso enquanto ele rola não é folha: os nomes das colunas de uma lista
longa e o campo de mensagem da Valora IA usam o fundo do painel, sem sombra.

- **Uma superfície nova que flutua** entra na lista de seletores dessa regra. Ela
  não ganha fundo, borda ou sombra próprios.
- **O menu lateral e o cartão de entrada não flutuam:** nada passa por trás deles.
  O menu faz parte do fundo, e só o item aberto é branco; o cartão é um painel. Com o
  alto contraste do Windows, os dois ganham contorno.
- **A linha é uma borda de verdade,** não uma sombra fina: é ela que continua
  aparecendo com o alto contraste do Windows.
- **O foco acompanha o que abre.** Um formulário que abre sobre uma lista usa `useFormFocus`: o
  foco vai para o primeiro campo e, ao fechar, volta ao botão que o abriu. Um valor recusado usa
  `refuseField`: o campo fica marcado e recebe o foco, e o aviso diz o que há com ele. Um botão que
  sai da tela junto com o que ele abriu entrega o foco à página (`innermostPlace`).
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

`PageHeader` vira uma barra conforme a página rola: a frase de apoio, se houver, sai e a barra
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
| Título e ações da tela, com frase de apoio só quando ela informa | `PageHeader` |
| Título de um painel | `PanelHeader` |
| Números do topo | `MetricStrip` + `Metric` (`lead` no principal) |
| Veredito com símbolo e atalho para agir | `StatusBanner` |
| Aviso, sucesso ou erro em linha | `Notice`; com `onClose`, a resposta ao que foi feito mais abaixo na tela; com `held`, também fica à vista, mas não se fecha |
| Lista curta de achados | `SignalList` |
| Nada cadastrado ainda | `EmptyState`: o que é, por que está vazio, o que fazer. Em palavras, sem ícone |
| Falha ao ler dados | `LoadErrorState`, sempre com "Tentar novamente"; o aviso diz também o próximo passo |
| Carregando | `LoadingState` com a forma do que vem (`table`, `lines`, `page`) |
| Abas e filtros curtos | `Segmented` |
| Situação | `Badge`; de um lançamento, `EntryStatus`, que usa as mesmas palavras em toda lista |
| Receita ou despesa | `Flow` |
| Uso de um limite | `Meter` + `MeterKey` |
| Ranking de valores | `RankList` |
| DRE | `Statement` |
| Série no tempo | `TimeChart` (dica no ponteiro, teclado e tabela) |
| Qualquer janela | `Dialog` |
| Confirmação | `ConfirmDialog` |
| Data e mês | `DateInput`, `MonthPicker` |
| Botões no fim de uma linha | `RowActions`; o que não fica à vista vai em `RowMenu`, o último deles |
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

O formulário de um registro oferece os cadastros ativos e também o que já está salvo nele,
mesmo desativado depois, com "· inativa" ao lado do nome. O que o campo mostra é o que será
salvo. Quando o escolhido não pode mais ficar, porque foi desativado ou não serve para o tipo,
o campo se esvazia e uma nota embaixo diz por quê (`classification`, em
`lib/classification.ts`: Lançamentos, Recorrências, Contas a pagar e a receber, compra no
cartão).

### Valores e datas digitados

`parseMoney` (`lib/money.ts`) lê todo valor que a pessoa digita: "1.500" é mil e
quinhentos, "1500,5" e "1500.50" têm centavos. O que não é um valor, ou tem mais casas do
que o campo aceita, vira `NaN`, para a tela recusar: são duas casas, e três na quantidade de
um item de proposta. Somas são feitas em centavos (`inCents`, `itemsInCents`). O campo começa
vazio, com "0,00" de exemplo: um zero já escrito se juntaria ao que a pessoa digita.

`DateInput` é um campo de texto nosso, e não o de data do navegador: nele, 5/1/2027 digitado
sem os zeros virava 5 de dezembro, e 26 virava o ano 26, sem nenhum aviso. O campo mostra o
que a pessoa digita e lê a data quando ela termina, ao sair dele ou com Enter: 5/1/2027,
27.12.2026, 271226 e 27/12/26, com o ano de dois números sempre deste século. Só o dia, ou só
o dia e o mês, mudam essa parte da data que estava lá. Um clique escolhe o dia, o mês ou o
ano, e depois do texto ele começa pelo dia; arrastar o mouse escolhe partes inteiras. As setas
passam de uma parte para a outra ou mudam a que está escolhida. Uma data copiada de outro lugar
fica no lugar da que estava lá. `onChange` recebe a data pronta (aaaa-mm-dd ou "").

A data incompleta, a que não existe e a de antes de 1900 ficam no campo para a pessoa
corrigir, e nada é salvo com elas, também onde a data é opcional. No campo opcional de um
formulário que passa de um registro para outro, a `key` é o registro, para a recusa não ir
junto. Com `filter` (Relatórios, Cenários, extrato da conta) a data só escolhe o que aparece:
em vez da recusa, volta a que estava lá.

Terminar de digitar pode mudar a tela, e quem termina costuma já estar apertando um botão. A
mudança espera o mouse soltar (`afterPress`), para o botão não sair de baixo do ponteiro.

O número de uma regra de Alertas é salvo quando a pessoa sai do campo, não a cada tecla. O que
não é um número fica no campo com uma nota embaixo, e a regra continua com o anterior. O número
que o servidor recusa também fica, com a nota "Não foi salvo.", e é mandado de novo quando a
pessoa sai do campo, aplica as regras ou atualiza os alertas. O aviso diz de qual regra ele é,
acima do botão delas, até a mesma mudança ser salva. Enquanto ela não é, "Aplicar e recalcular"
não recalcula os alertas nem fecha as regras.

### Diálogos

`Dialog` cuida de largura, cabeçalho, corpo com rolagem, rodapé, Esc, clique
fora, foco preso e devolução do foco. Com `busy`, nada fecha a janela durante a
gravação. O botão principal fica à direita; em confirmações, o foco começa em
"Cancelar". Vermelho só quando a ação apaga algo. Com um menu ou uma lista de escolha
aberta, o primeiro Esc e o primeiro clique fora fecham só essa lista. A segunda metade de
um clique duplo que abriu ou fechou a janela não faz nada. Se outra janela já tem o foco
quando esta fecha, ele fica lá, e volta para o lugar de antes quando ela também fechar.

Enter logo depois de a janela abrir não confirma nada: nos primeiros 700 ms (`NOTICED`) ele
só vale depois de outra tecla ou de um aperto do mouse, que mostram que ela foi vista. Segurar
Enter conta uma vez só em todo o aplicativo (`main.tsx`), menos em texto de várias linhas.
Quando a ação é recusada, a pergunta fecha, para a mensagem ficar à vista.

Pagar fatura e desfazer uma baixa passam pelo `ConfirmDialog`, com `tone="primary"` e uma
`fact-list`: quem confirma vê o valor e de onde ele sai ou aonde volta. Marcar como pago ou
recebido abre o `SettleDialog`, com valor, data e conta já preenchidos (ver "Baixa de uma conta").

### Tabelas

- Primeira coluna com o nome; valores à direita, com algarismos de largura igual.
- Só fios horizontais. As ações à vista na linha são texto cinza e ganham cor com o
  ponteiro ou o teclado.
- À vista ficam o que só consulta o registro, o próximo passo que ele espera e
  "Editar". O resto vai para "Mais opções" (`RowMenu`), a última coisa da linha; no
  menu, o que apaga vem por último, depois de um fio. Uma lista sem outras ações não
  tem menu (Equipe, Contas a pagar e a receber, Faturas, Fechamento mensal).
  Fora das tabelas, os anexos também têm o menu. Alertas e Conexões bancárias deixam todas
  as ações à vista; nas conversas da Valora IA, a lixeira fica à vista na que está aberta e
  aparece nas outras com o ponteiro ou o teclado.
- O nome do menu diz de qual registro ele é. Onde dois podem ter o mesmo nome, leva mais
  uma coisa que a linha mostra: "Mais opções de Banco, Conta corrente".
- Editar, desativar, pausar ou excluir muda só a linha, e na hora. Depois a lista é relida em
  silêncio (`load({ quiet: true })`), sem dar lugar à forma de carregamento. Um registro novo
  ainda não está na lista: ela é lida com a forma de carregamento, para não parecer que nada
  foi salvo, nem que ele é o único. Se só essa leitura falha, a mensagem é `SAVED_UNREAD`, que diz que a mudança foi
  salva: quem lê "tente de novo" faz duas vezes. A opção que demora devolve a sua promessa, e o
  ⋯ mostra a roda até o fim; não fica desligado, porque perderia o foco.
- O que a lista recusa é dito acima dela, em um `Notice` com `onClose`. Com a lista rolada,
  ele fica preso logo abaixo da barra do topo, ou no alto da janela, até ser fechado. Dentro de
  um painel, como as regras de Alertas, ele vem acima do botão e fica preso ao pé da janela. De
  duas mensagens, só a última fica presa, para uma não cobrir a outra. O segundo clique no X não
  aperta o que veio para o lugar dele.
- Um clique vale uma ação. Em `RowActions`, a segunda metade de um clique duplo não conta:
  a linha pode ter mudado de lugar. Depois de uma escolha no menu, o mesmo aperto, no mesmo
  ponto da tela ou com Enter de novo, só volta a valer com a resposta na tela e tempo para
  vê-la (`NOTICED`): ali pode estar o botão de outra linha, ou a opção que desfaz a escolha.
  Outra tecla no meio, ou outra linha trazida pela roda do mouse, já faz dele outro aperto.
  Em Propostas, onde estava um passo aparece o seguinte, ou o de outra proposta, e ele
  espera o mesmo tempo. Se o ponteiro foi até outra proposta que acabou de mudar de lugar,
  basta a metade.
- Pelo teclado, o menu não abre fora da vista: com a linha rolada para longe, o primeiro
  Enter só a traz de volta.
- Em listas longas, `table-scroll--sticky` mantém o cabeçalho visível, logo abaixo
  da barra do topo, a partir de 1360 px. Abaixo disso, o que não couber rola de
  lado dentro do painel, com uma sombra na borda enquanto houver mais colunas.
- Uma lista que mostra só uma parte diz quantos itens existem e oferece o resto
  (`list-more`: "Mostrar mais", "Mostrar todos"). Um filtro procura em todos, não
  só nos que estão na tela.
- Depois de editar ou excluir, a pessoa continua no mesmo lugar. A referência é a
  posição de uma linha vizinha, não a da rolagem: o conteúdo muda a largura das
  colunas e, com ela, a altura das linhas. Pelo mesmo motivo, o texto das ações da
  linha não muda durante a gravação. Quando a linha excluída leva o seu botão embora, o
  foco vai para a linha vizinha inteira, onde um Enter a mais não faz nada, ou, sem
  nenhuma, para a janela ou a página.
- A linha de uma proposta aprovada também pede uma data. Abaixo de 1536 px ela ocupa duas
  linhas, com o campo ao lado do botão dele.
- A janela abre em 1280 × 800 e pode chegar a 1000 × 680. Em 1280 toda tabela
  precisa caber inteira.
- Informação de apoio vai na segunda linha da célula (`cell-subtitle`) antes de
  virar mais uma coluna.

## Baixa de uma conta

`SettleDialog` é o mesmo em Contas a pagar, Contas a receber e Lançamentos. A data não passa de hoje.

- **Valor da conta:** só muda o lançamento (`settleBill`). Funciona também em um banco que ainda não
  recebeu `20261229120000_bill_settlements.sql`.
- **Valor maior:** a diferença é juros ou multa. **Menor:** a pessoa diz se o resto continua em aberto
  (o que já vem escolhido) ou se foi desconto. A janela escreve o que vai acontecer antes de confirmar.
- **Parte:** é um lançamento próprio, já pago, com o mesmo vencimento e a mesma classificação. O valor
  da conta diminui, então a soma dos dois não muda, e saldos e relatórios não precisam saber de nada.
  A conta guarda o que é só dela: recorrência, parcela e anexos.

`settle_transaction` só grava se a conta está como a tela a leu. A mesma tentativa enviada de novo, por
falta de resposta, não repete o pagamento. `transaction_settlements` guarda quanto da conta cada
pagamento quitou; só as funções do banco escrevem ali.

"Desfazer baixa" devolve à conta o valor de antes, e a parte volta para dentro da conta. Se a conta já
foi paga ou excluída, ou se a parte tem anexos, ela vira uma conta em aberto separada. O que já foi
conciliado não se desfaz. As compras no cartão ficam de fora: são pagas com a fatura.

A janela de desfazer pergunta a conta prevista: a de antes não fica guardada, e a baixa pode ter sido feita
no caixa errado. "Editar" segue as mesmas regras (`whyKept`): em uma parte, valor e situação não mudam; no que
já foi conciliado, a data também não. `20261229180000_part_amount.sql` repete no banco a regra do valor da
parte, para os computadores em uma versão anterior. As duas perguntas vão ao banco, porque a lista da tela
pode ser antiga; sem resposta, nada é gravado.

Na Conciliação, uma linha também dá baixa em uma conta de outro valor (`otherAmountBills`):

- A conta é oferecida quando a linha tem uma palavra do nome dela, ou do cliente ou fornecedor, ou quando
  o valor e a data são próximos. Com mais da metade do nome, a linha fica em "Revisar", para não virar um
  lançamento repetido. O aplicativo nunca escolhe sozinho: só a pessoa sabe o que é a diferença.
- A mais, são juros ou multa. A menos, um segundo campo diz se o resto continua em aberto ou foi desconto.
- Uma conta recebe uma parte de cada vez. A outra linha espera em "Ignorar movimentação".
- Se a resposta da baixa se perde, a próxima tentativa procura antes o que já foi pago por aquela linha
  (`paidByTry`), mesmo que a pessoa tenha escolhido outra conta ou um lançamento novo: aí a confirmação para e
  diz o que já ficou registrado. O valor da conta não serve para saber isso: depois de paga a metade, o que
  resta é igual à linha.
- Se a conta mudou desde que a tela a leu, a linha volta a "Revisar" quando a lista é relida: o que resta tem o mesmo
  `id`, e o segundo "Confirmar" pagaria de novo com o mesmo dinheiro.
- O nome da conta vem com o do cliente ou fornecedor: quatro "Mensalidade" iguais não se distinguem.
- Uma linha decidida com a lista filtrada fica à vista até a confirmação, com o segundo campo.
- Uma linha de menos de 10% do valor da conta não a aponta só pelo nome: costuma ser tarifa.
- "Importar extrato", em Lançamentos, só dá baixa pelo valor exato, menos na fatura de um cartão, que aceita centavos.

**Pagamento já lançado.** Marcado como pago à mão, ele pode estar em outro dia ou por outro valor. Nas duas
telas, a linha espera a pessoa quando há um pago de mesmo valor a até 7 dias (`DAYS_APART`), ou um de nome
parecido e valor próximo, pago fora do vencimento (`paidForOtherAmount`). Não conta o que veio de outra linha
do banco (`fromOtherLines`): os lançamentos importados juntos têm o mesmo instante de criação. Sem isso, toda
venda de preço repetido esperaria.

## Transferência entre contas

Dinheiro que sai de uma conta da empresa e entra em outra. São dois lançamentos pagos, uma despesa na conta de
origem e uma receita na de destino, com o mesmo `transfer_id`: cada conta soma os seus, e cada lado é conciliado com
o extrato do seu banco. Precisa de `20261230120000_transfers.sql`.

- **Tudo o que soma receita ou despesa pede `transfer_id` nulo** (`.is("transfer_id", null)`), na tela e no banco. O que
  soma saldo não pede. Uma tela nova que leia `transactions` escolhe um dos dois.
- Os dois lados só mudam juntos, por `src/lib/transfers.ts`. O banco recusa mudar um só, e excluir um exclui o outro.
- Não tem categoria, centro de custo nem cliente ou fornecedor, e não está em cartão, recorrência ou parcelamento.
- Na lista, o tipo é "Transferência", a situação é "Transferido", e abaixo do nome vem "De A para B". O sinal e a seta
  continuam os do lado daquela conta. Nunca "Receita" nem "Despesa", também no extrato da conta e no CSV.
- "Juntar como transferência" e "Separar em dois lançamentos" são o caminho de ida e de volta para o que já foi
  lançado. O dia e o texto de cada lado ficam como eram, até a pessoa mudar no formulário, que vale para os dois.
- O que o extrato já confirmou não muda: valor, data e a conta daquele lado.
- Uma conta com transferências não é excluída: a outra ficaria com a metade. Pode ser desativada.
- O `id` da transferência nasce com o formulário: sem resposta do servidor, salvar de novo não cria outra.

Na Conciliação, uma linha pode ser um dos lados (`oppositeEntries`): a pessoa escolhe o lançamento oposto da outra
conta, até 7 dias, ou só a conta, e o outro lado é criado para o extrato de lá confirmar. Com um oposto de mesmo valor
a até um dia, a linha espera em "Transferência?" em vez de criar uma receita ou despesa. O programa nunca escolhe
sozinho, e a automação nunca cria nem junta transferências.

- Se a conta do extrato já tem o lançamento da linha (`ownSides`), é ele que vira o lado: outro repetiria o valor. O que
  já é transferência, ou veio de baixa com diferença, recorrência, parcelamento, cartão ou proposta, não pode ser um lado.
- Quando mais de uma coisa explica a linha, a ordem é: duplicidade, baixa interrompida, transferência.
- Um lançamento escolhido que mudou ou sumiu leva a linha a "Revisar", nunca a "Criar novo lançamento".

"Importar extrato" só cria transferências das linhas de aplicação, abaixo. Para as outras, depois de importar, use
"Juntar como transferência".

## Aplicações e resgates no extrato

Guardar dinheiro numa aplicação do banco ("Aplicação RDB") e tirar de lá ("Resgate RDB") não é despesa nem receita: o
dinheiro continua sendo da empresa. `src/lib/investments.ts` reconhece essas linhas, e elas viram transferência entre a
conta do extrato e uma conta de aplicação. Não precisa de nada novo no banco. Testes: `test-investments.mjs` e
`verify-investments.mjs`.

- **Na dúvida, não reconhece.** Uma despesa tomada por aplicação some dos relatórios. Por isso a linha começa pelo verbo
  e diz o nome de uma aplicação, ou só tem palavras conhecidas. "Aplicação" só vale para o que saiu, e "Resgate", para o
  que entrou. Rendimento, imposto e tarifa ficam como receita ou despesa.
- **A conta é dita uma vez, em `InvestmentField`**, e vale para todas as linhas do arquivo que a pessoa não decidiu uma a
  uma. Antes disso, cada linha segue o que foi feito da última vez com o mesmo produto ou caixinha: "Dinheiro resgatado
  Viagem" sai de onde "Dinheiro guardado Viagem" entrou. Uma linha mandada para outro lugar não muda as outras.
- Na primeira vez, vale a única conta com nome de aplicação, se o nome não for de outro banco nem de outra conta da
  empresa. Conta de dinheiro ou carteira nunca é escolhida pelo nome: "Caixinha" também é o caixa da loja. Sem isso, ou
  com empate, as linhas esperam.
- **Nenhuma tela começa na conta de aplicação** quando há outra (`startingAccount`). "Aplicação …" vem antes do banco na
  ordem dos nomes, e um extrato inteiro entraria nela.
- "Criar conta de aplicação" pede o que já estava aplicado antes do primeiro dia do arquivo. Sem esse valor, um resgate
  deixaria a conta negativa. Quando volta mais do que foi aplicado, o campo já vem com o mínimo que as linhas mostram
  (`leastBefore`), e o texto pede para conferir no banco. A conta é feita no fim de cada dia: dentro do mesmo dia, o
  arquivo não diz o que veio primeiro.
- O saldo inicial não tem data. O campo pede que ele seja conferido quando chegam linhas de antes da primeira movimentação
  da aplicação, ou as primeiras de uma conta que já começou com saldo, ou que está em zero, sem nenhuma movimentação, e ficaria negativa.
- O que a pessoa escolhe numa linha vale para ela, e trocar a conta do campo não desfaz.
- A linha espera, mesmo com a conta sabida, quando a outra conta já tem o lançamento oposto ou quando há conta em aberto
  feita para ela, com o mesmo valor. Essa conta em aberto também não recebe sozinha a baixa de outra linha.
- Um lançamento de recorrência, de parcelamento ou com baixa parcial não vira lado de transferência. As duas telas só
  avisam que ele está lá.
- Interrompida a importação, o que entrou é reconhecido pela leitura da conta. O número de uma transferência que já está
  lá não serve para outra linha: de duas iguais, a marcada pode não ser a que foi enviada.
- O que já entrou como despesa ou receita vira transferência na Conciliação, em "Transferência". A automação do Open Finance
  não concilia essas linhas sozinha.
- Rendimento que vem numa linha do extrato já entra como receita. O que ficou na aplicação chega junto com o resgate, sem
  o extrato dizer quanto: o campo pede que ele seja lançado como receita na conta da aplicação.
- Com "Detectar transferências" desligado, a Conciliação trata essas linhas como as outras.

## O banco do extrato

`src/lib/banks.ts` diz de que banco é um extrato quando o arquivo diz: o número ou o nome do banco no OFX, e o nome do
arquivo ou as colunas no CSV do Nubank. `StatementBankNotice` avisa, em Importar extrato e na Conciliação, quando a conta
escolhida parece ser de outro lugar. Testes: `test-investments.mjs`, `test-statement-files.mjs` e `verify-investments.mjs`.

- **O aviso não troca nada sozinho.** Com uma só conta com o nome do banco, há um botão para usá-la, e o arquivo continua
  aberto. Com mais de uma, a pessoa escolhe no campo.
- Na dúvida, não avisa: arquivo que não diz o banco, ou que diz dois; conta com o nome do banco; conta com um nome que não
  diz nada ("Conta principal"), se nenhuma outra tiver o nome do banco.
- Sem nenhuma conta com o nome do banco, só avisa quando a escolhida é de dinheiro ou tem o nome de outro banco.
- Conta de aplicação, de cartão, de dinheiro ou desligada nunca é sugerida. Uma carteira com o nome do banco é: Mercado
  Pago. "Caixa da loja" não é a Caixa Econômica.
- **Depois que algo do arquivo entrou na conta, o aviso some.** Trocar ali faria o mesmo extrato entrar de novo na outra.

## Busca e filtros em Lançamentos

`src/lib/entryFilters.ts` diz o que fica e soma; `TransactionFilters.tsx` são os campos. Testes: `test-entry-filters.mjs`
e `verify-transaction-filters.mjs`.

- Sem filtro, a lista vem de 100 em 100. Com qualquer um, ela é lida inteira uma vez e filtrada no aplicativo: digitar
  não consulta o servidor. Se não puder ser lida inteira, a tela diz isso; uma parte nunca passa por tudo.
- A busca ignora acentos e pede todas as palavras: na descrição, no nome do cliente ou fornecedor, no começo do valor
  (`1500`, `1.500`, `R$ 1.500,00`) ou no vencimento (`31/12`).
- O período é o do vencimento, a data da lista. "Sem categoria" não traz transferências, que nunca têm uma.
- Receitas e despesas somam o que foi encontrado, e não só as linhas à vista, sem transferências nem cancelados, que
  aparecem contados em "Fora da soma".
- O que foi salvo e os filtros escondem é dito, para não ser lançado outra vez.
- Um filtro de algo excluído deixa de valer: nada fica escondido sem um campo que diga. Se as tags não puderem ser lidas de
  novo, ficam as últimas conhecidas e o filtro; uma busca nova por tag diz que falhou.

## Proposta em PDF

`src/lib/pdf.ts` escreve o arquivo; `proposalPdf.ts` monta o documento e lê a logo. Testes: `test-proposal-pdf.mjs` e
`verify-proposal-pdf.mjs`.

- É o documento do cliente, no papel: sempre claro, sem as cores nem o nome do Valora. Leva os dados da empresa, os do
  cliente, os itens, o desconto, o total, a validade e as observações. A situação da proposta e as anotações do cadastro
  do cliente ficam de fora.
- Vale o que está salvo na hora, lido de novo, e não o que a lista mostra. Com uma edição por salvar, a tela pede para
  salvar ou cancelar antes. Se os itens não somam o total, nenhum arquivo sai.
- Sem a logo, ou com um texto que a letra do PDF não tem (emoji, outro alfabeto), o arquivo sai e a tela avisa o que
  faltou e em qual proposta. Uma logo toda branca não apareceria no papel e fica de fora.
- O total é o do banco, que arredonda só a soma. As frações de centavo passam de uma linha para a seguinte, para que as
  linhas impressas somem o total: duas iguais podem diferir em um centavo.
- As letras são as que todo leitor de PDF já tem (Helvetica ou Arial): nada é embutido, e as larguras estão em `pdf.ts`.
- Um item não se divide entre duas páginas, a não ser que não caiba em nenhuma. O nome das colunas se repete em cada
  página de itens, e o total nunca se separa do desconto.
- "PDF" fica à vista na linha, também para o Visualizador e na proposta que já virou conta. Enquanto o arquivo é feito, a
  roda toma o lugar da palavra e as outras ações continuam onde estavam.

## Cobrança por Pix

`src/lib/pix.ts` confere a chave e monta o "copia e cola"; `qrCode.ts` desenha o QR Code; `whatsapp.ts` lê o telefone do
cliente e escreve a mensagem; `PixChargeDialog` cobra uma conta a
receber. Testes: `test-pix.mjs`, `test-proposal-pdf.mjs` e `verify-pix.mjs`; `scripts/qr-reader.mjs` lê o desenho pronto, sem
usar o código que o fez.

- É o Pix estático do manual do Banco Central: a chave da empresa e o valor, sem intermediário. Ninguém avisa que o dinheiro
  caiu, e a janela diz isso: a baixa é feita à mão ou na Conciliação.
- A chave fica em `companies.pix_key` do jeito que o banco a conhece, com o dígito de CPF e CNPJ conferido. A pessoa escolhe o
  tipo: onze números servem para um CPF e para um celular. O CNPJ com letras vale.
- Configurações só envia a chave quando ela foi mexida ali: salvar o endereço não desfaz a que mudou em outro computador.
- Valor e chave são lidos ao abrir a janela, e não tirados da lista. Se a conta já foi recebida, a janela fecha e diz por quê.
- O QR Code é preto no branco nos dois temas, com a borda clara de quatro quadrados em volta.
- "Cobrar com Pix" consulta e não muda nada: o Visualizador também tem. Sem chave, a janela leva a Configurações quem pode
  cadastrar, e diz aos outros a quem pedir.
- No PDF da proposta, só se a empresa marcar em Configurações, e nunca na vencida, na rejeitada ou na que já virou conta a
  receber: o cliente poderia pagar duas vezes. O código vai em uma linha só, porque copiado de duas teria uma quebra no meio.
- "Enviar pelo WhatsApp" abre no navegador a conversa (`wa.me`) com a mensagem escrita: quem envia é a pessoa. O código não vai
  nela, e sim copiado, para uma segunda mensagem: há celulares que só copiam a mensagem inteira, e o banco recusa o código com
  qualquer coisa em volta. A janela continua aberta e diz os dois passos.
- O telefone do cliente é um campo livre. Só abre a conversa o que tem a forma de um número com DDD, ou com o país depois do "+",
  e mais nenhum algarismo: ramal, segundo número ou número faltando juntos formariam o telefone de outra pessoa. Na dúvida, o
  WhatsApp pergunta o contato, e a janela diz isso. O número aparece na janela antes do clique, junto do nome
  lido na mesma hora.
- A descrição da conta vai para o cliente. Se ela já venceu, a mensagem é um lembrete, e pede para desconsiderar se já foi paga.
- A empresa é lida inteira (`select("*")`) onde a chave importa: um banco sem as colunas recusaria a leitura pelo nome.

## Criar uma vez só

`src/lib/createOnce.ts` salva o que é novo; `installments.ts` divide parcelas e compras no cartão. Teste:
`verify-create-once.mjs`.

- Todo cadastro novo leva um `id` escolhido no aplicativo, que dura enquanto durar o que foi digitado. Nunca um `insert`
  sem `id` numa tela: se a resposta se perde, salvar de novo criaria outro.
- Erro sem código é falta de resposta: o registro é procurado pelo `id`. Se está lá, foi salvo; se não dá para saber,
  a tela diz `NO_ANSWER`, e tentar de novo não repete.
- Se o que foi digitado mudou entre as duas tentativas, vale o que já estava salvo, e a tela diz isso. Uma proposta
  incompleta é refeita, e o orçamento ou a meta do mesmo destino é trocado pelo valor novo. De outro destino, ficam os
  dois.
- Uma recusa com outro motivo não diz o que houve com a tentativa anterior: a dúvida continua.
- Fechar o formulário sem saber faz o registro ser procurado, e o resultado é dito acima da lista. Contas e compras no
  cartão guardam o que foi digitado: o formulário só se esvazia se nada mudou desde que foi salvo.
- As parcelas entram todas de uma vez ou nenhuma. O `id` da primeira é o do grupo, e o total também é comparado.
- As tags de "Criar com IA" vão depois do lançamento: a tentativa que valeu leva as que tinha.
- O `id` de uma empresa é escolhido pelo banco. Ela é reconhecida por ser da pessoa, não estar na lista que o formulário
  viu e ter um nome pedido ali. Quem lembra disso é o formulário, e esquece ao fechar: nenhuma outra muda de nome.

## Datas e leitura de listas

O servidor conta os dias em UTC e, em São Paulo, o dia dele vira às 21h. No aplicativo:

- Hoje é `localDate()`; o dia de uma baixa é `settledDate(paid_at)`. Nunca
  `toISOString().slice(0, 10)`.
- Uma baixa feita agora grava `settledNow()`, que cai no mesmo dia para a pessoa e
  para o servidor. Em outro dia, `settledOn(dia)`.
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
<PageHeader title="…" actions={…} />
{!loading && !loadFailed && items.length > 0 && <MetricStrip label="…">…</MetricStrip>}
{showForm && <form className="panel form-panel">…{formError && <Notice tone="error">…</Notice>}</form>}
{!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
<section className="panel table-panel">
  {loading ? <LoadingState label="…" />
    : loadFailed ? <LoadErrorState title="…" message={error} onRetry={load} />
    : items.length === 0 ? <EmptyState title="…" action={…}>…</EmptyState>
    : <div className="table-scroll table-scroll--sticky"><table>…</table></div>}
</section>
```

`loadFailed` só vale quando não há nada para mostrar. Se a leitura falhar com
dados na tela, eles ficam e o erro aparece em um `Notice`. Ele vem de `loaded`, que diz se a
última leitura deu certo, e não da mensagem: abrir o formulário limpa a mensagem, e a lista
que não foi lida diria que está vazia.

O que o formulário recusa é dito nele (`formError`); o resto, acima da lista (`error`), com o
formulário aberto ou não. Excluir o registro que está aberto no formulário fecha o
formulário. O que é gravado em mais de uma etapa sabe o que já entrou quando para no meio, e
salvar de novo não repete nada (itens de uma proposta, importação de extrato).

Enquanto o formulário é salvo, o que o fecharia ou o encheria com outro registro fica parado,
como o mês do Planejamento (`MonthPicker` com `disabled`).

Mudar um registro que foi excluído em outro computador, ou que a pessoa não pode mais mudar,
não dá erro no banco, só não muda nada. A tela confere se alguma linha voltou, pergunta qual
dos dois aconteceu (`whyUnsaved`, em `lib/recordUses.ts`), diz isso e deixa o formulário aberto.

O que mudou em outro lugar não é desfeito pela edição que já estava aberta. Lançamentos e
Recorrências só gravam se o registro ainda está como o formulário o abriu. Se não está, nada é
salvo: o formulário recebe o que é novo, mantém o que a pessoa mudou, e ela confere e salva de
novo. Uma proposta que mudou, nela ou nos itens, precisa ser aberta de novo, porque o total dela
é o deles.

### Telas de entrada

Login, escolha da empresa e primeiro acesso usam `EntryLayout`: uma coluna, com a marca, uma
pergunta por vez num quadro e, abaixo dele, `notes` com o que vale saber naquele momento. Quem
chega aqui já tem o programa: nada de frase de venda nem lista de recursos.

### Valora IA

- A conversa vazia é uma pergunta e duas listas de exemplos, "Perguntar" e "Registrar". Tocar
  num exemplo envia. Sem ícone grande, sem cartões e sem barra de título: o título só aparece
  quando há uma conversa aberta.
- A resposta é texto na página, sem avatar nem balão; o que a pessoa escreveu fica à direita,
  num fundo leve. Só uma ação proposta ganha moldura.
- A espera usa o mesmo `.spinner` do resto do programa.

### Extrato do banco

`lib/statementImport.ts` lê o que os bancos exportam: data com ou sem o ano, o sinal antes ou
depois do valor, acentos em Windows-1252 ou UTF-16, as linhas de título acima dos nomes das
colunas, e a planilha que na verdade é um texto ou uma página. O mês só vem antes do dia quando o
próprio arquivo prova. A linha que não dá para entender fica de fora, sem data nem valor
inventados.

O que não é um movimento também fica de fora: o saldo e o total, quando a linha não diz mais nada
("SALDO DO DIA" sim, "Saldo da obra" não), e o que está embaixo de "Lançamentos futuros" ou na
folha com esse nome, mesmo que o arquivo comece por aí. A palavra que um banco novo usar no saldo
entra em `BALANCE_WORDS`; a que chegou sem uma letra com acento vale quando as outras encaixam em
uma delas ("SALDO DI?RIO" sim, "Saldo sal?o" não). As duas telas dizem, onde se vê sem rolar a
lista, quantas linhas ficaram de fora e por quê (`leftOutOfStatement`): nada some sem aviso. Se não
sobra nenhum movimento, o arquivo é recusado e a mensagem diz o que ele tem.

Sem uma descrição, vale o que o movimento é (Pix, tarifa) e de quem ou para quem. O que o banco
escreve na linha de baixo, como quem pagou, vai junto, depois de " • ".

Se é entrada ou saída, cada linha diz por si. O D ou o C, ou "Entrada" e "Saída", em uma coluna
feita para isso, vale mais do que o sinal: ali o menos é de um estorno. O sinal vale mais do que
as outras palavras, porque "Débito" e "Crédito" também são formas de pagar. Com uma coluna para
as entradas e outra para as saídas, o valor está nelas, e o "Total" é o saldo; nas de um
contador está o número das contas, e o valor fica na coluna "Valor". Se só sobram as palavras,
"débito" e "saída" valem mais, e entre as outras vale a primeira: "Pix recebido - Compra de
camisa" é uma entrada. O que foi desfeito troca de lado: "Devolução de compra" é uma entrada, e
"Estorno de venda", uma saída. A linha que não diz entra como receita, e a tela conta quantas são
e pede para conferir (`sidelessStatement`). A fatura de um cartão é recusada, com o motivo: nela a
compra não tem sinal e entraria como receita. O lugar dela é "Importar fatura", em Cartões.

Na Conciliação, cada linha é gravada com o número que o banco deu a ela ou, sem ele, com o
lugar dela no arquivo. Por isso as que ficam de fora também contam no lugar das outras. Quando
o número é de muitas, ou outra linha ocupa aquele lugar, o dia e o valor vão junto, para uma
não passar por outra já conciliada. Com o mesmo número e o mesmo valor em dias próximos, a tela
pergunta ("Duplicidade?"). No Open Finance o número é de um movimento só: se o valor é outro,
foi o banco que corrigiu. O que a pessoa decidiu (ignorar, deixar sem categoria) vale enquanto
o extrato está aberto, também depois de confirmar as outras linhas.

A conta em aberto do mesmo valor também é oferecida na linha, de 60 dias depois do vencimento a 31
antes, seja qual for a conta em que foi prevista (`openBillsFor`). Confirmada, recebe a baixa no dia
e na conta do banco e só então é conciliada. A tela só sugere a baixa quando uma conta se destaca
das outras, foi prevista ali ou em nenhuma conta e nenhuma outra linha nem lançamento já pago pode
ser ela (`suggestBills`). Na dúvida a linha fica em "Revisar": criar um lançamento repetiria a
conta. A automação nunca dá baixa. O que está em um cartão fica de fora: é pago com a fatura.

Em Importar extrato vale a mesma regra, com `settleBill` nas duas telas. Ali nada guarda qual linha
pagou a conta: um lançamento já pago no mesmo dia, na mesma conta e com o mesmo valor, mas com outra
descrição, também deixa a linha em "Revisar". Importar de novo o mesmo arquivo cai nesse caso. A
linha em "Revisar" não entra até a pessoa escolher, nem com "Selecionar todos". Se a importação
para no meio, as decisões ficam, e o que já recebeu a baixa aparece como "Já existe nesta conta".

Até a 1.0.49 os arquivos em Windows-1252 perdiam os acentos, e da linha com mais de um texto só
um era salvo. O que foi salvo assim ainda é reconhecido (`savedSignatures`): primeiro a linha que
diz tudo igual, depois a que diz só uma parte. Na Conciliação, esta só quando há uma linha salva
para cada linha do arquivo que pode ser ela: na dúvida a tela pergunta, em vez de esconder uma
linha nova. Em Importar extrato são marcadas tantas linhas quantas já estão na conta.

### Pagamento de fatura no extrato

As compras de um cartão já são as despesas. Por isso a linha do banco que paga a fatura não vira outra:
`lib/cardPayment.ts` a reconhece (`paysCardBill`) e procura a fatura dela (`matchCardPayments`). Testes:
`test-card-payments.mjs`, com meses de faturas simulados, e `verify-card-payment.mjs`. Não há nada novo no banco de dados.

- Em aberto com o mesmo valor, a fatura recebe a baixa no dia do banco, com todas as compras dela (`settleCardBill`). Já
  paga nesta conta com o mesmo valor, a linha aparece como "Já existe nesta conta". Vale o vencimento, até 14 dias
  antes ou depois: o dia da baixa em Cartões é o do clique.
- O banco e a fatura podem diferir em até dez centavos (`CENTS_APART`), porque a soma das parcelas arredonda. A baixa sai do
  mesmo jeito, e a diferença é gravada para o saldo ficar igual ao do banco: a mais, entra na fatura; a menos, como um
  lançamento de entrada, porque o cartão só aceita despesas.
- Paga em partes, a fatura recebe uma baixa só, no dia do último pagamento, quando as linhas seguidas que dizem pagar cartão
  somam o valor dela (`together`), a primeira até 24 dias antes do vencimento. Antes disso, pode ser da
  fatura anterior. As linhas andam juntas: escolher, desmarcar ou mudar uma vale para todas. Se há dois jeitos de somar, ou
  outra fatura que possa ser a delas, todas esperam. Limite: as partes precisam estar no mesmo arquivo, e pagar só uma
  parte da fatura não tem como ser gravado.
- Fica em "Revisar", com o motivo: outro valor, paga em outra conta, duas faturas possíveis, uma mais antiga ainda em
  aberto, uma já paga nestes dias, o nome de outro cartão, uma conta comum de mesmo valor ou nenhuma fatura. Um boleto ou Pix que
  não diz o que pagou só é comparado pelo valor da fatura inteira, até 7 dias do vencimento, e nunca é decidido sozinho.
- "Fatura" com outro nome ao lado, como o da operadora do telefone, é uma conta comum, a não ser que seja o nome de um
  cartão da empresa. Sem nenhum cartão cadastrado, nada muda. O nome de um banco novo entra em `SAID_OF_ALL` e `BANK`.
- Na Conciliação a linha só espera em "Revisar": lá cada linha fica ligada a um lançamento, e a fatura tem vários. As
  compras pagas de um cartão não são oferecidas para nenhuma linha. Limites: um boleto ou Pix que não diz que é de cartão
  não é comparado com as faturas, e "Ignorar movimentação" não fica guardado para a próxima vez.

### Pix e boleto pagos no crédito

O banco põe na conta o valor que o cartão empresta, e o Pix sai no mesmo dia. A compra está na fatura, com as taxas. Por
isso as duas linhas do extrato esperam em "Revisar", com o motivo (`matchCardCredits`, em `lib/cardPayment.ts`), e o normal é
nenhuma entrar. Isso vale também sem cartão cadastrado, porque o pagamento da fatura já é a despesa. Na Conciliação, elas esperam e
o texto manda escolher "Ignorar movimentação". A frase de um banco novo entra em `ADDED_BY_CARD`.

### Fatura do cartão

`lib/cardBill.ts` lê o arquivo, `lib/cardBillPlan.ts` compara com o que já está no cartão e
`CardBillImportDialog` mostra. Testes: `test-card-bills.mjs`, que também simula meses de faturas em várias ordens, e
`verify-card-bill-import.mjs`. Não há nada novo no banco de dados.

- As colunas são achadas pelo nome, e o nome pode vir de novo a cada cartão. O valor é o que está em reais. Um banco
  novo entra no teste com um exemplo inventado do arquivo dele.
- Na planilha a compra não tem sinal, e no OFX ela tem um menos. Um arquivo só é lido ao contrário com prova: a
  maioria das compras do outro lado e o pagamento deste, ou quase todas elas do outro lado. Estorno não serve de prova.
- O pagamento da fatura anterior, o saldo e o total ficam de fora, e a janela conta quantos são. A linha sem data, sem
  valor ou sem descrição é citada em um aviso, e o resumo deixa de dizer "Igual ao arquivo". PDF não é lido, e o extrato
  de uma conta é recusado, com o lugar dele.
- O banco de dados só aceita despesas no cartão. Por isso um estorno é descontado da compra que ele nomeia. Sem
  nenhuma, a pessoa escolhe. Se a compra já está gravada ou nada comporta o estorno, a janela diz quanto a fatura fica
  maior e manda para Lançamentos. A compra anulada não entra, nem as parcelas seguintes dela.
- "Parcela 3 de 10" cria da 3 à 10, cada uma na sua fatura, com a descrição que "Nova compra" usa. As que já existem
  não são criadas, seja qual for a ordem em que as faturas são importadas. O valor pode variar de um centavo por
  parcela. As parcelas antecipadas que estão no arquivo não são criadas de novo nas faturas seguintes. Limite: a parcela
  que um estorno anulou por inteiro não deixa registro, e uma fatura mais antiga importada depois a cria.
- O Nubank dá às parcelas depois da primeira o dia em que a fatura abriu. Nesse dia, 3/6 e 4/6 iguais são duas compras de meses
  diferentes, e não uma antecipada (`tellsNoDay`). Vale só para "Loja - Parcela 3/6", como ele escreve: os outros bancos dão
  o dia da compra. As antecipadas têm o dia em que foram pagas, e se juntam à deste mês ou à primeira.
- A fatura é escolhida entre os vencimentos do cartão, para as compras ficarem juntas em "Faturas em aberto". Vale o
  que o arquivo diz e, sem isso, a fatura da maioria das compras à vista. Quando a maioria das compras já está em outra
  fatura, um aviso diz qual.
- Duas compras iguais são duas compras: são marcadas tantas quantas já estão no cartão. Fica em "Revisar", fora de
  "Selecionar todas", a linha que tem na fatura outra compra do mesmo valor, a mesma compra com outro valor, ou a mesma
  parcela em outra fatura. A marca feita pela pessoa vale só para aquele cartão, aquela fatura e aquele estado.
- Uma compra em andamento pode ter sido digitada só com as parcelas que faltavam. Por isso "3/10" espera também quando há
  na fatura uma "1/8" do mesmo valor, ou quando uma "1/7" começa em uma das seguintes e termina junto com ela. No segundo
  caso, o aviso diz o valor e a data para lançar a parcela que falta nesta fatura. Cada compra gravada explica uma linha só
  (`mostLikely`): a do mesmo nome, depois a que tem uma palavra dele, e depois a da mesma parcela ou com o mesmo número de
  parcelas pela frente. Limite: digitada com outro valor, a compra entra de novo sem aviso.
- Cada parcela leva um `id` escolhido na janela, e uma compra nunca é dividida entre dois envios. Se a resposta se
  perde, a lista é lida de novo e diz o que entrou. Se essa leitura também falha, "Conferir de novo" diz, e até lá o cartão, a
  fatura e o arquivo não mudam.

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
- Olhar no claro e no escuro. Uma cor nova entra nos dois blocos de tokens.
- Olhar com o alto contraste do Windows ligado: o que flutua continua com contorno e
  o item aberto continua marcado.
- Percorrer com Tab: todo controle tem foco visível e nome, e nenhum fica embaixo de
  uma barra.
