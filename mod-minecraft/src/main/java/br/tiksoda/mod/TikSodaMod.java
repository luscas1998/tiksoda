package br.tiksoda.mod;

import com.google.gson.JsonObject;
import com.mojang.logging.LogUtils;
import net.minecraft.server.MinecraftServer;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.level.ExplosionEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import org.slf4j.Logger;

/**
 * Liga o app TikSoda (no mesmo PC) ao mundo aberto.
 * O jogo é quem procura o app: nenhuma porta é aberta no Minecraft.
 */
@Mod(TikSodaMod.ID)
public class TikSodaMod {
    public static final String ID = "tiksoda";
    public static final String VERSION = "1.0.0";
    public static final Logger LOG = LogUtils.getLogger();

    private static volatile MinecraftServer server;
    private static Link link;

    public TikSodaMod() {
        NeoForge.EVENT_BUS.addListener((ServerStartedEvent e) -> {
            server = e.getServer();
            if (link == null) link = new Link(Integer.getInteger("tiksoda.porta", 3330));
            link.sendCatalog();
        });
        NeoForge.EVENT_BUS.addListener((ServerStoppingEvent e) -> {
            server = null;
            if (link != null) link.send(noWorld());
        });
        // Creeper e TNT vindos da live não quebram blocos (dá pra desligar no TikSoda).
        NeoForge.EVENT_BUS.addListener((ExplosionEvent.Detonate e) -> {
            var source = e.getExplosion().getDirectSourceEntity();
            if (Actions.protectBlocks && source != null && Actions.isOurs(source)) e.getAffectedBlocks().clear();
        });
    }

    static MinecraftServer server() { return server; }

    static JsonObject noWorld() {
        JsonObject o = new JsonObject();
        o.addProperty("t", "state");
        o.addProperty("world", false);
        o.addProperty("ready", false);
        o.addProperty("why", "mundo");
        o.addProperty("mobs", 0);
        return o;
    }
}
