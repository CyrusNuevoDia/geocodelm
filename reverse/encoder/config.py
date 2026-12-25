"""What each size keeps and how fine it goes. finest sets the bytes; the rest was tuned on work/judge.pkl points.

mixed: squeeze names with src/names.h, which saves 15% but takes too long to open with every town."""
from codec import *

SIZES = {
    "1mb": dict(towns=60_000, finest=8.4, land=0.1, low=3.5, rural=12, coast=5, always=3, blur=2, pop_step=1.0, mixed=True),
    "2mb": dict(towns=85_000, finest=9.75, land=0.2, low=4, rural=14, coast=5, always=4, blur=1, pop_step=1.0, mixed=True),
    "5mb": dict(towns=200_000, finest=11.3, land=0.5, low=5, rural=16, coast=6, always=4, blur=0, pop_step=0.5, mixed=False),
    "10mb": dict(towns=200_000, finest=13.0, land=0.5, low=7, rural=20, coast=8, always=4, blur=0, pop_step=0.5, mixed=False),
}


def shape(atlas, towns, finest, land, low, rural, coast, always, blur, pop_step, mixed):
    """Cuts the atlas down to a size."""
    wanted = worthwhile(atlas, min(towns, len(atlas.all["home"])), land)
    if not np.array_equal(wanted, getattr(atlas, "wanted", None)):
        atlas.keep(wanted)
        atlas.wanted = wanted
    atlas.set_world(depths(atlas, finest, land, low), rural, coast, always, blur, pop_step)


def options(size, args):
    """SIZES[size] with key=value changes."""
    chosen = dict(SIZES[size])
    for arg in args:
        key, value = arg.split("=")
        chosen[key] = type(chosen[key])(float(value))
    return chosen
