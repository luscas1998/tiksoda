package br.tiksoda.mod;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.ChatFormatting;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.FloatTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.sounds.SoundEvents;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.Clearable;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.saveddata.SavedData;
import net.minecraft.world.phys.AABB;

import java.util.Base64;
import java.util.UUID;

/**
 * Foto de perfil em pixel art: um círculo em pé, num lugar que você marca (tecla B).
 * A nova substitui a anterior, e o que estava ali volta quando a foto é apagada.
 */
final class Photo extends SavedData {
    static final String TAG = "tiksodaFoto";
    private static final int EMPTY = 255, LIGHT_STEP = 4;
    private static final int SILENT = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE | Block.UPDATE_SUPPRESS_DROPS;

    /** Retrato para o menu do jogo, que roda em outra thread. */
    record View(boolean place, boolean on, int size) { }
    static volatile View view = new View(false, false, 48);

    // ---------- o que fica salvo no mundo ----------
    private boolean place, on;
    private ResourceKey<Level> dim = Level.OVERWORLD;
    private BlockPos base = BlockPos.ZERO;         // chão, no meio da foto
    private Direction front = Direction.SOUTH;     // pra onde a foto olha
    private int size = 48;
    private byte[] dots = new byte[0];
    private ListTag blocks = new ListTag();
    private String who = "", why = "";
    private int row;                               // linhas já montadas, de baixo pra cima
    private CompoundTag before = new CompoundTag(); // o que estava no lugar do círculo
    private UUID label = new UUID(0, 0);
    private BlockState[] states;                   // blocks, já traduzido

    static Photo of(MinecraftServer server) {
        return server.overworld().getDataStorage().computeIfAbsent(new SavedData.Factory<>(Photo::new, Photo::load), "tiksoda_foto");
    }

    private static Photo load(CompoundTag t, HolderLookup.Provider reg) {
        Photo p = new Photo();
        p.place = t.getBoolean("place"); p.on = t.getBoolean("on");
        p.dim = ResourceKey.create(Registries.DIMENSION, ResourceLocation.parse(t.getString("dim")));
        p.base = BlockPos.of(t.getLong("base")); p.front = Direction.from2DDataValue(t.getInt("front")); p.size = t.getInt("size");
        p.dots = t.getByteArray("dots"); p.blocks = t.getList("blocks", Tag.TAG_STRING);
        p.who = t.getString("who"); p.why = t.getString("why"); p.row = t.getInt("row");
        p.before = t.getCompound("before");
        if (t.hasUUID("label")) p.label = t.getUUID("label");
        if (p.dots.length != p.size * p.size) p.on = false;
        return p;
    }

    @Override public CompoundTag save(CompoundTag t, HolderLookup.Provider reg) {
        t.putBoolean("place", place); t.putBoolean("on", on); t.putString("dim", dim.location().toString());
        t.putLong("base", base.asLong()); t.putInt("front", front.get2DDataValue()); t.putInt("size", size);
        t.putByteArray("dots", dots); t.put("blocks", blocks);
        t.putString("who", who); t.putString("why", why); t.putInt("row", row);
        t.put("before", before); t.putUUID("label", label);
        return t;
    }

    JsonObject state() {
        JsonObject o = new JsonObject();
        o.addProperty("place", place); o.addProperty("on", on); o.addProperty("size", size);
        return o;
    }

    // ---------- medidas ----------
    /** Espaço embaixo do círculo, onde fica o nome. */
    static int lift(int size) { return size / 8; }
    static boolean inCircle(int x, int y, int size) { return Math.hypot(x + 0.5 - size / 2.0, y + 0.5 - size / 2.0) <= size / 2.0; }
    /** x da esquerda pra direita e y de cima pra baixo, pra quem olha de frente. */
    private BlockPos at(int x, int y) {
        return base.relative(front.getCounterClockWise(), x - size / 2).above(lift(size) + size - 1 - y);
    }
    private boolean lamp(int x, int y) { return x % LIGHT_STEP == LIGHT_STEP / 2 && y % LIGHT_STEP == LIGHT_STEP / 2; }

    boolean guards(Level level, BlockPos p) {
        if (!on || level.dimension() != dim) return false;
        BlockPos d = p.subtract(base);
        if (d.getX() * front.getStepX() + d.getZ() * front.getStepZ() != 0) return false;
        Direction right = front.getCounterClockWise();
        int x = d.getX() * right.getStepX() + d.getZ() * right.getStepZ() + size / 2, y = lift(size) + size - 1 - d.getY();
        return x >= 0 && y >= 0 && x < size && y < size && inCircle(x, y, size);
    }

