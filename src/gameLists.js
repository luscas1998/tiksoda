// Lista básica do Minecraft, usada até o mod mandar a lista completa do seu jogo (com os mods).
const m = (s) => s.trim().split('\n').map((l) => { const [id, name] = l.trim().split('|'); return [`minecraft:${id}`, name]; });
export const BASIC = {
  mobs: m(`zombie|Zumbi
    skeleton|Esqueleto
    creeper|Creeper
    spider|Aranha
    cave_spider|Aranha-das-cavernas
    enderman|Enderman
    witch|Bruxa
    slime|Slime
    phantom|Phantom
    blaze|Blaze
    ravager|Devastador
    warden|Warden
    wither|Wither
    chicken|Galinha
    cow|Vaca
    pig|Porco
    sheep|Ovelha
    wolf|Lobo
    cat|Gato
    iron_golem|Golem de ferro`),
  items: m(`diamond|Diamante
    emerald|Esmeralda
    iron_ingot|Barra de ferro
    gold_ingot|Barra de ouro
    netherite_ingot|Barra de netherita
    golden_apple|Maçã dourada
    enchanted_golden_apple|Maçã dourada encantada
    cooked_beef|Bife
    bread|Pão
    totem_of_undying|Totem da imortalidade
    ender_pearl|Pérola do ender
    arrow|Flecha
    torch|Tocha
    dirt|Terra`),
  effects: m(`speed|Velocidade
    slowness|Lentidão
    jump_boost|Supersalto
    strength|Força
    regeneration|Regeneração
    fire_resistance|Resistência ao fogo
    night_vision|Visão noturna
    blindness|Cegueira
    darkness|Escuridão
    nausea|Náusea
    levitation|Levitação
    invisibility|Invisibilidade`),
};
