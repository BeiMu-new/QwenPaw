"""Tiling of very tall screenshots.

A 2540x18410 page shrunk to a provider's 2576 px side limit keeps the whole
page and leaves 16 px text at about 2 px: the request passes and the model
answers as if it read the screenshot. Above a 3:1 vertical ratio the image is
cut into consecutive tiles instead, so each part is read at full resolution.
"""

import base64
from io import BytesIO

from PIL import Image

from agentscope.message import Base64Source, DataBlock, Msg

from qwenpaw.agents.utils.image_resize import (
    downscale_oversized_images,
    tile_image_bytes,
)


def _png(width: int, height: int) -> bytes:
    """A PNG with horizontal rules, so a tile has something to show."""
    image = Image.new("RGB", (width, height), (255, 255, 255))
    for y in range(0, height, 40):
        for x in range(0, width, 4):
            image.putpixel((x, y), (0, 0, 0))
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    image.close()
    return buffer.getvalue()


def _size_of(data: bytes) -> tuple[int, int]:
    with Image.open(BytesIO(data)) as image:
        return image.size


def test_tiles_a_tall_screenshot() -> None:
    raw = _png(600, 4000)

    tiles = tile_image_bytes(raw, "image/png", max_side=1568, max_bytes=0)

    assert tiles is not None
    # ceil(4000 / 1568) == 3 tiles, each as wide as the original.
    assert len(tiles) == 3
    for payload, media_type in tiles:
        assert media_type == "image/png"
        width, height = _size_of(payload)
        assert width == 600
        assert height <= 1568


def test_does_not_tile_a_square_image() -> None:
    raw = _png(2000, 2000)

    assert (
        tile_image_bytes(raw, "image/png", max_side=1568, max_bytes=0) is None
    )


def test_does_not_tile_a_wide_image() -> None:
    """Only tall pages are tiled; a panorama is still readable when shrunk."""
    raw = _png(4000, 600)

    assert (
        tile_image_bytes(raw, "image/png", max_side=1568, max_bytes=0) is None
    )


def test_does_not_tile_when_the_short_side_stays_readable() -> None:
    """The same tall page is left alone when the side limit is generous."""
    raw = _png(600, 4000)

    assert tile_image_bytes(raw, "image/png", max_side=1568, max_bytes=0)
    # 600 * 5000 / 4000 == 750 px short side: still readable, no tiling.
    assert (
        tile_image_bytes(raw, "image/png", max_side=5000, max_bytes=0) is None
    )


def test_too_many_tiles_falls_back_to_downscaling() -> None:
    raw = _png(300, 12000)

    assert (
        tile_image_bytes(raw, "image/png", max_side=1000, max_bytes=0) is None
    )


def test_animated_image_is_never_tiled() -> None:
    frames = []
    for colour in ((255, 0, 0), (0, 255, 0)):
        frame = Image.new("RGB", (600, 4000), colour)
        frames.append(frame)
    buffer = BytesIO()
    frames[0].save(
        buffer,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        duration=100,
    )
    for frame in frames:
        frame.close()

    assert (
        tile_image_bytes(
            buffer.getvalue(),
            "image/gif",
            max_side=1568,
            max_bytes=0,
        )
        is None
    )


def test_one_tall_image_counts_as_one_but_becomes_several_blocks() -> None:
    raw = _png(600, 4000)
    msg = Msg(
        name="user",
        role="user",
        content=[
            DataBlock(
                source=Base64Source(
                    data=base64.b64encode(raw).decode("ascii"),
                    media_type="image/png",
                ),
            ),
            DataBlock(
                source=Base64Source(
                    data=base64.b64encode(_png(120, 120)).decode("ascii"),
                    media_type="image/png",
                ),
            ),
        ],
    )

    changed = downscale_oversized_images(
        [msg],
        max_side=1568,
        max_bytes=0,
    )

    # The tall screenshot is one source image even though it is now three.
    assert changed == 1
    assert len(msg.content) == 4
    for block in msg.content[:3]:
        assert isinstance(block, DataBlock)
        width, height = _size_of(base64.b64decode(block.source.data))
        assert width == 600
        assert height <= 1568
    # The small image is untouched and still last.
    assert _size_of(
        base64.b64decode(msg.content[3].source.data),
    ) == (120, 120)
