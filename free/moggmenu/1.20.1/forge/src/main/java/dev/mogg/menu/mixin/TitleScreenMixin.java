package dev.mogg.menu.mixin;

import dev.mogg.menu.Hooks;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.renderer.PanoramaRenderer;
import net.minecraft.network.chat.Component;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(TitleScreen.class)
public abstract class TitleScreenMixin extends Screen {
   protected TitleScreenMixin(Component title) {
      super(title);
   }

   @Inject(method = "m_7856_", at = @At("TAIL"))
   private void moggmenu$init(CallbackInfo ci) {
      int bottom = 0;
      int right = 0;

      for (int pass = 0; pass < 2; pass++) {
         for (GuiEventListener l : this.m_6702_()) {
            if (l instanceof AbstractWidget w) {
               int y = w.m_252907_();
               int h = w.m_93694_();
               if (y + h < this.f_96544_ - 8) {
                  if (pass == 0) {
                     bottom = Math.max(bottom, y + h);
                  } else if (y + h == bottom) {
                     right = Math.max(right, w.m_252754_() + w.m_5711_());
                  }
               }
            }
         }
      }

      Hooks.titleInit(bottom, right, this.f_96543_, this.f_96544_);
   }

   @Inject(method = "m_88315_", at = @At("TAIL"))
   private void moggmenu$cards(GuiGraphics g, int mx, int my, float pt, CallbackInfo ci) {
      Hooks.cards(g, mx, my);
   }

   @Inject(method = "m_6375_", at = @At("HEAD"), cancellable = true)
   private void moggmenu$click(double mx, double my, int button, CallbackInfoReturnable<Boolean> cir) {
      if (Hooks.click(mx, my, button)) {
         cir.setReturnValue(true);
      }
   }

   @Inject(method = "m_88315_", at = @At("HEAD"))
   private void moggmenu$remember(GuiGraphics g, int mx, int my, float pt, CallbackInfo ci) {
      Hooks.current = g;
   }

   @Redirect(method = "m_88315_", at = @At(value = "INVOKE", target = "Lnet/minecraft/client/renderer/PanoramaRenderer;m_110003_(FF)V"))
   private void moggmenu$panorama(PanoramaRenderer p, float pt, float alpha) {
      if (!Hooks.replaceCurrent()) {
         p.m_110003_(pt, alpha);
         Hooks.overCurrent();
      }
   }
}
