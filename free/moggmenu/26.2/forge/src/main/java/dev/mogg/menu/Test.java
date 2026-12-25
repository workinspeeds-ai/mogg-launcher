package dev.mogg.menu;

import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.platform.NativeImage;
import java.io.File;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.screens.multiplayer.JoinMultiplayerScreen;

final class Test {
   static final boolean ON = Boolean.getBoolean("moggmenu.test");
   private static float start = -1.0F;
   private static int step;
   static int fakeX = -1;
   static int fakeY = -1;

   private Test() {
   }

   static void frame(boolean title) {
      if (ON) {
         float t = MoggMenu.now();
         if (start < 0.0F) {
            if (!title) {
               return;
            }

            start = t;
            MoggMenu.log("ТЕСТ начат");
         }

         float s = t - start;
         if (step == 0 && s > 5.0F) {
            shot("1_start");
            step++;
         } else if (step == 1 && s > 6.0F) {
            hoverCard(2);
            step++;
         } else if (step == 2 && s > 6.6) {
            shot("2_hover");
            step++;
         } else if (step == 3 && s > 7.0F) {
            fakeX = -1;
            clickCard(2);
            step++;
         } else if (step == 4 && s > 7.4) {
            shot("3_switching");
            step++;
         } else if (step == 5 && s > 9.5) {
            shot("4_sunset");
            step++;
         } else if (step == 6 && s > 10.0F) {
            clickCard(3);
            step++;
         } else if (step == 7 && s > 12.5) {
            shot("5_jungle");
            step++;
         } else if (step == 8 && s > 13.0F) {
            clickCard(0);
            step++;
         } else if (step == 9 && s > 13.35) {
            shot("6_to_vanilla");
            step++;
         } else if (step == 10 && s > 15.5) {
            shot("7_vanilla");
            step++;
         } else if (step == 11 && s > 16.0F) {
            clickCard(1);
            step++;
         } else if (step == 12 && s > 16.4) {
            shot("8_from_vanilla");
            step++;
         } else if (step == 13 && s > 18.5) {
            shot("9_cherry");
            step++;
         } else if (step == 14 && s > 19.0F) {
            M.setScreen(new JoinMultiplayerScreen(new TitleScreen()));
            step++;
         } else if (step == 15 && s > 21.5) {
            shot("10_multiplayer");
            step++;
         } else if (step == 16 && s > 22.5) {
            M.setScreen(new TitleScreen());
            step++;
         } else if (step == 17 && s > 25.0F) {
            shot("11_back");
            step++;
         } else if (step == 18 && s > 26.0F) {
            clickCard(4);
            step++;
         } else if (step == 19 && s > 29.0F) {
            shot("12_cave");
            step++;
         } else if (step == 20 && s > 31.2) {
            shot("13_cave");
            step++;
         } else if (step == 21 && s > 33.4) {
            shot("14_cave");
            step++;
         } else if (step == 22 && s > 34.0F) {
            MoggMenu.log("ТЕСТ завершён");
            step++;
         }
      }
   }

   private static void hoverCard(int i) {
      int[] c = MoggMenu.cardCenter(i);
      fakeX = c[0];
      fakeY = c[1];
   }

   private static void clickCard(int i) {
      int[] c = MoggMenu.cardCenter(i);
      boolean ok = MoggMenu.click(c[0], c[1], 0);
      MoggMenu.log("ТЕСТ клик по карточке " + i + ": " + (ok ? "попал" : "МИМО"));
   }

   private static void shot(String name) {
      File file = new File(new File(M.gameDir(), "screenshots"), "moggmenu_" + name + ".png");
      file.getParentFile().mkdirs();
      grab(file);
   }

   private static void grab(File file) {
      try {
         RenderTarget rt;
         try {
            rt = M.mc().gameRenderer.mainRenderTarget();
         } catch (NoSuchMethodError e) {
            rt = (RenderTarget)M.mc().getClass().getMethod("getMainRenderTarget").invoke(M.mc());
         }

         Screenshot.takeScreenshot(rt, img -> save(img, file));
      } catch (Throwable e) {
         MoggMenu.log("ТЕСТ снимок не сделан: " + e);
      }
   }

   private static void save(NativeImage img, File file) {
      try {
         img.writeToFile(file);
         MoggMenu.log("ТЕСТ снимок " + file.getName());
      } catch (Exception e) {
         MoggMenu.log("ТЕСТ снимок не сохранён: " + e);
      }

      img.close();
   }
}
