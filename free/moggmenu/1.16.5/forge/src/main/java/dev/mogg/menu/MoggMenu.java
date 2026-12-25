package dev.mogg.menu;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Properties;
import java.util.Random;
import java.util.Set;
import net.minecraft.client.renderer.texture.NativeImage;
import net.minecraft.util.ResourceLocation;

public final class MoggMenu {
   static final int NONE = 0;
   static final int PETALS = 1;
   static final int SNOW = 2;
   static final int MOTES = 3;
   static final int FIREFLIES = 4;
   static final int EMBERS = 5;
   static final String SEASON = System.getProperty("moggmenu.season", "");
   static final boolean WINTER = "newyear".equals(SEASON);
   static final MoggMenu.Bg[] BGS = WINTER
      ? new MoggMenu.Bg[]{
         new MoggMenu.Bg("vanilla", "Обычный", "Classic", 0),
         new MoggMenu.Bg("winter", "Зима", "Winter", 2),
         new MoggMenu.Bg("cherry", "Сакура", "Cherry", 1),
         new MoggMenu.Bg("sunset", "Закат", "Sunset", 3),
         new MoggMenu.Bg("jungle", "Джунгли", "Jungle", 4),
         new MoggMenu.Bg("cave", "Пещера", "Cave", 5)
      }
      : new MoggMenu.Bg[]{
         new MoggMenu.Bg("vanilla", "Обычный", "Classic", 0),
         new MoggMenu.Bg("cherry", "Сакура", "Cherry", 1),
         new MoggMenu.Bg("sunset", "Закат", "Sunset", 3),
         new MoggMenu.Bg("jungle", "Джунгли", "Jungle", 4),
         new MoggMenu.Bg("cave", "Пещера", "Cave", 5)
      };
   private static String selected;
   private static String seasonSeen = "";
   private static boolean loaded;
   private static final Map<String, ResourceLocation> tex = new HashMap<>();
   private static final Map<String, Float> readyAt = new HashMap<>();
   private static final Map<String, NativeImage> ready = new HashMap<>();
   private static final Set<String> asked = new HashSet<>();
   private static final long T0 = System.nanoTime();
   private static String fromBg;
   private static float switchAt = -10.0F;
   private static final float SWITCH = 0.9F;
   private static float cvX;
   private static float cvY;
   private static float cvS = 1.0F;
   private static final int HX = 1115;
   private static final int HY = 450;
   private static final int HW = 140;
   private static final int HH = 105;
   private static final int HN = 9;
   private static final float[] LOOK = new float[]{0.0F, -0.55F, -0.2F, 0.45F, 1.0F, 0.3F, 0.0F, -1.0F, -0.4F, 0.7F, 0.15F, -0.75F};
   private static final MoggMenu.Pt[] pts = new MoggMenu.Pt[38];
   private static int ptsFx = -1;
   private static float lastT;
   private static final Random rnd = new Random(7L);
   private static int rowY = -1;
   private static float openedAt;
   private static final float[] hover = new float[BGS.length];
   private static final float[] sel = new float[BGS.length];
   private static final float[] press = new float[BGS.length];
   private static float lastUi;
   private static int size = 16;
   private static int gap = 6;
   private static int fixedX = -1;
   private static float tipA;
   private static int tipI = -1;

   private MoggMenu() {
   }

   static void log(String s) {
      System.out.println("[Mogg Menu] " + s);
   }

   private static File config() {
      return new File(M.gameDir(), "config/moggmenu.properties");
   }

   private static void load() {
      if (!loaded) {
         loaded = true;
         selected = BGS[1].id;
         Properties p = new Properties();

         try {
            InputStream in = new FileInputStream(config());

            try {
               p.load(in);
               String s = p.getProperty("background");
               if (bg(s) != null) {
                  selected = s;
               }

               seasonSeen = p.getProperty("season_seen", "");
            } catch (Throwable var5) {
               try {
                  in.close();
               } catch (Throwable var4) {
                  var5.addSuppressed(var4);
               }

               throw var5;
            }

            in.close();
         } catch (Exception var6) {
         }

         if (WINTER && !SEASON.equals(seasonSeen)) {
            selected = "winter";
            seasonSeen = SEASON;
            save();
         }

         log("загружен, фон: " + selected + ", картинки: " + dir() + (WINTER ? ", событие: " + SEASON : ""));
      }
   }

