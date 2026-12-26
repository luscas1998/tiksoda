package br.tiksoda.mod;

import com.google.gson.JsonObject;
import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;

/** O chat do TikTok dentro do chat do jogo. É só texto: ninguém da live roda comandos por aqui. */
final class LiveChat {
    private LiveChat() { }

    static void say(MinecraftServer server, JsonObject msg) {
        String who = Actions.clean(Actions.str(msg, "who"), 40), text = Actions.clean(Actions.str(msg, "text"), 200);
        int n = Actions.num(msg, "n", 0);
        MutableComponent name = Component.literal(who).withStyle(ChatFormatting.AQUA);
        MutableComponent line = Component.literal("[TikTok] ").withStyle(ChatFormatting.LIGHT_PURPLE);
        switch (Actions.str(msg, "kind")) {
            case "chat" -> line.append(name).append(Component.literal(": " + text).withStyle(ChatFormatting.WHITE));
            case "follow" -> line.append(name).append(Component.literal(" começou a seguir").withStyle(ChatFormatting.GREEN));
            case "sub" -> line.append(name).append(Component.literal(" se inscreveu" + (n > 0 ? " (" + n + (n == 1 ? " mês)" : " meses)") : "")).withStyle(ChatFormatting.LIGHT_PURPLE));
            case "gift" -> line.append(name).append(Component.literal(" enviou " + Math.max(1, n) + "x " + text).withStyle(ChatFormatting.GOLD));
            default -> { return; }
        }
        for (ServerPlayer p : server.getPlayerList().getPlayers()) p.sendSystemMessage(line);
    }
}
