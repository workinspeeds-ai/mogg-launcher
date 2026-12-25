package dev.mogg.menu.mixin;

import com.mojang.blaze3d.matrix.MatrixStack;
import dev.mogg.menu.Hooks;
import net.minecraft.client.gui.IGuiEventListener;
import net.minecraft.client.gui.screen.MainMenuScreen;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.gui.widget.Widget;
import net.minecraft.client.renderer.RenderSkybox;
import net.minecraft.util.text.ITextComponent;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.Redirect;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(MainMenuScreen.class)
public abstract class TitleScreenMixin extends Screen {
   protected TitleScreenMixin(ITextComponent title) {
      super(title);
   }

   @Inject(method = "func_231160_c_", at = @At("TAIL"))
   private void moggmenu$init(CallbackInfo ci) {
      int bottom = 0;
      int right = 0;

      for (int pass = 0; pass < 2; pass++) {
         for (IGuiEventListener l : this.func_231039_at__()) {
            if (l instanceof Widget) {
               Widget w = (Widget)l;
               int y = w.field_230691_m_;
               int h = w.func_238483_d_();
               if (y + h < this.field_230709_l_ - 8) {
                  if (pass == 0) {
                     bottom = Math.max(bottom, y + h);
                  } else if (y + h == bottom) {
                     right = Math.max(right, w.field_230690_l_ + w.func_230998_h_());
                  }
               }
            }
         }
      }

      Hooks.titleInit(bottom, right, this.field_230708_k_, this.field_230709_l_);
   }

   @Inject(method = "func_230430_a_", at = @At("TAIL"))
   private void moggmenu$cards(MatrixStack g, int mx, int my, float pt, CallbackInfo ci) {
      Hooks.cards(g, mx, my);
   }

   @Inject(method = "func_231044_a_", at = @At("HEAD"), cancellable = true)
   private void moggmenu$click(double mx, double my, int button, CallbackInfoReturnable<Boolean> cir) {
      if (Hooks.click(mx, my, button)) {
         cir.setReturnValue(true);
      }
   }

   @Inject(method = "func_230430_a_", at = @At("HEAD"))
   private void moggmenu$remember(MatrixStack g, int mx, int my, float pt, CallbackInfo ci) {
      Hooks.current = g;
   }

   @Redirect(method = "func_230430_a_", at = @At(value = "INVOKE", target = "Lnet/minecraft/client/renderer/RenderSkybox;func_217623_a(FF)V"))
   private void moggmenu$panorama(RenderSkybox p, float pt, float alpha) {
      if (!Hooks.replaceCurrent()) {
         p.func_217623_a(pt, alpha);
         Hooks.overCurrent();
      }
   }
}
