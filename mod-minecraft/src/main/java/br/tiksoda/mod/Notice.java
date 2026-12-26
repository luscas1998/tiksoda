package br.tiksoda.mod;

import net.minecraft.network.chat.Component;

/** O último aviso da live. O mundo escreve e a tela (TikSodaClient) desenha: num mundo de um jogador é o mesmo programa. */
record Notice(Component name, Component what, long at) {
    private static final long IN = 200, STAY = 2700, OUT = 500;
    static volatile Notice now;

    static void show(Component name, Component what) { now = new Notice(name, what, System.currentTimeMillis()); }

    float alpha() {
        long t = System.currentTimeMillis() - at;
        if (t < IN) return t / (float) IN;
        if (t < STAY) return 1f;
        return Math.max(0f, 1f - (t - STAY) / (float) OUT);
    }
}
