package br.tiksoda.mod;

import net.minecraft.ChatFormatting;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.Vec3i;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.numbers.BlankFormat;
import net.minecraft.network.protocol.game.ClientboundSetSubtitleTextPacket;
import net.minecraft.network.protocol.game.ClientboundSetTitleTextPacket;
import net.minecraft.network.protocol.game.ClientboundSetTitlesAnimationPacket;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerBossEvent;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.sounds.SoundEvent;
import net.minecraft.sounds.SoundEvents;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.BossEvent;
import net.minecraft.world.Clearable;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.monster.EnderMan;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.LiquidBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructurePlaceSettings;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplate;
import net.minecraft.world.level.saveddata.SavedData;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.scores.DisplaySlot;
import net.minecraft.world.scores.Objective;
import net.minecraft.world.scores.ScoreHolder;
import net.minecraft.world.scores.criteria.ObjectiveCriteria;
import net.neoforged.neoforge.event.level.ExplosionEvent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * O jogo da caixa: você enche de blocos, o público solta TNT.
 * Cheia, começa a contagem; se ela chegar ao fim, você ganha e a caixa esvazia.
 */
final class Box extends SavedData {
    static final String TNT = "tiksodaCaixa";   // força da TNT da caixa
    private static final String FROM = "tiksodaDe";
    private static final String OBJECTIVE = "tiksoda_caixa";
    private static final int MARGIN = 2, ABOVE = 16, SILENT = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE | Block.UPDATE_SUPPRESS_DROPS;

    /** Retrato para o menu do jogo, que roda em outra thread. */
    record View(boolean exists, int size, int height, String walls, int timer, boolean push, int wins) { }
    static volatile View view = new View(false, 9, 9, "rocha", 10, true, 0);

    /** Modo Minecraft TNT ligado no TikSoda. Desligado, a caixa fica no mundo, mas parada e sem placar. */
    static volatile boolean active = true;
    private boolean resting;

    // ---------- o que fica salvo no mundo ----------
    private boolean exists;
    private ResourceKey<Level> dim = Level.OVERWORLD;
    private BlockPos floor = BlockPos.ZERO; // centro do chão
    private int size = 9, height = 9, timer = 10, wins;
    private String walls = "rocha";
    private boolean push = true;
    private CompoundTag before = new CompoundTag(); // o terreno que estava aqui
    private BlockPos beforeAt = BlockPos.ZERO;
    private final Map<String, Integer> broke = new HashMap<>();
    private String oldSidebar = "";
    private boolean caged;

    // ---------- só enquanto o jogo está aberto ----------
    private record Drop(String who, float power) { }
    private record Thief(EnderMan mob, String who, long at) { }
    private final ArrayDeque<Drop> drops = new ArrayDeque<>();
    private final List<PrimedTnt> falling = new ArrayList<>();
    private final List<Thief> thieves = new ArrayList<>();
    private final ServerBossEvent bar = new ServerBossEvent(Component.empty(), BossEvent.BossBarColor.YELLOW, BossEvent.BossBarOverlay.PROGRESS);
    private long now, nextCount, cageEnd;
    private int count = -1, toFill, fillRate = 1, filled;
    private Vec3 cageBack;
    private boolean boardDirty = true;

    static Box of(MinecraftServer server) {
        return server.overworld().getDataStorage().computeIfAbsent(new SavedData.Factory<>(Box::new, Box::load), "tiksoda_caixa");
    }

    private static Box load(CompoundTag t, HolderLookup.Provider reg) {
        Box b = new Box();
        b.exists = t.getBoolean("exists");
        b.dim = ResourceKey.create(Registries.DIMENSION, ResourceLocation.parse(t.getString("dim")));
        b.floor = BlockPos.of(t.getLong("floor"));
        b.size = t.getInt("size"); b.height = t.getInt("height"); b.timer = t.getInt("timer"); b.wins = t.getInt("wins");
        b.walls = t.getString("walls"); b.push = t.getBoolean("push");
        b.before = t.getCompound("before"); b.beforeAt = BlockPos.of(t.getLong("beforeAt"));
        b.oldSidebar = t.getString("sidebar"); b.caged = t.getBoolean("caged");
        CompoundTag who = t.getCompound("broke");
        for (String k : who.getAllKeys()) b.broke.put(k, who.getInt(k));
        return b;
    }

