# Постройки хозяйства основы: главный замок (участок 8×8 м), лесопилка, каменоломня, академия,
# лазарет, таверна, серебряный рудник (участки 4×4 м). Общие материалы и приёмы взяты из buildings.py.
import os, sys, math
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
_src = open(os.path.join(HERE, "buildings.py"), encoding="utf-8").read()
exec(_src[:_src.index("# ---------------------------------------------------------------- склад")])
GOLD = kp.flat_material("kp_gold", (0.75, 0.55, 0.12), 0.35)
BLUE = kp.flat_material("kp_blue", (0.08, 0.14, 0.4), 0.8)
WHITE = kp.flat_material("kp_white", (0.85, 0.83, 0.78), 0.9)
SILVER = kp.flat_material("kp_silver", (0.7, 0.72, 0.76), 0.25)

def hall(b, cx, cy, z0, sx, sy, courses, rise, along_x=True, r=R):
    """Сруб с тёмным нутром и двускатной крышей. Возвращает высоту верха сруба."""
    top = kp.log_frame(b, cx, cy, z0, sx, sy, courses, r, LOGS)
    b.box((cx, cy, (z0 + top) / 2), (sx - r, sy - r, top - z0), DARK)
    kp.gable_roof(b, cx, cy, top - 0.04, sx if along_x else sy, sy if along_x else sx, rise, along_x, LOGS, PLANKS, eave=0.3, side=0.3, r=r)
    return top

def banner(b, x, y, z0, h, color):
    b.log((x, y, z0), (x, y, z0 + h), 0.04, LOGS[2], seg=6, rings=1)
    b.box((x, y + 0.3, z0 + h - 0.25), (0.03, 0.6, 0.4), color)

# ---------------------------------------------------------------- главный замок: терем на каменном подклете с башней
b = kp.Builder(seed=41)
b.box((0, 0, 0.5), (6.4, 5.2, 1.0), STONE, tile=2.0)                       # подклет
top = hall(b, 0, 0, 1.0, 6.0, 4.8, 13, 2.3, along_x=True, r=0.13)
for yy in (-1.4, 0, 1.4):                                                   # окна к игроку
    window(b, 3.14, yy, 2.5, facing_x=True)
for xx in (-1.8, 0.0, 1.8):
    window(b, xx, 2.54, 2.5)
# крыльцо с лестницей со стороны +Y
b.box((0, 3.1, 0.95), (1.8, 1.3, 0.1), PLANKS[0])
for sx in (-0.8, 0.8):
    b.log((sx, 3.65, 0), (sx, 3.65, 2.9), 0.08, LOGS[1], seg=8, rings=2)
kp.gable_roof(b, 0, 3.1, 2.9, 1.5, 1.9, 0.7, False, LOGS, PLANKS, eave=0.2, side=0.2, r=0.08)
for k in range(5):
    b.box((0, 3.9 + k * 0.28, 0.85 - k * 0.19), (1.5, 0.3, 0.1), PLANKS[k % 2])
door(b, 0, 2.56, 1.0, 1.7, facing_x=False)
# смотровая башня на углу
TX, TY = -2.2, -1.5
ttop = kp.log_frame(b, TX, TY, top - 0.2, 2.0, 2.0, 11, 0.12, LOGS)
b.box((TX, TY, (top + ttop) / 2), (1.85, 1.85, ttop - top + 0.2), DARK)
b.box((TX, TY, ttop + 0.06), (2.7, 2.7, 0.12), PLANKS[1])                  # обход
for s1 in (-1, 1):
    for s2 in (-1, 1):
        b.log((TX + s1 * 1.25, TY + s2 * 1.25, ttop), (TX + s1 * 1.25, TY + s2 * 1.25, ttop + 1.1), 0.06, LOGS[0], seg=8, rings=1)
