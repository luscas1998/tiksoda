package br.tiksoda.mod;

import com.google.gson.JsonObject;
import it.unimi.dsi.fastutil.ints.IntArrayList;
import it.unimi.dsi.fastutil.ints.IntList;
import net.minecraft.ChatFormatting;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.protocol.game.ClientboundSetSubtitleTextPacket;
import net.minecraft.network.protocol.game.ClientboundSetTitleTextPacket;
import net.minecraft.network.protocol.game.ClientboundSetTitlesAnimationPacket;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.effect.MobEffectInstance;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.Mob;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.entity.MobSpawnType;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.projectile.FireworkRocketEntity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.item.component.FireworkExplosion;
import net.minecraft.world.item.component.Fireworks;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.event.EventHooks;
import net.neoforged.neoforge.items.ItemHandlerHelper;

import java.util.ArrayList;
import java.util.List;

/** O que cada presente faz no mundo. Tudo aqui roda na thread do servidor do jogo. */
final class Actions {
    static final String TAG = "tiksoda";
    private static final String END = "tiksodaFim";
    static volatile boolean protectBlocks = true;

    private Actions() { }

    static boolean isOurs(Entity e) { return e.getTags().contains(TAG); }

    static JsonObject answer(JsonObject msg, boolean ok, boolean retry, String text) {
        JsonObject o = new JsonObject();
        o.addProperty("t", "done");
        o.addProperty("id", msg.get("id").getAsString());
        o.addProperty("ok", ok);
        o.addProperty("retry", retry);
        o.addProperty("msg", text);
        return o;
    }

    // ---------- estado ----------
    /** No seu mundo é você; num servidor, a primeira pessoa que entrou. */
    static ServerPlayer player(MinecraftServer server) {
        var players = server.getPlayerList().getPlayers();
        for (ServerPlayer p : players) if (server.isSingleplayerOwner(p.getGameProfile())) return p;
        return players.isEmpty() ? null : players.getFirst();
    }

    static JsonObject state(MinecraftServer server) {
        ServerPlayer p = player(server);
        String why = p == null ? "mundo" : p.isDeadOrDying() ? "morto" : server.isPaused() ? "pausa" : p.isSpectator() ? "espectador" : "";
        JsonObject o = new JsonObject();
        o.addProperty("t", "state");
        o.addProperty("world", p != null);
        o.addProperty("ready", why.isEmpty());
        o.addProperty("why", why);
        o.addProperty("player", p == null ? "" : p.getGameProfile().getName());
        o.addProperty("mobs", ours(server).size());
        Box box = Box.of(server);
        o.addProperty("box", box.exists());
        o.addProperty("filled", box.filled());
        o.addProperty("total", box.total());
        o.addProperty("wins", box.wins());
        o.add("photo", Photo.of(server).state());
        o.addProperty("peaceful", server.getWorldData().getDifficulty() == Difficulty.PEACEFUL);
        return o;
    }

    private static List<Entity> ours(MinecraftServer server) {
        List<Entity> out = new ArrayList<>();
        for (ServerLevel level : server.getAllLevels())
            for (Entity e : level.getAllEntities()) if (e instanceof Mob && e.isAlive() && isOurs(e)) out.add(e);
        return out;
    }

    static void clear(MinecraftServer server) {
        Box.of(server).stopThings(server);
        List<Entity> all = new ArrayList<>();
        for (ServerLevel level : server.getAllLevels())
            for (Entity e : level.getAllEntities()) if (isOurs(e)) all.add(e);
        all.forEach(Entity::discard);
    }

    /** Some com quem passou do tempo, pra não acumular na live. */
    static void expire(MinecraftServer server) {
        for (Entity e : ours(server)) {
            long end = e.getPersistentData().getLong(END);
            if (end > 0 && e.level().getGameTime() >= end) e.discard();
        }
    }

    // ---------- executar ----------
    static JsonObject run(MinecraftServer server, JsonObject msg) {
        ServerPlayer p = player(server);
        if (p == null || p.isDeadOrDying() || p.isSpectator()) return answer(msg, false, true, "Esperando você voltar pro jogo.");
        ServerLevel level = p.serverLevel();
        JsonObject a = msg.getAsJsonObject("action");
        String who = clean(str(msg, "who"));
        int count = Math.clamp(num(msg, "count", 1), 1, 100);
        String error = switch (str(a, "type")) {
            case "mob" -> mob(server, level, p, a, who, count, num(msg, "maxMobs", 25), num(msg, "life", 300));
            case "item" -> item(p, a, count);
            case "tnt" -> { for (int i = 0; i < Math.min(count, 20); i++) tnt(level, p); yield null; }
            case "raio" -> { for (int i = 0; i < Math.min(count, 10); i++) lightning(level, p); yield null; }
            case "fogos" -> { for (int i = 0; i < Math.min(count, 15); i++) firework(level, p); yield null; }
            case "efeito" -> effect(p, a);
            case "caixa" -> Box.of(server).act(server, p, str(a, "value"), count, who);
            case "foto" -> Photo.of(server).show(server, msg.getAsJsonObject("art"), clean(str(msg, "who"), 24), clean(str(msg, "reason"), 32));
            case "cura" -> { heal(p); yield null; }
            case "tempo" -> time(server, str(a, "value"));
            case "comando" -> command(server, p, str(msg, "command"));
            default -> "Ação desconhecida: atualize o mod.";
        };
        if (error != null) return answer(msg, false, false, error);
        announce(p, str(msg, "show"), who, clean(str(msg, "reason")), clean(str(msg, "label")));
        return answer(msg, true, false, "");
    }