    @Override public CompoundTag save(CompoundTag t, HolderLookup.Provider reg) {
        t.putBoolean("exists", exists); t.putString("dim", dim.location().toString()); t.putLong("floor", floor.asLong());
        t.putInt("size", size); t.putInt("height", height); t.putInt("timer", timer); t.putInt("wins", wins);
        t.putString("walls", walls); t.putBoolean("push", push);
        t.put("before", before); t.putLong("beforeAt", beforeAt.asLong());
        t.putString("sidebar", oldSidebar); t.putBoolean("caged", caged);
        CompoundTag who = new CompoundTag();
        broke.forEach(who::putInt);
        t.put("broke", who);
        return t;
    }

    private void changed() {
        setDirty();
        boardDirty = true;
        view = new View(exists, size, height, walls, timer, push, wins);
    }

    boolean exists() { return exists; }
    int wins() { return wins; }
    int filled() { return exists ? filled : 0; }

    // ---------- medidas ----------
    private int r() { return size / 2; }
    int total() { return size * size * height; }
    private boolean inside(BlockPos p) {
        return Math.abs(p.getX() - floor.getX()) <= r() && Math.abs(p.getZ() - floor.getZ()) <= r() && p.getY() > floor.getY() && p.getY() <= floor.getY() + height;
    }
    private boolean isWall(BlockPos p) {
        int dx = Math.abs(p.getX() - floor.getX()), dz = Math.abs(p.getZ() - floor.getZ()), dy = p.getY() - floor.getY();
        return dx <= r() + 1 && dz <= r() + 1 && dy >= 0 && dy <= height && (dy == 0 || dx == r() + 1 || dz == r() + 1);
    }
    private BlockPos cageCenter() { return floor.above(height + 12); }
    private boolean isCage(BlockPos p) {
        BlockPos c = cageCenter();
        int dx = Math.abs(p.getX() - c.getX()), dz = Math.abs(p.getZ() - c.getZ()), dy = p.getY() - c.getY();
        return caged && dx <= 1 && dz <= 1 && dy >= 0 && dy <= 3 && !(dx == 0 && dz == 0 && (dy == 1 || dy == 2));
    }
    boolean guards(Level level, BlockPos p) { return exists && level.dimension() == dim && (isWall(p) || isCage(p)); }
    private Iterable<BlockPos> interior() {
        return BlockPos.betweenClosed(floor.offset(-r(), 1, -r()), floor.offset(r(), height, r()));
    }
    private Iterable<BlockPos> level(int y) {
        return BlockPos.betweenClosed(floor.getX() - r(), y, floor.getZ() - r(), floor.getX() + r(), y, floor.getZ() + r());
    }
    private BlockState layer(int y) {
        return switch ((y - floor.getY() - 1) * 3 / height) {
            case 0 -> Blocks.SLIME_BLOCK.defaultBlockState();
            case 1 -> Blocks.GOLD_BLOCK.defaultBlockState();
            default -> Blocks.DIAMOND_BLOCK.defaultBlockState();
        };
    }
    private BlockState wall() {
        return (switch (walls) { case "vidro" -> Blocks.GLASS; case "madeira" -> Blocks.OAK_PLANKS; default -> Blocks.BEDROCK; }).defaultBlockState();
    }

    // ---------- criar e apagar ----------
    /** Blocos que seriam tirados do lugar (não conta a caixa que já existe). */
    int inTheWay(ServerLevel level, BlockPos at, int size, int height) {
        int n = 0, m = size / 2 + 1 + MARGIN;
        for (BlockPos p : BlockPos.betweenClosed(at.offset(-m, 1, -m), at.offset(m, height + ABOVE, m))) if (!level.getBlockState(p).isAir()) n++;
        return n;
    }

