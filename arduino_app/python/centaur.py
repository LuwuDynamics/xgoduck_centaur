"""Open-loop flat-foot gait. Body axes are forward, left, up. Lengths in mm."""
import math
import secrets
from pathlib import Path

import numpy as np

from rl_core import DEFAULT_DEG, MOUTH_MAX_DEG

# FL, FR, RL, RR. The rear assembly repeats the corresponding front leg.
GAITS = {
    'trot':  (0., .5, .5, 0.),
    'bound': (0., 0., .5, .5),
    'pace':  (0., .5, 0., .5),
}
HIP_SPACING = 120.
CENTAUR_PERIOD = .010
DUTY = .5
# Lift (mm), delay relative to horizontal sweep (radians), profile exponent.
# Tuned against the R9 motor model at KP 15, 7 V and 100 Hz.
SWING = {'trot': (20., .4, 2), 'bound': (24., .7, 2), 'pace': (16., .4, 3)}
MAX_STRIDE = 50.  # Total horizontal excursion from rear to front, in mm
HEIGHT = 96.  # Hip roll axis to sole
# R9 sloped pads, measured at the centre of the contact face.
THIGH, SHIN, HIP_ZERO = 41.977, 42., 1.0191
HIP_Y = 17.5
INWARD = math.radians(5.)
SOLE_X = 14.5 - 16.5 + 7.
SOLE_Y = 22.5 + 8.786 + 2.5 * math.sin(INWARD)
SOLE_DROP = 19.815 + 2.5 * math.cos(INWARD)
# Move the neutral foot inward to give -5° left / +5° right at standing height.
# Keep that contact line while lifting so the foot travels vertically.
STANCE_Y = SOLE_Y / math.cos(INWARD) - HEIGHT * math.tan(INWARD)
HEAD_LIMITS = ((-30, 50), (-45, 60), (-90, 90), (-25, 25), (0, MOUTH_MAX_DEG))
HEAD_RATE = 120.  # degrees/s
LIMITS = (MAX_STRIDE / (300 * DUTY), .055, .8)  # m/s, m/s, rad/s
STAND_TIME = 1.
# Built offline by tools/build-centaur-rear.py. Keep disk I/O out of the control loop.
with np.load(Path(__file__).with_name('centaur_rear.npz')) as data:
    REAR = data['angles'].tolist()
HOLD_FRAME, LAND_FRAME = 225, 565
BLEND_FRAMES = 50


def leg_ik(side, x, y, lift, yaw):
    """Sole offset from neutral in the yawed leg frame, positive yaw turns left."""
    lateral = side * SOLE_Y
    down = HEIGHT - lift
    foot_y = side * STANCE_Y + y
    depth = math.sqrt(down**2 + foot_y**2 - lateral**2)
    roll = math.atan2(foot_y, down) - math.atan2(lateral, depth)
    dx, dz = x - SOLE_X, depth - SOLE_DROP
    radius = math.hypot(dx, dz)
    if not abs(THIGH - SHIN) < radius < THIGH + SHIN:
        raise ValueError('足端目标超出腿长范围')
    bend = math.acos((radius**2 - THIGH**2 - SHIN**2) / (2 * THIGH * SHIN))
    thigh = math.atan2(-dx, dz) + math.atan2(SHIN * math.sin(bend), THIGH + SHIN * math.cos(bend))
    # Mirrored pitch axes. Ankle cancels the shin pitch for the flat sole.
    angles = (-yaw, roll, side * (thigh - HIP_ZERO), side * (bend - HIP_ZERO), side * (bend - thigh))
    return [math.degrees(a) for a in angles]


def smooth(u):
    return u * u * (3 - 2 * u)


def trajectory(phase, delay, exponent):
    """Round off both ends of the stroke, and keep the foot low on the drive stroke."""
    angle = math.tau * phase
    return DUTY / 2 * math.cos(angle), (.5 - .5 * math.sin(angle - delay)) ** exponent


def targets(gait, phase, period, twist, head, lift_fraction=None):
    vx, vy, turn = twist
    # Cap the fastest foot, preserving the ratios between all three commands.
    speed = math.hypot(1000 * abs(vx) + abs(turn) * (HIP_Y + STANCE_Y),
                       1000 * abs(vy) + abs(turn) * HIP_SPACING / 2)
    scale = MAX_STRIDE / max(MAX_STRIDE, speed * period * DUTY)
    lift, delay, exponent = SWING[gait]
    if gait == 'bound':
        # A full forward bound in reverse tips the body onto the forefeet.
        forward = min(1., max(0., vx / .12))
        lift = 12. + (lift - 12.) * forward
        delay = 1. + (delay - 1.) * forward
        exponent = 1. + (exponent - 1.) * forward
    lift *= float(bool(speed)) if lift_fraction is None else lift_fraction
    legs = []
    for i, offset in enumerate(GAITS[gait]):
        side = 1 if i % 2 == 0 else -1
        hip_x = HIP_SPACING / 2 if i < 2 else -HIP_SPACING / 2
        travel, height = trajectory((phase + offset) % 1, delay, exponent)
        t = travel * period * scale
        # Rigid-body velocity at each hip, including the opposite lateral
        # components of the two axles when turning in place.
        x = (1000 * vx - turn * side * HIP_Y) * t
        y = (1000 * vy + turn * hip_x) * t
        legs.extend(leg_ik(side, x, y, lift * height, turn * t))
    return legs[:10] + list(head) + legs[10:]


