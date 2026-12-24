# What's in the disk image and how its window looks. build-dmg.sh hands this file to dmgbuild, which also provides `defines`.
import os.path

app = defines["app"]  # noqa: F821
here = defines["here"]  # noqa: F821

files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join(app, "Contents", "Resources", "icon.icns")

# The Finder adds the picture for sharp screens, background@2x.png, by itself. It also writes the names in black, so the picture is light.
background = os.path.join(here, "background.png")
window_rect = ((300, 260), (660, 420))
icon_size = 128
text_size = 13
icon_locations = {os.path.basename(app): (180, 172), "Applications": (480, 172)}

format = "ULMO"  # the smallest one
