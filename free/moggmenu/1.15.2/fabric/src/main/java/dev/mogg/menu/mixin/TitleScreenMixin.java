package dev.mogg.menu.mixin;

import dev.mogg.menu.Hooks;
import net.minecraft.class_2561;
import net.minecraft.class_339;
import net.minecraft.class_364;
import net.minecraft.class_437;
import net.minecraft.class_442;
import net.minecraft.class_766;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(class_442.class)
public abstract class TitleScreenMixin extends class_437 {
   protected TitleScreenMixin(class_2561 title) {
      super(title);
   }

   @Inject(method = "init", at = @At("TAIL"))
   private void moggmenu$init(CallbackInfo ci) {
      int bottom = 0;
      int right = 0;

      for (int pass = 0; pass < 2; pass++) {
         for (class_364 l : this.children()) {
            if (l instanceof class_339) {
               class_339 w = (class_339)l;
               int y = w.y;
               int h = 20;
               if (y + h < this.height - 8) {
                  if (pass == 0) {
                     bottom = Math.max(bottom, y + h);
                  } else if (y + h == bottom) {
                     right = Math.max(right, w.x + w.getWidth());
                  }
               }
            }
         }
      }

      Hooks.titleInit(bottom, right, this.width, this.height);
   }

   @Inject(method = "render", at = @At("TAIL"))
   private void moggmenu$cards(int mx, int my, float pt, CallbackInfo ci) {
      Hooks.cards(Boolean.TRUE, mx, my);
   }

   @Inject(method = "mouseClicked", at = @At("HEAD"), cancellable = true)
   private void moggmenu$click(double mx, double my, int button, CallbackInfoReturnable<Boolean> cir) {
      if (Hooks.click(mx, my, button)) {
         cir.setReturnValue(true);
      }
   }

   @Inject(method = "render", at = @At("HEAD"))
   private void moggmenu$remember(int mx, int my, float pt, CallbackInfo ci) {
      Hooks.current = Boolean.TRUE;
   }

   @Redirect(method = "render", at = @At(value = "INVOKE", target = "Lnet/minecraft/class_766;method_3317(FF)V"))
   private void moggmenu$panorama(class_766 p, float pt, float alpha) {
      if (!Hooks.replaceCurrent()) {
         p.method_3317(pt, alpha);
         Hooks.overCurrent();
      }
   }

   @Redirect(method = "render", require = 0, at = @At(value = "INVOKE", target = "Lnet/minecraft/class_442;blit(IIIIFFIIII)V"))
   private void moggmenu$overlay(int x, int y, int w, int h, float u, float v, int uw, int vh, int tw, int th) {
      if (!Hooks.replaced) {
         blit(x, y, w, h, u, v, uw, vh, tw, th);
      }
   }
}
