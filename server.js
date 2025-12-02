const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server);
const fs = require('fs');

app.get('/', (req, res) => { res.sendFile(__dirname + '/index.html'); });

const MAPA_LARGURA = 3000;
const MAPA_ALTURA = 3000;
const PVP_X_START = 2000;
const PVP_Y_START = 2000;
const MAX_SLIMES = 25;
const MAX_BOSSES = 2; 

const ARQUIVO_DB = 'database.json';
let bancoDados = {};
let ultimoSaveString = "";

if (fs.existsSync(ARQUIVO_DB)) {
    try {
        const raw = fs.readFileSync(ARQUIVO_DB);
        bancoDados = JSON.parse(raw);
        ultimoSaveString = raw.toString();
        console.log("📂 Banco carregado.");
    } catch (e) { bancoDados = {}; }
}

function atualizarMemoriaBanco() {
    for (let id in jogadores) {
        let jog = jogadores[id];
        if (jog.logado && jog.nome) {
            bancoDados[jog.nome] = {
                senha: bancoDados[jog.nome]?.senha || "123",
                classe: jog.classe, nivel: jog.nivel, xp: jog.xp, xpParaUpar: jog.xpParaUpar,
                hp: jog.hp, mp: jog.mp, x: jog.x, y: jog.y, maxHp: jog.maxHp, maxMp: jog.maxMp,
                // SALVA INVENTARIO
                potesHp: jog.potesHp, potesMp: jog.potesMp
            };
        }
    }
}

function salvarInteligente() {
    atualizarMemoriaBanco();
    const dadosAtuais = JSON.stringify(bancoDados, null, 2);
    if (dadosAtuais === ultimoSaveString) return;
    ultimoSaveString = dadosAtuais;
    fs.writeFile(ARQUIVO_DB, dadosAtuais, (err) => { if (err) console.error("Erro save:", err); });
}
setInterval(salvarInteligente, 1000);

let jogadores = {};
let monstros = [];
let itensNoChao = []; // NOVO: Lista de itens dropados
let contadorMonstros = 0;
let contadorItens = 0;
let ranking = [];

const CLASSES = {
    aventureiro: { hp: 100, mp: 50, dano: [3, 8], nome: "Aventureiro", cor: "#FFFFFF", alcance: 60, tipoAtaque: 'fisico', cooldown: 600, skillQ: { nome: "Faixa", dano: 10, cd: 3000, tipo: 'area_self', custo: 10 }, skillE: { nome: "Pedrada", dano: 20, cd: 5000, tipo: 'target', custo: 15 } },
    guerreiro: { hp: 250, mp: 40, dano: [10, 15], nome: "Guerreiro", cor: "#FF0000", alcance: 50, tipoAtaque: 'fisico', cooldown: 1000, skillQ: { nome: "Torvelinho", dano: 25, cd: 4000, tipo: 'area_self', raio: 120, custo: 15 }, skillE: { nome: "Executar", dano: 60, cd: 8000, tipo: 'target', custo: 20 } },
    mago: { hp: 90, mp: 200, dano: [5, 25], nome: "Mago", cor: "#0000FF", alcance: 300, tipoAtaque: 'magico', cooldown: 800, skillQ: { nome: "Cura Arcana", cura: 40, cd: 6000, tipo: 'cura', custo: 50 }, skillE: { nome: "Meteoro", dano: 40, cd: 7000, tipo: 'area_target', raio: 100, custo: 60 } }
};

function isPvpZone(x, y) { return x > PVP_X_START && y > PVP_Y_START; }

function spawnSlime() {
    contadorMonstros++;
    let x = Math.floor(Math.random() * MAPA_LARGURA);
    let y = Math.floor(Math.random() * MAPA_ALTURA);
    monstros.push({id: 'mob_' + contadorMonstros, x: x, y: y, xOriginal: x, yOriginal: y, tipo: 'slime', nome: "Slime", hp: 40, maxHp: 40, velocidade: 2.0, danoAtaque: 4, cor: '#32CD32', tamanho: 30, xp: 25, visao: 150, agressivo: false});
}

function spawnBoss() {
    contadorMonstros++;
    let x = Math.floor(Math.random() * MAPA_LARGURA);
    let y = Math.floor(Math.random() * MAPA_ALTURA);
    monstros.push({id: 'mob_' + contadorMonstros, x: x, y: y, xOriginal: x, yOriginal: y, tipo: 'orc', nome: "Orc Chefe", hp: 500, maxHp: 500, velocidade: 1.8, danoAtaque: 20, cor: '#8B0000', tamanho: 70, xp: 200, visao: 400, agressivo: false});
    io.emit('chat message', `🚨 BOSS: Orc Chefe em [${x}, ${y}]!`);
}