   private static void save() {
      Properties p = new Properties();
      p.setProperty("background", selected);
      if (!seasonSeen.isEmpty()) {
         p.setProperty("season_seen", seasonSeen);
      }

      try {
         config().getParentFile().mkdirs();
         OutputStream out = new FileOutputStream(config());

         try {
            p.store(out, "Mogg Menu");
         } catch (Throwable var5) {
            try {
               out.close();
            } catch (Throwable var4) {
               var5.addSuppressed(var4);
            }

            throw var5;
         }

         out.close();
      } catch (Exception e) {
         log("не сохранил настройку: " + e);
      }
   }

   static MoggMenu.Bg bg(String id) {
      for (MoggMenu.Bg b : BGS) {
         if (b.id.equals(id)) {
            return b;
         }
      }

      return null;
   }

   static File dir() {
      String d = System.getProperty("moggmenu.dir");
      return d != null && !d.isEmpty() ? new File(d) : new File(M.gameDir(), "moggmenu");
   }

   static ResourceLocation texture(String key) {
      ResourceLocation t = tex.get(key);
      if (t != null) {
         return t;
      }

      NativeImage img;
      synchronized (ready) {
         img = ready.remove(key);
      }

      if (img != null) {
         t = M.upload(img, key);
         if (t != null) {
            tex.put(key, t);
            readyAt.put(key, now());
         }

         return t;
      } else {
         if (asked.add(key)) {
            File f = new File(dir(), key + ".png");
            String k = key;
            Thread th = new Thread(() -> {
               NativeImage i = f.isFile() ? M.readImage(f) : null;
               if (i != null) {
                  synchronized (ready) {
                     ready.put(k, i);
                  }
               } else if (!f.isFile()) {
                  log("нет файла " + f);
               }
            }, "Mogg Menu loader");
            th.setDaemon(true);
            th.start();
         }

         return null;
      }
   }

   static float now() {
      return (float)(System.nanoTime() - T0) / 1.0E9F;
   }

   static float ease(float x) {
      x = Math.max(0.0F, Math.min(1.0F, x));
      return x * x * (3.0F - 2.0F * x);
   }

   static float easeOut(float x) {
      x = Math.max(0.0F, Math.min(1.0F, x));
      float a = 1.0F - x;
      return 1.0F - a * a * a;
   }

   private static float shown() {
      if (!"vanilla".equals(selected) && texture(selected) != null) {
         float t = now();
         Float r = readyAt.get(selected);
         float a = ease((t - (r == null ? t : r)) / 0.8F);
         return Math.min(a, ease((t - switchAt) / 0.9F));
      } else {
         return 0.0F;
      }
   }

   private static ResourceLocation under() {
      return fromBg != null && !"vanilla".equals(fromBg) && !(now() - switchAt >= 0.9F) ? texture(fromBg) : null;
   }

   public static boolean replace(G g, boolean title) {
      load();
      float a = shown();
      ResourceLocation old = under();
      if (!(a <= 0.0F) && (!(a < 1.0F) || old != null)) {
         int w = M.guiWidth();
         int h = M.guiHeight();
         g.fill(0, 0, w, h, -16316147);
         if (old != null) {
            cover(g, old, 1.0F);
         }

         cover(g, texture(selected), a);
         shade(g, w, h, 1.0F);
         if (title) {
            particles(g, w, h, now(), 1.0F);
         }

         return true;
      } else {
         return false;
      }
   }

   public static void overVanilla(G g, boolean title) {
      load();
      int w = M.guiWidth();
      int h = M.guiHeight();
      float a = shown();
      if (a > 0.0F) {
         cover(g, texture(selected), a);
         shade(g, w, h, a);
         if (title) {
            particles(g, w, h, now(), a);
         }
      } else {
         ResourceLocation old = under();
         if (old != null) {
            float k = 1.0F - ease((now() - switchAt) / 0.9F);
            cover(g, old, k);
            shade(g, w, h, k);
         }
      }
   }

