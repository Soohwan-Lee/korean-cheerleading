import numpy as np

from kc_analyzer.pose import Detection, PoseDetector, estimate_band


class Stub(PoseDetector):
    """PoseDetector without a model: _detect_full returns one person per call at a fixed crop-local box."""

    def __init__(self, boxes, on_full=True):
        self.boxes = boxes
        self.on_full = on_full
        self.calls = []

    def _detect_full(self, frame):
        self.calls.append(frame.shape[:2])
        out = []
        if frame.shape[0] != frame.shape[1] and not self.on_full:
            return out
        for b in self.boxes:
            kp = np.zeros((17, 3), np.float32)
            kp[:, 0] = (b[0] + b[2]) / 2
            kp[:, 1] = (b[1] + b[3]) / 2
            kp[:, 2] = 0.9
            out.append(Detection(kp=kp, box=np.array(b, np.float32), score=0.8))
        return out


def test_band_tiles_cover_width_and_map_back():
    frame = np.zeros((720, 1280, 3), np.uint8)
    d = Stub([(100, 100, 160, 260)])
    dets = d.detect_band(frame, (0.5, 1.0))
    sides = {c for c in d.calls[1:]}
    assert len(sides) == 1 and next(iter(sides))[0] == next(iter(sides))[1]  # square tiles
    assert len(d.calls) >= 4  # full frame + >= 3 tiles over 1280 px
    # the same local box appears in every tile at a different x offset -> several distinct people after merge
    xs = sorted(float(x.box[0]) for x in dets)
    assert len(xs) >= 3 and xs[-1] > 700  # offsets were added back
    ys = {round(float(x.box[1]), 0) for x in dets if x.box[1] > 300}
    assert ys  # y offset (band start) was added back


def test_band_drops_boxes_cut_by_tile_border():
    frame = np.zeros((720, 1280, 3), np.uint8)
    side = int(round(0.5 * 720 * 1.15))
    d = Stub([(side - 20, 50, side, 200)], on_full=False)  # touches the right tile border
    dets = d.detect_band(frame, (0.5, 1.0))
    # only the last tile reaches the frame's right edge, where a border-touching box is legitimate
    assert all(x.box[2] > 1000 for x in dets)


def test_estimate_band_none_without_people(monkeypatch):
    import kc_analyzer.pose as pose

    monkeypatch.setattr(pose.ingest, "iter_frames", lambda v, t: iter([(0, 0.0, np.zeros((100, 100, 3), np.uint8))]))
    assert estimate_band("x", [0.0], Stub([])) is None
