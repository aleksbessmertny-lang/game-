# Скала на клетку 2×2 м: на такой клетке своей земли строить нельзя.
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
_src = open(os.path.join(HERE, "buildings.py"), encoding="utf-8").read()
exec(_src[:_src.index("# ---------------------------------------------------------------- склад")])
ROCK = kp.photo_material("kp_rock", "rustic_stone_wall_02", (0.75, 0.75, 0.78), grey=0.7, rough=1.0)
b = kp.Builder(seed=61)
b.blob((0, 0, 0.45), 0.85, ROCK, squash=(1.0, 0.9, 0.9), rough=0.35)
b.blob((0.45, 0.35, 0.25), 0.5, ROCK, squash=(1.0, 1.0, 0.8), rough=0.35)
b.blob((-0.4, -0.45, 0.2), 0.42, ROCK, squash=(1.1, 0.9, 0.7), rough=0.35)
done(b, "rock")
