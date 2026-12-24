"""Exercise four-leg gait commands without loading a physical servo bus."""
import math
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
import centaur
import wire
from motion_access import MotionAccess
from motion_calibration import AppController


class CentaurTest(unittest.TestCase):
    def test_pairs_and_turn(self):
        for gait, lifted in [('trot', {0, 3}), ('bound', {0, 1}), ('pace', {0, 2})]:
            for period in (.30, .36, .40):
                q = centaur.targets(gait, .78, period, (.1, 0., 0.), [0.] * 5)
                self.assertEqual({i for i, knee in enumerate((3, 8, 18, 23)) if abs(q[knee]) > 10}, lifted)
                for base in (0, 5, 15, 20):
                    self.assertAlmostEqual(q[base+2] - q[base+3] + q[base+4], 0)
        q = centaur.targets('pace', 0., .36, (0., 0., .8), [0.] * 5)
        self.assertLess(q[0], 0)
        self.assertGreater(q[1], -5)
        self.assertLess(q[16], -5)

    def test_stride_lift_and_neck(self):
        measured = [0.] * 25
        measured[12:15] = [3., -5., 7.]
        c = centaur.Centaur(measured, 0.)
        self.assertEqual(c.step(0.), measured)
        home = c.step(1.)
        self.assertEqual(home[10:15], [20., 20., 0., 0., 0.])
        for index, angle in zip((1, 6, 16, 21), (-5, 5, -5, 5)):
            self.assertAlmostEqual(home[index], angle)
        for period in (.30, .36, .40):
            with patch('centaur.leg_ik', return_value=[0.] * 5) as ik:
                for i in range(101):
                    centaur.targets('trot', i / 100, period, (centaur.LIMITS[0], 0., 0.), c.head)
                foot = [call.args for call in ik.call_args_list[::4]]
                self.assertAlmostEqual(max(f[1] for f in foot), 25.)
                self.assertAlmostEqual(min(f[1] for f in foot), -25.)
                self.assertAlmostEqual(max(f[3] for f in foot), 20., delta=.01)

    def test_rearing_and_landing(self):
        for mode in ('play', 'pose'):
            c = centaur.Centaur([0.] * 25, 0.)
            c.step(0.)
            prev = c.step(1.)
            for n in range(930):
                now = 1. + n * .01
                if n % 10 == 0:
                    cmd = mode if n == 0 else 'stop' if n == 500 and mode == 'pose' else None
                    c.command(now, 'trot', 360, [0.] * 3, n, action=cmd)
                q = c.step(now)
                self.assertEqual(len(q), 25)
                self.assertLess(max(abs(a-b) for a, b in zip(prev, q)), 5.)
                if n == 490:
                    self.assertEqual(q, centaur.REAR[centaur.HOLD_FRAME])
                    self.assertEqual(c.frame == centaur.HOLD_FRAME, mode == 'pose')
                    self.assertLess(q[10], -45.)
                    self.assertEqual(q[14], 0.)
                prev = q
            self.assertEqual(q, c.home)
            self.assertIsNone(c.action)
            self.assertAlmostEqual(c.hz, 100., delta=1.)

    def test_head_sliders(self):
        c = centaur.Centaur([0.] * 25, 0.)
        c.step(0.)
        c.step(1.)
        goal = [12, 28, -45, 15, 20]
        for n in range(1, 46):
            now = 1. + n * .02
            c.command(now, 'trot', 360, [0. if n <= 22 else .1, 0., 0.], n, goal)
            q = c.step(now)
            if n in (22, 45):
                self.assertEqual(q[10:15], goal)
        with self.assertRaises(ValueError):
            c.command(2., 'trot', 360, [0.] * 3, 46, [20, 20, 0, 0, 31])

    def test_control_and_timeout(self):
        with tempfile.TemporaryDirectory() as data:
            c = AppController(Mock(), data_dir=data)
        access = MotionAccess(c)
        now = 20.
        def feedback(n, enabled, rear=wire.PAIR_MASK):
            sample = n * 10000
            frame = wire.STATE.pack(b'DQS2', 3, 33 | int(enabled) * 2, wire.ALL_MASK,
                n, sample, sample, c.seq, 0, 10000, 500, 0, 0, 0,
                0, 0, -4096, 0, 0, 0, *([0.] * 45))
            c.receive(frame + wire.REAR_FEEDBACK.pack(rear, *([2047] * 10)))

        with patch('controller.time.monotonic', side_effect=lambda: now):
            feedback(1, False, 0x1ff)
            with self.assertRaises(ValueError):
                access.web_mode('centaur')
            feedback(2, False)
            with self.assertRaises(ValueError):
                access.web_mode('policy')
            session = access.web_mode('centaur')['session']
            c.step()
            sent = lambda: c.bridge.notify.call_args.args[1]
            self.assertEqual(wire.CENTAUR_COMMAND.unpack(sent())[4:7], (wire.ARM, 15, 0))
            now += .01
            c.step()  # The old, unloaded feedback can persist while the MCU verifies gains.
            self.assertEqual(c.mode, 'centaur')
            self.assertEqual(wire.CENTAUR_COMMAND.unpack(sent())[4:7], (wire.ARM, 15, 0))
            for n in range(3, 101):
                now += .02
                feedback(n, True)
                if n <= 77:
                    c.centaur_drive(session, gait='pace' if n > 65 else 'trot',
                                     period_ms=360, twist=[.08, -.03, .5], sequence=n)
                c.step()
                frame = wire.CENTAUR_COMMAND.unpack(sent())
                self.assertEqual((frame[0], *frame[4:7]), (b'DQC2', wire.HOLD, 0, 0))
                self.assertTrue(all(math.isfinite(a) and abs(a) < 90 for a in frame[7:]))
                if n == 75:
                    self.assertEqual(frame[17:19], (20., 20.))
                    self.assertEqual(c.centaur.gait, 'pace')
                    self.assertTrue(any(c.centaur.twist))
            self.assertFalse(any(c.centaur.twist))
            now += 2.
            feedback(101, True)
            c.step()
            self.assertEqual(wire.COMMAND.unpack(sent())[4], wire.DISARM)
            self.assertEqual(c.mode, 'off')


if __name__ == '__main__':
    unittest.main()