kp.tent_roof(b, TX, TY, ttop + 1.1, 2.6, 2.4, LOGS, PLANKS)
banner(b, TX, TY, ttop + 3.3, 1.6, RED)
b.box((3.3, -2.0, 0.45), (0.9, 0.9, 0.9), PLANKS[0])                        # бочки и ящики у стены
b.log((3.4, -0.9, 0), (3.4, -0.9, 0.9), 0.35, LOGS[2], seg=12, rings=2)
done(b, "keep")

# ---------------------------------------------------------------- лесопилка: навес, козлы с бревном, штабель
b = kp.Builder(seed=42)
for sx in (-1, 1):
    for sy in (-1, 1):
        b.log((-0.6 + sx * 1.0, sy * 1.4, 0), (-0.6 + sx * 1.0, sy * 1.4, 2.0), 0.08, b.rng.choice(LOGS), seg=8, rings=2)
kp.gable_roof(b, -0.6, 0, 2.0, 3.0, 2.2, 0.8, False, LOGS, PLANKS, eave=0.25, side=0.25, r=0.08)
for yy in (-0.7, 0.7):                                                       # козлы
    for s in (-1, 1):
        b.log((-0.6 + s * 0.45, yy, 0), (-0.6 - s * 0.15, yy, 1.0), 0.05, LOGS[0], seg=6, rings=1)
b.log((-0.6, -1.3, 0.95), (-0.6, 1.3, 0.95), 0.2, LOGS[1])                   # бревно на распил
b.box((-0.6, 0.2, 1.35), (0.02, 1.5, 0.5), SILVER)                           # пила
for row in range(4):                                                         # штабель брёвен
    for k in range(5 - row):
        b.log((1.1 + k * 0.3 + row * 0.15 - 0.6, -1.6, 0.15 + row * 0.27), (1.1 + k * 0.3 + row * 0.15 - 0.6, 0.6, 0.15 + row * 0.27), 0.15, b.rng.choice(LOGS))
for k in range(6):                                                           # стопка досок
    b.box((1.2, 1.3, 0.05 + k * 0.07), (1.2, 0.5, 0.06), PLANKS[k % 2])
b.log((0.7, 1.0, 0), (0.7, 1.0, 0.5), 0.25, LOGS[2], seg=10, rings=1)        # колода с топором
b.box((0.7, 1.0, 0.75), (0.05, 0.05, 0.5), PLANKS[0]); b.box((0.7, 1.1, 0.95), (0.03, 0.22, 0.14), SILVER)
done(b, "lumber")

# ---------------------------------------------------------------- каменоломня: скала, глыбы, ворот, сарай
b = kp.Builder(seed=43)
b.blob((-0.9, -0.5, 0.7), 1.25, STONE, squash=(1.0, 1.2, 1.0), rough=0.3)
b.blob((-1.1, 0.9, 0.4), 0.8, STONE, squash=(1.0, 1.0, 0.8), rough=0.3)
for (x, y, s) in ((0.6, -1.2, 0.5), (1.2, -0.5, 0.42), (0.5, -0.3, 0.36), (1.3, -1.3, 0.3)):
    b.box((x, y, s / 2), (s * 1.3, s, s), STONE, axes=((math.cos(x * 3), math.sin(x * 3), 0), (-math.sin(x * 3), math.cos(x * 3), 0), Z))
top = kp.log_frame(b, 0.9, 1.1, 0, 1.5, 1.3, 6, 0.09, LOGS, over=0.2)
b.box((0.9, 1.1, top / 2), (1.4, 1.2, top), DARK)
kp.gable_roof(b, 0.9, 1.1, top - 0.04, 1.5, 1.3, 0.6, True, LOGS, PLANKS, eave=0.2, side=0.2, r=0.08)
for s in (-1, 1):                                                            # подъёмный ворот
    b.log((0.2 + s * 0.5, -0.1 - 0.0, 0), (0.2, -0.1, 2.3), 0.06, LOGS[0], seg=8, rings=2)
