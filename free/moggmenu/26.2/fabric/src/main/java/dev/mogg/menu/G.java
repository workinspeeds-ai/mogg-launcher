package dev.mogg.menu;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.resources.Identifier;

final class G {
   final GuiGraphicsExtractor g;

   G(GuiGraphicsExtractor g) {
      this.g = g;
   }

   void push() {
      this.g.pose().pushMatrix();
   }

   void pop() {
      this.g.pose().popMatrix();
   }

   void translate(float x, float y) {
      this.g.pose().translate(x, y);
   }

   void scale(float s) {
      this.g.pose().scale(s, s);
   }

   void rotate(float deg) {
      this.g.pose().rotate((float)Math.toRadians(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         this.g.fill(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         this.g.text(Minecraft.getInstance().font, M.literal(s), x, y, color, true);
      }
   }

   static int width(String s) {
      return Minecraft.getInstance().font.width(s);
   }

   void image(Identifier id, int x, int y, int w, int h, float alpha) {
      this.img(id, x, y, 0.0F, 0.0F, w, h, w, h, alpha);
   }

   void img(Identifier id, int x, int y, float u, float v, int w, int h, int texW, int texH, float alpha) {
      if (!(alpha <= 0.003F)) {
         int a = Math.min(255, Math.round(alpha * 255.0F));
         this.g.blit(RenderPipelines.GUI_TEXTURED, id, x, y, u, v, w, h, texW, texH, a << 24 | 16777215);
      }
   }
}