    String create(ServerPlayer p, int newSize, int newHeight) {
        newSize = Math.clamp(newSize, 5, 15) | 1;
        newHeight = Math.clamp(Math.round(newHeight / 3f) * 3, 3, 21);
        ServerLevel level = p.serverLevel();
        BlockPos at = p.blockPosition().below();
        if (exists) { // muda de tamanho no mesmo lugar
            ServerLevel old = p.server.getLevel(dim);
            if (old != null) level = old;
            at = floor;
        }
        if (at.getY() < level.getMinBuildHeight() || at.getY() + newHeight + ABOVE >= level.getMaxBuildHeight()) return "Muito alto ou muito fundo: a caixa não cabe aqui.";
        if (exists) delete(p.server);

        size = newSize; height = newHeight; dim = level.dimension(); floor = at.immutable();
        int m = r() + 1 + MARGIN;
        beforeAt = floor.offset(-m, 0, -m);
        Vec3i area = new Vec3i(m * 2 + 1, height + ABOVE + 1, m * 2 + 1);
        StructureTemplate template = new StructureTemplate();
        template.fillFromWorld(level, beforeAt, area, false, null);
        before = template.save(new CompoundTag());
        wipe(level, area);
        exists = true;
        buildWalls(level);
        filled = 0; count = -1; toFill = 0;
        broke.clear();
        changed();
        p.teleportTo(level, floor.getX() + 0.5, floor.getY() + 1, floor.getZ() + 0.5, p.getYRot(), p.getXRot());
        return null;
    }

    private void wipe(ServerLevel level, Vec3i area) {
        for (BlockPos q : BlockPos.betweenClosed(beforeAt, beforeAt.offset(area.getX() - 1, area.getY() - 1, area.getZ() - 1))) {
            Clearable.tryClear(level.getBlockEntity(q)); // baús não derramam: voltam cheios quando a caixa sair
            level.setBlock(q, Blocks.AIR.defaultBlockState(), SILENT);
        }
    }

    private void buildWalls(ServerLevel level) {
        BlockState w = wall();
        for (BlockPos q : BlockPos.betweenClosed(floor.offset(-r() - 1, 0, -r() - 1), floor.offset(r() + 1, height, r() + 1))) if (isWall(q)) level.setBlock(q, w, Block.UPDATE_ALL);
    }

    String delete(MinecraftServer server) {
        if (!exists) return "Não tem caixa.";
        ServerLevel level = server.getLevel(dim);
        if (level == null) return "Não achei o mundo da caixa.";
        stopThings(server);
        StructureTemplate template = new StructureTemplate();
        template.load(level.holderLookup(Registries.BLOCK), before);
        wipe(level, template.getSize());
        template.placeInWorld(level, beforeAt, beforeAt, new StructurePlaceSettings(), level.random, SILENT);
        exists = false;
        before = new CompoundTag();
        hideBoard(server);
        bar.removeAllPlayers();
        for (ServerPlayer p : level.players()) if (level.getBlockState(p.blockPosition()).isSuffocating(level, p.blockPosition()) || level.getBlockState(p.blockPosition().above()).isSuffocating(level, p.blockPosition().above()))
            p.teleportTo(p.getX(), level.getHeight(Heightmap.Types.MOTION_BLOCKING, p.getBlockX(), p.getBlockZ()), p.getZ());
        changed();
        return null;
    }

    /** Tira TNT, ladrões e a prisão, sem mexer nos blocos da caixa. */
    void stopThings(MinecraftServer server) {
        drops.clear(); toFill = 0;
        falling.forEach(Entity::discard); falling.clear();
        thieves.forEach(t -> t.mob.discard()); thieves.clear();
        openCage(server);
    }

