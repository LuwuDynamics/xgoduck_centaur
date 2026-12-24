<div align="center">

# 🦆 XGO Duck Centaur

**We gave our robot duck two extra legs. So why is it standing on two again?**

<img src="Stand_Up.gif" width="300" alt="XGO Duck Centaur shifts its weight onto its hind legs and lifts both front feet">

*Showing off its best horse impression.*

[Three gaits](#three-gaits) · [Assembly](#assembly) · [Controls](#controls) · [Arduino app](arduino_app/)

</div>

XGO Duck Centaur is a four-legged robot based on [Luwu Dynamics’ XGO Duck](https://github.com/LuwuDynamics/xgoduck_hardware). The inspiration for its four-legged design came from [this Instagram reel by @techniahqrobot](https://www.instagram.com/reel/Dgqg0pCxxHn/).

It keeps the original duck’s long neck and moving beak. Five servos in each leg and another five for the head, neck, and beak bring the total to **25 servos**. An **Arduino UNO Q** updates the target angles for all 25 joints every 10 milliseconds.

## Three gaits

Keep an eye on the front left foot. Can you spot which other foot lifts with it?

| Trot | Bound | Pace |
| :---: | :---: | :---: |
| <img src="Trot.gif" width="260" alt="The duck trots, lifting diagonally opposite feet together"> | <img src="Bound.gif" width="260" alt="The duck bounds, alternating between its front and hind legs"> | <img src="Pace.gif" width="260" alt="The duck paces, lifting both feet on the same side together"> |
| 🟠 ⚪<br>⚪ 🟠 | 🟠 🟠<br>⚪ ⚪ | 🟠 ⚪<br>🟠 ⚪ |
| Front left + **hind right** | Front left + **front right** | Front left + **hind left** |

The diagrams show the duck from above, with its beak pointing up the page. The 🟠 pair lifts together, then the ⚪ pair takes a turn.

## Assembly

<div align="center">

<img src="Assembly.gif" width="480" alt="3D animation showing how the body, four legs, neck, and head fit together">

**[Assembly guide (English)](structure/My_Centaur_Duck_Assembly_EN.pdf) · [Assembly guide (Chinese)](structure/My_Centaur_Duck_Assembly_CN.pdf)**

[Left body shell (STEP)](structure/My_Centaur_Duck_Left_Body_Shell.step) · [Right body shell (STEP)](structure/My_Centaur_Duck_Right_Body_Shell.step)

</div>

## Controls

Start the [Centaur app](arduino_app/app.yaml) on your Arduino UNO Q. On a phone or computer connected to the same network, open `http://<board-ip>:9527/centaur.html`. The control page supports English and Chinese.

1. **Stand up.** For the first test, support the body with all four feet clear of the ground. Select **Stand** and check that each leg moves in the right direction and settles into its neutral position.
2. **Take a few steps.** Choose a gait, then hold a direction button to move and release it to stop. On a keyboard, use `W` and `S` to move forward and backward, `A` and `D` to sidestep, and `Q` and `E` to turn.
3. **Rear up.** Wait until the duck is standing still. Support the body on your first try to prevent a fall. Choose **Rear up and return** for the full sequence, or **Rear up and hold** to pose for a photo. Press `Space` to bring the front feet back down.

Press **Space** to stop walking or return to all fours. Press **Esc** to turn servo torque off.

Want to change how the duck walks? Start with `GAITS` and `SWING` in [centaur.py](arduino_app/python/centaur.py). `GAITS` pairs the feet, and `SWING` controls when and how high each foot lifts.

[Web controls](arduino_app/assets/centaur.html) · [STM32 firmware](arduino_app/sketch/sketch.ino) · [Original XGO Duck runtime](https://github.com/LuwuDynamics/xgoduck_runtime_arduino)
