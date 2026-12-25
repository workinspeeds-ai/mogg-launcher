package dev.mogg.menu;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import net.minecraft.client.MainWindow;
import net.minecraft.client.Minecraft;
import net.minecraft.client.audio.SimpleSound;
import net.minecraft.client.gui.screen.Screen;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.client.renderer.texture.NativeImage;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.SoundEvents;
import net.minecraft.util.text.ITextComponent;
import net.minecraft.util.text.StringTextComponent;

final class M {
   private M() {
   }

   static Minecraft mc() {
      return Minecraft.func_71410_x();
   }

   static ITextComponent literal(String s) {
      return new StringTextComponent(s);
   }

   static ResourceLocation id(String ns, String path) {
      return new ResourceLocation(ns, path);
   }

   static MainWindow window() {
      return mc().func_228018_at_();
   }

   static int guiWidth() {
      return window().func_198107_o();
   }

   static int guiHeight() {
      return window().func_198087_p();
   }

   static boolean russian() {
      String lang = mc().field_71474_y.field_74363_ab;
      return lang == null || lang.startsWith("ru") || lang.startsWith("uk") || lang.startsWith("be");
   }

   static File gameDir() {
      return mc().field_71412_D;
   }

   static void setScreen(Screen s) {
      mc().func_147108_a(s);
   }

   static void click() {
      mc().func_147118_V().func_147682_a(SimpleSound.func_194007_a(SoundEvents.field_187909_gi, 1.15F, 0.3F));
   }

   static NativeImage readImage(File file) {
      try {
         InputStream in = new FileInputStream(file);

         NativeImage var2;
         try {
            var2 = NativeImage.func_195713_a(in);
         } catch (Throwable var5) {
            try {
               in.close();
            } catch (Throwable var4) {
               var5.addSuppressed(var4);
            }

            throw var5;
         }

         in.close();
         return var2;
      } catch (Exception e) {
         MoggMenu.log("не открылась картинка " + file + ": " + e);
         return null;
      }
   }

   static ResourceLocation upload(NativeImage img, String name) {
      try {
         ResourceLocation id = id("moggmenu", "bg/" + name);
         DynamicTexture tex = new DynamicTexture(img);
         tex.func_174937_a(true, false);

         try {
            mc().func_110434_K().func_229263_a_(id, tex);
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

   private static void registerAny(ResourceLocation id, Object tex) throws Exception {
      Object tm = mc().func_110434_K();

      for (Method m : tm.getClass().getMethods()) {
         Class<?>[] p = m.getParameterTypes();
         if (p.length == 2 && p[0].isInstance(id) && p[1].isInstance(tex) && !p[1].isAssignableFrom(Object.class) && !Modifier.isStatic(m.getModifiers())) {
            m.invoke(tm, id, tex);
            return;
         }
      }

      throw new NoSuchMethodException("TextureManager.register");
   }

   static void release(ResourceLocation id) {
      if (id != null) {
         mc().func_110434_K().func_147645_c(id);
      }
   }
}