    // ---------- ajustes ----------
    String walls(MinecraftServer server, String kind) {
        walls = kind;
        ServerLevel level = server.getLevel(dim);
        if (exists && level != null) buildWalls(level);
        changed();
        return null;
    }
    String timer(int seconds) { timer = Math.clamp(seconds, 3, 60); changed(); return null; }
    boolean togglePush() { push = !push; changed(); return push; }
    void resetScore() { wins = 0; broke.clear(); changed(); }
    String go(ServerPlayer p) {
        ServerLevel level = p.server.getLevel(dim);
        if (!exists || level == null) return "Não tem caixa.";
        p.teleportTo(level, floor.getX() + 0.5, floor.getY() + height + 1, floor.getZ() + 0.5, p.getYRot(), p.getXRot());
        rescue(level, p);
        return null;
    }

    // ---------- ações da live ----------
    String act(MinecraftServer server, ServerPlayer p, String what, int n, String who) {
        ServerLevel level = server.getLevel(dim);
        if (!exists || level == null) return "Crie a caixa primeiro: aperte B dentro do jogo.";
        switch (what) {
            case "tnt" -> drop(who, 4f, n);
            case "tntforte" -> drop(who, 7f, Math.min(n, 20));
            case "tntfraca" -> drop(who, 1f, n);
            case "tntfalsa" -> drop(who, 0f, n);
            case "raio" -> { for (int i = 0; i < Math.min(n, 5); i++) lightning(level, who); }
            case "enderman" -> { for (int i = 0; i < Math.min(n, 10); i++) thief(level, who); }
            case "prisao" -> cage(level, p, Math.min(n, 60));
            case "bloco" -> fill(n);
            case "camada" -> fill(n * size * size);
            case "encher" -> fill(total());
            case "esvaziar" -> { toFill = 0; bolt(level, floor.above(height)); empty(level); }
            default -> { return "Ação desconhecida: atualize o mod."; }
        }
        return null;
    }

    private void drop(String who, float power, int n) {
        for (int i = 0; i < n && drops.size() < 300; i++) drops.add(new Drop(who, power));
    }

    private void spawn(ServerLevel level, Drop d) {
        double x = floor.getX() + 0.5 + (level.random.nextDouble() * 2 - 1) * r(), z = floor.getZ() + 0.5 + (level.random.nextDouble() * 2 - 1) * r();
        PrimedTnt tnt = new PrimedTnt(level, x, floor.getY() + height + 7, z, null);
        tnt.setDeltaMovement(0, 0, 0);
        tnt.setFuse(45 + level.random.nextInt(20));
        tnt.addTag(Actions.TAG);
        tnt.getPersistentData().putFloat(TNT, d.power);
        tnt.getPersistentData().putString(FROM, d.who);
        if (!d.who.isEmpty()) { tnt.setCustomName(Component.literal(d.who)); tnt.setCustomNameVisible(true); }
        if (d.power > 4) tnt.setGlowingTag(true);
        level.addFreshEntity(tnt);
        falling.add(tnt);
        level.playSound(null, tnt.blockPosition(), SoundEvents.TNT_PRIMED, SoundSource.BLOCKS, 1f, 1f);
    }

    /** Explode aqui, no lugar do jogo, pra controlar a força. */
    private void explode(ServerLevel level, PrimedTnt tnt) {
        float power = tnt.getPersistentData().getFloat(TNT);
        String who = tnt.getPersistentData().getString(FROM);
        tnt.discard();
        if (power <= 1) {
            level.sendParticles(ParticleTypes.EXPLOSION, tnt.getX(), tnt.getY() + 0.5, tnt.getZ(), 1, 0, 0, 0, 0);
            sound(level, SoundEvents.GENERIC_EXPLODE.value(), 0.6f, 1.6f);
            if (power > 0) { // fraca: só o bloco de baixo
                BlockPos under = BlockPos.containing(tnt.getX(), tnt.getY() - 0.2, tnt.getZ());
                if (inside(under)) remove(level, under, who);
            }
        } else level.explode(tnt, tnt.getX(), tnt.getY(0.0625), tnt.getZ(), power, false, Level.ExplosionInteraction.TNT);
        level.sendParticles(ParticleTypes.FIREWORK, tnt.getX(), tnt.getY() + 1, tnt.getZ(), 25, 0.6, 0.6, 0.6, 0.15);
    }

