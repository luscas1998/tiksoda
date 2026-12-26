# TikSoda

App local para lives do TikTok: overlays, rankings e ações por presente. Roda no seu PC e funciona com o TikTok LIVE Studio.

> Usa a biblioteca não oficial [tiktok-live-connector](https://github.com/zerodytrash/TikTok-Live-Connector) para ler os eventos da live. Ela pode parar de funcionar quando o TikTok muda algo; nesse caso, atualizar a biblioteca costuma resolver.

## Como usar (Windows): app

1. Baixe o `TikSoda.exe` e coloque numa pasta sua (ex.: `Documentos\TikSoda`).
2. Dê dois cliques. Na primeira vez o Windows pode mostrar "O Windows protegeu o computador", porque o app não tem assinatura paga: clique em **Mais informações → Executar assim mesmo**.
3. O painel abre numa janela própria. Digite o seu @ uma vez: ele fica salvo e o app conecta sozinho toda vez que abrir (e espera a live começar, se ainda não estiver no ar).
4. Em **Configurações** dá pra criar atalho na área de trabalho, no menu Iniciar e abrir junto com o Windows.

O app não tem janela preta. Pra fechar na hora, use o botão **Fechar** no menu lateral do painel. Se você só fechar a janela, ele fecha sozinho depois de 1 minuto, a não ser que tenha overlay aberto ou live no ar (dá pra desligar em **Configurações → Windows**). Abrir o exe de novo com ele já rodando só reabre o painel; abrir outra versão fecha a antiga e assume o lugar dela.

**Onde ficam os dados:** em `%APPDATA%\TikSoda` (ações, metas, roletas, mídias, rankings). Se preferir tudo junto do exe (pra levar num pendrive), crie uma pasta `data` ao lado do `TikSoda.exe` antes de abrir. **Configurações → Backup** guarda tudo num arquivo pra levar pra outro PC.

### Como usar sem o exe (Node.js)

1. Instale o [Node.js](https://nodejs.org) (versão LTS), só na primeira vez.
2. Baixe este repositório (botão verde **Code → Download ZIP**) e extraia numa pasta.
3. Dê dois cliques em `iniciar.bat`. Na primeira vez ele instala o que precisa e depois abre o painel em `http://localhost:3330/painel/`.

Nesse modo os dados ficam na pasta `data` do projeto e a janela preta precisa ficar aberta durante a live.

## Painel

Menu lateral com **Início** (conexão, números da live com tempo no ar e pico de espectadores, feed com filtros, rankings, testes), **Overlays** (todos os links por categoria, com tema e prévia), **Ações**, **Metas**, **Roleta**, **TTS** e **Configurações** (conta, desempenho, backup, atalhos do Windows).

Pra gastar pouco PC: as prévias só carregam quando aparecem na tela, e dá pra desligar prévias e animações em **Configurações → Desempenho**. Os overlays no LIVE Studio não são afetados.

## Overlays no TikTok LIVE Studio

Cada overlay tem o seu próprio link, mostrado no painel com botão de copiar.

1. No LIVE Studio, clique em **Adicionar fonte → Link**.
2. Cole o link do overlay, por exemplo `http://tiksoda.localtest.me:3330/overlay/eventos`.
3. Ajuste o tamanho e a posição na cena.

O LIVE Studio não aceita `localhost` nem `127.0.0.1` no campo de link, por isso os links usam `tiksoda.localtest.me`: é um endereço público que aponta pro seu próprio PC (precisa de internet pra funcionar, o que você já tem na live). No OBS qualquer um dos dois funciona.

| Overlay | Link | Status |
|---|---|---|
| Feed de eventos | `/overlay/eventos` | pronto |
| Alertas | `/overlay/alertas` | pronto |
| Ranking de likes | `/overlay/ranking-likes` | pronto |
| Ranking de coins | `/overlay/ranking-coins` | pronto |
| Áudio e vídeo das ações | `/overlay/midia` | pronto |
| Ranking mensal de likes | `/overlay/ranking-mensal-likes` | pronto |
| Ranking mensal de coins | `/overlay/ranking-mensal-coins` | pronto |
| Metas (presente, likes, seguidores, shares, coins) | `/overlay/meta/<id>` (um link por meta) | pronto |
| Hall da fama (maior presente, inscritos, Heart Me) | `/overlay/hall-presentes`, `/overlay/hall-inscritos`, `/overlay/hall-heartme` | pronto |
| Chat | `/overlay/chat` | pronto |
| Roleta | `/overlay/roleta/<id>` (um link por roleta) | pronto |
| TTS (comentários em voz alta) | `/overlay/tts` | pronto |
| Contadores (likes, seguidores, shares, coins, espectadores, presentes) | `/overlay/contadores` | pronto |
| Tocando agora (Spotify) | `/overlay/musica` | pronto |
| Vídeo do YouTube | `/overlay/video` | pronto |

### Clique nos overlays

Com o overlay aberto numa página (ou num monitor dentro do Minecraft, com o WebDisplays), cada clique solta corações. No chat, clicar num comentário fixa ele no topo, em todos os lugares onde o chat está aberto; clicar de novo solta. `?coracoes=0` e `?fixar=0` desligam.

### Temas

Feed, alertas, rankings, chat, TTS, metas e roleta têm 4 temas: **Escuro** (padrão), **Neon**, **Claro** e **Minimalista**. Escolha no seletor ao lado de cada link no painel; a prévia muda na hora e o tema vai no próprio link (`?tema=neon`).

### Opções do feed de eventos

Dá pra ajustar pelo link:

- `?max=6` quantos itens aparecem (padrão 8)
- `?tempo=15` cada item some depois de 15 segundos (padrão: não some)
- `?tipos=gift,follow` quais eventos mostrar (`gift`, `follow`, `share`, `sub` = inscrição, `chat`). Sem a opção, mostra `gift`, `follow` e `sub`

Exemplo: `http://tiksoda.localtest.me:3330/overlay/eventos?max=5&tempo=20&tipos=gift,follow,sub`

### Opções dos alertas

- `?tipos=gift,follow` quais eventos viram alerta (`gift`, `follow`, `share`)
- `?min=10` só presentes de pelo menos 10 coins
- `?tempo=5` segundos que cada alerta fica na tela

Os alertas entram numa fila: um de cada vez, sem atropelar. Follow repetido da mesma pessoa na mesma live não gera alerta de novo.

### Opções dos rankings

- `?top=5` quantas pessoas aparecem (até 20)
- `?titulo=Top%20da%20live` muda o título
- `?fundo=0` tira o fundo escuro
- `?cor=ff4f8b` cor dos números (sem o #)
- `?coroa=0` tira a coroa e o destaque do primeiro lugar

Os rankings contam a live atual. Zeram sozinhos quando você conecta numa live nova e ficam salvos em `data/session.json`, então fechar e abrir o app no meio da live não perde nada. No painel tem o botão **Zerar rankings**.

### Opções do áudio e vídeo

- `?fila=0` toca tudo ao mesmo tempo (padrão: um depois do outro)
- `?volume=80` volume geral, em %
- `?ajustar=0` vídeo no tamanho original (padrão: ocupa a tela toda)

Coloque este overlay em tela cheia no LIVE Studio. No navegador comum o som pode precisar de um clique pra liberar; no LIVE Studio e no OBS não precisa.

### Opções do chat

- `?max=10` quantas mensagens aparecem · `?tempo=30` cada uma some depois de 30 s
- `?tamanho=22` tamanho da letra · `?avatar=0` sem foto
- `?comandos=0` esconde mensagens que começam com `!` · `?presentes=1` mostra presentes no meio do chat

### Opções dos contadores

- `?itens=likes,follows,shares` quais números aparecem (`likes`, `follows`, `shares`, `coins`, `viewers`, `gifts`)
- `?coluna=1` um embaixo do outro · `?tamanho=28` tamanho · `?legenda=0` só os números
- `?ultimo=1` mostra o último seguidor e o último presente

## Metas (aba Metas do painel)

Meta de um **presente** (ex.: Rosa 3/10), de **likes**, **seguidores**, **shares** ou **coins** da live. Cada uma escolhe um modelo: presente pulsando, barra, círculo, número grande ou copo enchendo. A prévia no formulário mostra o modelo antes de criar.

- Textos em cima e embaixo com `{atual}`, `{meta}`, `{faltam}`, `{porcento}`, `{presente}` e `{vezes}`.
- Cada meta tem o seu link: `/overlay/meta/<id>`, com prévia e seletor de tema.
- Ao bater: comemora com confete e escolhe entre recomeçar, **aumentar a meta** (ex.: +1000 likes), ficar "concluída" ou sumir. Pode tocar um áudio ou vídeo da biblioteca.
- Pode zerar sozinha quando você conecta numa live nova (padrão nas metas de likes, seguidores, shares e coins).
- Mostra quem mais ajudou (👑), botões de +1/−1, zerar, editar e ligar/desligar.
- Opções no link: `?cor=ff4f8b`, `?tamanho=150`, `?barra=0` (modelo presente).

## Roleta (aba Roleta do painel)

Você cadastra as opções (com cor, peso e, se quiser, um áudio/vídeo que toca quando cair nela). A roleta gira:

- pelo botão **Girar** do painel;
- quando alguém comenta o comando (padrão `!roleta`), com espera entre giros e opção de liberar só pra quem já mandou presente;
- quando chega o presente escolhido (um giro por envio ou um por presente).

Os giros entram numa fila. Cada roleta tem o seu link `/overlay/roleta/<id>` e por padrão some da tela quando está parada (`?sempre=1` deixa sempre visível, `?tamanho=420` muda o tamanho).

## TTS (aba TTS do painel)

Lê comentários em voz alta no overlay `/overlay/tts`, com um balão mostrando quem escreveu.

- Lê só quem usar o comando (padrão `!falar`) ou todos os comentários.
- Pode liberar só pra quem já mandou presente na live.
- Texto falado configurável (`{nome} disse: {mensagem}`), limite de letras, espera por pessoa e tamanho da fila.
- Filtros: palavrões, links, palavras e usuários bloqueados.
- Voz do Windows (recomendado: o app gera o áudio e funciona em qualquer programa de live) ou voz do navegador. Escolha a voz, a velocidade e o volume, e teste na própria aba. Botões de pular e limpar a fila.
- Pra ter voz em português no Windows: Configurações → Hora e idioma → Fala → Adicionar vozes.

## Música / Spotify (aba Música do painel)

O chat pede música no seu Spotify e o overlay `/overlay/musica` mostra o que está tocando (capa, nome, artista, tempo e quem pediu).

- **Conectar (uma vez só):** crie um app gratuito em [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) com o Redirect URI `http://127.0.0.1:3330/api/spotify/callback` e a Web API marcada, cole o Client ID na aba Música e clique em **Conectar Spotify**. O login fica salvo.
- **Pedir:** `!musica nome da música` (ou link do Spotify) põe na fila, sem cortar a que está tocando. Precisa de **Spotify Premium** e do Spotify aberto no PC.
- **Quem pode pedir:** todo mundo, ou só seguidores, amigos, fã-clube (quem mandou **Heart Me**), assinantes, moderadores ou quem mandou presente na live (pode marcar mais de um).
- Espera por pessoa, pedidos por pessoa, tamanho da fila, duração máxima, bloquear explícitas, artistas/palavras e usuários bloqueados.
- **Pular:** `!pular` por votação (ex.: 3 votos; 1 = pula na hora), com filtro de quem vota, moderador pulando direto e opção de só deixar pular música pedida pelo chat.
- **⭐ Presente que fura a fila:** escolha um presente no painel. Quem mandar passa a música na frente dos pedidos normais. Se ainda não pediu, fica guardado até o fim da live e vale no próximo pedido, sem espera nem limite de fila. Combo de 3 vale por 3 músicas. Essa música tem seu próprio número de votos pra pular; a do presente especial também.
- **🛡️ Presente especial:** escolha um presente no painel. Quem mandar tem a música mais perto de tocar levada pro topo, e ela toca 1:30 sem aceitar `!pular` (nem de moderador). O ⏭ do painel sempre funciona. O overlay `/overlay/especial` mostra o presente pulsando, com texto em arco-íris (`?texto=Especial`).
- **🔊 Efeitos sonoros:** pedido, voto, pulo, fura-fila e presente especial. São gerados pelo próprio app (`public/shared/sons.js`), sem áudio de terceiros. Volume e quais tocam ficam no painel; no link, `?sons=0` e `?volume=70`.
- **Fila:** fica no TikSoda, e a próxima música só vai pro Spotify uns 20 segundos antes de a atual acabar. No painel dá pra furar, proteger ou tirar cada pedido. Fila e fura-filas ficam salvos se o app fechar no meio da live, e zeram em live nova.
- Controles de tocar/pausar/anterior/próxima e pedido de teste no painel.
- **Comandos:** cada campo aceita vários, separados por vírgula (`!musica, !pedir`). Maiúscula e acento não fazem diferença; vale também pro TTS e pra roleta.
- O overlay tem botões de pausar e pular (`?botoes=0` tira) e mostra a votação do `!pular` (quem votou, até zerar, e quantos faltam), a fila com quem pediu e o que cada presente faz.
- Opções do overlay: `?capa=0`, `?pedido=0`, `?barra=0`, `?avisos=0` (sem os avisos de pedido, voto e presente), `?votos=0`, `?oferta=0` (sem a linha dos presentes), `?quem=0` (sem o aviso de quem pode pedir), `?comandos=0` (sem os comandos passando), `?fila=10` (próximos pedidos; 0 esconde), `?pausada=0` (some quando pausa), `?tamanho=120`.

## Vídeos do YouTube (aba Vídeos do painel)

O chat pede um vídeo com `!video` e o overlay `/overlay/video` toca, com som, um por vez.

- **Nada aparece sem você aceitar:** o pedido espera na aba Vídeos (o número fica no menu, em qualquer aba) e só entra na fila quando você clica em **Aceitar**.
- **Pedir:** `!video link do YouTube` ou `!video nome`. Sem chave do Google, o pedido por nome chega com o botão **Procurar** e você cola o link. Com uma chave gratuita da YouTube Data API v3, o TikSoda já traz o vídeo (umas 100 buscas por dia). A chave fica só no PC, fora do backup.
- **Tempo na tela:** 2 minutos por padrão; depois disso o vídeo sai e vem o próximo.
- **Tirar:** `!pular` por votação ou moderador. Com vídeo na tela, o comando vale pro vídeo, não pra música.
- **Spotify:** pausa durante o vídeo e volta quando a fila acaba (dá pra desligar).
- **⭐ Presente que fura a fila:** passa na frente, mas ainda precisa ser aceito. Se for recusado ou não tocar, o fura-fila volta pra pessoa.
- O vídeo só toca com o overlay aberto no programa de live. Vídeos que o dono não deixa tocar fora do YouTube são pulados.
- Opções do overlay: `?fila=3`, `?votos=0`, `?avisos=0`, `?comandos=0`, `?volume=60`, `?tamanho=120`.
- Transmitir vídeo de outras pessoas pode gerar restrição por direitos autorais ou conteúdo não original no TikTok.

## Jogos (aba Jogos do painel)

Liga a live ao **Minecraft Java 1.21.1 com NeoForge**: cada presente, meta de likes, follow, share ou palavra do chat faz algo no seu mundo.

1. Na aba Jogos, clique em **Baixar mod** e coloque o arquivo na pasta `mods` do seu Minecraft.
2. Abra o jogo e entre no mundo. A aba mostra **Conectado** (o TikSoda precisa estar aberto no mesmo PC).
3. Crie as ações. A lista de monstros, itens e efeitos vem do seu jogo, com os outros mods.

O mod procura o TikSoda neste PC; nenhuma porta é aberta no jogo. As ações saem uma por vez, esperam se você morrer ou pausar, e **Parar tudo** limpa a fila e os monstros da live. Por padrão, creeper e TNT vindos da live não quebram blocos; o Wither e outros chefes quebram. Use uma cópia do mundo.

A aba abre na lista de jogos. Em **Minecraft** há dois modos, cada um com suas ações, e só um fica ativo por vez:

- **Minecraft Interativo:** você joga no seu mundo e os presentes mandam monstros, itens, efeitos e o que mais quiser.
  - **Foto de perfil em pixel art:** a foto de quem mandou vira um círculo de blocos em pé no mundo, com o nome embaixo. Marque o local e o tamanho (32, 48 ou 64 blocos) dentro do jogo, tecla **B**. A foto nova substitui a anterior; **Apagar foto** (no painel ou na tecla B) devolve o que estava no lugar.
- **Minecraft TNT:** dentro do Minecraft, tecla **B** (ou `/caixa`). Crie a caixa, encha de blocos e aguente a contagem enquanto o público solta TNT. Contagem, vitórias e quem mais quebrou aparecem no próprio jogo. O terreno que estava ali volta quando você apaga a caixa. No painel, **Ações prontas** cria um conjunto de presentes.

**Chat do TikTok no jogo:** comentários, quem seguiu, quem se inscreveu e presentes (com a quantidade) aparecem no chat do Minecraft, em qualquer modo. Escolha o que mostrar em Jogos → Minecraft.

O código do mod fica em `mod-minecraft/`. Para montar (Java 21): `gradlew build`.

## Leilão (aba Leilão do painel)

Você define o tempo e inicia. O overlay mostra só o tempo e quem mandou quantas moedas dentro dele.

- `/overlay/leilao`: tempo, até 5 pessoas e o vencedor no fim. `/overlay/leilao-compacto`: tempo e os 3 primeiros.
- Começa com 3, 2, 1. Relógio com tic-tac; nos 10 segundos finais fica vermelho e mostra cada presente chegando.
- Combos contam enquanto sobem. Empate: ganha quem chegou no valor primeiro.
- Quando o tempo acaba, espera 3 segundos pelos presentes que ainda estão chegando do TikTok, e então mostra o resultado por 1 minuto.
- Se o app fechar no meio, continua ao abrir. Opções: `?top=5`, `?tictac=0`, `?sons=0`, `?volume=70`, `?tamanho=120`.

## Membros (aba Membros do painel)

Ligue uma pessoa (@), um presente e um vídeo vertical do seu PC. Quando ela mandar o presente, o vídeo aparece em `/overlay/membros` (1080 x 1920). O link é um só pra todos, e os vídeos entram em fila. Combo mostra uma vez.

## Presentes (Configurações)

A lista usada no app inteiro, com ícone e valor, vem em `public/presentes`. O botão "Atualizar lista" baixa a oficial do TikTok, soma os novos e desativa os que saíram. Ela muda por país: um presente só é desativado se não estiver na última lista de nenhum país nos últimos 30 dias nem tiver aparecido em live nos últimos 7. Na sua live, atualiza sozinha uma vez por semana.

Pra guardar no projeto o que o app já capturou: `npm run presentes`.

## Ranking mensal

Ranking de likes e de coins do mês, nos links `/overlay/ranking-mensal-likes` e `/overlay/ranking-mensal-coins` (padrão top 10).

- Conta só quando você está conectado na **sua** live (o @ fica salvo no painel; na primeira conexão ele é preenchido sozinho).
- Eventos de teste não contam.
- Zera sozinho na virada do mês e no botão **Zerar mensal**. O mês fechado vai pro **Histórico** no painel.

## Ações (aba Ações do painel)

Regras do tipo "quando acontecer X, tocar Y":

- **Presente**: ao receber um presente específico, toca um áudio, vídeo ou GIF. Quando mandam vários de uma vez, dá pra escolher:
  - tocar uma vez só (no fim do combo);
  - repetir pela quantidade, um depois do outro (até 10);
  - **cortar e repetir**: cada presente reinicia a mídia na hora, inclusive durante o combo (fica picotado de propósito).
- **Meta de likes**: a cada N likes na live, ou uma vez ao chegar em N likes.

Envie os arquivos na **Biblioteca de mídia** da mesma aba; eles ficam em `data/midia/`. Cada ação tem botão de **Testar**, liga/desliga, editar e apagar.

### Lista de presentes

Nas abas Ações e Metas, o botão **⟳ Atualizar lista do TikTok** baixa a lista oficial de presentes, com ícone, valor e ID. Ele usa a live em que você está conectado; se não estiver, pede o @ de alguém que esteja ao vivo.

Primeiro tenta um pedido direto ao TikTok. Se não der, abre a página da live num Edge ou Chrome invisível do seu PC e pega a lista que a própria página baixa. Pra usar outro navegador, defina a variável `TIKSODA_BROWSER` com o caminho do executável.

O app também continua aprendendo sozinho: todo presente que chega numa live conectada entra na lista (`data/gifts.json`).

## Testar sem estar ao vivo

No painel, a seção **Testar sem estar ao vivo** gera eventos falsos (comentário, presente, combo de rosas, likes, follow, share). Também dá pra mandar um comentário de teste escrito por você (ex.: `!falar oi`, `!roleta`). Eles aparecem no painel e em todos os overlays abertos.

## Para desenvolver

```bash
npm install
npm run dev        # reinicia sozinho ao salvar
npm run build:exe  # gera dist/TikSoda.exe (Windows 64 bits, sem precisar de Node no PC)
```

- `src/main.js` começo do app (confere se já tem um aberto) e `src/instance.js` abrir/fechar
- `src/server.js` servidor web, API e WebSocket
- `src/app.js` pasta de dados, abrir o painel, atalhos do Windows (modo app)
- `scripts/build-exe.mjs` monta o exe (esbuild + pkg, ícone e sem janela preta)
- `src/live.js` conexão com a live
- `src/normalize.js` converte eventos do TikTok num formato simples
- `src/overlays.js` lista de overlays
- `src/session.js` rankings e totais da live
- `src/actions.js` regras de ações (presente/likes → mídia)
- `src/media.js` biblioteca de mídia
- `src/gifts.js` catálogo de presentes
- `src/giftImport.js` baixa a lista oficial de presentes do TikTok
- `src/goals.js` metas (presente, likes, seguidores, shares, coins)
- `src/monthly.js` ranking mensal
- `src/tts.js` leitura de comentários (voz do Windows)
- `src/wheels.js` roletas
- `src/spotify.js` Spotify (pedidos, pular, tocando agora)
- `public/shared/temas.css` temas dos overlays
- `public/panel/` painel
- `public/overlay/` um arquivo HTML por overlay
- `data/` configurações, rankings, ações, presentes e mídias (fica fora do Git)

Veja o [ROADMAP.md](ROADMAP.md) para o que vem a seguir.
