"""Stage G4: a person-like preview. Drive the MHR body mesh (the human model inside SAM 3D Body) with the
pose parameters SAM 3D Body estimated for real dancers, on a neutral average body (shape and scale
zero, no face, no costume), and render it offscreen with OpenGL (moderngl).

Needs the `sam3d` dependency group and PYTHONPATH=<sam-3d-body repo>.
"""

from __future__ import annotations

from itertools import pairwise

import numpy as np
import torch
from scipy.signal import savgol_filter

MHR_L_SHO, MHR_R_SHO, MHR_L_HIP, MHR_R_HIP = 5, 6, 9, 10  # MHR70 keypoint order


SPIKE_K = 5.0  # a value this many robust deviations off its local median is a spike...
SPIKE_MAX = 2  # ...if it lasts at most this many frames (a real snap changes level and stays there)


def reject_spikes(v: np.ndarray, k: float = SPIKE_K, max_run: int = SPIKE_MAX) -> np.ndarray:
    """Frames where a parameter jumps away and straight back (one or two frames) are estimation errors:
    a body cannot do that. They are found against a 5-frame running median (which follows real level
    changes, i.e. hits, after two frames) and replaced by interpolation, before any smoothing."""
    from scipy.ndimage import median_filter

    med = median_filter(v, size=5, mode="nearest")
    res = v - med
    mad = np.median(np.abs(res - np.median(res))) * 1.4826 + 1e-6
    bad = np.abs(res) > k * mad
    out = v.copy()
    f = 0
    while f < len(bad):
        if not bad[f]:
            f += 1
            continue
        g = f
        while g < len(bad) and bad[g]:
            g += 1
        if g - f <= max_run:
            out[f:g] = med[f:g]
        f = g
    return out


GLOBAL_ROT_ORDER = "xyz"  # MHR's root rotation: extrinsic Euler angles (roma "xyz" == scipy "xyz")


