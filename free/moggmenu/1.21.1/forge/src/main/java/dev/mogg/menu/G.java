package dev.mogg.menu;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.math.Axis;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.resources.ResourceLocation;

final class G {
   final GuiGraphics g;

   G(GuiGraphics g) {
      this.g = g;
   }

   void push() {
      this.g.pose().pushPose();
   }

   void pop() {
      this.g.pose().popPose();
   }

   void translate(float x, float y) {
      this.g.pose().translate(x, y, 0.0F);
   }

   void scale(float s) {
      this.g.pose().scale(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.pose().mulPose(Axis.ZP.rotationDegrees(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         this.g.fill(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         this.g.flush();
         this.g.drawString(Minecraft.getInstance().font, M.literal(s), x, y, color, true);
         this.g.flush();
      }
   }

   static int width(String s) {
      return Minecraft.getInstance().font.width(s);
   }

   void image(ResourceLocation id, int x, int y, int w, int h, float alpha) {
      this.img(id, x, y, 0.0F, 0.0F, w, h, w, h, alpha);
   }

   void img(ResourceLocation id, int x, int y, float u, float v, int w, int h, int texW, int texH, float alpha) {
      if (!(alpha <= 0.003F)) {
         int a = Math.min(255, Math.round(alpha * 255.0F));
         RenderSystem.enableBlend();
         RenderSystem.defaultBlendFunc();
         RenderSystem.setShaderColor(1.0F, 1.0F, 1.0F, alpha);
         this.g.blit(id, x, y, u, v, w, h, texW, texH);
         RenderSystem.setShaderColor(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