   private static void cover(G g, ResourceLocation id, float alpha) {
      int w = M.guiWidth();
      int h = M.guiHeight();
      float t = now();
      float baseW = Math.max(w, h * 16.0F / 9.0F);
      float zoom = 1.075F + 0.035F * (float)Math.sin(t * 2.0F * Math.PI / 46.0);
      float dx = (float)Math.sin(t * 2.0F * Math.PI / 61.0) * 0.02F * baseW;
      float dy = (float)Math.cos(t * 2.0F * Math.PI / 53.0) * 0.012F * baseW;
      float s = baseW * zoom / 1600.0F;
      g.push();
      g.translate(w / 2.0F + dx, h / 2.0F + dy);
      g.scale(s);
      g.image(id, -800, -450, 1600, 900, alpha);
      if (id != null && id == tex.get("cave")) {
         cvX = w / 2.0F + dx;
         cvY = h / 2.0F + dy;
         cvS = s;
         g.translate(-800.0F, -450.0F);
         steve(g, alpha, t);
      }

      g.pop();
   }

   private static void steve(G g, float alpha, float t) {
      boolean all = true;

      for (int i = 0; i < 9; i++) {
         all &= texture("cave_h" + i) != null & texture("cave_b" + i) != null;
      }

      if (all) {
         float seg = 3.8F;
         int n = (int)(t / seg);
         float k = ease((t % seg - 0.4F) / 1.4F);
         float a0 = LOOK[(n + LOOK.length - 1) % LOOK.length];
         float a1 = LOOK[n % LOOK.length];
         float yaw = 4.0F * (1.0F + a0 + (a1 - a0) * k);
         int i = Math.max(0, Math.min(8, (int)yaw));
         float f = yaw - i;
         float p = t % 4.3F;
         boolean closed = p < 0.13F || (int)(t / 4.3F) % 3 == 1 && p > 0.3F && p < 0.42F;
         String kind = closed ? "cave_b" : "cave_h";
         g.image(texture(kind + i), 1115, 450, 140, 105, alpha);
         if (f > 0.02F && i + 1 < 9) {
            g.image(texture(kind + (i + 1)), 1115, 450, 140, 105, alpha * f);
         }
      }
   }

   private static void shade(G g, int w, int h, float m) {
      g.fill(0, 0, w, h, argb(0.1F * m, 0));
      int bands = 24;
      int top = (int)(h * 0.32F);
      int bottom = (int)(h * 0.42F);

      for (int i = 0; i < bands; i++) {
         float k = 1.0F - (float)i / bands;
         int y1 = top * i / bands;
         int y2 = top * (i + 1) / bands;
         g.fill(0, y1, w, y2, argb(0.33F * k * k * m, 0));
         int b1 = h - bottom * (i + 1) / bands;
         int b2 = h - bottom * i / bands;
         g.fill(0, b1, w, b2, argb(0.44F * k * k * m, 0));
      }
   }

