package dev.mogg.menu;

import com.mojang.blaze3d.systems.RenderSystem;
import net.minecraft.class_1160;
import net.minecraft.class_2960;
import net.minecraft.class_310;
import net.minecraft.class_332;
import net.minecraft.class_4587;

final class G {
   final class_4587 g;

   G(class_4587 g) {
      this.g = g;
   }

   void push() {
      this.g.method_22903();
   }

   void pop() {
      this.g.method_22909();
   }

   void translate(float x, float y) {
      this.g.method_22904(x, y, 0.0);
   }

   void scale(float s) {
      this.g.method_22905(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.method_22907(class_1160.field_20707.method_23214(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         class_332.method_25294(this.g, x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         class_310.method_1551().field_1772.method_1720(this.g, s, x, y, color);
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
         class_310.method_1551().method_1531().method_22813(id);
         RenderSystem.enableBlend();
         RenderSystem.defaultBlendFunc();
         RenderSystem.color4f(1.0F, 1.0F, 1.0F, alpha);
         class_332.method_25290(this.g, x, y, u, v, w, h, texW, texH);
         RenderSystem.color4f(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
