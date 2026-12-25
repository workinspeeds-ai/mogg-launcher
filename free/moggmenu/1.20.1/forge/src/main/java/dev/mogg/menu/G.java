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
      this.g.m_280168_().m_85836_();
   }

   void pop() {
      this.g.m_280168_().m_85849_();
   }

   void translate(float x, float y) {
      this.g.m_280168_().m_252880_(x, y, 0.0F);
   }

   void scale(float s) {
      this.g.m_280168_().m_85841_(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.m_280168_().m_252781_(Axis.f_252403_.m_252977_(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         this.g.m_280509_(x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         this.g.m_280262_();
         this.g.m_280614_(Minecraft.m_91087_().f_91062_, M.literal(s), x, y, color, true);
         this.g.m_280262_();
      }
   }

   static int width(String s) {
      return Minecraft.m_91087_().f_91062_.m_92895_(s);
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
         this.g.m_280163_(id, x, y, u, v, w, h, texW, texH);
         RenderSystem.setShaderColor(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