    private static String mob(MinecraftServer server, ServerLevel level, ServerPlayer p, JsonObject a, String who, int count, int max, int life) {
        ResourceLocation id = ResourceLocation.tryParse(str(a, "id"));
        EntityType<?> type = id == null ? null : BuiltInRegistries.ENTITY_TYPE.getOptional(id).orElse(null);
        if (type == null) return "Esse monstro não existe neste jogo: " + str(a, "id");
        if (type.getCategory() == MobCategory.MONSTER && server.getWorldData().getDifficulty() == Difficulty.PEACEFUL)
            return "O mundo está no Pacífico: monstros não aparecem.";
        int room = Math.max(0, max - ours(server).size());
        int n = Math.min(count, room);
        for (int i = 0; i < n; i++) {
            Entity e = type.create(level);
            if (!(e instanceof Mob mob)) return "Isso não é um monstro nem animal.";
            Vec3 at = spot(level, p, mob);
            mob.moveTo(at.x, at.y, at.z, level.random.nextFloat() * 360f, 0f);
            EventHooks.finalizeMobSpawn(mob, level, level.getCurrentDifficultyAt(mob.blockPosition()), MobSpawnType.COMMAND, null);
            mob.addTag(TAG);
            if (life > 0) mob.getPersistentData().putLong(END, level.getGameTime() + life * 20L);
            if (!who.isEmpty()) {
                mob.setCustomName(Component.literal(who));
                mob.setCustomNameVisible(true);
            }
            if (!level.tryAddFreshEntityWithPassengers(mob)) return "O jogo não deixou aparecer aqui.";
        }
        return null;
    }

    /** Lugar livre perto de você (3 a 7 blocos), também dentro de cavernas. */
    private static Vec3 spot(ServerLevel level, ServerPlayer p, Entity e) {
        for (int i = 0; i < 40; i++) {
            double angle = level.random.nextDouble() * Math.PI * 2;
            double dist = 3 + level.random.nextDouble() * 4;
            int x = (int) Math.floor(p.getX() + Math.cos(angle) * dist);
            int z = (int) Math.floor(p.getZ() + Math.sin(angle) * dist);
            for (int dy : new int[] {0, 1, -1, 2, -2, 3, -3}) {
                BlockPos pos = new BlockPos(x, p.getBlockY() + dy, z);
                if (level.getBlockState(pos.below()).getCollisionShape(level, pos.below()).isEmpty()) continue;
                Vec3 at = Vec3.atBottomCenterOf(pos);
                if (level.noCollision(e.getType().getSpawnAABB(at.x, at.y, at.z)) && level.getFluidState(pos).isEmpty()) return at;
            }
        }
        return p.position();
    }

    private static String item(ServerPlayer p, JsonObject a, int count) {
        ResourceLocation id = ResourceLocation.tryParse(str(a, "id"));
        var item = id == null ? null : BuiltInRegistries.ITEM.getOptional(id).orElse(null);
        if (item == null || item == Items.AIR) return "Esse item não existe neste jogo: " + str(a, "id");
        int left = count;
        while (left > 0) {
            ItemStack stack = new ItemStack(item);
            stack.setCount(Math.min(left, stack.getMaxStackSize()));
            left -= stack.getCount();
            ItemHandlerHelper.giveItemToPlayer(p, stack);
        }
        return null;
    }

    private static void tnt(ServerLevel level, ServerPlayer p) {
        PrimedTnt tnt = new PrimedTnt(level, p.getX() + spread(level, 3), p.getY() + 3, p.getZ() + spread(level, 3), null);
        tnt.setFuse(60 + level.random.nextInt(30));
        tnt.addTag(TAG);
        level.addFreshEntity(tnt);
    }

    private static void lightning(ServerLevel level, ServerPlayer p) {
        LightningBolt bolt = EntityType.LIGHTNING_BOLT.create(level);
        if (bolt == null) return;
        bolt.moveTo(p.getX() + spread(level, 3), p.getY(), p.getZ() + spread(level, 3));
        bolt.setVisualOnly(protectBlocks); // sem fogo quando os blocos estão protegidos
        level.addFreshEntity(bolt);
    }

