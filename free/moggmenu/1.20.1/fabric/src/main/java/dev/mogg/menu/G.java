package dev.mogg.menu;

import com.mojang.blaze3d.systems.RenderSystem;
import net.minecraft.class_2960;
import net.minecraft.class_310;
import net.minecraft.class_332;
import net.minecraft.class_7833;

final class G {
   final class_332 g;

   G(class_332 g) {
      this.g = g;
   }

   void push() {
      this.g.method_51448().method_22903();
   }

   void pop() {
      this.g.method_51448().method_22909();
   }

   void translate(float x, float y) {
      this.g.method_51448().method_46416(x, y, 0.0F);
   }

   void scale(float s) {
      this.g.method_51448().method_22905(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.method_51448().method_22907(class_7833.field_40718.rotationDegrees(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         this.g.method_25294(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         this.g.method_51452();
         this.g.method_51439(class_310.method_1551().field_1772, M.literal(s), x, y, color, true);
         this.g.method_51452();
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
         RenderSystem.enableBlend();
         RenderSystem.defaultBlendFunc();
         RenderSystem.setShaderColor(1.0F, 1.0F, 1.0F, alpha);
         this.g.method_25290(id, x, y, u, v, w, h, texW, texH);
         RenderSystem.setShaderColor(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
