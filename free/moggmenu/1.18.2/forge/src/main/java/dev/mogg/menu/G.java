package dev.mogg.menu;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Vector3f;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiComponent;
import net.minecraft.resources.ResourceLocation;

final class G {
   final PoseStack g;

   G(PoseStack g) {
      this.g = g;
   }

   void push() {
      this.g.m_85836_();
   }

   void pop() {
      this.g.m_85849_();
   }

   void translate(float x, float y) {
      this.g.m_85837_(x, y, 0.0);
   }

   void scale(float s) {
      this.g.m_85841_(s, s, 1.0F);
   }

   void rotate(float deg) {
      this.g.m_85845_(Vector3f.f_122227_.m_122240_(deg));
   }

   void fill(int x1, int y1, int x2, int y2, int color) {
      if (color >>> 24 != 0 && x2 > x1 && y2 > y1) {
         GuiComponent.m_93172_(this.g, x1, y1, x2, y2, color);
      }
   }

   void text(String s, int x, int y, int color) {
      if (color >>> 24 >= 8) {
         Minecraft.m_91087_().f_91062_.m_92750_(this.g, s, x, y, color);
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
         RenderSystem.m_157456_(0, id);
         RenderSystem.m_69478_();
         RenderSystem.m_69453_();
         RenderSystem.m_157429_(1.0F, 1.0F, 1.0F, alpha);
         GuiComponent.m_93133_(this.g, x, y, u, v, w, h, texW, texH);
         RenderSystem.m_157429_(1.0F, 1.0F, 1.0F, 1.0F);
      }
   }
}
