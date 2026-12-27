# Direção visual do Valora

Proposta de 26/12/2026, sobre a versão 1.0.49. **As cinco etapas (base, cor, texto e
Início, ações de linha e tema escuro) estão no programa.** O que está em vigor fica no
`DESIGN_SYSTEM.md`; este documento guarda o porquê.

## A ideia

**O número é o conteúdo; todo o resto recua.** O Valora já segue as medidas das Apple
HIG (escala de texto, cantos, alvos, um botão principal). O que ainda o afasta delas é
a quantidade de coisas que pedem atenção ao mesmo tempo: contornos em volta de tudo,
etiquetas coloridas para o que está normal e textos que repetem o título.

## As sete decisões

| | Na 1.0.49 | Direção | Princípio |
| --- | --- | --- | --- |
| 1. Grupos | Painel com contorno e sombra | Branco sobre cinza `#eff1f4`, sem contorno nem sombra; traço só entre itens, começando onde o texto começa | Deferência |
| 2. Menu | Painel branco com contorno, igual ao conteúdo | Faz parte do fundo; só o item aberto é branco | Profundidade |
| 3. Cor de estado | Todo estado tem etiqueta colorida | Só a exceção tem cor ("Em atraso", "Atenção"); o normal é texto cinza | Clareza |
| 4. Vermelho | Problema **e** despesa | Só problema. Despesa tem a cor do texto e o sinal de menos; no gráfico, cinza-azulado `#64748b` | Consistência |
| 5. Verde | Botão, estado, menu, IA | O que se pode acionar, onde você está, dinheiro que entra e progresso dentro do plano | Consistência |
| 6. Botões | Secundário com contorno; no Início, o principal é a IA | Um botão cheio por tela, no que ela serve para fazer; os outros com fundo leve. O Início não tem botão cheio | Clareza |
| 7. Texto | Frase de apoio sob todo título | A frase só fica se disser algo que o título não diz (a data da posição, uma regra de cálculo) | Clareza |

Consequência no **Início**: sai a "Leitura executiva", que repete a faixa de situação, os
números e os orçamentos. A análise passa para a tela Valora IA.

## Medidas

- Título da tela 32 px; número principal 40 px; título de grupo 18 px. O restante da
  escala, os pesos (400, 500, 600), as alturas e os cantos ficam como estão.
- Preenchimento leve: `rgb(15 27 45 / 6%)`; com o ponteiro, 10%. No escuro, branco a 8% e 13%.
- Texto secundário `#505d70`, para manter o contraste sobre o fundo cinza.
- Campos continuam com contorno: é o que mostra que ali se escreve.

## Tema escuro

Faz parte da direção, seguindo a escolha do Windows. A profundidade vem de superfícies
mais claras, não de sombra: fundo `#0f1825`, grupo `#1a2738`, janela ou menu `#223247`.
Quem preferir fixa claro ou escuro em Configurações, "Aparência".

## O que não muda

Marca e verde do Valora, fonte do Windows (a da Apple não pode ser distribuída aqui),
ícones, posição do menu, regras financeiras e textos de confirmação. Nada de vidro ou
transparência: já foi tentado na 1.0.44 e na 1.0.47 e retirado.

## Ordem sugerida

1. **Base** (feita): decisões 1, 2, 6 e medidas.
2. **Cor** (feita): decisões 3, 4 e 5. Lançamentos passou a mostrar "Em atraso", como
   Contas a pagar e a receber.
3. **Texto e Início** (feita): decisão 7 e a saída da "Leitura executiva". A análise
   virou a primeira sugestão da Valora IA, e a resposta fica guardada na conversa.
4. **Ações de linha** (feita): "Excluir" deixou de ter o mesmo peso de "Editar" e foi para
   o menu "Mais opções", no fim da linha, com "Desativar", "Pausar" e "Tags e anexos" (o
   antigo "Organizar"). Vale nas tabelas e nos anexos com mais de uma ação por linha; em
   Alertas, nas Conexões bancárias e nas conversas da Valora IA nada mudou de lugar.
5. **Tema escuro** (feita), por último, porque dependia das cores já arrumadas.

## O que foi conferido no protótipo

Início, Lançamentos, Contas a pagar, Alertas, Relatórios, Contas e caixas, Valora IA e
Planejamento, com dados inventados, em claro e escuro, a 1280 × 800; Início, Lançamentos
e Relatórios também a 1000 × 680. Todo texto medido tem contraste de 4,5:1 ou mais (3:1
a partir de 24 px) e nenhuma tela rola para o lado.

Na base, já no programa, foram vistos também login, confirmações, propostas, conciliação,
configurações, DRE, alto contraste do Windows, menu recolhido e a janela de 2560 px.

No tema escuro, já no programa: as 21 telas, Configurações, login, janelas, menus, listas
abertas, calendário e alto contraste. No claro, as 21 telas ficaram idênticas, ponto por
ponto, às de antes.