def smooth_global_rot(g: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """(F, 3) root rotations of one member, smoothed as rotations, not as three angles.

    Euler angles have two readings near a sideways body (middle angle at +-90 deg, gimbal lock): the
    estimator jumps between them, x and z swinging by ~180 deg while the body barely moves. Smoothing or
    interpolating the angles one by one across such a jump turns the whole body over in a few frames
    (the 'flip in mid-air'). Here every frame becomes a unit quaternion, kept in the hemisphere of the
    previous one; gaps are filled by slerp; one- or two-frame spikes (by angle to the running median
    rotation) are replaced; a light Savitzky-Golay runs on the components, which are renormalised."""
    from scipy.spatial.transform import Rotation, Slerp

    out = g.copy()
    idx = np.arange(len(g))
    if valid.sum() < 7:
        return out
    q = Rotation.from_euler(GLOBAL_ROT_ORDER, g[valid]).as_quat()
    for i in range(1, len(q)):
        if q[i] @ q[i - 1] < 0:
            q[i] = -q[i]
    vi = idx[valid]
    r = Slerp(vi, Rotation.from_quat(q))(np.clip(idx, vi[0], vi[-1]))
    q = r.as_quat()
    for i in range(1, len(q)):
        if q[i] @ q[i - 1] < 0:
            q[i] = -q[i]
    q = np.stack([reject_spikes(q[:, d]) for d in range(4)], axis=1)
    q = savgol_filter(q, 5, 2, axis=0)
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    out[:] = Rotation.from_quat(q).as_euler(GLOBAL_ROT_ORDER)
    return out


def interp_global_rot(g: np.ndarray, x: np.ndarray) -> np.ndarray:
    """Root rotations (F, 3 Euler) sampled at fractional frames x, interpolated along the rotation
    (slerp), never angle by angle (see smooth_global_rot)."""
    from scipy.spatial.transform import Rotation, Slerp

    idx = np.arange(len(g))
    s = Slerp(idx, Rotation.from_euler(GLOBAL_ROT_ORDER, g))(np.clip(x, 0, len(g) - 1))
    return s.as_euler(GLOBAL_ROT_ORDER).astype(np.float32)


def ease_global_rot(g: np.ndarray, start: np.ndarray, ease: np.ndarray) -> np.ndarray:
    """Root rotations g (F, 3 Euler) bent so that frame 0 starts at `start`, the correction fading with
    `ease` (F,) from 1 to 0: the rotation from g[0] to start, scaled along its own axis."""
    from scipy.spatial.transform import Rotation

    r = Rotation.from_euler(GLOBAL_ROT_ORDER, g)
    d = (Rotation.from_euler(GLOBAL_ROT_ORDER, start) * r[0].inv()).as_rotvec()
    return (Rotation.from_rotvec(np.outer(np.ravel(ease), d)) * r).as_euler(GLOBAL_ROT_ORDER).astype(np.float32)


def smooth_params(x: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """(F, D) per-frame Euler parameters of one member: unwrap angles, fill gaps, reject one- or
    two-frame spikes, then a light Savitzky-Golay (short window: cheer moves snap, a long one blurs hits)."""
    y = x.copy()
    idx = np.arange(len(y))
    if valid.sum() < 7:
        return y
    for d in range(y.shape[1]):
        v = np.interp(idx, idx[valid], np.unwrap(y[valid, d]))
        y[:, d] = savgol_filter(reject_spikes(v), 5, 2)
    return y


# body_pose parameters that turn only the hand about the wrist (right 31-33, left 41-43): found by setting each of
# the 133 parameters to 0.6 rad alone and keeping those that move the finger points but neither the wrist nor the
# elbow point (MHR70: right wrist 41, left wrist 62). Zero = the wrist straight in line with the forearm.
WRIST_PARAMS = [31, 32, 33, 41, 42, 43]


class MHRBody:
    def __init__(self, device: str = "cuda"):
        import contextlib
        import io

        from sam_3d_body import load_sam_3d_body_hf
        with contextlib.redirect_stdout(io.StringIO()):
            model, _ = load_sam_3d_body_hf("facebook/sam-3d-body-dinov3")
        self.head = model.head_pose.to(device).eval()
        del model
        torch.cuda.empty_cache()
        self.device = device
        f = self.head.faces.cpu().numpy().astype(np.int32)
        self.faces = f
        self.faces_mirrored = f[:, [0, 2, 1]].copy()
        self._mirror_perm = None

    @property
    def mirror_perm(self) -> np.ndarray:
        """Vertex i -> its left/right counterpart on the rest body (nearest vertex to i reflected in x)."""
        if self._mirror_perm is None:
            from scipy.spatial import cKDTree
            v, _ = self.posed(np.zeros((1, 3)), np.zeros((1, 133)))
            rest = v[0]
            ref = rest * np.array([-1.0, 1.0, 1.0])
            _, idx = cKDTree(rest).query(ref)
            self._mirror_perm = idx.astype(np.int64)
        return self._mirror_perm

    @torch.inference_mode()
    def _hand_params(self) -> list[int]:
        """body_pose indices of the finger joints (the head's hand joint indices are into [trans 3, rot 3, body])."""
        h = self.head
        idx = torch.cat([h.hand_joint_idxs_left, h.hand_joint_idxs_right]).tolist()
        return sorted({i - 6 for i in idx if 0 <= i - 6 < 130})

    def _straighten(self, fwd, b: torch.Tensor, steps: int = 40) -> torch.Tensor:
        """Turn the six wrist parameters until each hand points along its forearm (MHR70: elbows 7/8, wrists
        62/41, middle-finger knuckles 53/32, middle-finger tips 50/29)."""
        lines = ((8, 41, 32, 29), (7, 62, 53, 50))
        wi = torch.tensor(WRIST_PARAMS, device=self.device)
        w = torch.zeros(len(b), len(WRIST_PARAMS), device=self.device, requires_grad=True)
        opt = torch.optim.Adam([w], lr=0.08)
        cos = torch.nn.functional.cosine_similarity
        with torch.enable_grad():
            for _ in range(steps):
                bb = b.clone()
                bb[:, wi] = w
                kp = fwd(bb)[1]
                loss = 0.0
                for el, wr, mcp, tip in lines:
                    fa = kp[:, wr] - kp[:, el]
                    loss = loss + (1 - cos(fa, kp[:, mcp] - kp[:, wr], dim=-1)).sum() + (1 - cos(fa, kp[:, tip] - kp[:, mcp], dim=-1)).sum()
                opt.zero_grad()
                loss.backward()
                opt.step()
        out = b.clone()
        out[:, wi] = w.detach()
        return out


    def posed(self, global_rot: np.ndarray, body_pose: np.ndarray, shape=None, scale=None, batch: int = 128,
              straight_wrists: bool = True):
        """(B,3), (B,133) -> vertices (B, V, 3) and MHR70 keypoints (B, 70, 3), metres, model frame.
        shape (45,) / scale (28,): one body for every frame (default: the model's mean body).
        straight_wrists: in cheer the wrist stays in line with the forearm in every move (fist or knife hand), so
        the hand is drawn as a flat knife hand (finger joints at rest; the estimate's finger joints also carry a
        backward tilt of the whole hand) and the wrist is turned until the hand points along the forearm
        (wrist -> middle-finger knuckle -> fingertip on the elbow -> wrist line). Zeroing the wrist parameters
        alone left ~10 deg. Pass False only to show the estimate exactly as it came."""
        vs, ks = [], []
        for s in range(0, len(global_rot), batch):
            g = torch.as_tensor(global_rot[s:s + batch], dtype=torch.float32, device=self.device)
            b = torch.as_tensor(np.array(body_pose[s:s + batch]), dtype=torch.float32, device=self.device).clone()
            n = len(g)
            z = lambda k, n=n: torch.zeros(n, k, device=self.device)
            sh = z(45) if shape is None else torch.as_tensor(shape, dtype=torch.float32, device=self.device).expand(n, -1)
            sc = z(self.head.scale_comps.shape[0]) if scale is None else torch.as_tensor(scale, dtype=torch.float32, device=self.device).expand(n, -1)

            def fwd(bb, g=g, sh=sh, sc=sc, z=z):
                return self.head.mhr_forward(global_trans=z(3), global_rot=g, body_pose_params=bb, hand_pose_params=None,
                                             scale_params=sc, shape_params=sh, expr_params=z(72), return_keypoints=True)
            if straight_wrists:
                b[:, self._hand_params()] = 0.0
                b[:, WRIST_PARAMS] = 0.0
                b = self._straighten(fwd, b)
            with torch.no_grad():
                v, kp = fwd(b)
            vs.append(v.float().cpu().numpy())
            ks.append(kp[:, :70].float().cpu().numpy())
        return np.concatenate(vs), np.concatenate(ks)


def to_front(verts: np.ndarray, kp: np.ndarray, up: np.ndarray) -> np.ndarray:
    """Turn every frame to face the viewer (x = dancer's left, y = up, z = forward), hips at x = z = 0,
    lowest point on the floor (y = 0). Legacy per-frame normalisation."""
    side = kp[:, MHR_L_HIP] - kp[:, MHR_R_HIP] + kp[:, MHR_L_SHO] - kp[:, MHR_R_SHO]
    side = side - (side @ up)[:, None] * up
    x = side / np.linalg.norm(side, axis=-1, keepdims=True)
    zf = np.cross(x, up)
    R = np.stack([x, np.broadcast_to(up, x.shape), zf], axis=1)
    hip = (kp[:, MHR_L_HIP] + kp[:, MHR_R_HIP]) / 2
    out = np.einsum("fij,fvj->fvi", R, verts - hip[:, None])
    out[..., 1] -= out[..., 1].min(axis=1, keepdims=True)
    return out


def align_unit_motion(
    verts: np.ndarray,
    kp: np.ndarray,
    up: np.ndarray,
    cam_t: np.ndarray | None = None,
    z_damp: float = 0.20,
    max_xy: float = 0.60,
    air: np.ndarray | None = None,
    t: np.ndarray | None = None,
    return_facing: bool = False,
):
    """Align a multi-frame unit ONCE by its median horizontal facing direction, preserving natural
    intra-unit yaw turns, lateral weight shift, pre-jump crouch, jump arc and landing compression.

    - Rotation: single unit-level rotation R0 (no per-frame forced front-facing).
    - Translation: smoothed relative camera-space root motion (full lateral x weight shift; damped
      monocular depth z to suppress depth-estimation jitter; vertical y from 3D motion).
    - Floor: single unit floor height (10th percentile of lowest-vertex y) with soft non-penetration
      clamp so crouching and jumping keep true pelvis vertical dynamics.
    """
    side = kp[:, MHR_L_HIP] - kp[:, MHR_R_HIP] + kp[:, MHR_L_SHO] - kp[:, MHR_R_SHO]
    side = side - (side @ up)[:, None] * up
    side_u = side / (np.linalg.norm(side, axis=-1, keepdims=True) + 1e-9)
    x0 = np.median(side_u, axis=0)
    x0 = x0 - np.dot(x0, up) * up
    x0 = x0 / (np.linalg.norm(x0) + 1e-9)
    z0 = np.cross(x0, up)
    R0 = np.stack([x0, up, z0], axis=0)  # (3, 3)

    hip0 = (kp[0, MHR_L_HIP] + kp[0, MHR_R_HIP]) / 2
    v_rot = np.einsum("ij,fvj->fvi", R0, verts - hip0[None, None, :]).astype(np.float32)

    if cam_t is not None and len(cam_t) == len(verts):
        ct = cam_t.astype(np.float64).copy()
        valid = np.isfinite(ct).all(axis=1)
        if valid.sum() >= 2:
            idx = np.arange(len(ct))
            for c in range(3):
                ct[:, c] = np.interp(idx, idx[valid], ct[valid, c])
                if len(ct) >= 7:
                    ct[:, c] = savgol_filter(ct[:, c], 7, 2)
            dt_world = ct - ct[0:1]
            dt_unit = (dt_world @ R0.T).astype(np.float32)
            # Keep lateral x weight shift, damp noisy monocular depth z, keep vertical y gently clamped
            dt_unit[:, 0] = np.clip(dt_unit[:, 0], -max_xy, max_xy)
            dt_unit[:, 2] = np.clip(dt_unit[:, 2] * z_damp, -max_xy * 0.5, max_xy * 0.5)
            dt_unit[:, 1] = np.clip(dt_unit[:, 1], -0.45, 0.65)
            v_rot = v_rot + dt_unit[:, None, :]

    if return_facing:
        # facing yaw per frame in the unit's aligned frame (from hips + shoulders), for turn-aware joins
        k_rot = np.einsum("ij,fkj->fki", R0, kp - hip0[None, None, :])
        sd = k_rot[:, MHR_L_HIP] - k_rot[:, MHR_R_HIP] + k_rot[:, MHR_L_SHO] - k_rot[:, MHR_R_SHO]
        facing = np.arctan2(sd[:, 2], sd[:, 0]).astype(np.float32)
        return align_unit_motion(verts, kp, up, cam_t, z_damp, max_xy, air, t, False), facing
    if air is not None and t is not None and len(air) == len(v_rot):
        return floor_contact(v_rot, air, t)
    ymin_f = v_rot[..., 1].min(axis=1)
    floor_y = float(np.percentile(ymin_f, 10))
    v_rot[..., 1] -= floor_y
    # Prevent below-floor penetration while keeping airborne jump frames above y=0
    pen = np.minimum(v_rot[..., 1].min(axis=1), 0.0)
    v_rot[..., 1] -= pen[:, None]
    return ground_long_airtime(v_rot)


G = 9.81
FLIGHT_S = (0.12, 0.6)  # a two-footed cheer jump is in the air this long; outside it is not a jump


def floor_contact(v: np.ndarray, air: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Height from contact, not from the monocular camera's depth guess.

    `air` marks the frames where the source video shows both feet off the floor (the lower foot above
    its floor line, from the 2D feet). Everywhere else the body's lowest point is put on the floor
    (no floating, no sinking: a crouch or kneel keeps its shape, only the whole body moves). In a flight
    the lowest point follows the arc a thrown body must follow between take-off and landing,
    h(t) = g/2 (t - t_off)(t_land - t): a 0.4 s jump peaks at 0.20 m, and rises and falls symmetrically
    instead of hanging or drifting. Flights shorter or longer than FLIGHT_S are not jumps (noise, or a
    lift the 2D feet misread) and stay on the floor."""
    air = np.asarray(air, bool)
    h = v[..., 1].min(axis=1)
    target = np.zeros(len(v), np.float32)
    f = 0
    while f < len(air):
        if not air[f]:
            f += 1
            continue
        g = f
        while g < len(air) and air[g]:
            g += 1
        t_off = t[f - 1] if f > 0 else t[f]
        t_land = t[g] if g < len(t) else t[g - 1]
        if FLIGHT_S[0] <= t_land - t_off <= FLIGHT_S[1]:
            target[f:g] = 0.5 * G * (t[f:g] - t_off) * (t_land - t[f:g])
        f = g
    out = v.copy()
    out[..., 1] += (target - h)[:, None]
    return out


def ground_long_airtime(v: np.ndarray, fps: float = 15.0, air_m: float = 0.04, max_air_s: float = 0.6) -> np.ndarray:
    """A dancer is off the floor only briefly (a jump). Where the lowest point stays above the floor for
    longer than `max_air_s` (a kneel or squat whose root drop the camera translation missed), lower the
    body back onto the floor, with a short ramp so it does not snap."""
    h = v[..., 1].min(axis=1)
    up = h > air_m
    drop = np.zeros(len(h), np.float32)
    f = 0
    while f < len(up):
        if not up[f]:
            f += 1
            continue
        g = f
        while g < len(up) and up[g]:
            g += 1
        if (g - f) / fps > max_air_s:
            drop[f:g] = h[f:g]
        f = g
    if not drop.any():
        return v
    k = np.ones(5, np.float32) / 5
    drop = np.convolve(np.pad(drop, 2, mode="edge"), k, mode="valid")
    out = v.copy()
    out[..., 1] -= drop[:, None]
    pen = np.minimum(out[..., 1].min(axis=1), 0.0)
    out[..., 1] -= pen[:, None]
    return out


def mirror_verts(v: np.ndarray, perm: np.ndarray | None = None) -> np.ndarray:
    """The same move done on the other side. With `perm` (MHRBody.mirror_perm) every vertex keeps its body
    part: the left hand vertex takes the reflected position of the right hand. Without it the vertex
    labels stay put and blending a mirrored pose with a plain one sweeps every vertex through the middle
    of the body (the figure flattens to a sliver for a few frames)."""
    m = (v[..., perm, :] if perm is not None else v).copy()
    m[..., 0] *= -1
    return m


def vertex_normals(v: np.ndarray, f: np.ndarray) -> np.ndarray:
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    vn = np.zeros_like(v)
    for k in range(3):
        np.add.at(vn, f[:, k], n)
    return vn / (np.linalg.norm(vn, axis=-1, keepdims=True) + 1e-9)


VS = """
#version 330
uniform mat4 mvp;
in vec3 in_pos; in vec3 in_nrm;
out vec3 v_nrm; out vec3 v_pos;
void main() { v_nrm = in_nrm; v_pos = in_pos; gl_Position = mvp * vec4(in_pos, 1.0); }
"""
FS = """
#version 330
uniform vec3 color; uniform vec3 eye; uniform int floor_mode;
in vec3 v_nrm; in vec3 v_pos;
out vec4 f_color;
void main() {
    if (floor_mode == 1) { f_color = vec4(color, 1.0); return; }
    vec3 n = normalize(v_nrm);
    if (dot(n, normalize(eye - v_pos)) < 0.0) n = -n;  // two-sided: mirrored bodies have flipped winding
    vec3 key = normalize(vec3(0.35, 0.8, 0.6));
    vec3 fill = normalize(vec3(-0.6, 0.3, 0.4));
    vec3 vdir = normalize(eye - v_pos);
    float d = max(dot(n, key), 0.0) * 0.75 + max(dot(n, fill), 0.0) * 0.25;
    float rim = pow(1.0 - max(dot(n, vdir), 0.0), 3.0) * 0.18;
    vec3 c = color * (0.32 + 0.68 * d) + rim;
    f_color = vec4(c, 1.0);
}
"""


def _perspective(fovy, aspect, near, far):
    f = 1 / np.tan(np.radians(fovy) / 2)
    return np.array([[f / aspect, 0, 0, 0], [0, f, 0, 0],
                     [0, 0, (far + near) / (near - far), 2 * far * near / (near - far)], [0, 0, -1, 0]], np.float32)


def _look_at(eye, target, up=(0, 1, 0)):
    eye, target, up = (np.asarray(a, np.float32) for a in (eye, target, up))
    f = target - eye
    f /= np.linalg.norm(f)
    s = np.cross(f, up)
    s /= np.linalg.norm(s)
    u = np.cross(s, f)
    m = np.eye(4, dtype=np.float32)
    m[0, :3], m[1, :3], m[2, :3] = s, u, -f
    m[:3, 3] = -m[:3, :3] @ eye
    return m


class Renderer:
    def __init__(self, faces: np.ndarray, width=1280, height=720, eye=(0, 1.9, 7.5), target=(0, 0.95, 0)):
        import moderngl
        self.ctx = moderngl.create_standalone_context()
        self.W, self.H = width, height
        self.ms = self.ctx.framebuffer(self.ctx.renderbuffer((width, height), samples=8),
                                       self.ctx.depth_renderbuffer((width, height), samples=8))
        self.fbo = self.ctx.simple_framebuffer((width, height))
        self.prog = self.ctx.program(vertex_shader=VS, fragment_shader=FS)
        self.mvp = _perspective(30, width / height, 0.1, 50) @ _look_at(eye, target)
        self.prog["mvp"].write(self.mvp.T.astype(np.float32).tobytes())
        self.prog["eye"].value = tuple(float(v) for v in eye)
        self.faces = faces
        self.ibo = self.ctx.buffer(faces.astype(np.int32).tobytes())
        self.ibo_m = self.ctx.buffer(faces[:, [0, 2, 1]].astype(np.int32).tobytes())
        nv = int(faces.max()) + 1
        self.vbo = self.ctx.buffer(reserve=nv * 6 * 4, dynamic=True)
        self.vao = self.ctx.vertex_array(self.prog, [(self.vbo, "3f 3f", "in_pos", "in_nrm")], self.ibo)
        self.vao_m = self.ctx.vertex_array(self.prog, [(self.vbo, "3f 3f", "in_pos", "in_nrm")], self.ibo_m)
        g = np.array([[-8, 0, -4], [8, 0, -4], [8, 0, 4], [-8, 0, -4], [8, 0, 4], [-8, 0, 4]], np.float32)
        self.floor = self.ctx.buffer(np.hstack([g, np.tile([0, 1, 0], (6, 1))]).astype(np.float32).tobytes())
        self.floor_vao = self.ctx.vertex_array(self.prog, [(self.floor, "3f 3f", "in_pos", "in_nrm")])
        self.shadow = self.ctx.buffer(reserve=64 * 3 * 6 * 4)
        self.shadow_vao = self.ctx.vertex_array(self.prog, [(self.shadow, "3f 3f", "in_pos", "in_nrm")])

    def frame(self, bodies: list[tuple[np.ndarray, bool]], color=(0.80, 0.81, 0.83)) -> np.ndarray:
        """bodies: (vertices (V, 3) in metres placed in the scene, mirrored flag) -> BGR image."""
        import moderngl
        self.ms.use()
        self.ctx.clear(0.965, 0.965, 0.955)
        self.ctx.enable(moderngl.DEPTH_TEST)
        self.prog["floor_mode"].value = 1
        self.prog["color"].value = (0.925, 0.925, 0.915)
        self.floor_vao.render()
        # soft contact shadows: a dark ellipse under each body, slightly above the floor
        self.ctx.enable(moderngl.BLEND)
        for v, _ in bodies:
            cx, cz = float(v[:, 0].mean()), float(v[:, 2].mean())
            ang = np.linspace(0, 2 * np.pi, 33)
            pts = [[cx + 0.32 * np.cos(a), 0.002, cz + 0.2 * np.sin(a)] for a in ang]
            tri = []
            for a, b in pairwise(pts):
                tri += [[cx, 0.002, cz], a, b]
            data = np.hstack([np.array(tri, np.float32), np.tile([0, 1, 0], (len(tri), 1))]).astype(np.float32)
            self.shadow.write(data.tobytes())
            self.prog["color"].value = (0.86, 0.86, 0.85)
            self.shadow_vao.render(vertices=len(tri))
        self.prog["floor_mode"].value = 0
        for v, mirrored in bodies:
            f = self.faces[:, [0, 2, 1]] if mirrored else self.faces
            n = vertex_normals(v, f)
            self.vbo.write(np.hstack([v, n]).astype(np.float32).tobytes())
            self.prog["color"].value = color
            (self.vao_m if mirrored else self.vao).render()
        self.ctx.copy_framebuffer(self.fbo, self.ms)
        img = np.frombuffer(self.fbo.read(components=3), np.uint8).reshape(self.H, self.W, 3)
        return np.ascontiguousarray(img[::-1, :, ::-1])
