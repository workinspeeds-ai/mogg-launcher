package dev.mogg.menu;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.platform.Window;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.renderpearl.api.textures.FilterMode;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.function.Supplier;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.client.resources.sounds.SimpleSoundInstance;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.sounds.SoundEvent;
import net.minecraft.sounds.SoundEvents;

final class M {
   private M() {
   }

   static Minecraft mc() {
      return Minecraft.getInstance();
   }

   static Component literal(String s) {
      return Component.literal(s);
   }

   static Identifier id(String ns, String path) {
      return Identifier.fromNamespaceAndPath(ns, path);
   }

   static Window window() {
      return mc().getWindow();
   }

   static int guiWidth() {
      return window().getGuiScaledWidth();
   }

   static int guiHeight() {
      return window().getGuiScaledHeight();
   }

   static boolean russian() {
      String lang = mc().options.languageCode;
      return lang == null || lang.startsWith("ru") || lang.startsWith("uk") || lang.startsWith("be");
   }

   static File gameDir() {
      return mc().gameDirectory;
   }

   static void setScreen(Screen s) {
      try {
         mc().gui.setScreen(s);
      } catch (NoSuchMethodError e) {
         try {
            mc().getClass().getMethod("setScreen", Screen.class).invoke(mc(), s);
         } catch (Exception var3) {
         }
      }
   }

   static void click() {
      mc().getSoundManager().play(SimpleSoundInstance.forUI((SoundEvent)SoundEvents.UI_BUTTON_CLICK.value(), 1.15F, 0.3F));
   }

   static NativeImage readImage(File file) {
      try (InputStream in = new FileInputStream(file)) {
         return NativeImage.read(in);
      } catch (Exception e) {
         MoggMenu.log("не открылась картинка " + file + ": " + e);
         return null;
      }
   }

   static Identifier upload(NativeImage img, String name) {
      try {
         Identifier id = id("moggmenu", "bg/" + name);
         DynamicTexture tex = new DynamicTexture(() -> "moggmenu " + name, img) {
            {
               this.sampler = RenderSystem.getSamplerCache().getClampToEdge(M.Filter.LINEAR);
            }
         };

         try {
            mc().getTextureManager().register(id, tex);
         } catch (NoSuchMethodError e) {
            registerAny(id, tex);
         }

         return id;
      } catch (Throwable e) {
         MoggMenu.log("не загрузилась текстура " + name + ": " + e);
         img.close();
         return null;
      }
   }

   private static void registerAny(Identifier id, Object tex) throws Exception {
      Object tm = mc().getTextureManager();

      for (Method m : tm.getClass().getMethods()) {
         Class<?>[] p = m.getParameterTypes();
         if (p.length == 2 && p[0].isInstance(id) && p[1].isInstance(tex) && !p[1].isAssignableFrom(Object.class) && !Modifier.isStatic(m.getModifiers())) {
            m.invoke(tm, id, tex);
            return;
         }
      }

      throw new NoSuchMethodException("TextureManager.register");
   }

   static void release(Identifier id) {
      if (id != null) {
         mc().getTextureManager().release(id);
      }
   }

   private static final class Filter {
      static final FilterMode LINEAR = FilterMode.LINEAR;
   }
}
