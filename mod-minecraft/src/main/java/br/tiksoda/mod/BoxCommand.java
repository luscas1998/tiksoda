package br.tiksoda.mod;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.IntegerArgumentType;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.GameType;

import static net.minecraft.commands.Commands.argument;
import static net.minecraft.commands.Commands.literal;

/** /caixa: tudo que o menu do jogo (tecla B) faz. Só o dono do mundo ou um operador. */
final class BoxCommand {
    private BoxCommand() { }

    private interface Step { String run(CommandContext<CommandSourceStack> c, ServerPlayer p, Box box) throws CommandSyntaxException; }

    // Exceção, e não "return 0": só assim o jogo (e o TikSoda) entende que não funcionou.
    private static CommandSyntaxException refuse(String why) {
        return new com.mojang.brigadier.exceptions.SimpleCommandExceptionType(Component.literal(why)).create();
    }

    private static com.mojang.brigadier.Command<CommandSourceStack> on(String done, Step step) {
        return c -> {
            ServerPlayer p = c.getSource().getPlayerOrException();
            if (!Box.active && !c.getInput().contains("apagar")) throw refuse("Ative o Minecraft TNT na aba Jogos do TikSoda.");
            String error = step.run(c, p, Box.of(p.server));
            if (error != null) throw refuse(error);
            if (!done.isEmpty()) c.getSource().sendSuccess(() -> Component.literal(done), false);
            return 1;
        };
    }

    static void register(CommandDispatcher<CommandSourceStack> d) {
        var root = literal("caixa").requires(s -> s.hasPermission(2) || s.getEntity() instanceof ServerPlayer p && p.server.isSingleplayerOwner(p.getGameProfile()));
        root.executes(c -> { c.getSource().sendSuccess(() -> Component.literal(Box.of(c.getSource().getServer()).describe()), false); return 1; });
        root.then(literal("criar").executes(on("", (c, p, b) -> create(p, b, Box.view.size(), Box.view.height(), false)))
            .then(argument("tamanho", IntegerArgumentType.integer(5, 15)).then(argument("altura", IntegerArgumentType.integer(3, 21))
                .executes(on("", (c, p, b) -> create(p, b, IntegerArgumentType.getInteger(c, "tamanho"), IntegerArgumentType.getInteger(c, "altura"), false)))
                .then(literal("confirmar").executes(on("Caixa criada. Encha de blocos!", (c, p, b) -> create(p, b, IntegerArgumentType.getInteger(c, "tamanho"), IntegerArgumentType.getInteger(c, "altura"), true)))))));
        root.then(literal("apagar").executes(on("Caixa apagada e terreno devolvido.", (c, p, b) -> b.delete(p.server))));
        for (String w : new String[] {"rocha", "vidro", "madeira"}) root.then(literal("paredes").then(literal(w).executes(on("", (c, p, b) -> b.walls(p.server, w)))));
        root.then(literal("tempo").then(argument("segundos", IntegerArgumentType.integer(3, 60)).executes(on("", (c, p, b) -> b.timer(IntegerArgumentType.getInteger(c, "segundos"))))));
        root.then(literal("empurrar").executes(on("", (c, p, b) -> { b.togglePush(); return null; })));
        root.then(literal("zerar").executes(on("Placar zerado.", (c, p, b) -> { b.resetScore(); return null; })));
        root.then(literal("ir").executes(on("", (c, p, b) -> b.go(p))));
        root.then(literal("modo").executes(on("", (c, p, b) -> { p.setGameMode(p.isCreative() ? GameType.SURVIVAL : GameType.CREATIVE); return null; })));
        for (String a : new String[] {"tnt", "tntforte", "tntfraca", "tntfalsa", "raio", "enderman", "prisao", "bloco", "camada", "encher", "esvaziar"})
            root.then(literal(a).executes(on("", (c, p, b) -> b.act(p.server, p, a, a.equals("prisao") ? 10 : 1, "")))
                .then(argument("quantos", IntegerArgumentType.integer(1, 100)).executes(on("", (c, p, b) -> b.act(p.server, p, a, IntegerArgumentType.getInteger(c, "quantos"), "")))));
        d.register(root);
    }

    private static String create(ServerPlayer p, Box box, int size, int height, boolean sure) {
        if (!sure) {
            int n = box.exists() ? 0 : box.inTheWay(p.serverLevel(), p.blockPosition().below(), size, height);
            if (n > 0) {
                p.sendSystemMessage(Component.literal(n + " blocos em volta vão sair do lugar. Eles voltam quando você apagar a caixa. ")
                    .append(Component.literal("[Criar assim mesmo]").withStyle(s -> s.withColor(ChatFormatting.GREEN).withBold(true)
                        .withClickEvent(new ClickEvent(ClickEvent.Action.RUN_COMMAND, "/caixa criar " + size + " " + height + " confirmar")))));
                return null;
            }
        }
        return box.create(p, size, height);
    }
}
