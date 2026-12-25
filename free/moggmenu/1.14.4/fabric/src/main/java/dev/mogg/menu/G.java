package dev.mogg.menu;

import com.mojang.blaze3d.platform.GlStateManager;
import net.minecraft.class_2960;
import net.minecraft.class_310;
import net.minecraft.class_332;

final class G {
   G(Object ignored) {
   }

   void push() {
      GlStateManager.pushMatrix();
   }

   void pop() {
      GlStateManager.popMatrix();
   }

   void translate(float x, float y) {
      GlStateManager.translatef(x, y, 0.0F);
   }

   void scale(float s) {
      GlStateManager.scalef(s, s, 1.0F);
   }

   void rotate(float deg) {
      GlStateManager.rotatef(deg, 0.0F, 0.0F, 1.0F);
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         class_332.fill(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         class_310.method_1551().field_1772.method_1720(s, x, y, color);
      }
   }

   static int width(String s) {
      return class_310.method_1551().field_1772.method_1727(s);
   }

   void image(class_2960 id, int x, int y, int w, int h, float alpha) {
      this.img(id, x, y, 0.0F, 0.0F, w, h, w, h, alpha);
   }

   void img(class_2960 id, int x, int y, float u, float v, int w, int h, int texW, int texH, float alpha) {
      if (!(alpha <= 0.003F)) {
         int a = Math.min(255, Math.round(alpha * 255.0F));
         class_310.method_1551().method_1531().method_4618(id);
         GlStateManager.enableBlend();
         GlStateManager.blendFunc(770, 771);
         GlStateManager.color4f(1.0F, 1.0F, 1.0F, alpha);
         class_332.blit(x, y, u, v, w, h, texW, texH);
         GlStateManager.color4f(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