    /** Devolve true quando a explosão é da caixa. Paredes nunca quebram; fora dela, nada muda. */
    boolean onExplosion(ExplosionEvent.Detonate e) {
        Entity source = e.getExplosion().getDirectSourceEntity();
        boolean ours = source != null && source.getPersistentData().contains(TNT);
        if (!exists || e.getLevel().dimension() != dim) { if (ours) e.getAffectedBlocks().clear(); return ours; }
        if (!ours) { e.getAffectedBlocks().removeIf(p -> isWall(p) || isCage(p)); return false; }
        List<BlockPos> hit = new ArrayList<>(e.getAffectedBlocks());
        e.getAffectedBlocks().clear();
        String who = source.getPersistentData().getString(FROM);
        for (BlockPos p : hit) if (inside(p)) remove((ServerLevel) e.getLevel(), p, who); // sem itens no chão
        if (!push) e.getAffectedEntities().removeIf(x -> x instanceof ServerPlayer);
        return true;
    }

    private void remove(ServerLevel level, BlockPos p, String who) {
        if (level.getBlockState(p).isAir()) return;
        level.setBlock(p, Blocks.AIR.defaultBlockState(), Block.UPDATE_CLIENTS);
        if (!who.isEmpty()) { broke.merge(who, 1, Integer::sum); changed(); }
    }

    private int topLayer(ServerLevel level) {
        for (int y = floor.getY() + height; y > floor.getY(); y--)
            for (BlockPos p : level(y)) if (!level.getBlockState(p).isAir()) return y;
        return floor.getY();
    }

    private void lightning(ServerLevel level, String who) {
        int y = topLayer(level);
        bolt(level, new BlockPos(floor.getX(), y, floor.getZ()));
        if (y > floor.getY()) for (BlockPos p : level(y)) remove(level, p, who);
    }

    private void bolt(ServerLevel level, BlockPos at) {
        LightningBolt bolt = EntityType.LIGHTNING_BOLT.create(level);
        if (bolt == null) return;
        bolt.moveTo(Vec3.atBottomCenterOf(at));
        bolt.setVisualOnly(true);
        level.addFreshEntity(bolt);
    }

    private void thief(ServerLevel level, String who) {
        int x = floor.getX() + level.random.nextInt(size) - r(), z = floor.getZ() + level.random.nextInt(size) - r();
        int y = floor.getY() + height;
        while (y > floor.getY() && level.getBlockState(new BlockPos(x, y, z)).isAir()) y--;
        EnderMan e = EntityType.ENDERMAN.create(level);
        if (e == null) return;
        e.moveTo(x + 0.5, y + 1, z + 0.5, level.random.nextFloat() * 360f, 0f);
        e.setNoAi(true); e.setInvulnerable(true); e.addTag(Actions.TAG);
        if (!who.isEmpty()) { e.setCustomName(Component.literal(who)); e.setCustomNameVisible(true); }
        level.addFreshEntity(e);
        level.playSound(null, e.blockPosition(), SoundEvents.ENDERMAN_TELEPORT, SoundSource.HOSTILE, 1f, 1f);
        thieves.add(new Thief(e, who, now + 25 + thieves.size() * 4L));
    }

    private void steal(ServerLevel level, Thief t) {
        BlockPos under = t.mob.blockPosition().below();
        level.sendParticles(ParticleTypes.PORTAL, t.mob.getX(), t.mob.getY() + 1, t.mob.getZ(), 40, 0.4, 0.9, 0.4, 0.3);
        level.playSound(null, under, SoundEvents.ENDERMAN_TELEPORT, SoundSource.HOSTILE, 1f, 0.8f);
        if (inside(under)) remove(level, under, t.who);
        t.mob.discard();
    }