   private static void spawn(MoggMenu.Pt q, int fx, boolean anywhere) {
      q.phase = rnd.nextFloat() * 6.28F;
      q.rot = rnd.nextFloat() * 360.0F;
      if (fx == 1) {
         q.x = anywhere ? rnd.nextFloat() : -0.05F - rnd.nextFloat() * 0.3F;
         q.y = anywhere ? rnd.nextFloat() : rnd.nextFloat() * 0.8F - 0.2F;
         q.vx = 0.012F + rnd.nextFloat() * 0.02F;
         q.vy = 0.018F + rnd.nextFloat() * 0.025F;
         q.vr = (rnd.nextBoolean() ? 1 : -1) * (25.0F + rnd.nextFloat() * 60.0F);
         q.size = 1.3F + rnd.nextFloat() * 1.4F;
         q.alpha = 0.5F + rnd.nextFloat() * 0.35F;
      } else if (fx == 2) {
         q.x = rnd.nextFloat();
         q.y = anywhere ? rnd.nextFloat() : -0.05F;
         q.vx = 0.002F + rnd.nextFloat() * 0.006F;
         q.vy = 0.014F + rnd.nextFloat() * 0.026F;
         q.size = 0.8F + rnd.nextFloat() * 1.6F;
         q.alpha = 0.35F + rnd.nextFloat() * 0.45F;
      } else if (fx == 5) {
         boolean fire = rnd.nextFloat() < 0.7F;
         q.x = fire ? 0.628F + (rnd.nextFloat() - 0.5F) * 0.03F : 0.637F + (rnd.nextFloat() - 0.5F) * 0.04F;
         q.y = fire ? 0.7F : 0.535F;
         q.rot = q.y;
         q.vr = (anywhere ? rnd.nextFloat() : 0.0F) * 0.3F;
         q.y = q.y - q.vr;
         q.vx = (rnd.nextFloat() - 0.5F) * 0.012F;
         q.vy = -(fire ? 0.035F : 0.022F) - rnd.nextFloat() * 0.03F;
         q.size = 0.55F + rnd.nextFloat() * 0.6F;
         q.alpha = 0.6F + rnd.nextFloat() * 0.4F;
      } else if (fx == 4) {
         q.x = rnd.nextFloat();
         q.y = anywhere ? 0.45F + rnd.nextFloat() * 0.5F : 1.03F;
         q.vx = (rnd.nextFloat() - 0.5F) * 0.01F;
         q.vy = -0.002F - rnd.nextFloat() * 0.005F;
         q.size = 0.8F + rnd.nextFloat() * 0.9F;
         q.alpha = 0.5F + rnd.nextFloat() * 0.4F;
      } else {
         q.x = rnd.nextFloat();
         q.y = anywhere ? 0.35F + rnd.nextFloat() * 0.65F : 1.03F;
         q.vx = (rnd.nextFloat() - 0.5F) * 0.006F;
         q.vy = -0.004F - rnd.nextFloat() * 0.01F;
         q.size = 0.9F + rnd.nextFloat() * 1.1F;
         q.alpha = 0.45F + rnd.nextFloat() * 0.4F;
      }
   }

   private static void particles(G g, int w, int h, float t, float m) {
      MoggMenu.Bg b = bg(selected);
      int fx = b == null ? 0 : b.fx;
      if (fx != 0) {
         if (ptsFx != fx) {
            for (int i = 0; i < pts.length; i++) {
               if (pts[i] == null) {
                  pts[i] = new MoggMenu.Pt();
               }

               spawn(pts[i], fx, true);
            }

            ptsFx = fx;
            lastT = t;
         }

         float dt = Math.min(0.1F, Math.max(0.0F, t - lastT));
         lastT = t;
         float appear = ease((t - switchAt) / 1.5F) * m;
         if (fx == 5) {
            embers(g, w, h, t, dt, appear);
         } else {
            for (MoggMenu.Pt q : pts) {
               float sway = (float)Math.sin(t * 1.1F + q.phase);
               q.x = q.x + (q.vx + sway * (fx == 3 ? 0.003F : (fx == 4 ? 0.006F : 0.0035F))) * dt;
               q.y = q.y + (q.vy + (fx == 4 ? (float)Math.cos(t * 0.8F + q.phase * 2.0F) * 0.004F : 0.0F)) * dt;
               q.rot = q.rot + q.vr * dt;
               if (q.x > 1.06F || q.y > 1.06F || q.y < -0.08F || q.x < -0.4F) {
                  spawn(q, fx, false);
               }

               float px = q.x * w;
               float py = q.y * h;
               float edge = Math.min(1.0F, Math.min(q.y * 6.0F, (1.0F - q.y) * 6.0F));
               float a = q.alpha * Math.max(0.0F, edge) * appear;
               if (!(a <= 0.01F)) {
                  if (fx == 1) {
                     g.push();
                     g.translate(px, py);
                     g.rotate(q.rot);
                     float s = q.size;
                     float flip = 0.45F + 0.55F * Math.abs((float)Math.sin(t * 2.2F + q.phase));
                     int c1 = argb(a, 16762077);
                     int c2 = argb(a * 0.9F, 16030916);
                     g.scale(1.0F);
                     fillF(g, -s, -s * 0.55F * flip, s, s * 0.55F * flip, c1);
                     fillF(g, -s * 0.5F, -s * 0.85F * flip, s * 0.5F, s * 0.85F * flip, c2);
                     g.pop();
                  } else if (fx == 2) {
                     float s = q.size;
                     fillF(g, px - s * 1.6F, py - s * 1.6F, px + s * 1.6F, py + s * 1.6F, argb(a * 0.12F, 16777215));
                     fillF(g, px - s / 2.0F, py - s / 2.0F, px + s / 2.0F, py + s / 2.0F, argb(a, 16054527));
                  } else {
                     boolean fly = fx == 4;
                     float tw = fly ? Math.max(0.0F, (float)Math.sin(t * 1.3F + q.phase * 3.0F)) : 0.55F + 0.45F * (float)Math.sin(t * 2.4F + q.phase * 3.0F);
                     float s = q.size;
                     float aa = a * tw;
                     int glow = fly ? 13041530 : 16765562;
                     int core = fly ? 15925200 : 16773572;
                     fillF(g, px - s * 3.0F, py - s * 3.0F, px + s * 3.0F, py + s * 3.0F, argb(aa * 0.08F, glow));
                     fillF(g, px - s * 1.7F, py - s * 1.7F, px + s * 1.7F, py + s * 1.7F, argb(aa * 0.2F, glow));
                     fillF(g, px - s / 2.0F, py - s / 2.0F, px + s / 2.0F, py + s / 2.0F, argb(aa, core));
                  }
               }
            }
         }
      }
   }