    // ---------- marcar o lugar ----------
    String mark(MinecraftServer server, ServerLevel level, BlockPos pos, Direction facing, int newSize) {
        if (newSize != 32 && newSize != 48 && newSize != 64) return "Tamanho desconhecido.";
        if (pos.getY() < level.getMinBuildHeight() || pos.getY() + lift(newSize) + newSize > level.getMaxBuildHeight()) return "Muito alto: a foto não cabe aqui.";
        Photo next = new Photo();
        next.base = pos; next.front = facing; next.size = newSize;
        Box box = Box.of(server);
        for (int y = 0; y < newSize; y++) for (int x = 0; x < newSize; x++) if (inCircle(x, y, newSize) && box.guards(level, next.at(x, y))) return "Aqui bate na caixa do Minecraft TNT.";
        boolean again = on && newSize == size; // já tinha foto: ela vem junto
        byte[] oldDots = dots; ListTag oldBlocks = blocks; String oldWho = who, oldWhy = why;
        erase(server);
        place = true; dim = level.dimension(); base = pos.immutable(); front = facing; size = newSize;
        if (again) { dots = oldDots; blocks = oldBlocks; who = oldWho; why = oldWhy; start(level); }
        changed();
        return null;
    }

    // ---------- mostrar ----------
    /** Devolve o erro, ou null. */
    String show(MinecraftServer server, JsonObject art, String name, String reason) {
        ServerLevel level = server.getLevel(dim);
        if (!place || level == null) return "Marque o local da foto: aperte B dentro do jogo.";
        if (art == null) return "A foto não chegou.";
        byte[] d = Base64.getDecoder().decode(art.get("dots").getAsString());
        if (d.length != size * size) return "O tamanho da foto mudou no meio do caminho.";
        JsonArray ids = art.getAsJsonArray("blocks");
        blocks = new ListTag();
        ids.forEach(id -> blocks.add(StringTag.valueOf(id.getAsString())));
        states = null;
        dots = d; who = name; why = reason;
        start(level);
        changed();
        return null;
    }

    private void start(ServerLevel level) {
        if (!on) keep(level);
        on = true;
        row = 0;
        writeLabel(level);
    }

    private BlockState state(int x, int y) {
        if (states == null) {
            states = new BlockState[blocks.size()];
            for (int i = 0; i < states.length; i++) {
                ResourceLocation id = ResourceLocation.tryParse(blocks.getString(i));
                states[i] = (id == null ? Blocks.WHITE_CONCRETE : BuiltInRegistries.BLOCK.getOptional(id).orElse(Blocks.WHITE_CONCRETE)).defaultBlockState();
            }
        }
        int i = dots[y * size + x] & 0xFF;
        return i == EMPTY || i >= states.length ? Blocks.WHITE_CONCRETE.defaultBlockState() : states[i];
    }

    /** Um erro aqui para a montagem, mas nunca derruba o jogo. */
    void tick(MinecraftServer server) {
        try { step(server); }
        catch (RuntimeException e) { TikSodaMod.LOG.error("TikSoda: a foto parou de montar", e); row = size; setDirty(); }
    }

    private void step(MinecraftServer server) {
        if (server.getTickCount() % 20 == 0) view = new View(place, on, size);
        if (!on || row >= size) return;
        ServerLevel level = server.getLevel(dim);
        if (level == null) return;
        int y = size - 1 - row;
        for (int x = 0; x < size; x++) {
            if (!inCircle(x, y, size)) continue;
            BlockPos p = at(x, y);
            put(level, p, state(x, y));
            // Luz invisível na frente, pra foto aparecer também à noite.
            if (lamp(x, y) && level.getBlockState(p.relative(front)).isAir()) level.setBlock(p.relative(front), Blocks.LIGHT.defaultBlockState(), SILENT);
        }
        for (ServerPlayer p : level.players()) if (p.getBoundingBox().intersects(new AABB(at(0, y)).minmax(new AABB(at(size - 1, y))))) p.teleportTo(p.getX() + front.getStepX() * 1.5, p.getY(), p.getZ() + front.getStepZ() * 1.5);
        BlockPos middle = at(size / 2, y);
        if (row % 4 == 0) level.playSound(null, middle, SoundEvents.NOTE_BLOCK_CHIME.value(), SoundSource.BLOCKS, 3f, 0.6f + 1.2f * row / size);
        if (++row == size) for (int i = -1; i <= 1; i++) {
            BlockPos top = at(size / 2 + i * size / 3, 0).relative(front, 2);
            Actions.rocket(level, top.getX() + 0.5, top.getY() + (i == 0 ? 2 : -size / 8.0), top.getZ() + 0.5);
        }
        setDirty();
    }

    private static void put(ServerLevel level, BlockPos p, BlockState s) {
        if (level.getBlockState(p) == s) return;
        Clearable.tryClear(level.getBlockEntity(p)); // baú não derrama: volta cheio quando a foto sair
        level.setBlock(p, s, SILENT);
    }

    // ---------- apagar ----------
    boolean erase(MinecraftServer server) {
        ServerLevel level = server.getLevel(dim);
        if (!on || level == null) return false;
        restore(level);
        Entity old = level.getEntity(label);
        if (old != null) old.discard();
        label = new UUID(0, 0); // se estiver longe, some quando o pedaço do mapa abrir (stale)
        on = false; row = 0; dots = new byte[0]; blocks = new ListTag(); states = null; before = new CompoundTag(); who = why = "";
        changed();
        return true;
    }

