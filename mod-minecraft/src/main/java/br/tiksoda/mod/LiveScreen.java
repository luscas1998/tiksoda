package br.tiksoda.mod;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Menu do Minecraft Interativo (tecla B): o lugar da foto em pixel art. */
final class LiveScreen extends Screen {
    private int size = Photo.view.size();
    private Photo.View drawn = Photo.view;

    LiveScreen() { super(Component.literal("Minecraft Interativo")); }

    private static Component text(String s) { return Component.literal(s); }

    @Override public void tick() { if (!drawn.equals(Photo.view)) rebuildWidgets(); }

    @Override protected void init() {
        Photo.View v = drawn = Photo.view;
        int w = 200, x = width / 2 - w / 2, y = Math.max(30, height / 2 - 60), s = 24;
        addRenderableWidget(CycleButton.<Integer>builder(n -> text(n + " blocos")).withValues(32, 48, 64).withInitialValue(size)
            .create(x, y, w, 20, text("Tamanho da foto"), (b, n) -> size = n));
        Button mark = Button.builder(text(v.place() ? "Mudar o local da foto" : "Marcar local da foto"), b -> { onClose(); PhotoPlacer.start(size); }).bounds(x, y + s, w, 20).build();
        mark.setTooltip(Tooltip.create(text("Olhe pro lugar de longe. O contorno mostra onde a foto vai ficar.")));
        addRenderableWidget(mark);
        Button erase = Button.builder(text("Apagar foto"), b -> { if (minecraft != null && minecraft.player != null) minecraft.player.connection.sendCommand("foto apagar"); onClose(); }).bounds(x, y + s * 2, w, 20).build();
        erase.active = v.on();
        erase.setTooltip(Tooltip.create(text("O que estava no lugar volta como era.")));
        addRenderableWidget(erase);
        if (Box.view.exists()) addRenderableWidget(Button.builder(text("Menu da caixa"), b -> { if (minecraft != null) minecraft.setScreen(new BoxScreen()); }).bounds(x, y + s * 3, w, 20).build());
        addRenderableWidget(Button.builder(text("Fechar"), b -> onClose()).bounds(x, y + s * (Box.view.exists() ? 4 : 3), w, 20).build());
    }

    @Override public void render(GuiGraphics g, int mouseX, int mouseY, float delta) {
        super.render(g, mouseX, mouseY, delta);
        g.drawCenteredString(font, title, width / 2, Math.max(12, height / 2 - 78), 0xFFFFFF);
    }

    @Override public boolean isPauseScreen() { return false; }
}