   private static void embers(G g, int w, int h, float t, float dt, float appear) {
      float flick = 0.5F + 0.3F * (float)Math.sin(t * 7.1F) * (float)Math.sin(t * 3.3F + 1.0F) + 0.2F * (float)Math.sin(t * 13.7F);
      g.fill(0, 0, w, h, argb(0.035F * flick * appear, 16747068));

      for (MoggMenu.Pt q : pts) {
         float sway = (float)Math.sin(t * 2.3F + q.phase);
         q.x = q.x + (q.vx + sway * 0.006F) * dt;
         q.y = q.y + q.vy * dt;
         float rise = (q.rot - q.y) / 0.32F;
         if (rise >= 1.0F) {
            spawn(q, 5, false);
         } else {
            float px = cvX + (q.x * 1600.0F - 800.0F) * cvS;
            float py = cvY + (q.y * 900.0F - 450.0F) * cvS;
            float tw = 0.65F + 0.35F * (float)Math.sin(t * 11.0F + q.phase * 5.0F);
            float a = q.alpha * tw * appear * Math.min(1.0F, rise * 8.0F) * (1.0F - rise) * (1.0F - rise);
            if (!(a <= 0.01F) && !(px < 0.0F) && !(py < 0.0F) && !(px > w) && !(py > h)) {
               float s = q.size * Math.max(1.0F, cvS * 1.6F);
               fillF(g, px - s * 2.5F, py - s * 2.5F, px + s * 2.5F, py + s * 2.5F, argb(a * 0.12F, 16742950));
               fillF(g, px - s / 2.0F, py - s / 2.0F, px + s / 2.0F, py + s / 2.0F, argb(a, rise < 0.4F ? 16769704 : 16753226));
            }
         }
      }
   }

   private static void fillF(G g, float x1, float y1, float x2, float y2, int color) {
      g.push();
      g.translate(x1, y1);
      g.scale(0.25F);
      g.fill(0, 0, Math.max(1, Math.round((x2 - x1) * 4.0F)), Math.max(1, Math.round((y2 - y1) * 4.0F)), color);
      g.pop();
   }

   static int argb(float a, int rgb) {
      int al = Math.max(0, Math.min(255, Math.round(a * 255.0F)));
      return al << 24 | rgb & 16777215;
   }

   public static void layout(int lowestBottom, int lowestRight, int screenH, int screenW) {
      load();
      openedAt = now();
      int avail = screenH - 12 - (lowestBottom + 6);
      size = avail >= 24 ? 18 : (avail >= 18 ? 16 : 12);
      gap = size >= 16 ? 7 : 5;
      fixedX = -1;
      int total = BGS.length * 12 + (BGS.length - 1) * 5;
      if (avail < 12 && lowestRight > 0 && lowestRight + 10 + total <= screenW - 4) {
         size = 12;
         gap = 5;
         fixedX = lowestRight + 10;
         rowY = lowestBottom - 10 - size / 2;
      } else {
         rowY = lowestBottom + 6 + Math.max(0, Math.min(6, (avail - size) / 3));
         rowY = Math.max(lowestBottom + 3, Math.min(rowY, screenH - 13 - size));
      }

      for (int i = 0; i < BGS.length; i++) {
         sel[i] = BGS[i].id.equals(selected) ? 1.0F : 0.0F;
      }
   }

