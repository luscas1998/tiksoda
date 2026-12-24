import { randomUUID } from 'node:crypto';
import { JsonStore } from './store.js';
import { mediaKind } from './media.js';

// Membros: quando a pessoa X mandar o presente Y, aparece o vídeo Z no overlay /overlay/membros.
// O link é um só; cada vínculo tem o seu vídeo.
const cleanUser = (v) => String(v || '').trim().replace(/^.*tiktok\.com\/@/i, '').replace(/^@/, '').split(/[/?\s]/)[0].slice(0, 60);

export class Members {
  constructor(dataDir, media) {
    this.store = new JsonStore(dataDir, 'membros.json', { members: [] });
    this.media = media;
    this.combos = new Set(); // combos que já mostraram o vídeo
  }

  list() { return this.store.data.members; }

  validate(input) {
    const username = cleanUser(input?.username);
    if (!username) throw new Error('Digite o @ da pessoa.');
    const giftId = String(input?.giftId || '').trim();
    const giftName = String(input?.giftName || '').trim();
    if (!giftId && !giftName) throw new Error('Escolha o presente.');
    const file = String(input?.file || '');
    if (!this.media.exists(file) || !['video', 'imagem'].includes(mediaKind(file))) throw new Error('Escolha o vídeo.');
    const volume = Math.min(100, Math.max(0, Math.round(Number(input?.volume ?? 100)) || 0));
    // O ID continua valendo se a pessoa trocar de @. Mudou o @ no painel: descobre de novo.
    const userId = input.userId && cleanUser(input.userIdOf) === username ? { userId: String(input.userId), userIdOf: username } : {};
    return { username, giftId, giftName, file, volume, enabled: input?.enabled !== false, ...userId };
  }

  check(data, id) {
    const same = this.list().some((m) => m.id !== id && m.username.toLowerCase() === data.username.toLowerCase()
      && (m.giftId ? m.giftId === data.giftId : m.giftName.toLowerCase() === data.giftName.toLowerCase()));
    if (same) throw new Error(`@${data.username} já tem um vídeo pra esse presente.`);
    return data;
  }

  create(input) {
    const m = { id: randomUUID(), ...this.check(this.validate(input)) };
    this.list().push(m);
    this.store.save();
    return m;
  }

  update(id, input) {
    const i = this.list().findIndex((m) => m.id === id);
    if (i < 0) throw new Error('Vínculo não encontrado.');
    this.list()[i] = { id, ...this.check(this.validate({ ...this.list()[i], ...input }), id) };
    this.store.save();
    return this.list()[i];
  }

  remove(id) {
    this.store.data.members = this.list().filter((m) => m.id !== id);
    this.store.save();
  }

  play(m, user = null) {
    return { id: m.id, username: m.username, url: `/midia/${encodeURIComponent(m.file)}`, kind: mediaKind(m.file), volume: m.volume, user };
  }

  // Devolve o que tocar. Combo mostra o vídeo uma vez, já no primeiro presente.
  handle(ev) {
    if (ev.type !== 'gift') return [];
    const key = `${ev.user?.id}|${ev.giftId}|${ev.groupId}`;
    const already = this.combos.has(key);
    if (ev.streaking) {
      this.combos.add(key);
      if (this.combos.size > 500) this.combos.delete(this.combos.values().next().value);
    } else this.combos.delete(key);
    if (already) return [];
    const name = String(ev.user?.username || '').toLowerCase();
    const hits = this.list().filter((m) => m.enabled
      && (m.userId ? m.userId === ev.user?.id : m.username.toLowerCase() === name)
      && (m.giftId ? m.giftId === ev.giftId : m.giftName.toLowerCase() === String(ev.giftName).toLowerCase()));
    for (const m of hits) {
      if (!m.userId && ev.user?.id && !ev.simulated) { m.userId = String(ev.user.id); m.userIdOf = m.username; this.store.save(); }
    }
    return hits.map((m) => this.play(m, ev.user));
  }
}
