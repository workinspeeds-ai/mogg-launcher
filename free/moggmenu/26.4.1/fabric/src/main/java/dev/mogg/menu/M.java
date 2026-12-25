package dev.mogg.menu;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.blaze3d.platform.Window;
import java.io.File;
import java.io.IOException;
import net.minecraft.client.renderer.texture.MipmapStrategy;
import net.minecraft.client.renderer.texture.TextureContents;
import net.minecraft.client.renderer.texture.TextureProvider2d;
import net.minecraft.client.resources.metadata.texture.TextureMetadataSection;
import net.minecraft.server.packs.resources.ResourceManager;
import java.io.FileInputStream;
import java.io.InputStream;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.resources.sounds.SimpleSoundInstance;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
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
      mc().getSoundManager().play(SimpleSoundInstance.forUI(SoundEvents.UI_BUTTON_CLICK, 1.15F, 0.3F));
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
      Identifier id = id("moggmenu", "bg/" + name);
      MenuTexture texture = new MenuTexture(name, img);
      try {
         mc().getTextureManager().registerProvider(id, texture);
         mc().getTextureManager().getTexture(id);
         return id;
      } catch (RuntimeException e) {
         texture.discard();
         MoggMenu.log("Не загрузилась текстура " + name + ": " + e);
         return null;
      }
   }

   // Load the already decoded frame once. Resource reloads need a fresh image.
   private static final class MenuTexture extends TextureProvider2d {
      private final String key;
      private NativeImage pending;

      MenuTexture(String key, NativeImage image) {
         this.key = key;
         this.pending = image;
      }

      @Override
      public synchronized TextureContents prepareState(ResourceManager resources, Identifier id) throws IOException {
         NativeImage image = pending;
         pending = null;
         if (image == null) {
            try (InputStream input = new FileInputStream(new File(MoggMenu.dir(), key + ".png"))) {
               image = NativeImage.read(input);
            }
         }
         return new TextureContents(image, new TextureMetadataSection(true, true, MipmapStrategy.AUTO,
               TextureMetadataSection.DEFAULT_ALPHA_CUTOFF_BIAS));
      }

      synchronized void discard() {
         if (pending != null) pending.close();
         pending = null;
      }
   }

   static void release(Identifier id) {
      if (id != null) mc().getTextureManager().release(id);
   }
}
