package dev.mogg.menu;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.platform.Window;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.client.resources.sounds.SimpleSoundInstance;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.sounds.SoundEvent;
import net.minecraft.sounds.SoundEvents;

final class M {
   private M() {
   }

   static Minecraft mc() {
      return Minecraft.m_91087_();
   }

   static Component literal(String s) {
      return Component.m_237113_(s);
   }

   static ResourceLocation id(String ns, String path) {
      return new ResourceLocation(ns, path);
   }

   static Window window() {
      return mc().m_91268_();
   }

   static int guiWidth() {
      return window().m_85445_();
   }

   static int guiHeight() {
      return window().m_85446_();
   }

   static boolean russian() {
      String lang = mc().f_91066_.f_92075_;
      return lang == null || lang.startsWith("ru") || lang.startsWith("uk") || lang.startsWith("be");
   }

   static File gameDir() {
      return mc().f_91069_;
   }

   static void setScreen(Screen s) {
      mc().m_91152_(s);
   }

   static void click() {
      mc().m_91106_().m_120367_(SimpleSoundInstance.m_119755_((SoundEvent)SoundEvents.f_12490_.m_203334_(), 1.15F, 0.3F));
   }

   static NativeImage readImage(File file) {
      try (InputStream in = new FileInputStream(file)) {
         return NativeImage.m_85058_(in);
      } catch (Exception e) {
         MoggMenu.log("не открылась картинка " + file + ": " + e);
         return null;
      }
   }

   static ResourceLocation upload(NativeImage img, String name) {
      try {
         ResourceLocation id = id("moggmenu", "bg/" + name);
         DynamicTexture tex = new DynamicTexture(img);
         tex.m_117960_(true, false);

         try {
            mc().m_91097_().m_118495_(id, tex);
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
      Object tm = mc().m_91097_();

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
         mc().m_91097_().m_118513_(id);
      }
   }
}
