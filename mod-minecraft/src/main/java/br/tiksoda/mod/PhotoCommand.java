package br.tiksoda.mod;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.IntegerArgumentType;
import com.mojang.brigadier.exceptions.SimpleCommandExceptionType;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.arguments.coordinates.BlockPosArgument;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;

import static net.minecraft.commands.Commands.argument;
import static net.minecraft.commands.Commands.literal;

/** /foto: o que o menu do jogo (tecla B) usa. Só o dono do mundo ou um operador. */
final class PhotoCommand {
    private PhotoCommand() { }

    static void register(CommandDispatcher<CommandSourceStack> d) {
        var root = literal("foto").requires(s -> s.hasPermission(2) || s.getEntity() instanceof ServerPlayer p && p.server.isSingleplayerOwner(p.getGameProfile()));
        root.then(literal("apagar").executes(c -> {
            if (!Photo.of(c.getSource().getServer()).erase(c.getSource().getServer())) throw refuse("Não tem foto agora.");
            return say(c.getSource(), "Foto apagada.");
        }));
        for (Direction front : Direction.Plane.HORIZONTAL)
            root.then(literal("marcar").then(argument("lugar", BlockPosArgument.blockPos()).then(literal(front.getName()).then(argument("tamanho", IntegerArgumentType.integer(32, 64)).executes(c -> {
                var s = c.getSource();
                String error = Photo.of(s.getServer()).mark(s.getServer(), s.getLevel(), BlockPosArgument.getLoadedBlockPos(c, "lugar"), front, IntegerArgumentType.getInteger(c, "tamanho"));
                if (error != null) throw refuse(error);
                return say(s, "Local da foto marcado.");
            })))));
        d.register(root);
    }

    private static com.mojang.brigadier.exceptions.CommandSyntaxException refuse(String why) { return new SimpleCommandExceptionType(Component.literal(why)).create(); }
    private static int say(CommandSourceStack s, String text) { s.sendSuccess(() -> Component.literal(text), false); return 1; }
}
