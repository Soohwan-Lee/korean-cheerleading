"""Abstain on transient side ambiguity without overwriting joint coordinates."""
import numpy as np
import pytest
from kc_analyzer.identity import Person, suppress_brief_side_ambiguity, smooth_members
from kc_analyzer.geometry import seg_angles


def sequence(n=2):
    kp = np.zeros((17, 3)); kp[:, 2] = .95
    kp[5:11, :2] = [[.4,.4],[.6,.4],[.3,.4],[.7,.4],[.2,.4],[.8,.4]]
    frames = [{"m1": Person(id="m1", src="t1", kp=kp.copy(), box=np.array([.1,.2,.9,.9]))} for _ in range(n+4)]
    for i in range(2,2+n):
        frames[i]['m1'].kp[5:11] = kp[[6,5,8,7,10,9]]
    return frames


@pytest.mark.parametrize('n',[1,2])
def test_abstention_preserves_xy_and_blocks_smoothing(n):
    frames=sequence(n)
    before=[fr['m1'].kp.copy() for fr in frames]
    assert suppress_brief_side_ambiguity(frames,15)==n
    smooth_members(frames)
    for i,fr in enumerate(frames):
        np.testing.assert_array_equal(fr['m1'].kp[:,:2],before[i][:,:2])
        if 2<=i<2+n:
            assert not fr['m1'].kp[5:17,2].any()
            assert np.isnan(seg_angles(fr['m1'].kp[None])).all()
        else:
            np.testing.assert_array_equal(fr['m1'].kp[:,2],before[i][:,2])


@pytest.mark.parametrize('case',['turn','cross','sustained','low','gap','source','interpolated'])
def test_normal_or_unsupported_motion_is_untouched(case):
    frames=sequence(3 if case=='sustained' else 2)
    if case=='turn': frames[1]['m1'].kp[5:7,0]=[.48,.52]
    if case=='cross':
        for i in (2,3): frames[i]['m1'].kp[5:7]=frames[0]['m1'].kp[5:7]
    if case=='low': frames[2]['m1'].kp[9,2]=.4
    if case=='gap': frames[1]={}
    if case=='source': frames[2]['m1'].src='t2'
    if case=='interpolated': frames[2]['m1'].interpolated=True
    before=[fr['m1'].kp.copy() if fr else None for fr in frames]
    assert suppress_brief_side_ambiguity(frames,15)==0
    for fr,kp in zip(frames,before):
        if fr: np.testing.assert_array_equal(fr['m1'].kp,kp)
