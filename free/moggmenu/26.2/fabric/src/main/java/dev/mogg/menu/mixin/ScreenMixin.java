package dev.mogg.menu.mixin;

import dev.mogg.menu.Hooks;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Screen.class)
public abstract class ScreenMixin {
   @Inject(method = "extractPanorama", at = @At("HEAD"), cancellable = true)
   private void moggmenu$panorama(GuiGraphicsExtractor g, float pt, CallbackInfo ci) {
      if (Hooks.replace(g, this instanceof TitleScreen)) {
         ci.cancel();
      }
   }

   @Inject(method = "extractPanorama", at = @At("TAIL"))
   private void moggmenu$panoramaAfter(GuiGraphicsExtractor g, float pt, CallbackInfo ci) {
      Hooks.over(g, this instanceof TitleScreen);
   }
}