    private static void firework(ServerLevel level, ServerPlayer p) {
        rocket(level, p.getX() + spread(level, 5), p.getY() + 1, p.getZ() + spread(level, 5));
    }

    static void rocket(ServerLevel level, double x, double y, double z) {
        IntList colors = new IntArrayList(new int[] {0xFF3D9A, 0x25F4EE, 0xFFC93C});
        ItemStack rocket = new ItemStack(Items.FIREWORK_ROCKET);
        rocket.set(DataComponents.FIREWORKS, new Fireworks(1, List.of(
            new FireworkExplosion(FireworkExplosion.Shape.LARGE_BALL, colors, IntList.of(), true, true))));
        level.addFreshEntity(new FireworkRocketEntity(level, x, y, z, rocket));
    }

    private static String effect(ServerPlayer p, JsonObject a) {
        ResourceLocation id = ResourceLocation.tryParse(str(a, "id"));
        var effect = id == null ? null : BuiltInRegistries.MOB_EFFECT.getHolder(id).orElse(null);
        if (effect == null) return "Esse efeito não existe neste jogo: " + str(a, "id");
        p.addEffect(new MobEffectInstance(effect, Math.clamp(num(a, "seconds", 15), 1, 600) * 20, Math.clamp(num(a, "level", 1), 1, 10) - 1));
        return null;
    }

    private static void heal(ServerPlayer p) {
        p.setHealth(p.getMaxHealth());
        p.getFoodData().setFoodLevel(20);
        p.getFoodData().setSaturation(10f);
        p.clearFire();
    }

    private static String time(MinecraftServer server, String value) {
        ServerLevel world = server.overworld();
        long day = world.getDayTime() / 24000L;
        switch (value) {
            case "dia" -> world.setDayTime((day + 1) * 24000L + 1000L);
            case "noite" -> world.setDayTime((world.getDayTime() % 24000L < 13000L ? day : day + 1) * 24000L + 13000L);
            case "sol" -> world.setWeatherParameters(12000, 0, false, false);
            case "chuva" -> world.setWeatherParameters(0, 6000, true, false);
            case "tempestade" -> world.setWeatherParameters(0, 6000, true, true);
            default -> { return "Clima desconhecido."; }
        }
        return null;
    }

    private static String command(MinecraftServer server, ServerPlayer p, String command) {
        if (command.isBlank()) return "Comando vazio.";
        boolean[] ok = {false};
        // Nível 2: o mesmo dos blocos de comando. Não alcança /op, /ban nem /stop.
        server.getCommands().performPrefixedCommand(
            p.createCommandSourceStack().withPermission(2).withSuppressedOutput().withCallback((success, result) -> ok[0] |= success), command);
        return ok[0] ? null : "O comando não funcionou: " + command;
    }

    private static void announce(ServerPlayer p, String show, String who, String reason, String label) {
        if (show.equals("nada")) return;
        Component name = Component.literal(who.isEmpty() ? "Live" : who).withStyle(ChatFormatting.LIGHT_PURPLE, ChatFormatting.BOLD);
        Component what = Component.literal((reason.isEmpty() ? "" : reason + " → ") + label).withStyle(ChatFormatting.WHITE);
        // Quem joga neste PC vê o aviso do TikSoda, do tamanho da tela; convidado sem o mod vê o título comum.
        if (show.equals("titulo") && p.getServer().isSingleplayerOwner(p.getGameProfile())) Notice.show(name, what);
        else if (show.equals("titulo")) {
            p.connection.send(new ClientboundSetTitlesAnimationPacket(5, 50, 10));
            p.connection.send(new ClientboundSetSubtitleTextPacket(what));
            p.connection.send(new ClientboundSetTitleTextPacket(name));
        } else p.sendSystemMessage(Component.empty().append(name).append(" ").append(what));
    }

    // ---------- ajudas ----------
    private static double spread(ServerLevel level, double r) { return (level.random.nextDouble() * 2 - 1) * r; }
    static String str(JsonObject o, String key) { return o.has(key) && o.get(key).isJsonPrimitive() ? o.get(key).getAsString() : ""; }
    static int num(JsonObject o, String key, int def) { return o.has(key) && o.get(key).isJsonPrimitive() ? o.get(key).getAsInt() : def; }
    /** Nome vindo da live: sem códigos de cor nem quebras, e curto. */
    private static String clean(String s) { return clean(s, 60); }
    static String clean(String s, int max) {
        String t = s.replaceAll("[§\\p{Cntrl}]", "").strip();
        return t.length() > max ? t.substring(0, max) : t;
    }
}