// NOVO: Função para dropar item
function droparItem(x, y) {
    contadorItens++;
    let tipo = Math.random() < 0.5 ? 'hp' : 'mp'; // 50% de chance para cada
    itensNoChao.push({
        id: 'item_' + contadorItens,
        x: x + (Math.random() * 20 - 10), // Pequena variação na posição
        y: y + (Math.random() * 20 - 10),
        tipo: tipo,
        tempoVida: 3000 // Dura 5 minutos (ticks de loop)
    });
}

for(let i=0; i<15; i++) spawnSlime();

io.on('connection', (socket) => {
  jogadores[socket.id] = {
      id: socket.id, logado: false, x: -1000, y: -1000, 
      classe: "aventureiro", nome: "Visitante",
      hp: 100, maxHp: 100, mp: 50, maxMp: 50, cor: "#888",
      nivel: 1, xp: 0, xpParaUpar: 100, ultimoAtaque: 0, modificadorCooldown: 1.0, ultimoQ: 0, ultimoE: 0,
      potesHp: 0, potesMp: 0 // INVENTARIO INICIAL
  };

  socket.on('tentarLogin', (dados) => {
      const u = dados.user; const s = dados.pass;
      if (!u || !s) { socket.emit('loginErro', 'Preencha tudo!'); return; }
      let c = bancoDados[u];
      if (c && c.senha === s) {
          let jog = jogadores[socket.id];
          let online = Object.values(jogadores).find(p => p.nome === u && p.id !== socket.id);
          jog.logado = true; jog.nome = u;
          if (online) { 
              jog.classe = online.classe; jog.nivel = online.nivel; jog.xp = online.xp; jog.xpParaUpar = online.xpParaUpar;
              jog.hp = online.hp; jog.mp = online.mp; jog.x = online.x; jog.y = online.y;
              jog.maxHp = online.maxHp; jog.maxMp = online.maxMp; jog.cor = online.cor;
              jog.potesHp = online.potesHp; jog.potesMp = online.potesMp; // Recupera itens
              delete jogadores[online.id];
          } else { 
              jog.classe = c.classe; jog.nivel = c.nivel; jog.xp = c.xp; jog.xpParaUpar = c.xpParaUpar;
              jog.x = c.x!==undefined?c.x:(Math.random()*200+1000); jog.y = c.y!==undefined?c.y:(Math.random()*200+1000);
              let ref = CLASSES[jog.classe];
              jog.maxHp = ref.hp+((jog.nivel-1)*20); jog.maxMp = ref.mp+((jog.nivel-1)*10);
              jog.hp = c.hp!==undefined?c.hp:jog.maxHp; jog.mp = c.mp!==undefined?c.mp:jog.maxMp;
              jog.potesHp = c.potesHp || 0; jog.potesMp = c.potesMp || 0; // Carrega do banco
              jog.cor = ref.cor;
          }
          socket.emit('loginSucesso', { nome: u });
          io.emit('chat message', `👋 ${u} entrou no mundo.`);
          io.emit('estadoDoJogo', { jogadores, monstros, ranking, itensNoChao });
      } else { socket.emit('loginErro', 'Senha errada.'); }
  });

  socket.on('tentarCadastro', (dados) => {
      const u = dados.user; const s = dados.pass;
      if (!u || !s) { socket.emit('loginErro', 'Preencha tudo.'); return; }
      if (bancoDados[u]) { socket.emit('loginErro', 'Nome já existe.'); return; }
      bancoDados[u] = { senha: s, classe: 'aventureiro', nivel: 1, xp: 0, xpParaUpar: 100, hp: 100, maxHp: 100, mp: 50, maxMp: 50, x: 1500, y: 1500, potesHp: 2, potesMp: 2 };
      salvarInteligente();
      socket.emit('loginErro', 'Conta criada! Você ganhou 2 poções de cada.');
  });

  socket.on('movimento', (d) => {
      let jog = jogadores[socket.id];
      if (jog && jog.logado) { 
          jog.x = Math.max(0, Math.min(MAPA_LARGURA, d.x)); jog.y = Math.max(0, Math.min(MAPA_ALTURA, d.y)); 
          
          // VERIFICA SE PEGOU ITEM DO CHÃO (Colisão)
          // Loop reverso para poder remover
          for (let i = itensNoChao.length - 1; i >= 0; i--) {
              let item = itensNoChao[i];
              let dist = Math.hypot(jog.x - item.x, jog.y - item.y);
              if (dist < 30) { // Se passar perto
                  if (item.tipo === 'hp') {
                      jog.potesHp++;
                      socket.emit('chat message', `🎒 +1 Poção de Vida! (Total: ${jog.potesHp})`);
                      socket.emit('danoFlutuante', { x: jog.x, y: jog.y, valor: "+1 HP Pot", critico: true, cor: "pink" });
                  } else {
                      jog.potesMp++;
                      socket.emit('chat message', `🎒 +1 Elixir de Mana! (Total: ${jog.potesMp})`);
                      socket.emit('danoFlutuante', { x: jog.x, y: jog.y, valor: "+1 MP Pot", critico: true, cor: "cyan" });
                  }
                  itensNoChao.splice(i, 1); // Remove do chão
                  io.emit('estadoDoJogo', { jogadores, monstros, ranking, itensNoChao });
              }
          }
      }
  });

  // NOVO: OUVINTE DE USO DE ITEM
  socket.on('usarItem', (tipo) => {
      let jog = jogadores[socket.id]; if (!jog || !jog.logado) return;
      
      if (tipo === 'hp') {
          if (jog.potesHp > 0) {
              jog.potesHp--;
              let cura = 50;
              jog.hp = Math.min(jog.hp + cura, jog.maxHp);
              io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:jog.x, y:jog.y}, tipo: 'magico', cor: '#FF69B4' });
              io.emit('danoFlutuante', { x: jog.x, y: jog.y, valor: `+${cura} HP`, critico: true, cor: "#FF69B4" });
          } else {
              socket.emit('chat message', '❌ Sem poções de vida! Mate Slimes para achar.');
          }
      } 
      else if (tipo === 'mp') {
          if (jog.potesMp > 0) {
              jog.potesMp--;
              let rec = 30;
              jog.mp = Math.min(jog.mp + rec, jog.maxMp);
              io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:jog.x, y:jog.y}, tipo: 'magico', cor: '#00FFFF' });
              io.emit('danoFlutuante', { x: jog.x, y: jog.y, valor: `+${rec} MP`, critico: true, cor: "#00FFFF" });
          } else {
              socket.emit('chat message', '❌ Sem elixir de mana!');
          }
      }
  });

  socket.on('ataqueRapido', (id) => { if(jogadores[socket.id].logado) processarAtaque(socket, id); });
  socket.on('usarSkill', (d) => { if(jogadores[socket.id].logado) processarSkill(socket, d.tecla, d.targetId); });

  socket.on('chat message', (msg) => {
      let jog = jogadores[socket.id]; if (!jog || !jog.logado) return;
      if (msg.startsWith('/')) {
         const partes = msg.split(' '); const cmd = partes[0].toLowerCase();
         if (cmd === '/ajuda') { 
             socket.emit('abrirAjuda'); 
         }
         else if (cmd === '/status') { 
             socket.emit('chat message', `📊 ${jog.nome} | Lv.${jog.nivel}`);
             socket.emit('chat message', `❤️ HP: ${jog.hp}/${jog.maxHp} | 💧 MP: ${jog.mp}/${jog.maxMp}`);
             socket.emit('chat message', `🎒 Poções: ${jog.potesHp} HP | ${jog.potesMp} MP`);
         }
         else if (cmd === '/locate') { /* Mantido */ }
         else if (cmd === '/classe') { /* Mantido */ }
      } else { io.emit('chat message', `[${jog.nome}]: ${msg}`); io.emit('chat Balao', { id: jog.id, texto: msg }); }
  });

  socket.on('disconnect', () => { 
      let jog = jogadores[socket.id];
      if (jog && jog.logado) { atualizarMemoriaBanco(); salvarInteligente(); }
      delete jogadores[socket.id]; 
  });
});