   static int[] cardCenter(int i) {
      int x = rowX(M.guiWidth()) + i * (size + gap);
      return new int[]{x + size / 2, rowY + size / 2};
   }

   private static int rowX(int w) {
      if (fixedX >= 0) {
         return fixedX;
      }

      int total = BGS.length * size + (BGS.length - 1) * gap;
      return (w - total) / 2;
   }

   public static void drawCards(G g, int mx, int my) {
      if (rowY >= 0) {
         float t = now();
         float dt = Math.min(0.1F, Math.max(0.0F, t - lastUi));
         lastUi = t;
         int x0 = rowX(M.guiWidth());
         int tip = -1;

         for (int i = 0; i < BGS.length; i++) {
            MoggMenu.Bg b = BGS[i];
            int x = x0 + i * (size + gap);
            int y = rowY;
            boolean over = mx >= x - 1 && mx < x + size + 1 && my >= y - 1 && my < y + size + 1;
            if (over) {
               tip = i;
            }

            hover[i] = hover[i] + ((over ? 1 : 0) - hover[i]) * Math.min(1.0F, dt * 14.0F);
            sel[i] = sel[i] + ((b.id.equals(selected) ? 1 : 0) - sel[i]) * Math.min(1.0F, dt * 10.0F);
            press[i] = Math.max(0.0F, press[i] - dt * 4.0F);
            float e = Math.max(0.0F, Math.min(1.0F, (t - openedAt - 0.2F - i * 0.08F) / 0.45F));
            if (!(e <= 0.0F)) {
               float pop = e < 1.0F ? 0.6F + 0.4F * backOut(e) : 1.0F;
               float sc = pop * (1.0F + hover[i] * 0.14F - press[i] * 0.12F + (float)Math.sin(press[i] * 9.0F) * press[i] * 0.06F);
               g.push();
               g.translate(x + size / 2.0F, y + size / 2.0F - hover[i] * 1.2F);
               g.scale(sc);
               g.translate(-size / 2.0F, -size / 2.0F);
               swatch(g, i, b, Math.min(1.0F, e * 1.4F));
               g.pop();
            }
         }

         tooltip(g, x0, tip, t, dt);
      }
   }

   private static void tooltip(G g, int x0, int over, float t, float dt) {
      if (over >= 0) {
         tipI = over;
      }

      tipA = tipA + ((over >= 0 ? 1 : 0) - tipA) * Math.min(1.0F, dt * 12.0F);
      if (tipI >= 0 && !(tipA < 0.02F)) {
         String name = BGS[tipI].name();
         float k = 0.75F;
         int tw = Math.round(G.width(name) * k);
         float cx = x0 + tipI * (size + gap) + size / 2.0F;
         float y = rowY - 13 - tipA * 2.0F;
         int pw = tw + 8;
         int ph = 11;
         g.push();
         g.translate(cx - pw / 2.0F, y);
         rounded(g, 0, 0, pw, ph, argb(0.82F * tipA, 856087));
         g.fill(2, ph - 1, pw - 2, ph, argb(0.6F * tipA, 4054148));
         g.translate(4.0F, 2.5F);
         g.scale(k);
         g.text(name, 0, 0, argb(tipA, 16777215));
         g.pop();
      }
   }

