import { EventEmitter } from 'node:events';
import { simulate } from './simulate.js';

// Chat falso: mensagens de mentira em sequência, pra ajustar o overlay do chat sem live.
// Vai só pro overlay do chat: não aciona TTS, música, roleta, ações nem ranking.
const LINES = [
  'Boa noite!! 👋', 'Cheguei agora, o que perdi?', 'kkkkkkkk', 'Que live top 🔥', 'Manda salve pra Recife!',
  'Toca aquela que você tocou ontem', '!musica Evidências', 'Primeira vez aqui, já segui ❤️', '😂😂😂',
  'Alguém sabe o nome dessa música?', 'Sou seu fã', '!pular', 'oi', 'Hoje eu tava precisando dessa live, o dia foi puxado demais e isso aqui salvou minha noite',
  'Boraaa 🚀', 'Que horas começa amanhã?', 'Essa é boa demais 🎶', 'Vim pelo TikTok do meu primo kkk',
];

export class ChatTest extends EventEmitter {
  constructor({ min = 700, max = 2200, total = 120_000 } = {}) {
    super();
    this.times = { min, max, total };
    this.on_ = false;
  }

  get running() { return this.on_; }

  start() {
    if (this.on_) return;
    this.on_ = true;
    this.count = 0;
    this.stopAt = Date.now() + this.times.total; // não fica esquecido na tela
    this.emit('state', true);
    this.step();
  }

  step() {
    if (Date.now() >= this.stopAt) return this.stop();
    const i = this.count++;
    // De vez em quando um presente, que só aparece com ?presentes=1.
    this.emit('event', i % 6 === 5 ? simulate('gift') : simulate('chat', { comment: LINES[i % LINES.length] }));
    this.timer = setTimeout(() => this.step(), this.times.min + Math.random() * (this.times.max - this.times.min));
    this.timer.unref();
  }

  stop() {
    if (!this.on_) return;
    clearTimeout(this.timer);
    this.on_ = false;
    this.emit('state', false);
  }
}
