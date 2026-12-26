package br.tiksoda.mod;

import net.minecraft.client.KeyMapping;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.InputEvent;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;
import net.neoforged.neoforge.client.event.RegisterGuiLayersEvent;
import net.neoforged.neoforge.client.gui.VanillaGuiLayers;
import net.neoforged.neoforge.common.NeoForge;
import org.lwjgl.glfw.GLFW;

@Mod(value = TikSodaMod.ID, dist = Dist.CLIENT)
public class TikSodaClient {
    private static final KeyMapping OPEN = new KeyMapping("key.tiksoda.caixa", GLFW.GLFW_KEY_B, "key.categories.tiksoda");

    public TikSodaClient(IEventBus bus) {
        bus.addListener((RegisterKeyMappingsEvent e) -> e.register(OPEN));
        bus.addListener((RegisterGuiLayersEvent e) -> e.registerAbove(VanillaGuiLayers.TITLE, ResourceLocation.fromNamespaceAndPath(TikSodaMod.ID, "aviso"), TikSodaClient::notice));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> {
            Minecraft mc = Minecraft.getInstance();
            PhotoPlacer.tick(mc);
            while (OPEN.consumeClick()) {
                if (mc.screen != null || mc.getSingleplayerServer() == null || mc.player == null) continue;
                if (Link.mode.equals("interativo")) mc.setScreen(new LiveScreen());
                else if (Box.active || Box.view.exists()) mc.setScreen(new BoxScreen());
                else mc.player.displayClientMessage(net.minecraft.network.chat.Component.literal("Ative um modo do Minecraft na aba Jogos do TikSoda."), true);
            }
        });
        NeoForge.EVENT_BUS.addListener((InputEvent.InteractionKeyMappingTriggered e) -> PhotoPlacer.click(e));
        NeoForge.EVENT_BUS.addListener((RenderLevelStageEvent e) -> PhotoPlacer.render(e));
    }

    /** Aviso da live: sempre a mesma fração da tela, seja qual for a escala da interface do jogo. */
    private static void notice(GuiGraphics g, DeltaTracker time) {
        Notice n = Notice.now;
        Minecraft mc = Minecraft.getInstance();
        if (n == null || mc.options.hideGui) return;
        float alpha = n.alpha();
        if (alpha <= 0.03f) return;
        int color = ((int) (alpha * 255) << 24) | 0xFFFFFF;
        float top = g.guiHeight() * 0.16f;
        top += line(g, mc, n.name(), top, 0.042f, 0.4f, color);
        line(g, mc, n.what(), top + g.guiHeight() * 0.008f, 0.028f, 0.5f, color);
    }

    /** Escreve centralizado, com a altura e a largura máxima em fração da tela. Devolve a altura usada. */
    private static float line(GuiGraphics g, Minecraft mc, Component text, float y, float height, float maxWidth, int color) {
        int width = Math.max(1, mc.font.width(text));
        float scale = Math.min(g.guiHeight() * height / mc.font.lineHeight, g.guiWidth() * maxWidth / width);
        g.pose().pushPose();
        g.pose().translate(g.guiWidth() / 2f, y, 0);
        g.pose().scale(scale, scale, 1);
        g.drawString(mc.font, text, -width / 2, 0, color, true);
        g.pose().popPose();
        return mc.font.lineHeight * scale;
    }
}
