package br.tiksoda.mod;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Menu da caixa (tecla B). Cada botão manda o comando /caixa correspondente. */
final class BoxScreen extends Screen {
    private int size = Box.view.size(), height0 = Box.view.height();
    private boolean sure;
    private Box.View drawn = Box.view;

    BoxScreen() { super(Component.literal("Minecraft TNT")); }

    private void send(String command) { if (minecraft != null && minecraft.player != null) minecraft.player.connection.sendCommand("caixa " + command); }
    private static Component text(String s) { return Component.literal(s); }

    /** A caixa mudou com o menu aberto: refaz os botões. */
    @Override public void tick() { if (drawn != Box.view) rebuildWidgets(); }

    @Override protected void init() {
        Box.View v = drawn = Box.view;
        int w = 150, x1 = width / 2 - w - 4, x2 = width / 2 + 4, y = Math.max(26, height / 2 - 92), s = 24;
        addRenderableWidget(CycleButton.<Integer>builder(n -> text(n + " x " + n)).withValues(5, 7, 9, 11, 13, 15).withInitialValue(size)
            .create(x1, y, w, 20, text("Tamanho"), (b, n) -> { size = n; sure = false; }));
        addRenderableWidget(CycleButton.<Integer>builder(n -> text(n + " blocos")).withValues(3, 6, 9, 12, 15, 18, 21).withInitialValue(height0)
            .create(x2, y, w, 20, text("Altura"), (b, n) -> { height0 = n; sure = false; }));
        Button create = Button.builder(text(sure ? "Confirmar?" : v.exists() ? "Mudar o tamanho" : "Criar aqui"), b -> {
            if (!sure) { sure = true; rebuildWidgets(); return; }
            send("criar " + size + " " + height0 + " confirmar"); onClose();
        }).bounds(x1, y + s, w, 20).build();
        create.setTooltip(Tooltip.create(text(v.exists() ? "A caixa recomeça vazia, no mesmo lugar." : "Os blocos em volta saem do lugar e voltam quando você apagar a caixa.")));
        addRenderableWidget(create);
        add(x2, y + s, w, "Apagar caixa", "apagar", v.exists(), "Devolve o terreno como era antes.");

        addRenderableWidget(CycleButton.<String>builder(k -> text(switch (k) { case "vidro" -> "Vidro"; case "madeira" -> "Madeira"; default -> "Rocha"; })).withValues("rocha", "vidro", "madeira").withInitialValue(v.walls())
            .create(x1, y + s * 2, w, 20, text("Paredes"), (b, k) -> send("paredes " + k)));
        addRenderableWidget(CycleButton.<Integer>builder(n -> text(n + "s")).withValues(java.util.stream.Stream.concat(java.util.stream.Stream.of(5, 10, 15, 20, 30, 60), java.util.stream.Stream.of(v.timer())).distinct().sorted().toList()).withInitialValue(v.timer())
            .create(x2, y + s * 2, w, 20, text("Contagem"), (b, n) -> send("tempo " + n)));
        addRenderableWidget(CycleButton.onOffBuilder(v.push()).create(x1, y + s * 3, w, 20, text("TNT te atinge"), (b, on) -> send("empurrar")));
        add(x2, y + s * 3, w, minecraft != null && minecraft.player != null && minecraft.player.isCreative() ? "Ir pro sobrevivência" : "Ir pro criativo", "modo", true, "No criativo você tem blocos infinitos.");

        add(x1, y + s * 4, w, "Ir pra caixa", "ir", v.exists(), null);
        add(x2, y + s * 4, w, "Zerar placar", "zerar", v.exists(), null);
        add(x1, y + s * 5, w, "Encher", "encher", v.exists(), null);
        add(x2, y + s * 5, w, "Esvaziar", "esvaziar", v.exists(), null);
        add(x1, y + s * 6, w, "Testar TNT", "tnt", v.exists(), null);
        addRenderableWidget(Button.builder(text("Fechar"), b -> onClose()).bounds(x2, y + s * 6, w, 20).build());
    }

    private void add(int x, int y, int w, String label, String command, boolean active, String tip) {
        Button b = Button.builder(text(label), z -> { send(command); onClose(); }).bounds(x, y, w, 20).build();
        b.active = active;
        if (tip != null) b.setTooltip(Tooltip.create(text(tip)));
        addRenderableWidget(b);
    }

    @Override public void render(GuiGraphics g, int mouseX, int mouseY, float delta) {
        super.render(g, mouseX, mouseY, delta);
        g.drawCenteredString(font, title, width / 2, Math.max(10, height / 2 - 108), 0xFFFFFF);
    }

    @Override public boolean isPauseScreen() { return false; }
}