b.log((0.2, -0.1, 2.3), (0.9, -0.9, 2.0), 0.05, LOGS[1], seg=8, rings=2)
b.log((0.9, -0.9, 2.0), (0.9, -0.9, 0.9), 0.012, DARK, seg=5, rings=1)
b.box((0.9, -0.9, 0.7), (0.4, 0.4, 0.4), STONE)
b.box((1.5, 0.2, 0.22), (0.9, 0.5, 0.3), PLANKS[1]); b.blob((1.5, 0.2, 0.42), 0.3, STONE, squash=(1.3, 0.8, 0.5))   # тачка с камнем
done(b, "quarry")

# ---------------------------------------------------------------- академия: высокий сруб с башенкой и синим стягом
b = kp.Builder(seed=44)
b.box((-0.2, 0, 0.2), (3.0, 2.8, 0.4), STONE)
top = hall(b, -0.2, 0, 0.4, 2.7, 2.5, 12, 1.2, along_x=True)
door(b, -0.2, 1.25 + R + 0.02, 0.8, 1.6, facing_x=False)
for xx in (-1.0, 0.6):
    window(b, xx, 1.25 + R, 2.0)
window(b, 1.15 + R, 0, 1.3, facing_x=True); window(b, 1.15 + R, 0, 2.2, facing_x=True)
ttop = kp.log_frame(b, -0.2, 0, top + 0.9, 1.0, 1.0, 5, 0.08, LOGS, over=0.15)
kp.tent_roof(b, -0.2, 0, ttop, 1.1, 1.3, LOGS, PLANKS, eave=0.25)
banner(b, 1.6, 1.5, 0, 3.2, BLUE)
b.box((1.3, -1.3, 0.4), (0.7, 0.5, 0.8), PLANKS[0]); b.box((1.3, -1.3, 0.83), (0.5, 0.36, 0.06), WHITE)   # стол с книгой
done(b, "academy")

# ---------------------------------------------------------------- лазарет: длинный низкий сруб, белый стяг с красным крестом
b = kp.Builder(seed=45)
top = hall(b, -0.3, 0, 0, 3.0, 2.2, 8, 0.9, along_x=True)
door(b, -0.3, 1.1 + R + 0.02, 0.8, 1.4, facing_x=False)
for xx in (-1.3, 0.7):
    window(b, xx, 1.1 + R, 1.05)
b.box((1.2 + R + 0.03, 0, 1.0), (0.04, 0.8, 0.8), WHITE)                     # щит с крестом на торце
b.box((1.2 + R + 0.06, 0, 1.0), (0.04, 0.6, 0.16), RED); b.box((1.2 + R + 0.06, 0, 1.0), (0.04, 0.16, 0.6), RED)
for sx in (-1, 1):                                                            # навес с лежанками
    b.log((1.6, 1.55 * 1, 0), (1.6, 1.55, 1.5), 0.05, LOGS[0], seg=6, rings=1)
b.box((0.2, 1.7, 0.3), (1.6, 0.6, 0.08), PLANKS[0]); b.box((0.2, 1.7, 0.37), (1.5, 0.5, 0.06), WHITE)
for sx in (-0.7, 0.7):
    b.box((0.2 + sx, 1.7, 0.15), (0.08, 0.6, 0.3), PLANKS[1])
b.log((-1.5, 1.6, 0), (-1.5, 1.6, 0.6), 0.25, LOGS[2], seg=12, rings=2)      # бочка с водой
banner(b, 1.6, -1.4, 0, 2.8, WHITE)
done(b, "hospital")