    // ---------- prisão de vidro ----------
    private void cage(ServerLevel level, ServerPlayer p, int seconds) {
        if (caged) { cageEnd = Math.min(now + 120 * 20, cageEnd + seconds * 20L); return; }
        caged = true;
        cageEnd = now + seconds * 20L;
        cageBack = p.serverLevel() == level ? p.position() : null;
        BlockPos c = cageCenter();
        for (BlockPos q : BlockPos.betweenClosed(c.offset(-1, 0, -1), c.offset(1, 3, 1))) if (isCage(q)) level.setBlock(q, Blocks.GLASS.defaultBlockState(), Block.UPDATE_ALL);
        lock(level, p);
        changed();
    }
    private void lock(ServerLevel level, ServerPlayer p) {
        BlockPos c = cageCenter();
        p.teleportTo(level, c.getX() + 0.5, c.getY() + 1, c.getZ() + 0.5, p.getYRot(), p.getXRot());
    }
    void openCage(MinecraftServer server) {
        if (!caged) return;
        ServerLevel level = server.getLevel(dim);
        if (level != null) {
            BlockPos c = cageCenter();
            for (BlockPos q : BlockPos.betweenClosed(c.offset(-1, 0, -1), c.offset(1, 3, 1))) level.setBlock(q, Blocks.AIR.defaultBlockState(), Block.UPDATE_ALL);
            ServerPlayer p = Actions.player(server);
            if (p != null && p.serverLevel() == level && p.position().distanceToSqr(Vec3.atCenterOf(c)) < 16) {
                Vec3 back = cageBack != null ? cageBack : Vec3.atBottomCenterOf(floor.above(height + 1));
                p.teleportTo(back.x, back.y, back.z);
                rescue(level, p);
            }
        }
        caged = false; cageBack = null;
        changed();
    }

    /** Quem está dentro da caixa quando ela enche sobe pro topo dos blocos. */
    private void rescue(ServerLevel level, ServerPlayer p) {
        BlockPos at = p.blockPosition();
        if (!inside(at)) return;
        int y = at.getY();
        while (y <= floor.getY() + height && !level.getBlockState(new BlockPos(at.getX(), y, at.getZ())).isAir()) y++;
        if (y != at.getY()) p.teleportTo(p.getX(), y, p.getZ());
    }

    private void empty(ServerLevel level) {
        for (BlockPos p : interior()) level.setBlock(p, Blocks.AIR.defaultBlockState(), Block.UPDATE_CLIENTS);
    }

    // ---------- a cada instante ----------
    void tick(MinecraftServer server) {
        if (view.exists != exists || now == 0) changed();
        now++;
        if (!exists) return;
        ServerLevel level = server.getLevel(dim);
        ServerPlayer me = Actions.player(server);
        if (level == null || me == null) return;
        if (!active) {
            if (!resting) { resting = true; stopThings(server); hideBoard(server); bar.removeAllPlayers(); count = -1; }
            return;
        }
        if (resting) { resting = false; boardDirty = true; }
        if (caged && cageBack == null && cageEnd == 0) openCage(server); // o jogo fechou com a prisão montada

        if (now % 3 == 0 && !drops.isEmpty()) spawn(level, drops.poll());
        for (PrimedTnt t : List.copyOf(falling)) {
            if (t.isRemoved()) { falling.remove(t); continue; }
            // Sem quicar no slime nem voar pra fora: cai reto, e só explode depois de chegar.
            t.setDeltaMovement(0, Math.min(0, t.getDeltaMovement().y), 0);
            if (!t.onGround() && t.tickCount < 160 && t.getY() > floor.getY() + 1.1) t.setFuse(Math.max(t.getFuse(), 12));
            if (t.getFuse() <= 1) { falling.remove(t); explode(level, t); }
        }
        for (Thief t : List.copyOf(thieves)) if (now >= t.at || t.mob.isRemoved()) { thieves.remove(t); if (!t.mob.isRemoved()) steal(level, t); }
        if (caged) {
            if (now >= cageEnd) openCage(server);
            else {
                if (me.serverLevel() != level || me.position().distanceToSqr(Vec3.atCenterOf(cageCenter().above())) > 9) lock(level, me);
                if (now % 10 == 0) me.displayClientMessage(Component.literal("Preso por " + (cageEnd - now + 19) / 20 + "s").withStyle(ChatFormatting.AQUA), true);
            }
        }
        if (toFill > 0) fillSome(level);
        if (now % 4 == 0) scan(level);
        countdown(server, level);
        if (now % 10 == 0) show(server);
    }

