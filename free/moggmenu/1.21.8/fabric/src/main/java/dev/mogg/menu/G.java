package dev.mogg.menu;

import net.minecraft.class_10799;
import net.minecraft.class_2960;
import net.minecraft.class_310;
import net.minecraft.class_332;

final class G {
   final class_332 g;

   G(class_332 g) {
      this.g = g;
   }

   void push() {
      this.g.method_51448().pushMatrix();
   }

   void pop() {
      this.g.method_51448().popMatrix();
   }

   void translate(float x, float y) {
      this.g.method_51448().translate(x, y);
   }

   void scale(float s) {
      this.g.method_51448().scale(s, s);
   }

   void rotate(float deg) {
      this.g.method_51448().rotate((float)Math.toRadians(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         this.g.method_25294(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         this.g.method_51439(class_310.method_1551().field_1772, M.literal(s), x, y, color, true);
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
         this.g.method_25291(class_10799.field_56883, id, x, y, u, v, w, h, texW, texH, a << 24 | 16777215);
      }
   }
}