    /** Guarda o que está no lugar do círculo. */
    private void keep(ServerLevel level) {
        ListTag kinds = new ListTag(), chests = new ListTag();
        java.util.List<BlockState> seen = new java.util.ArrayList<>();
        int[] cells = new int[size * size];
        for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) {
            if (!inCircle(x, y, size)) continue;
            BlockPos p = at(x, y);
            BlockState s = level.getBlockState(p);
            int i = seen.indexOf(s);
            if (i < 0) { i = seen.size(); seen.add(s); kinds.add(NbtUtils.writeBlockState(s)); }
            cells[y * size + x] = i;
            BlockEntity be = level.getBlockEntity(p);
            if (be != null) { CompoundTag c = new CompoundTag(); c.putInt("cell", y * size + x); c.put("data", be.saveWithoutMetadata(level.registryAccess())); chests.add(c); }
        }
        before = new CompoundTag();
        before.put("kinds", kinds); before.putIntArray("cells", cells); before.put("chests", chests);
    }

    private void restore(ServerLevel level) {
        ListTag kinds = before.getList("kinds", Tag.TAG_COMPOUND), chests = before.getList("chests", Tag.TAG_COMPOUND);
        int[] cells = before.getIntArray("cells");
        if (cells.length != size * size) return;
        BlockState[] old = new BlockState[kinds.size()];
        for (int i = 0; i < old.length; i++) old[i] = NbtUtils.readBlockState(level.holderLookup(Registries.BLOCK), kinds.getCompound(i));
        for (int y = size - 1; y >= 0; y--) for (int x = 0; x < size; x++) {
            if (!inCircle(x, y, size)) continue;
            BlockPos p = at(x, y);
            if (y >= size - row) level.setBlock(p, old[cells[y * size + x]], SILENT); // só o que a foto chegou a cobrir
            if (lamp(x, y) && level.getBlockState(p.relative(front)).is(Blocks.LIGHT)) level.setBlock(p.relative(front), Blocks.AIR.defaultBlockState(), SILENT);
        }
        for (int i = 0; i < chests.size(); i++) {
            CompoundTag c = chests.getCompound(i);
            int cell = c.getInt("cell");
            if (cell / size < size - row) continue;
            BlockEntity be = level.getBlockEntity(at(cell % size, cell / size));
            if (be != null) { be.loadWithComponents(c.getCompound("data"), level.registryAccess()); be.setChanged(); }
        }
    }

    // ---------- nome embaixo da foto ----------
    /** Um nome de foto que já saiu: não deixa voltar quando o pedaço do mapa abre. */
    boolean stale(Entity e) { return e.getTags().contains(TAG) && !e.getUUID().equals(label); }

    private void writeLabel(ServerLevel level) {
        Entity old = level.getEntity(label);
        label = UUID.randomUUID();
        if (old != null) old.discard();
        if (who.isEmpty() && why.isEmpty()) return;
        Component text = Component.literal(who).withStyle(ChatFormatting.WHITE, ChatFormatting.BOLD).append(Component.literal(why.isEmpty() ? "" : "\n" + why).withStyle(s -> s.withColor(ChatFormatting.GOLD).withBold(false)));
        // No tamanho 1, cada ponto da letra tem 1/40 de bloco: 7 pontos por letra, 10 por linha.
        float scale = Math.min(lift(size) * 1.7f, size * 40f / (7f * Math.max(1, Math.max(who.length(), why.length()))));
        CompoundTag t = new CompoundTag(), shape = new CompoundTag(), bright = new CompoundTag();
        t.putString("id", EntityType.getKey(EntityType.TEXT_DISPLAY).toString());
        t.putString("text", Component.Serializer.toJson(text, level.registryAccess()));
        t.putString("billboard", "fixed"); t.putString("alignment", "center");
        t.putInt("line_width", 2000); t.putInt("background", 0); t.putBoolean("shadow", true); t.putFloat("view_range", 6f);
        bright.putInt("sky", 15); bright.putInt("block", 15); t.put("brightness", bright);
        shape.put("translation", floats(0, 0, 0)); shape.put("left_rotation", floats(0, 0, 0, 1)); shape.put("right_rotation", floats(0, 0, 0, 1)); shape.put("scale", floats(scale, scale, scale));
        t.put("transformation", shape);
        Entity e = EntityType.loadEntityRecursive(t, level, x -> x);
        if (e == null) return;
        Direction right = front.getCounterClockWise();
        e.moveTo(base.getX() + 0.5 - right.getStepX() * 0.5, base.getY() + 0.3, base.getZ() + 0.5 - right.getStepZ() * 0.5, front.toYRot(), 0);
        e.setUUID(label);
        e.addTag(TAG);
        level.addFreshEntity(e);
    }

    private static ListTag floats(float... v) { ListTag l = new ListTag(); for (float f : v) l.add(FloatTag.valueOf(f)); return l; }

    private void changed() { setDirty(); view = new View(place, on, size); }
}