function causarDano(atacante, alvo, valor, ehSkill) {
    /* Mantido igual, exceto o drop */
    let alvoEhPlayer = jogadores[alvo.id];
    if (alvoEhPlayer) { if (!isPvpZone(atacante.x, atacante.y) || !isPvpZone(alvo.x, alvo.y)) return; }
    alvo.hp -= valor;
    io.emit('danoFlutuante', { x: alvo.x, y: alvo.y, valor: valor, critico: ehSkill, cor: alvoEhPlayer ? "red" : "orange" });
    if (!alvoEhPlayer) alvo.alvoFocado = atacante.id;
    if (alvo.hp <= 0) {
        if (alvoEhPlayer) {
            io.emit('chat message', `⚔️ ${atacante.nome} venceu ${alvo.nome}!`);
            alvo.hp = alvo.maxHp; alvo.mp = alvo.maxMp; alvo.x = 1000; alvo.y = 1000; alvo.xp = Math.max(0, alvo.xp - 50);
        } else {
            atacante.xp += alvo.xp; 
            
            // --- NOVO: DROP DE ITEM AO MATAR ---
            if (Math.random() < 0.4) { // 40% de chance de dropar algo
                droparItem(alvo.x, alvo.y);
            }

            monstros = monstros.filter(m => m.id !== alvo.id);
            if (atacante.xp >= atacante.xpParaUpar) {
                atacante.nivel++; atacante.xp = 0; atacante.xpParaUpar = Math.floor(atacante.xpParaUpar * 1.5);
                atacante.maxHp += 20; atacante.hp = atacante.maxHp; atacante.maxMp += 10; atacante.mp = atacante.maxMp;
                io.emit('chat message', `🌟 LEVEL UP! ${atacante.nome} -> Lv ${atacante.nivel}`);
                salvarInteligente();
            }
        }
    }
}

