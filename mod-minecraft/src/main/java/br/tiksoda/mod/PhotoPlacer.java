package br.tiksoda.mod;

import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.InputEvent;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/** Marcar o lugar da foto: o contorno segue a mira até você confirmar. */
final class PhotoPlacer {
    private static boolean on;
    private static int size = 48, ticks;
    private static BlockPos base;
    private static Direction front;

    private PhotoPlacer() { }

    static void start(int newSize) { size = newSize; on = true; ticks = 0; base = null; }

    static void tick(Minecraft mc) {
        if (!on) return;
        if (mc.player == null || mc.level == null || mc.screen != null) { on = false; return; }
        front = mc.player.getDirection().getOpposite();
        HitResult hit = mc.player.pick(160, 1f, false);
        if (hit instanceof BlockHitResult b && hit.getType() == HitResult.Type.BLOCK)
            base = mc.level.getBlockState(b.getBlockPos()).canBeReplaced() ? b.getBlockPos() : b.getBlockPos().relative(b.getDirection());
        else base = mc.player.blockPosition().relative(front.getOpposite(), size);
        if (ticks++ % 20 == 0) mc.gui.setOverlayMessage(Component.literal("Botão direito: marcar aqui  ·  Botão esquerdo: cancelar"), false);
    }

    static void click(InputEvent.InteractionKeyMappingTriggered e) {
        if (!on || !(e.isUseItem() || e.isAttack())) return;
        e.setCanceled(true);
        e.setSwingHand(false);
        on = false;
        Minecraft mc = Minecraft.getInstance();
        mc.gui.setOverlayMessage(Component.empty(), false);
        if (e.isUseItem() && base != null && mc.player != null)
            mc.player.connection.sendCommand("foto marcar " + base.getX() + " " + base.getY() + " " + base.getZ() + " " + front.getName() + " " + size);
    }

    static void render(RenderLevelStageEvent e) {
        Minecraft mc = Minecraft.getInstance();
        if (!on || base == null || mc.level == null || e.getStage() != RenderLevelStageEvent.Stage.AFTER_TRANSLUCENT_BLOCKS) return;
        int lift = Photo.lift(size);
        boolean fits = base.getY() + lift + size <= mc.level.getMaxBuildHeight();
        Direction right = front.getCounterClockWise();
        Vec3 cam = e.getCamera().getPosition();
        // Meio do chão da foto: a largura é par, então o meio fica entre dois blocos.
        double x = base.getX() + 0.5 - right.getStepX() * 0.5, y = base.getY(), z = base.getZ() + 0.5 - right.getStepZ() * 0.5, r = size / 2.0;
        PoseStack pose = e.getPoseStack();
        pose.pushPose();
        pose.translate(x - cam.x, y - cam.y, z - cam.z);
        var buffers = mc.renderBuffers().bufferSource();
        VertexConsumer v = buffers.getBuffer(RenderType.lines());
        for (double depth : new double[] {-0.5, 0.5}) {
            for (int i = 0; i < 96; i++) {
                double a = Math.PI * 2 * i / 96, b = Math.PI * 2 * (i + 1) / 96;
                line(v, pose, right, depth, Math.cos(a) * r, lift + r + Math.sin(a) * r, Math.cos(b) * r, lift + r + Math.sin(b) * r, fits);
            }
            line(v, pose, right, depth, -r, 0.05, r, 0.05, fits);
            line(v, pose, right, depth, -r, lift, r, lift, fits);
            line(v, pose, right, depth, 0, 0, 0, lift + size, fits);
        }
        buffers.endBatch(RenderType.lines());
        pose.popPose();
    }

    private static void line(VertexConsumer v, PoseStack pose, Direction right, double depth, double x1, double y1, double x2, double y2, boolean fits) {
        float nx = (float) (x2 - x1), ny = (float) (y2 - y1), len = (float) Math.sqrt(nx * nx + ny * ny);
        nx /= len; ny /= len;
        for (double[] p : new double[][] {{x1, y1}, {x2, y2}})
            v.addVertex(pose.last(), (float) (p[0] * right.getStepX() + depth * front.getStepX()), (float) p[1], (float) (p[0] * right.getStepZ() + depth * front.getStepZ()))
                .setColor(fits ? 0x25 : 0xFF, fits ? 0xF4 : 0x40, fits ? 0xEE : 0x40, 0xFF)
                .setNormal(pose.last(), nx * right.getStepX(), ny, nx * right.getStepZ());
    }
}