    /** Enche em cerca de 1 segundo e meio, seja qual for a quantidade. */
    private void fill(int n) {
        toFill = Math.min(total(), toFill + n);
        fillRate = Math.max(1, (toFill + 29) / 30);
    }

    private void fillSome(ServerLevel level) {
        int n = fillRate;
        // Camada por camada, de baixo pra cima (o betweenClosed sozinho anda em fatias de pé).
        for (int y = floor.getY() + 1; y <= floor.getY() + height && n > 0 && toFill > 0; y++) for (BlockPos p : level(y)) {
            if (n == 0 || toFill == 0) break;
            BlockState s = level.getBlockState(p);
            if (!s.isAir() && !(s.getBlock() instanceof LiquidBlock)) continue;
            level.setBlock(p, layer(p.getY()), Block.UPDATE_CLIENTS);
            n--; toFill--;
        }
        if (n > 0 && toFill > 0) toFill = 0; // já está cheia
        if (now % 2 == 0) sound(level, SoundEvents.ITEM_PICKUP, 0.4f, 0.8f + level.random.nextFloat() * 0.8f);
        for (ServerPlayer p : level.players()) rescue(level, p);
    }

    /** Conta e troca qualquer bloco colocado pelo da camada. Água e lava não valem. */
    private void scan(ServerLevel level) {
        int n = 0;
        for (BlockPos p : interior()) {
            BlockState s = level.getBlockState(p);
            if (s.isAir()) continue;
            if (s.getBlock() instanceof LiquidBlock) { level.setBlock(p, Blocks.AIR.defaultBlockState(), Block.UPDATE_CLIENTS); continue; }
            BlockState want = layer(p.getY());
            if (s != want) {
                Clearable.tryClear(level.getBlockEntity(p));
                level.setBlock(p, want, SILENT);
            }
            n++;
        }
        filled = n;
    }

    private void countdown(MinecraftServer server, ServerLevel level) {
        boolean full = filled >= total();
        if (!full) {
            if (count >= 0) {
                count = -1;
                title(server, Component.literal("QUEBROU!").withStyle(ChatFormatting.RED, ChatFormatting.BOLD), "Encha de novo", 25);
                sound(level, SoundEvents.NOTE_BLOCK_BASS.value(), 1f, 0.6f);
            }
            return;
        }
        if (count < 0) { count = timer; nextCount = now; }
        if (now < nextCount) return;
        if (count == 0) { win(server, level); return; }
        ChatFormatting color = count <= 3 ? ChatFormatting.RED : count <= timer / 2 ? ChatFormatting.YELLOW : ChatFormatting.GREEN;
        title(server, Component.literal(String.valueOf(count)).withStyle(color, ChatFormatting.BOLD), "", 22);
        sound(level, SoundEvents.NOTE_BLOCK_PLING.value(), 1f, count <= 3 ? 1.6f : 1f);
        nextCount = now + (count <= 3 ? 32 : 20); // os 3 últimos demoram mais
        count--;
    }

