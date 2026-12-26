package br.tiksoda.mod;

import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;
import net.neoforged.neoforge.common.NeoForge;
import org.lwjgl.glfw.GLFW;

@Mod(value = TikSodaMod.ID, dist = Dist.CLIENT)
public class TikSodaClient {
    private static final KeyMapping OPEN = new KeyMapping("key.tiksoda.caixa", GLFW.GLFW_KEY_B, "key.categories.tiksoda");

    public TikSodaClient(IEventBus bus) {
        bus.addListener((RegisterKeyMappingsEvent e) -> e.register(OPEN));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> {
            Minecraft mc = Minecraft.getInstance();
            while (OPEN.consumeClick()) {
                if (mc.screen != null || mc.getSingleplayerServer() == null || mc.player == null) continue;
                if (Box.active || Box.view.exists()) mc.setScreen(new BoxScreen());
                else mc.player.displayClientMessage(net.minecraft.network.chat.Component.literal("Ative o Minecraft TNT na aba Jogos do TikSoda."), true);
            }
        });
    }
}
