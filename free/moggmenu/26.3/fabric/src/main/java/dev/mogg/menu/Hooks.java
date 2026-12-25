package dev.mogg.menu;

import net.minecraft.client.gui.GuiGraphicsExtractor;

public final class Hooks {
   private static boolean broken;
   public static GuiGraphicsExtractor current;
   public static boolean replaced;

   private Hooks() {
   }

   private static void fail(Throwable e) {
      if (!broken) {
         MoggMenu.log("ошибка, возвращаю обычный фон: " + e);
      }

      broken = true;
   }

   private static G wrap(GuiGraphicsExtractor g) {
      return new G(g);
   }

   public static void titleInit(int bottom, int right, int w, int h) {
      if (!broken) {
         try {
            MoggMenu.layout(bottom, right, h, w);
         } catch (Throwable e) {
            fail(e);
         }
      }
   }

   public static void cards(GuiGraphicsExtractor g, int mx, int my) {
      if (!broken) {
         try {
            if (Test.fakeX >= 0) {
               mx = Test.fakeX;
               my = Test.fakeY;
            }

            MoggMenu.drawCards(wrap(g), mx, my);
            Test.frame(true);
         } catch (Throwable e) {
            fail(e);
         }
      }
   }

   public static boolean click(double mx, double my, int button) {
      if (broken) {
         return false;
      }

      try {
         return MoggMenu.click(mx, my, button);
      } catch (Throwable e) {
         fail(e);
         return false;
      }
   }

   public static boolean replace(GuiGraphicsExtractor g, boolean title) {
      if (broken) {
         return false;
      }

      try {
         if (!title) {
            Test.frame(false);
         }

         return MoggMenu.replace(wrap(g), title);
      } catch (Throwable e) {
         fail(e);
         return false;
      }
   }

   public static void over(GuiGraphicsExtractor g, boolean title) {
      if (!broken) {
         try {
            MoggMenu.overVanilla(wrap(g), title);
         } catch (Throwable e) {
            fail(e);
         }
      }
   }

   public static boolean replaceCurrent() {
      return replaced = current != null && replace(current, true);
   }

   public static void overCurrent() {
      if (current != null) {
         over(current, true);
      }
   }
}
