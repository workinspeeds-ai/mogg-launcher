package dev.mogg.menu;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import net.minecraft.class_1011;
import net.minecraft.class_1041;
import net.minecraft.class_1043;
import net.minecraft.class_1109;
import net.minecraft.class_2561;
import net.minecraft.class_2585;
import net.minecraft.class_2960;
import net.minecraft.class_310;
import net.minecraft.class_3417;
import net.minecraft.class_437;

final class M {
   private M() {
   }

   static class_310 mc() {
      return class_310.method_1551();
   }

   static class_2561 literal(String s) {
      return new class_2585(s);
   }

   static class_2960 id(String ns, String path) {
      return new class_2960(ns, path);
   }

   static class_1041 window() {
      return mc().method_22683();
   }

   static int guiWidth() {
      return window().method_4486();
   }

   static int guiHeight() {
      return window().method_4502();
   }

   static boolean russian() {
      String lang = mc().field_1690.field_1883;
      return lang == null || lang.startsWith("ru") || lang.startsWith("uk") || lang.startsWith("be");
   }

   static File gameDir() {
      return mc().field_1697;
   }

   static void setScreen(class_437 s) {
      mc().method_1507(s);
   }

   static void click() {
      mc().method_1483().method_4873(class_1109.method_4757(class_3417.field_15015, 1.15F, 0.3F));
   }

   static class_1011 readImage(File file) {
      try {
         InputStream in = new FileInputStream(file);

         class_1011 var2;
         try {
            var2 = class_1011.method_4309(in);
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

   static class_2960 upload(class_1011 img, String name) {
      try {
         class_2960 id = id("moggmenu", "bg/" + name);
         class_1043 tex = new class_1043(img);
         tex.method_4527(true, false);

         try {
            mc().method_1531().method_4616(id, tex);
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

   private static void registerAny(class_2960 id, Object tex) throws Exception {
      Object tm = mc().method_1531();

      for (Method m : tm.getClass().getMethods()) {
         Class<?>[] p = m.getParameterTypes();
         if (p.length == 2 && p[0].isInstance(id) && p[1].isInstance(tex) && !p[1].isAssignableFrom(Object.class) && !Modifier.isStatic(m.getModifiers())) {
            m.invoke(tm, id, tex);
            return;
         }
      }

      throw new NoSuchMethodException("TextureManager.register");
   }

   static void release(class_2960 id) {
      if (id != null) {
         mc().method_1531().method_4615(id);
      }
   }
}