class Centaur:
    def __init__(self, measured, now):
        self.session = secrets.token_hex(12)
        self.legs_seen = now
        self.start = list(measured)
        self.head = DEFAULT_DEG[10:15]
        self.head_goal = self.head.copy()
        self.home = targets('trot', 0., .36, (0., 0., 0.), self.head)
        self.lift_fraction = 0.
        self.gait = self.requested = 'trot'
        self.period = .36
        self.phase = 0.
        self.twist = self.goal = (0., 0., 0.)
        self.last = self.standing_since = None
        self.command_time = now
        self.sequence = -1
        self.rate_start = now
        self.ticks = 0
        self.hz = None
        self.action = None
        self.frame = 0
        self.action_start = None

    def command(self, now, gait, period_ms, twist, sequence, head=None, action=None):
        if gait not in GAITS or type(period_ms) is not int or not 300 <= period_ms <= 400:
            raise ValueError('步态或周期无效')
        if (not isinstance(twist, list) or len(twist) != 3 or
                any(type(v) not in (int, float) or not math.isfinite(v) or abs(v) > limit
                    for v, limit in zip(twist, LIMITS))):
            raise ValueError('速度超出范围')
        if type(sequence) is not int or sequence <= self.sequence:
            return
        if action not in (None, 'play', 'pose', 'stop'):
            raise ValueError('无效的扬蹄动作')
        if head is not None:
            if (not isinstance(head, list) or len(head) != 5 or
                    any(type(v) not in (int, float) or not lo <= v <= hi
                        for v, (lo, hi) in zip(head, HEAD_LIMITS))):
                raise ValueError('30–34 号舵机角度超出范围')
            self.head_goal = head.copy()
        if action in ('play', 'pose') and not self.action:
            if (self.standing_since is None or now - self.standing_since < STAND_TIME or
                    any(twist) or any(self.twist) or self.lift_fraction):
                raise ValueError('请先停步站稳')
            self.action = action
            self.frame = -BLEND_FRAMES
            self.action_start = self.home[:10] + self.head + self.home[15:]
        if self.action:
            twist = [0.] * 3
            if action == 'stop':
                self._land()
        self.sequence = sequence
        self.command_time = now
        self.requested, self.period, self.goal = gait, period_ms / 1000, tuple(twist)

    def _land(self):
        if self.frame < 100:  # Still on all fours, cancel the lead-in.
            self.action_start = self._rear_target()
            self.frame = len(REAR)
        elif self.frame >= HOLD_FRAME:
            self.frame = max(self.frame, LAND_FRAME)
        # Once pushing off, clear the rise before entering the landing segment.
        self.action = 'landing'

    def _rear_target(self):
        if self.frame < 0:
            a, b = self.action_start, REAR[0]
            u = 1 + self.frame / BLEND_FRAMES
        elif self.frame < len(REAR):
            return REAR[self.frame]
        else:
            a, b = self.action_start, self.home[:10] + self.head + self.home[15:]
            u = (self.frame - len(REAR)) / BLEND_FRAMES
        return [x + smooth(u) * (y - x) for x, y in zip(a, b)]

    def _rear_step(self, now):
        if now - self.command_time >= .30 and self.action != 'landing':
            self._land()
        if self.frame == HOLD_FRAME and self.action == 'landing':
            self.frame = LAND_FRAME
        target = self._rear_target()
        if self.frame == len(REAR) - 1:
            self.action_start = REAR[-1]
        if self.frame >= len(REAR) + BLEND_FRAMES:
            self.action = None
        elif self.frame != HOLD_FRAME or self.action != 'pose':
            self.frame += 1
        return target

    def step(self, now):
        if self.last is None:
            self.standing_since = now
            self.last = now
        self.ticks += 1
        if now - self.rate_start >= 1.:
            self.hz = round(self.ticks / (now - self.rate_start), 1)
            self.rate_start, self.ticks = now, 0
        dt = min(.04, max(0., now - self.last))
        self.last = now
        u = (now - self.standing_since) / STAND_TIME
        if u < 1:
            return [a + smooth(u) * (b - a) for a, b in zip(self.start, self.home)]
        if self.action:
            return self._rear_step(now)
        delta = HEAD_RATE * dt
        self.head = [v + max(-delta, min(delta, g - v)) for v, g in zip(self.head, self.head_goal)]
        # Settle on four feet before changing the phase pairing.
        moving = now - self.command_time < .30 and self.requested == self.gait
        goal = self.goal if moving else (0., 0., 0.)
        self.twist = tuple(v + max(-rate, min(rate, g - v))
                           for v, g, rate in zip(self.twist, goal, (limit * dt / .14 for limit in LIMITS)))
        # Ramp lift independently so slow walking also reaches full height.
        if any(goal):
            self.lift_fraction = min(1., self.lift_fraction + dt / .10)
        else:
            self.lift_fraction = max(0., self.lift_fraction - dt / .10)
        if not any(self.twist) and not self.lift_fraction:
            self.phase, self.gait = 0., self.requested
            return self.home[:10] + self.head + self.home[15:]
        self.phase = (self.phase + dt / self.period) % 1.
        return targets(self.gait, self.phase, self.period, self.twist, self.head, self.lift_fraction)
