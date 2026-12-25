package dev.mogg.menu;

import com.mojang.blaze3d.matrix.MatrixStack;
import com.mojang.blaze3d.systems.RenderSystem;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.AbstractGui;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.math.vector.Vector3f;

final class G {
   final MatrixStack g;

   G(MatrixStack g) {
      this.g = g;
   }

   void push() {
      this.g.func_227860_a_();
   }

   void pop() {
      this.g.func_227865_b_();
   }

   void translate(float x, float y) {
      this.g.func_227861_a_(x, y, 0.0);
   }

   void scale(float s) {
      this.g.func_227862_a_(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.func_227863_a_(Vector3f.field_229183_f_.func_229187_a_(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         AbstractGui.func_238467_a_(this.g, x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         Minecraft.func_71410_x().field_71466_p.func_238405_a_(this.g, s, x, y, color);
      }
   }

   static int width(String s) {
      return Minecraft.func_71410_x().field_71466_p.func_78256_a(s);
   }

   void image(ResourceLocation id, int x, int y, int w, int h, float alpha) {
      this.img(id, x, y, 0.0F, 0.0F, w, h, w, h, alpha);
   }

   void img(ResourceLocation id, int x, int y, float u, float v, int w, int h, int texW, int texH, float alpha) {
      if (!(alpha <= 0.003F)) {
         int a = Math.min(255, Math.round(alpha * 255.0F));
         Minecraft.func_71410_x().func_110434_K().func_110577_a(id);
         RenderSystem.enableBlend();
         RenderSystem.defaultBlendFunc();
         RenderSystem.color4f(1.0F, 1.0F, 1.0F, alpha);
         AbstractGui.func_238463_a_(this.g, x, y, u, v, w, h, texW, texH);
         RenderSystem.color4f(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
