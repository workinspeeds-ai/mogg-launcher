package dev.mogg.menu.mixin;

import dev.mogg.menu.Hooks;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.network.chat.Component;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(TitleScreen.class)
public abstract class TitleScreenMixin extends Screen {
   protected TitleScreenMixin(Component title) {
      super(title);
   }

   @Inject(method = "init", at = @At("TAIL"))
   private void moggmenu$init(CallbackInfo ci) {
      int bottom = 0;
      int right = 0;

      for (int pass = 0; pass < 2; pass++) {
         for (GuiEventListener l : this.children()) {
            if (l instanceof AbstractWidget w) {
               int y = w.getY();
               int h = w.getHeight();
               if (y + h < this.height - 8) {
                  if (pass == 0) {
                     bottom = Math.max(bottom, y + h);
                  } else if (y + h == bottom) {
                     right = Math.max(right, w.getX() + w.getWidth());
                  }
               }
            }
         }
      }

      Hooks.titleInit(bottom, right, this.width, this.height);
   }

   @Inject(method = "render", at = @At("TAIL"))
   private void moggmenu$cards(GuiGraphics g, int mx, int my, float pt, CallbackInfo ci) {
      Hooks.cards(g, mx, my);
   }

   @Inject(method = "mouseClicked", at = @At("HEAD"), cancellable = true)
   private void moggmenu$click(double mx, double my, int button, CallbackInfoReturnable<Boolean> cir) {
      if (Hooks.click(mx, my, button)) {
         cir.setReturnValue(true);
      }
   }

   @Inject(method = "renderPanorama", at = @At("HEAD"), cancellable = true)
   private void moggmenu$panorama(GuiGraphics g, float pt, CallbackInfo ci) {
      if (Hooks.replace(g, true)) {
         ci.cancel();
      }
   }

   @Inject(method = "renderPanorama", at = @At("TAIL"))
   private void moggmenu$panoramaAfter(GuiGraphics g, float pt, CallbackInfo ci) {
      Hooks.over(g, true);
   }
}