   private static void swatch(G g, int i, MoggMenu.Bg b, float e) {
      int accent = 4054148;
      int s = size;
      float sl = sel[i];
      float hv = hover[i];
      if (sl > 0.01F) {
         rounded(g, -3, -3, s + 3, s + 3, argb(0.16F * sl * e, accent));
         rounded(g, -2, -2, s + 2, s + 2, argb(0.9F * sl * e, accent));
         rounded(g, -1, -1, s + 1, s + 1, argb(e, 461069));
      } else if (hv > 0.01F) {
         rounded(g, -1, -1, s + 1, s + 1, argb(0.55F * hv * e, 16777215));
      }

      rounded(g, 0, 1, s, s + 1, argb(0.35F * e, 0));
      rounded(g, 0, 0, s, s, argb(e, 1448740));
      ResourceLocation img = "vanilla".equals(b.id) ? M.id("minecraft", "textures/gui/title/background/panorama_0.png") : texture(b.id + "_thumb");
      if (img != null) {
         boolean square = "vanilla".equals(b.id);
         int texW = square ? s : s * 16 / 9;
         int texH = s;
         float u0 = (texW - s) / 2.0F;
         roundImg(g, img, s, u0, texW, texH, e);
      }

      rounded(g, 0, 0, s, s, argb(0.28F * (1.0F - Math.max(hv, sl)) * e, 0));
      rounded(g, 0, 0, s, s, argb(0.1F * hv * e, 16777215));
      g.fill(2, 0, s - 2, 1, argb(0.22F * e, 16777215));
   }

   private static void rounded(G g, int x1, int y1, int x2, int y2, int color) {
      g.fill(x1 + 2, y1, x2 - 2, y2, color);
      g.fill(x1 + 1, y1 + 1, x1 + 2, y2 - 1, color);
      g.fill(x2 - 2, y1 + 1, x2 - 1, y2 - 1, color);
      g.fill(x1, y1 + 2, x1 + 1, y2 - 2, color);
      g.fill(x2 - 1, y1 + 2, x2, y2 - 2, color);
   }

   private static void roundImg(G g, ResourceLocation id, int s, float u0, int texW, int texH, float a) {
      g.img(id, 2, 0, u0 + 2.0F, 0.0F, s - 4, s, texW, texH, a);
      g.img(id, 1, 1, u0 + 1.0F, 1.0F, 1, s - 2, texW, texH, a);
      g.img(id, s - 2, 1, u0 + s - 2.0F, 1.0F, 1, s - 2, texW, texH, a);
      g.img(id, 0, 2, u0, 2.0F, 1, s - 4, texW, texH, a);
      g.img(id, s - 1, 2, u0 + s - 1.0F, 2.0F, 1, s - 4, texW, texH, a);
   }

   static float backOut(float x) {
      float c = 1.6F;
      return 1.0F + (c + 1.0F) * --x * x * x + c * x * x;
   }

   static int mix(int a, int b, float k) {
      k = Math.max(0.0F, Math.min(1.0F, k));
      int r = Math.round((a >> 16 & 0xFF) * (1.0F - k) + (b >> 16 & 0xFF) * k);
      int gg = Math.round((a >> 8 & 0xFF) * (1.0F - k) + (b >> 8 & 0xFF) * k);
      int bb = Math.round((a & 0xFF) * (1.0F - k) + (b & 0xFF) * k);
      return r << 16 | gg << 8 | bb;
   }

   public static boolean click(double mx, double my, int button) {
      if (rowY >= 0 && button == 0) {
         int x0 = rowX(M.guiWidth());

         for (int i = 0; i < BGS.length; i++) {
            int x = x0 + i * (size + gap);
            if (mx >= x - 1 && mx < x + size + 1 && my >= rowY - 1 && my < rowY + size + 1) {
               press[i] = 1.0F;
               M.click();
               select(BGS[i].id);
               return true;
            }
         }

         return false;
      } else {
         return false;
      }
   }

   static void select(String id) {
      if (!id.equals(selected)) {
         fromBg = selected;
         switchAt = now();
         selected = id;
         if (!"vanilla".equals(id)) {
            texture(id);
         }

         save();
         log("выбран фон: " + id);
      }
   }

   public static void leave() {
      rowY = -1;
   }

   static final class Bg {
      final String id;
      final String ru;
      final String en;
      final int fx;

      Bg(String id, String ru, String en, int fx) {
         this.id = id;
         this.ru = ru;
         this.en = en;
         this.fx = fx;
      }

      String name() {
         return M.russian() ? this.ru : this.en;
      }
   }

   private static final class Pt {
      float x;
      float y;
      float vx;
      float vy;
      float size;
      float rot;
      float vr;
      float phase;
      float alpha;

      private Pt() {
      }
   }
}
