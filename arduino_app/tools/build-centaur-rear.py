"""Convert the R9 BAM rearing reference to 10 ms UNO Q joint commands at KP 15."""
from pathlib import Path
import sys

import numpy as np


def convert(source):
    # Reference encoders include gearbox play. Preserve the nominal proportional
    # effort around the recorded pose when raising firmware KP from 5 to 15.
    ref = np.load(source / 'rear/TO/commands.npy')
    with np.load(source / 'results/rear/motion.npz') as motion:
        assert np.allclose(motion['ctrl'], ref)
        measured = motion['qpos'][::10, 7:]
    assert ref.shape == measured.shape == (816, 24)
    q = np.rad2deg(measured + (ref - measured) * (5. / 15.))
    q[225:566] = q[350]  # One constant hold target shared by both actions.
    # R9 -> Duck axes. Mirror the right pitch chain, both yaw axes and head roll.
    q *= [-1, 1, 1, 1, 1, -1, 1, -1, -1, -1] * 2 + [1, 1, 1, -1]
    angles = np.c_[q[:, :10], q[:, 20:], np.zeros(len(q)), q[:, 10:20]]
    assert np.max(abs(angles)) < 80 and np.max(abs(np.diff(angles, axis=0))) < 5
    dest = Path(__file__).resolve().parents[1] / 'python' / 'centaur_rear.npz'
    np.savez_compressed(dest, angles=angles.astype(np.float32))


if __name__ == '__main__':
    convert(Path(sys.argv[1]))