# ---------------------------------------------------------------- таверна: широкий сруб, крыльцо, вывеска, бочки, столы
b = kp.Builder(seed=46)
top = hall(b, -0.4, -0.2, 0, 2.7, 2.6, 10, 1.3, along_x=False)
door(b, 0.95 + R + 0.02, -0.2, 0.9, 1.5, facing_x=True)
window(b, 0.95 + R, -1.1, 1.2, facing_x=True); window(b, 0.95 + R, 0.7, 1.2, facing_x=True)
b.box((1.5, -0.2, 0.08), (0.9, 2.4, 0.16), PLANKS[1])                          # крыльцо
for sy in (-1.2, 0.8):
    b.log((1.9, sy, 0), (1.9, sy, 2.0), 0.06, LOGS[0], seg=8, rings=1)
b.box((1.5, -0.2, 2.05), (1.1, 2.6, 0.06), PLANKS[0])
b.log((1.9, 0.8, 1.8), (1.9, 1.5, 1.8), 0.03, LOGS[2], seg=6, rings=1)         # вывеска
b.box((1.9, 1.25, 1.5), (0.04, 0.5, 0.4), PLANKS[1]); b.log((1.93, 1.25, 1.42), (1.93, 1.25, 1.6), 0.1, GOLD, seg=10, rings=1)
for (x, y) in ((1.3, 1.6), (0.8, 1.7), (1.05, 1.65)):                          # бочки
    b.log((x, y, 0 if x != 1.05 else 0.7), (x, y, 0.7 if x != 1.05 else 1.3), 0.28, LOGS[2], seg=12, rings=2)
b.box((1.2, -1.6, 0.7), (0.8, 0.6, 0.06), PLANKS[0])                           # стол и лавка
for sx in (-0.3, 0.3):
    b.box((1.2 + sx, -1.6, 0.35), (0.06, 0.5, 0.7), PLANKS[1])
done(b, "tavern")

# ---------------------------------------------------------------- серебряный рудник: скала со штольней, крепь, вагонетка
b = kp.Builder(seed=47)
b.blob((-0.7, 0, 1.0), 1.6, STONE, squash=(0.9, 1.15, 1.0), rough=0.28)
b.blob((-0.2, -1.2, 0.5), 0.8, STONE, rough=0.3); b.blob((-0.3, 1.3, 0.45), 0.7, STONE, rough=0.3)
b.box((0.45, 0, 0.75), (0.8, 1.0, 1.5), DARK)                                  # зев штольни
for sy in (-0.6, 0.6):
    b.log((0.9, sy, 0), (0.9, sy, 1.7), 0.1, LOGS[0], seg=8, rings=2)
b.log((0.9, -0.8, 1.75), (0.9, 0.8, 1.75), 0.11, LOGS[1])
for sy in (-0.25, 0.25):                                                       # рельсы из брусьев
    b.box((1.3, sy, 0.04), (1.8, 0.07, 0.07), PLANKS[1])
for k in range(5):
    b.box((0.6 + k * 0.36, 0, 0.02), (0.1, 0.8, 0.04), PLANKS[0])
b.box((1.5, 0, 0.42), (0.8, 0.6, 0.45), PLANKS[0])                             # вагонетка с рудой
for sx in (-0.25, 0.25):
    for sy in (-0.32, 0.32):
        b.log((1.5 + sx, sy - 0.03, 0.14), (1.5 + sx, sy + 0.03, 0.14), 0.12, DARK, seg=10, rings=1)
b.blob((1.5, 0, 0.68), 0.3, SILVER, squash=(1.2, 0.9, 0.5), rough=0.35)
for (x, y) in ((1.4, -1.3), (1.1, -1.1), (1.5, 1.3)):                          # куски руды
    b.blob((x, y, 0.15), 0.2, SILVER, rough=0.4)
b.log((0.6, 1.2, 0), (0.6, 1.2, 1.3), 0.03, LOGS[2], seg=6, rings=1); b.box((0.6, 1.2, 1.35), (0.14, 0.14, 0.16), GOLD)   # фонарь
done(b, "silvermine")

made[0].location.y = -9
for i, ob in enumerate(made[1:]):
    ob.location.y = -2 + i * 4.6
kp.render_preview("economy", target=(0, 6, 1.5), dist=40.0)
