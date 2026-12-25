package dev.mogg.menu.mixin;

import dev.mogg.menu.Hooks;
import net.minecraft.class_332;
import net.minecraft.class_437;
import net.minecraft.class_442;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(class_437.class)
public abstract class ScreenMixin {
   @Inject(method = "method_57728", at = @At("HEAD"), cancellable = true)
   private void moggmenu$panorama(class_332 g, float pt, CallbackInfo ci) {
      if (Hooks.replace(g, this instanceof class_442)) {
         ci.cancel();
      }
   }

   @Inject(method = "method_57728", at = @At("TAIL"))
   private void moggmenu$panoramaAfter(class_332 g, float pt, CallbackInfo ci) {
      Hooks.over(g, this instanceof class_442);
   }
}