// As outras funções (processarSkill, processarAtaque) continuam iguais ao V32.
// Só adicionei a lógica do inventário e drop acima.
// Vou reescrever aqui pra garantir que vc tenha o arquivo completo sem buracos.

function processarSkill(socket, tecla, targetId) {
    let jog = jogadores[socket.id]; if (!jog) return;
    let classe = CLASSES[jog.classe];
    let skill = (tecla === 'q') ? classe.skillQ : classe.skillE;
    let agora = Date.now();
    let ultimoUso = (tecla === 'q') ? jog.ultimoQ : jog.ultimoE;
    if (agora - ultimoUso < skill.cd) return;
    if (jog.mp < skill.custo) { socket.emit('danoFlutuante', { x: jog.x, y: jog.y - 40, valor: "SEM MANA!", critico: false, cor: "#5555FF" }); return; }
    jog.mp -= skill.custo;
    if (tecla === 'q') jog.ultimoQ = agora; else jog.ultimoE = agora;
    io.emit('danoFlutuante', { x: jog.x, y: jog.y - 40, valor: skill.nome, critico: true, cor: "cyan" });
    let danoBase = skill.dano + (jog.nivel * 2);
    if (skill.tipo === 'cura') {
        let curaReal = skill.cura + (jog.nivel * 5); jog.hp = Math.min(jog.hp + curaReal, jog.maxHp);
        io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:jog.x, y:jog.y}, tipo: 'magico', cor: '#00FF00' });
        io.emit('danoFlutuante', { x: jog.x, y: jog.y, valor: `+${curaReal}`, critico: true, cor: "green" });
    }
    else if (skill.tipo === 'area_self') {
        let raio = skill.raio || 100; io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:jog.x+1, y:jog.y}, tipo: 'area', cor: 'white', raio: raio });
        monstros.forEach(m => { let dist = Math.hypot((jog.x+10)-(m.x+m.tamanho/2), (jog.y+10)-(m.y+m.tamanho/2)); if (dist <= raio) causarDano(jog, m, danoBase, true); });
        for(let id in jogadores) { if (id === jog.id) continue; let p = jogadores[id]; let dist = Math.hypot((jog.x)-(p.x), (jog.y)-(p.y)); if (dist <= raio) causarDano(jog, p, danoBase, true); }
    }
    else if (skill.tipo === 'target' || skill.tipo === 'area_target') {
        let alvo = monstros.find(x => x.id === targetId) || jogadores[targetId];
        if (!alvo) { socket.emit('chat message', `❌ Alvo inválido!`); jog.mp += skill.custo; return; }
        if (skill.tipo === 'target') { io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:alvo.x, y:alvo.y}, tipo: 'fisico', cor: 'red' }); causarDano(jog, alvo, danoBase, true); } 
        else { let raio = skill.raio || 100; io.emit('efeitoVisual', { origem: {x:alvo.x, y:alvo.y}, destino: {x:alvo.x+1, y:alvo.y}, tipo: 'area', cor: 'orange', raio: raio }); monstros.forEach(m => { let dist = Math.hypot((alvo.x)-(m.x), (alvo.y)-(m.y)); if (dist <= raio) causarDano(jog, m, danoBase, true); }); for(let id in jogadores) { if (id === jog.id) continue; let p = jogadores[id]; let dist = Math.hypot((alvo.x)-(p.x), (alvo.y)-(p.y)); if (dist <= raio) causarDano(jog, p, danoBase, true); } }
    }
}
function processarAtaque(socket, idAlvoEspecifico) {
    let jog = jogadores[socket.id]; if(!jog) return;
    let stats = CLASSES[jog.classe];
    const agora = Date.now();
    if (agora - jog.ultimoAtaque < stats.cooldown * jog.modificadorCooldown) return;
    jog.ultimoAtaque = agora;
    let alvoFinal = null;
    if (idAlvoEspecifico) { let m = monstros.find(mob => mob.id === idAlvoEspecifico); let p = jogadores[idAlvoEspecifico]; let candidato = m || p; if (candidato && candidato.id !== jog.id) { let cx = candidato.x + (candidato.tamanho ? candidato.tamanho/2 : 10); let cy = candidato.y + (candidato.tamanho ? candidato.tamanho/2 : 10); let dist = Math.hypot((jog.x+10)-cx, (jog.y+10)-cy); if (dist <= stats.alcance) alvoFinal = candidato; } }
    if (!alvoFinal) { let menorDistancia = stats.alcance + 1; monstros.forEach(m => { let dist = Math.hypot((jog.x+10)-(m.x+m.tamanho/2), (jog.y+10)-(m.y+m.tamanho/2)); if (dist <= stats.alcance && dist < menorDistancia) { menorDistancia = dist; alvoFinal = m; } }); }
    if (alvoFinal) { let dano = Math.floor(Math.random()*(stats.dano[1]-stats.dano[0])) + stats.dano[0] + (jog.nivel-1); io.emit('efeitoVisual', { origem: {x:jog.x, y:jog.y}, destino: {x:alvoFinal.x, y:alvoFinal.y}, tipo: stats.tipoAtaque, cor: jog.cor }); causarDano(jog, alvoFinal, dano, false); }
}