    private void win(MinecraftServer server, ServerLevel level) {
        wins++; count = -1; toFill = 0; filled = 0;
        empty(level);
        title(server, Component.literal("VITÓRIA!").withStyle(ChatFormatting.GOLD, ChatFormatting.BOLD), wins == 1 ? "1 vitória" : wins + " vitórias", 60);
        sound(level, SoundEvents.UI_TOAST_CHALLENGE_COMPLETE, 1f, 1f);
        for (int i = 0; i < 6; i++) Actions.rocket(level, floor.getX() + 0.5 + (level.random.nextDouble() * 2 - 1) * r(), floor.getY() + height + 1, floor.getZ() + 0.5 + (level.random.nextDouble() * 2 - 1) * r());
        changed();
    }

    // ---------- o que aparece na tela ----------
    private void title(MinecraftServer server, Component big, String small, int stay) {
        for (ServerPlayer p : server.getPlayerList().getPlayers()) {
            p.connection.send(new ClientboundSetTitlesAnimationPacket(0, stay, 8));
            p.connection.send(new ClientboundSetSubtitleTextPacket(Component.literal(small)));
            p.connection.send(new ClientboundSetTitleTextPacket(big));
        }
    }
    private void sound(ServerLevel level, SoundEvent s, float volume, float pitch) {
        for (ServerPlayer p : level.players()) p.playNotifySound(s, SoundSource.MASTER, volume, pitch);
    }

    private void show(MinecraftServer server) {
        for (ServerPlayer p : server.getPlayerList().getPlayers()) bar.addPlayer(p);
        float part = Math.min(1f, filled / (float) total());
        bar.setProgress(part);
        bar.setName(Component.literal("Caixa " + (int) (part * 100) + "%"));
        bar.setColor(part >= 1 ? BossEvent.BossBarColor.GREEN : BossEvent.BossBarColor.YELLOW);
        if (!boardDirty) return;
        boardDirty = false;
        var board = server.getScoreboard();
        Objective old = board.getObjective(OBJECTIVE);
        if (old != null) board.removeObjective(old);
        else {
            Objective other = board.getDisplayObjective(DisplaySlot.SIDEBAR);
            oldSidebar = other == null ? "" : other.getName();
        }
        Objective o = board.addObjective(OBJECTIVE, ObjectiveCriteria.DUMMY, Component.literal("CAIXA").withStyle(ChatFormatting.GOLD, ChatFormatting.BOLD), ObjectiveCriteria.RenderType.INTEGER, false, BlankFormat.INSTANCE);
        line(board, o, 10, Component.literal("Vitórias: ").append(Component.literal(String.valueOf(wins)).withStyle(ChatFormatting.GREEN)));
        var top = broke.entrySet().stream().sorted(Map.Entry.<String, Integer>comparingByValue().reversed()).limit(3).toList();
        if (!top.isEmpty()) line(board, o, 9, Component.literal("Quem mais quebrou").withStyle(ChatFormatting.GRAY));
        int i = 8;
        for (var e : top) line(board, o, i--, Component.literal(e.getKey() + " ").append(Component.literal(String.valueOf(e.getValue())).withStyle(ChatFormatting.RED)));
        board.setDisplayObjective(DisplaySlot.SIDEBAR, o);
    }
    private void line(net.minecraft.world.scores.Scoreboard board, Objective o, int at, Component text) {
        var s = board.getOrCreatePlayerScore(ScoreHolder.forNameOnly("tiksoda" + at), o);
        s.set(at);
        s.display(text);
    }
    private void hideBoard(MinecraftServer server) {
        var board = server.getScoreboard();
        Objective o = board.getObjective(OBJECTIVE);
        if (o != null) board.removeObjective(o);
        Objective other = oldSidebar.isEmpty() ? null : board.getObjective(oldSidebar);
        if (other != null) board.setDisplayObjective(DisplaySlot.SIDEBAR, other);
        oldSidebar = "";
    }

    String describe() { return exists ? "Caixa " + size + "x" + size + "x" + height + ", " + filled + " de " + total() + " blocos, " + wins + " vitórias." : "Sem caixa. Use /caixa criar"; }
}
