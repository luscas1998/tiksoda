package br.tiksoda.mod;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.SharedConstants;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.ai.attributes.DefaultAttributes;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Conexão com o TikSoda. Tenta de novo sozinha enquanto o app estiver fechado. */
final class Link implements WebSocket.Listener {
    /** Modo ativo no TikSoda: "tnt", "interativo" ou vazio. */
    static volatile String mode = "";
    private final URI uri;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final ScheduledExecutorService thread = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "TikSoda");
        t.setDaemon(true);
        return t;
    });
    // Só a thread "TikSoda" mexe nestes campos.
    private WebSocket socket;
    private boolean connecting;
    private boolean sending;
    private final ArrayDeque<String> outbox = new ArrayDeque<>();
    private final StringBuilder incoming = new StringBuilder();

    Link(int port) {
        uri = URI.create("ws://127.0.0.1:" + port + "/jogo");
        thread.scheduleWithFixedDelay(this::beat, 0, 1, TimeUnit.SECONDS);
    }

    private void beat() {
        try {
            if (socket == null) connect();
            else sendState();
        } catch (Throwable t) {
            TikSodaMod.LOG.warn("TikSoda: {}", t.toString());
        }
    }

    private void connect() {
        if (connecting) return;
        connecting = true;
        http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(3)).buildAsync(uri, this).whenComplete((ws, err) -> thread.execute(() -> {
            connecting = false;
            if (err != null) return; // app fechado: tenta de novo no próximo segundo
            socket = ws;
            sending = false;
            outbox.clear();
            TikSodaMod.LOG.info("TikSoda conectado.");
            sendCatalog();
            sendState();
        }));
    }

    private void lost(WebSocket ws) {
        thread.execute(() -> {
            if (socket != ws) return;
            socket = null;
            TikSodaMod.LOG.info("TikSoda desconectado.");
        });
    }

    void send(JsonObject msg) {
        String text = msg.toString();
        thread.execute(() -> {
            if (socket == null) return;
            outbox.add(text);
            flush();
        });
    }

    // Uma mensagem por vez: o Java não aceita dois envios ao mesmo tempo.
    private void flush() {
        if (sending || socket == null || outbox.isEmpty()) return;
        sending = true;
        WebSocket ws = socket;
        ws.sendText(outbox.poll(), true).whenComplete((x, err) -> thread.execute(() -> {
            if (socket != ws) return;
            sending = false;
            if (err != null) lost(ws);
            else flush();
        }));
    }

    @Override public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
        incoming.append(data);
        if (last) {
            String text = incoming.toString();
            incoming.setLength(0);
            try { receive(JsonParser.parseString(text).getAsJsonObject()); }
            catch (RuntimeException e) { TikSodaMod.LOG.warn("TikSoda: mensagem inválida ({})", e.toString()); }
        }
        ws.request(1);
        return null;
    }

    @Override public CompletionStage<?> onClose(WebSocket ws, int code, String reason) { lost(ws); return null; }
    @Override public void onError(WebSocket ws, Throwable error) { lost(ws); }

    private void receive(JsonObject msg) {
        var server = TikSodaMod.server();
        switch (msg.get("t").getAsString()) {
            case "config" -> {
                Actions.protectBlocks = !msg.has("protect") || msg.get("protect").getAsBoolean();
                mode = Actions.str(msg, "mode");
                Box.active = !msg.has("mode") || msg.get("mode").getAsString().equals("tnt");
            }
            case "clear" -> { if (server != null) server.execute(() -> { Actions.clear(server); sendState(); }); }
            case "say" -> { if (server != null) server.execute(() -> LiveChat.say(server, msg)); }
            case "erase" -> { if (server != null) server.execute(() -> { Photo.of(server).erase(server); sendState(); }); }
            case "do" -> {
                if (server == null) { send(Actions.answer(msg, false, true, "Nenhum mundo aberto.")); return; }
                server.execute(() -> {
                    JsonObject answer;
                    try { answer = Actions.run(server, msg); }
                    catch (Throwable t) {
                        TikSodaMod.LOG.error("TikSoda: ação falhou", t);
                        answer = Actions.answer(msg, false, false, "O jogo recusou: " + t.getMessage());
                    }
                    send(answer);
                    send(Actions.state(server));
                });
            }
            default -> { }
        }
    }

    private void sendState() {
        var server = TikSodaMod.server();
        if (server == null) send(TikSodaMod.noWorld());
        else server.execute(() -> { Actions.expire(server); send(Actions.state(server)); });
    }

    /** Tudo que existe neste jogo, com os mods: vira a lista de escolha no painel. */
    void sendCatalog() {
        JsonObject o = new JsonObject();
        o.addProperty("t", "hello");
        o.addProperty("mod", TikSodaMod.VERSION);
        o.addProperty("mc", SharedConstants.getCurrentVersion().getName());
        JsonArray mobs = new JsonArray();
        BuiltInRegistries.ENTITY_TYPE.forEach(type -> {
            if (type == EntityType.PLAYER || type == EntityType.ARMOR_STAND || !DefaultAttributes.hasSupplier(type)) return;
            mobs.add(entry(BuiltInRegistries.ENTITY_TYPE.getKey(type).toString(), type.getDescription().getString()));
        });
        JsonArray items = new JsonArray();
        BuiltInRegistries.ITEM.forEach(item -> {
            if (item != Items.AIR) items.add(entry(BuiltInRegistries.ITEM.getKey(item).toString(), new ItemStack(item).getHoverName().getString()));
        });
        JsonArray effects = new JsonArray();
        BuiltInRegistries.MOB_EFFECT.forEach(effect ->
            effects.add(entry(BuiltInRegistries.MOB_EFFECT.getKey(effect).toString(), effect.getDisplayName().getString())));
        o.add("mobs", mobs);
        o.add("items", items);
        o.add("effects", effects);
        send(o);
    }

    private static JsonArray entry(String id, String name) {
        JsonArray a = new JsonArray();
        a.add(id);
        a.add(name);
        return a;
    }
}