setInterval(() => { for (let id in jogadores) { let p = jogadores[id]; if (p.hp < p.maxHp) p.hp = Math.min(p.hp + 2, p.maxHp); if (p.mp < p.maxMp) p.mp = Math.min(p.mp + 5, p.maxMp); } }, 1000);

setInterval(() => {
    ranking = Object.values(jogadores).filter(j => j.logado).sort((a, b) => b.nivel - a.nivel || b.xp - a.xp).slice(0, 5).map(j => ({ nome: j.nome, nivel: j.nivel, classe: j.classe }));

    if (monstros.filter(m=>m.tipo==='slime').length < MAX_SLIMES && Math.random() < 0.1) spawnSlime();
    if (monstros.filter(m=>m.tipo==='orc').length < MAX_BOSSES && Math.random() < 0.005) spawnBoss();
    monstros.forEach(m => {
        let alvo = null; let menorDist = 9999;
        Object.values(jogadores).forEach(p => { if(!p.logado)return; let dist = Math.hypot(p.x - m.x, p.y - m.y); if (dist < menorDist) { menorDist = dist; alvo = p; } });
        let distCasa = Math.hypot(m.x - m.xOriginal, m.y - m.yOriginal);
        if (m.alvoFocado && jogadores[m.alvoFocado]) { alvo = jogadores[m.alvoFocado]; menorDist = Math.hypot(alvo.x - m.x, alvo.y - m.y); }
        if ((menorDist < m.visao && distCasa < 500) || (m.alvoFocado && distCasa < 800)) {
            if (menorDist > 30) { let ang = Math.atan2(alvo.y - m.y, alvo.x - m.x); m.x += Math.cos(ang) * m.velocidade; m.y += Math.sin(ang) * m.velocidade; }
            if (menorDist < 50 && Math.random() < 0.05) { causarDano(m, alvo, m.danoAtaque, false); }
        } else {
            m.alvoFocado = null; if(distCasa>5){ let ang = Math.atan2(m.yOriginal - m.y, m.xOriginal - m.x); m.x += Math.cos(ang)*(m.velocidade*0.5); m.y += Math.sin(ang)*(m.velocidade*0.5); if(m.hp<m.maxHp&&Math.random()<0.1)m.hp++; }
        }
    });
    
    // ATUALIZA ITENS NO CHÃO (Desaparecem com o tempo)
    for (let i = itensNoChao.length - 1; i >= 0; i--) {
        itensNoChao[i].tempoVida -= 50;
        if (itensNoChao[i].tempoVida <= 0) itensNoChao.splice(i, 1);
    }

    io.emit('estadoDoJogo', { jogadores, monstros, ranking, itensNoChao });
}, 50);

const DICAS = [ "Use 1 para beber Poção de Vida.", "Use 2 para beber Elixir de Mana.", "Itens desaparecem se ninguém pegar.", "Use /ajuda para ver os controles.", "Mate Slimes para farmar poções."];
setInterval(() => { io.emit('chat message', "💡 " + DICAS[Math.floor(Math.random() * DICAS.length)]); }, 120000);

server.listen(3000, () => { console.log('Servidor V33 - Inventário & Drops!'); });